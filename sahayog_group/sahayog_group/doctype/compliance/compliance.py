import json
import frappe
from frappe import _
from frappe.model.document import Document
from frappe.query_builder import DocType
from frappe.query_builder.functions import Coalesce
from frappe.utils import add_days, add_months, escape_html, getdate, nowdate
from sahayog_group.sahayog_group.rent_increment_helper import generate_rent_increments
from sahayog_group.sahayog_group.rent_landlord_validation import validate_landlords, sync_landlord_suppliers


# Single source of truth for the mutually-exclusive Compliance "types".
# Must stay in sync with COMPLIANCE_TYPE_MAP in compliance.js.
COMPLIANCE_TYPE_FLAGS = {
    "is_rent": {"category": "Rent & Lease", "obligation_type": "Agreement"},
    "is_doctor": {"category": "Professional Registrations", "obligation_type": "Agreement"},
    "is_vehicle": {"category": "Vehicle Compliance", "obligation_type": "Licence"},
    "is_insurance": {"category": "Insurance / Risk Transfer", "obligation_type": "Agreement"},
}

TYPE_MANAGED_OBLIGATION_TYPES = {"Agreement", "Licence"}


class Compliance(Document):
    def validate(self):
        self.compliance_name = (self.compliance_name or getattr(self, "compliance", None) or "").strip()
        self.validate_type_flags()
        self.apply_type_defaults()
        self.apply_company()
        self.validate_type_details()
        self.fill_department_head()
        self.validate_assignments()
        self.validate_duplicate()
        self.validate_maker_checker()
        self.calculate_period_duration()
        validate_landlords(self)
        sync_landlord_suppliers(self)
        generate_rent_increments(self)

    def on_update(self):
        create_initial_request_if_needed(self)

    def get_active_compliance_types(self):
        return [flag for flag in COMPLIANCE_TYPE_FLAGS if self.get(flag)]

    def validate_type_flags(self):
        """Only one of Rent / Doctor / Vehicle may be selected (BRD: single obligation type)."""
        active = self.get_active_compliance_types()
        if len(active) > 1:
            frappe.throw(
                _("Only one of Is Rent & Lease, Is Doctor / Consultant, Is Vehicle or Is Insurance can be selected."),
                title=_("Compliance Type"),
            )

    def apply_type_defaults(self):
        """Server-side mirror of the form logic so API / imports stay consistent."""
        for flag in self.get_active_compliance_types():
            config = COMPLIANCE_TYPE_FLAGS[flag]
            self.category = config["category"]
            if not self.obligation_type or self.obligation_type in TYPE_MANAGED_OBLIGATION_TYPES:
                self.obligation_type = config["obligation_type"]

    def apply_company(self):
        target_company = (
            "Sahayog Multistate Credit Co-op Society Pvt Ltd."
            if self.is_rent
            else "Sahayog Super Multispecialty Hospital"
        )
        if frappe.db.exists("Company", target_company):
            self.company = target_company

    def validate_type_details(self):
        if self.is_doctor and not (self.doctor_name or "").strip():
            frappe.throw(
                _("Doctor name is required when Is Doctor / Consultant is selected."),
                title=_("Doctor Details"),
            )
        if self.is_doctor and not (self.get("agreement_status") or "").strip():
            frappe.throw(
                _("Agreement Status is required when Is Doctor / Consultant is selected."),
                title=_("Agreement Status"),
            )
        if self.is_vehicle and not (self.vehicle_registration_no or "").strip():
            frappe.throw(
                _("Registration No. is required when Is Vehicle is selected."),
                title=_("Vehicle Details"),
            )

    def calculate_period_duration(self):
        if self.start_date and self.end_date:
            s = getdate(self.start_date)
            e = getdate(self.end_date)
            if e >= s:
                days = (e - s).days + 1
                months = round(days / 30.4375)
                self.period_duration_months = int(months)
            else:
                self.period_duration_months = 0
        else:
            self.period_duration_months = 0

    def fill_department_head(self):
        """Department Head comes from the Compliance Department and is kept in Assignments."""
        if not self.department:
            return
        head = frappe.db.get_value("Compliance Department", self.department, "department_head")
        if not head:
            return
        self.department_head = head
        full_name = frappe.db.get_value("User", head, "full_name") or head
        for row in self.get("assignments") or []:
            if row.role == "Department Head":
                row.user = head
                row.name1 = full_name
                return
        self.append("assignments", {"role": "Department Head", "user": head, "name1": full_name})

    def get_assignment_user(self, role, occurrence=0):
        # Role is a Link to Role doctype (is_compliance roles). "Compliance User"
        # is used twice: first row = Responsible Person, second = Backup Owner.
        matches = [row.user for row in (self.get("assignments") or []) if row.role == role and row.user]
        return matches[occurrence] if occurrence < len(matches) else None

    def validate_assignments(self):
        # Most roles may appear once; Compliance User appears twice
        # (Responsible Person first, Backup Owner second).
        max_count = {"Compliance User": 2}
        role_counts = {}
        for idx, row in enumerate(self.get("assignments") or [], 1):
            if not row.role:
                frappe.throw(_("Row {0}: Role is required in Assignments.").format(idx), title=_("Assignments"))
            if not row.user:
                frappe.throw(_("Row {0}: User is required in Assignments.").format(idx), title=_("Assignments"))
            role_counts[row.role] = role_counts.get(row.role, 0) + 1
            if role_counts[row.role] > max_count.get(row.role, 1):
                frappe.throw(_("Role {0} is added more than once in Assignments.").format(frappe.bold(row.role)), title=_("Assignments"))

    def validate_duplicate(self):
        """Same Compliance Name is allowed for a different Department / Project / Company, not for the same combination."""
        filters = {"compliance_name": self.compliance_name, "name": ["!=", self.name or ""]}
        for f in ("department", "project", "company"):
            value = self.get(f)
            filters[f] = value if value else ["is", "not set"]
        dup = frappe.db.exists("Compliance", filters)
        if dup:
            frappe.throw(
                _("Compliance {0} already exists for this Department, Project and Company ({1}).").format(
                    frappe.bold(self.compliance_name), dup
                ),
                title=_("Duplicate Compliance"),
            )

    def validate_maker_checker(self):
        """Critical compliance: Reviewer must be a different person from the Responsible Person (BRD section 8)."""
        responsible = self.get_assignment_user("Compliance User")
        reviewer = self.get_assignment_user("Compliance Checker")
        if self.risk_tier == "Critical" and reviewer and reviewer == responsible:
            frappe.throw(
                _("For Risk Tier Critical the Reviewer must be a different person from the Responsible Person."),
                title=_("Maker-Checker"),
            )


RECURRENCE_MONTH_MAP = {
    "monthly": 1,
    "quarterly": 3,
    "half-yearly": 6,
    "yearly": 12,
    "annual": 12,
    "every 2 years": 24,
    "every 3 years": 36,
    "every 5 years": 60,
}


def _calc_due_date(start_d, recurrence):
    if not start_d or not recurrence:
        return None
    months = RECURRENCE_MONTH_MAP.get(recurrence.strip().lower())
    start_d = getdate(start_d)
    return add_months(start_d, months) if months else start_d


def create_initial_request_if_needed(doc):
    """Create the first Compliance Request immediately on master save if none exists yet."""
    if doc.get("is_rent") or not doc.start_date or not doc.is_active:
        return
    if frappe.db.exists("Compliance Request", {"compliance": doc.name}):
        return
    cycle1_start = getdate(doc.start_date)
    cycle1_due = _calc_due_date(cycle1_start, doc.recurrence)
    create_request(doc, cycle1_start, cycle1_due)


def auto_create_compliance_requests_for_doc(doc):
    """
    Creates compliance requests based on start_date, recurrence, and days_to_start_in_advance.
    Cycle 1: start_date to due_date = start_date + recurrence.
    Cycle N: starts at Previous Due Date, due at start + recurrence.
    Auto-created when today >= (start_date - days_to_start_in_advance).
    """
    if doc.get("is_rent") or not doc.start_date or not doc.is_active:
        return

    today = getdate(nowdate())
    adv_days = int(doc.days_to_start_in_advance or 0)

    # Check all existing requests sorted by due_date
    existing = frappe.get_all(
        "Compliance Request",
        filters={"compliance": doc.name},
        fields=["name", "initiation_date", "due_date"],
        order_by="due_date asc",
    )

    if not existing:
        # Cycle 1 check
        cycle1_start = getdate(doc.start_date)
        cycle1_due = _calc_due_date(cycle1_start, doc.recurrence)
        trigger_date = add_days(cycle1_start, -adv_days)

        if today >= trigger_date:
            create_request(doc, cycle1_start, cycle1_due)
    else:
        # Recurrent cycles
        if doc.recurrence and doc.recurrence != "One-time":
            last_req = existing[-1]
            last_due = getdate(last_req.due_date) if last_req.due_date else None
            if last_due:
                next_start = last_due
                next_due = _calc_due_date(next_start, doc.recurrence)
                trigger_date = add_days(next_start, -adv_days)

                # Check if already created for this next_due
                already_exists = any(
                    getdate(r.due_date) == next_due for r in existing if r.due_date
                )
                if not already_exists and today >= trigger_date:
                    create_request(doc, next_start, next_due, previous_record=last_req.name)


def create_request(compliance_doc, start_date, due_date, previous_record=None):
    def get_role_user(role, occurrence=0):
        if hasattr(compliance_doc, "get_assignment_user"):
            return compliance_doc.get_assignment_user(role, occurrence)
        matches = [row.get("user") for row in (compliance_doc.get("assignments") or []) if row.get("role") == role and row.get("user")]
        return matches[occurrence] if occurrence < len(matches) else None

    req = frappe.get_doc({
        "doctype": "Compliance Request",
        "compliance": compliance_doc.name,
        "category": compliance_doc.category,
        "project": compliance_doc.project,
        "department": compliance_doc.department,
        "company": compliance_doc.company,
        "risk_tier": compliance_doc.risk_tier,
        "responsible_person": get_role_user("Compliance User", 0),
        "backup_owner": get_role_user("Compliance User", 1),
        "reviewer": get_role_user("Compliance Checker"),
        "department_head": get_role_user("Department Head"),
        "unit_head": get_role_user("Compliance Facility Head"),
        "central_compliance_owner": get_role_user("Compliance Coordinator"),
        "due_date": due_date,
        "original_due_date": due_date,
        "validity_end": compliance_doc.end_date,
        "status": "Upcoming",
        "previous_record": previous_record,
    })
    if compliance_doc.get("is_doctor"):
        req.doctor_name = compliance_doc.doctor_name
        req.agreement_status = compliance_doc.agreement_status
        req.reg_validity = compliance_doc.reg_validity
        req.medical_council_reg_no = compliance_doc.medical_council_reg_no
        req.mci_state_council = compliance_doc.mci_state_council
        req.is_mci = compliance_doc.is_mci
        req.date_of_joining = compliance_doc.date_of_joining
        req.doctor_designation = compliance_doc.doctor_designation
        req.association_type = compliance_doc.association_type
        req.speciality_department = compliance_doc.speciality_department
        req.indemnity_status = compliance_doc.indemnity_status
        req.indemnity_amount = compliance_doc.indemnity_amount
        req.indemnity_start_date = compliance_doc.indemnity_start_date
        req.indemnity_end_date = compliance_doc.indemnity_end_date
    req.flags.ignore_permissions = True
    req.insert()
    return req


def check_and_create_all_compliance_requests():
    """Daily scheduler job: creates the next Request when today reaches (due-cycle start - days in advance)."""
    names = frappe.get_all("Compliance", filters={"is_active": 1, "is_rent": 0, "start_date": ["is", "set"]}, pluck="name")
    for name in names:
        try:
            auto_create_compliance_requests_for_doc(frappe.get_doc("Compliance", name))
            frappe.db.commit()
        except Exception:
            frappe.db.rollback()
            frappe.log_error(frappe.get_traceback(), "Auto-create Compliance Request failed: %s" % name)


@frappe.whitelist()
def get_requests_html(compliance_name=None):
    if not compliance_name or compliance_name in ["None", "undefined", "null"] or not frappe.db.exists("Compliance", compliance_name):
        return "<p class='text-muted' style='padding: 15px;'>Please save the Compliance first to view requests.</p>"

    doc = frappe.get_doc("Compliance", compliance_name)
    if doc.is_rent:
        return ""
    requests = frappe.get_all(
        "Compliance Request",
        filters={"compliance": compliance_name},
        fields=[
            "name",
            "initiation_date",
            "due_date",
            "responsible_person",
            "closed_on",
            "status",
        ],
        order_by="due_date asc, creation asc",
    )

    def get_badge(status):
        st = status or "Not Started"
        color_map = {
            "Not Started": "gray",
            "Draft": "gray",
            "Upcoming": "blue",
            "Action Required": "orange",
            "In Progress": "cyan",
            "Application Submitted": "yellow",
            "Awaiting Authority / Third Party": "yellow",
            "Blocked / At Risk": "purple",
            "Completion Submitted": "cyan",
            "Closed / Completed": "green",
            "Overdue": "red",
            "Exception Approved": "blue",
            "Superseded / Inactive": "gray",
        }
        color = color_map.get(st, "blue")
        return f"<span class='indicator-pill {color}'>{st}</span>"

    rows_html = []
    resp_user = doc.get_assignment_user("Compliance User") or "-"

    if requests:
        for r in requests:
            start_src = r.initiation_date or doc.start_date
            start_d = frappe.format(start_src, {"fieldtype": "Date"}) if start_src else "-"
            due_d = frappe.format(r.due_date, {"fieldtype": "Date"}) if r.due_date else "-"
            closed_d = frappe.format(r.closed_on, {"fieldtype": "Date"}) if r.closed_on else "-"
            user_val = r.responsible_person or resp_user
            req_link = f"<a href='/desk/compliance-request/{r.name}' style='font-weight: 600;'>{r.name}</a>"
            badge = get_badge(r.status)

            rows_html.append(f"<tr><td>{req_link}</td><td>{start_d}</td><td>{due_d}</td><td>{user_val}</td><td>{closed_d}</td><td>{badge}</td></tr>")
    else:
        c1_start = getdate(doc.start_date) if doc.start_date else None
        c1_due = _calc_due_date(c1_start, doc.recurrence) if c1_start else None
        c1_start_str = frappe.format(c1_start, {"fieldtype": "Date"}) if c1_start else "-"
        c1_due_str = frappe.format(c1_due, {"fieldtype": "Date"}) if c1_due else "-"
        not_gen = "<span class='text-muted'>Not Generated Yet</span>"
        rows_html.append(f"<tr><td>{not_gen}</td><td>{c1_start_str}</td><td>{c1_due_str}</td><td>{resp_user}</td><td>-</td><td>{get_badge('Not Started')}</td></tr>")

    table_body = "\n".join(rows_html)
    return (
        "<div style='padding: 10px 0; overflow-x: auto; width: 100%;'>"
        "<table class='table table-bordered table-hover' style='width: 100%; min-width: 650px; margin-bottom: 0;'>"
        "<thead style='background-color: var(--table-header-bg, #f4f5f7);'>"
        "<tr>"
        "<th style='width: 22%;'>Request ID</th>"
        "<th style='width: 16%;'>Start Date</th>"
        "<th style='width: 16%;'>Due Date</th>"
        "<th style='width: 20%;'>Assigned To</th>"
        "<th style='width: 13%;'>Closed Date</th>"
        "<th style='width: 13%;'>Status</th>"
        "</tr>"
        "</thead>"
        "<tbody>"
        + table_body +
        "</tbody>"
        "</table>"
        "</div>"
    )


@frappe.whitelist()
def get_pending_requests_summary(compliance_names=None):
    """Return pending request counts and details for given compliance masters."""
    if isinstance(compliance_names, str):
        try:
            compliance_names = json.loads(compliance_names)
        except Exception:
            compliance_names = [compliance_names]

    if not compliance_names:
        return {}

    open_statuses = [
        "Draft", "Upcoming", "Action Required", "In Progress", "Application Submitted",
        "Awaiting Authority / Third Party", "Blocked / At Risk", "Completion Submitted", "Overdue"
    ]

    records = frappe.get_all(
        "Compliance Request",
        filters={
            "compliance": ["in", compliance_names],
            "status": ["in", open_statuses]
        },
        fields=["name", "compliance", "status", "due_date", "responsible_person", "reviewer"],
        order_by="due_date asc"
    )

    summary = {c: [] for c in compliance_names}
    for r in records:
        if r.compliance in summary:
            summary[r.compliance].append({
                "name": r.name,
                "status": r.status,
                "due_date": frappe.format(r.due_date, {"fieldtype": "Date"}) if r.due_date else "-",
                "responsible_person": r.responsible_person or "-",
                "reviewer": r.reviewer or "-"
            })

    return summary


@frappe.whitelist()
def get_user_open_compliance_count(user):
    """Get count of active assignments and open requests for a user."""
    if not user:
        return {"master_count": 0, "request_count": 0}
    master_count = frappe.db.count("Compliance Assignment Item", {"user": user})
    open_statuses = ["Draft", "Upcoming", "Action Required", "In Progress", "Application Submitted", "Awaiting Authority / Third Party", "Blocked / At Risk", "Completion Submitted", "Exception Requested", "Overdue"]
    req_count = frappe.db.count("Compliance Request", {
        "status": ["in", open_statuses],
        "responsible_person": user
    })
    return {"master_count": master_count, "request_count": req_count}


@frappe.whitelist()
def bulk_reassign_user_obligations(from_user, to_user, reason=None):
    """Bulk transfer all Compliance master assignments and open Requests from an exiting/inactive user to a new active user."""
    if not from_user or not to_user:
        frappe.throw(_("Both From User and To User are required."))
    if from_user == to_user:
        frappe.throw(_("From User and To User cannot be the same."))
    if not frappe.db.get_value("User", to_user, "enabled"):
        frappe.throw(_("Destination user {0} is not active.").format(to_user))

    to_user_name = frappe.db.get_value("User", to_user, "full_name") or to_user
    reason = (reason or "Employee exit / inactivation reassignment").strip()

    # 1. Update Compliance Assignment Item
    assignment_rows = frappe.get_all(
        "Compliance Assignment Item",
        filters={"user": from_user},
        fields=["name", "parent", "role"]
    )
    for row in assignment_rows:
        frappe.db.set_value(
            "Compliance Assignment Item",
            row.name,
            {"user": to_user, "name1": to_user_name},
            update_modified=False
        )

    # Also update department_head in Compliance if from_user was department_head
    for comp in frappe.get_all("Compliance", filters={"department_head": from_user}, pluck="name"):
        frappe.db.set_value("Compliance", comp, "department_head", to_user, update_modified=False)

    # 2. Update open Compliance Requests
    open_statuses = [
        "Draft", "Upcoming", "Action Required", "In Progress",
        "Application Submitted", "Awaiting Authority / Third Party",
        "Blocked / At Risk", "Completion Submitted", "Exception Requested", "Overdue"
    ]
    
    # Update responsible_person
    requests_resp = frappe.get_all(
        "Compliance Request",
        filters={"responsible_person": from_user, "status": ["in", open_statuses]},
        pluck="name"
    )
    for r_name in requests_resp:
        doc = frappe.get_doc("Compliance Request", r_name)
        doc.responsible_person = to_user
        doc.flags.ignore_permissions = True
        doc.save()
        doc.add_comment("Comment", f"Auto-reassigned from {from_user} to {to_user} on user exit. Reason: {escape_html(reason)}")

    # Update backup_owner
    requests_backup = frappe.get_all(
        "Compliance Request",
        filters={"backup_owner": from_user, "status": ["in", open_statuses]},
        pluck="name"
    )
    for r_name in requests_backup:
        frappe.db.set_value("Compliance Request", r_name, "backup_owner", to_user, update_modified=False)

    # Update reviewer
    requests_rev = frappe.get_all(
        "Compliance Request",
        filters={"reviewer": from_user, "status": ["in", open_statuses]},
        pluck="name"
    )
    for r_name in requests_rev:
        frappe.db.set_value("Compliance Request", r_name, "reviewer", to_user, update_modified=False)

    return {
        "reassigned_assignments": len(assignment_rows),
        "reassigned_requests": len(requests_resp),
    }


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def cost_center_query(doctype, txt, searchfield, start, page_len, filters):
    CostCenter = DocType("Cost Center")
    query = (
        frappe.qb.from_(CostCenter)
        .select(
            CostCenter.name,
            Coalesce(CostCenter.cost_center_name, "").as_("cost_center_name"),
        )
        .where(CostCenter.is_group == 0)
    )

    if txt:
        query = query.where(
            CostCenter.cost_center_name.like(f"%{txt}%")
            | CostCenter.cost_center_number.like(f"%{txt}%")
            | CostCenter.name.like(f"%{txt}%")
        )

    query = (
        query.orderby(CostCenter.cost_center_number)
        .orderby(CostCenter.cost_center_name)
        .offset(start)
        .limit(page_len)
    )

    return query.run(as_list=True)


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def user_role_query(doctype, txt, searchfield, start, page_len, filters):
    """Enabled Users who have the given Role (Assignment Item.user filter).

    The assigned User in an Assignment row must hold that row's Role, e.g.
    Role = "Department Head" -> only users with the Department Head role,
    Role = "Compliance User" -> only users with the Compliance User role.
    """
    if isinstance(filters, str):
        try:
            filters = json.loads(filters)
        except Exception:
            filters = {}
    role = (filters or {}).get("role")
    if not role:
        return []

    User = DocType("User")
    HasRole = DocType("Has Role")
    query = (
        frappe.qb.from_(User)
        .join(HasRole)
        .on(
            (HasRole.parent == User.name)
            & (HasRole.parenttype == "User")
            & (HasRole.role == role)
        )
        .select(User.name, Coalesce(User.full_name, "").as_("full_name"))
        .where(User.enabled == 1)
    )

    if txt:
        query = query.where(
            User.name.like(f"%{txt}%")
            | User.full_name.like(f"%{txt}%")
            | User.email.like(f"%{txt}%")
        )

    query = query.orderby(User.full_name).offset(start).limit(page_len)
    return query.run(as_list=True)


@frappe.whitelist()
def get_rent_accounting_summary(compliance_name):
    """Return accounting setup checklist details for a Rent Compliance record."""
    if not compliance_name or not frappe.db.exists("Compliance", compliance_name):
        return {}

    doc = frappe.get_doc("Compliance", compliance_name)
    if not doc.is_rent:
        return {}

    landlord_details = []
    for row in (doc.get("landlords") or []):
        sup = row.supplier or row.landlord_name
        if not sup:
            continue
        payable_account = frappe.db.get_value(
            "Party Account",
            {"parenttype": "Supplier", "parent": sup},
            "account",
        ) or ""
        sup_info = frappe.db.get_value(
            "Supplier",
            sup,
            ["default_bank_account", "landlord_payment_mode", "sahayog_account_no", "bank_account_no"],
            as_dict=True,
        ) or {}
        bank_account = sup_info.get("default_bank_account") or ""
        ba_info = (
            frappe.db.get_value("Bank Account", bank_account, ["bank", "bank_account_no"], as_dict=True)
            if bank_account else {}
        ) or {}
        bank_name = ba_info.get("bank") or ""
        is_sahayog = (
            "sahayog" in bank_name.lower()
            if bank_name
            else sup_info.get("landlord_payment_mode") == "Sahayog Savings Account"
        )
        bank_type = "Sahayog Society" if is_sahayog else ("External Bank - NEFT" if (bank_account or sup_info.get("landlord_payment_mode")) else "")
        acc_no = ba_info.get("bank_account_no") or sup_info.get("sahayog_account_no") or sup_info.get("bank_account_no") or ""
        landlord_details.append({
            "supplier": sup,
            "share_ratio": row.share_ratio or 0,
            "payable_account": payable_account,
            "bank_account": bank_account,
            "bank_account_no": acc_no,
            "bank_type": bank_type,
        })

    return {
        "branch": doc.branch or "",
        "landlords": landlord_details,
    }


@frappe.whitelist()
def get_landlord_payment_history_html(compliance_name=None):
    """Return HTML table of submitted Payment Entries for landlords linked to a Rent Compliance."""
    if not compliance_name or compliance_name in ["None", "undefined", "null"] or not frappe.db.exists("Compliance", compliance_name):
        return "<p class='text-muted' style='padding: 10px 0;'>Please save the Compliance first to view payment history.</p>"

    doc = frappe.get_doc("Compliance", compliance_name)
    if not doc.is_rent:
        return ""

    suppliers = list({
        (row.supplier or row.landlord_name)
        for row in (doc.get("landlords") or [])
        if (row.supplier or row.landlord_name)
    })
    if not suppliers:
        return "<p class='text-muted' style='padding: 10px 0;'>No landlords linked to this Compliance.</p>"

    pe_filters = {
        "party_type": "Supplier",
        "party": ["in", suppliers],
        "docstatus": 1,
    }
    if frappe.db.has_column("Payment Entry", "compliance"):
        pe_filters["compliance"] = doc.name

    payments = frappe.get_list(
        "Payment Entry",
        filters=pe_filters,
        fields=[
            "name",
            "posting_date",
            "party",
            "party_name",
            "paid_amount",
            "mode_of_payment",
            "reference_no",
            "status",
        ],
        order_by="posting_date desc, creation desc",
    )

    if not payments:
        return "<p class='text-muted' style='padding: 10px 0;'>No completed payments found for the linked landlord(s).</p>"

    total_paid = sum(float(p.paid_amount or 0) for p in payments)
    total_paid_fmt = frappe.format(total_paid, {"fieldtype": "Currency"})

    rows_html = []
    for p in payments:
        pe_link = f"<a href='/desk/payment-entry/{escape_html(p.name)}' style='font-weight: 600;'>{escape_html(p.name)}</a>"
        post_date = frappe.format(p.posting_date, {"fieldtype": "Date"}) if p.posting_date else "-"
        landlord = escape_html(p.party_name or p.party or "-")
        mode = escape_html(p.mode_of_payment or "-")
        ref_no = escape_html(p.reference_no or "-")
        amount = frappe.format(p.paid_amount or 0, {"fieldtype": "Currency"})
        status_label = escape_html(p.status or "Submitted")
        badge = f"<span class='indicator-pill green'>{status_label}</span>"
        rows_html.append(
            f"<tr>"
            f"<td style='vertical-align: middle;'>{pe_link}</td>"
            f"<td style='vertical-align: middle; white-space: nowrap;'>{post_date}</td>"
            f"<td style='vertical-align: middle;'>{landlord}</td>"
            f"<td style='vertical-align: middle;'>{mode}</td>"
            f"<td style='vertical-align: middle;'>{ref_no}</td>"
            f"<td style='vertical-align: middle; text-align: right; font-weight: 600; white-space: nowrap;'>{amount}</td>"
            f"<td style='vertical-align: middle; text-align: center;'>{badge}</td>"
            f"</tr>"
        )

    table_body = "\n".join(rows_html)
    return (
        "<div style='padding: 4px 0;'>"
        "<div style='display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;'>"
        "<div style='font-size: 14px; font-weight: 700; color: var(--text-color, #1f272e);'>Landlord Payment History</div>"
        "<div style='display: flex; align-items: center; gap: 8px; flex-wrap: wrap;'>"
        f"<span class='indicator-pill blue no-indicator-dot' style='font-size: 12px; font-weight: 600; padding: 4px 10px;'>Completed Payments: {len(payments)}</span>"
        f"<span class='indicator-pill green no-indicator-dot' style='font-size: 12px; font-weight: 600; padding: 4px 10px;'>Total Paid: {total_paid_fmt}</span>"
        "</div>"
        "</div>"
        "<div style='overflow-x: auto; width: 100%;'>"
        "<table class='table table-bordered table-hover' style='width: 100%; min-width: 720px; margin-bottom: 0; background: var(--card-bg, #ffffff);'>"
        "<thead style='background-color: var(--table-header-bg, #f4f5f7);'>"
        "<tr>"
        "<th style='width: 18%;'>Payment Entry</th>"
        "<th style='width: 12%;'>Posting Date</th>"
        "<th style='width: 24%;'>Landlord</th>"
        "<th style='width: 14%;'>Mode of Payment</th>"
        "<th style='width: 12%;'>Reference No</th>"
        "<th style='width: 11%; text-align: right;'>Paid Amount</th>"
        "<th style='width: 9%; text-align: center;'>Status</th>"
        "</tr>"
        "</thead>"
        "<tbody>"
        + table_body +
        "</tbody>"
        "</table>"
        "</div>"
        "</div>"
    )
