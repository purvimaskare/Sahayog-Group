# Copyright (c) 2026, Talib Sheikh and contributors
# For license information, please see license.txt

from calendar import month_name

import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import add_months, flt, getdate, now_datetime, nowdate

INCREMENT_FREQ_MAP = {
	"Every 11 Months": 11,
	"Annual": 12,
	"Every 2 Years": 24,
	"Every 3 Years": 36,
	"Every 5 Years": 60,
}


class RentPaymentSchedule(Document):
	def validate(self):
		self.calculate_totals()
		self.validate_duplicate()
		self.update_invoice_status()

	def calculate_totals(self):
		total_gross = 0.0
		total_tds = 0.0
		total_gst = 0.0
		total_net = 0.0

		for row in self.landlord_schedules:
			row.gross_rent = flt(row.gross_rent)

			# TDS calculation (Section 7 BRD: lock 10% rate if applicable, or custom rate)
			if row.tds_applicable:
				rate = flt(row.tds_rate) or 10.0
				row.tds_rate = rate
				row.tds_amount = round(row.gross_rent * (rate / 100.0), 2)
			else:
				row.tds_amount = 0.0

			# GST calculation
			if row.gst_applicable and row.landlord_gstin:
				# Standard commercial rent GST is 18% unless invoice specified
				if flt(row.invoice_amount) and flt(row.gross_rent):
					row.gst_amount = max(0.0, flt(row.invoice_amount) - flt(row.gross_rent))
				else:
					row.gst_amount = round(row.gross_rent * 0.18, 2)
			else:
				row.gst_amount = 0.0

			row.net_payable = round(row.gross_rent + row.gst_amount - row.tds_amount, 2)

			total_gross += row.gross_rent
			total_tds += row.tds_amount
			total_gst += row.gst_amount
			total_net += row.net_payable

		self.total_gross_rent = round(total_gross, 2)
		self.total_tds = round(total_tds, 2)
		self.total_gst = round(total_gst, 2)
		self.total_net_payable = round(total_net, 2)

	def validate_duplicate(self):
		filters = {
			"compliance": self.compliance,
			"rent_month": self.rent_month,
			"rent_year": self.rent_year,
		}
		if self.name:
			filters["name"] = ["!=", self.name]

		exists = frappe.db.exists("Rent Payment Schedule", filters)
		if exists:
			frappe.throw(
				_("Rent schedule for {0} {1} already exists ({2}).").format(
					self.rent_month, self.rent_year, exists
				)
			)

	def update_invoice_status(self):
		all_uploaded = True
		has_rejected = False

		for row in self.landlord_schedules:
			requires_invoice = row.payment_mode == "External Bank - NEFT" or bool(row.gst_applicable)
			row.gst_invoice_received = 1 if (row.gst_applicable and row.invoice_file) else 0

			if not requires_invoice:
				continue

			if row.invoice_status == "Rejected":
				has_rejected = True
				all_uploaded = False
			elif not row.invoice_file:
				row.invoice_status = "Pending"
				all_uploaded = False
			elif row.invoice_status in (None, "", "Pending"):
				row.invoice_status = "Uploaded"

		if self.status in ("Approved", "Paid"):
			return

		if has_rejected:
			self.status = "Rejected"
		elif all_uploaded:
			self.status = "Invoices Uploaded"
		else:
			self.status = "Pending Invoices"


def _build_landlord_schedule_rows(comp):
	"""Build Rent Schedule Item dicts from a Rent Compliance document."""
	monthly_rent = flt(comp.monthly_rent)
	rows = []
	for l in comp.landlords:
		ratio = flt(l.share_ratio) or 100.0
		rows.append(
			{
				"landlord_name": l.landlord_name,
				"landlord_pan": l.landlord_pan,
				"share_ratio": ratio,
				"payment_mode": l.payment_mode,
				"sahayog_account_no": l.sahayog_account_no,
				"bank_name": l.bank_name,
				"bank_account_no": l.bank_account_no,
				"ifsc_code": l.ifsc_code,
				"gross_rent": round(monthly_rent * (ratio / 100.0), 2),
				"tds_applicable": l.tds_applicable,
				"tds_rate": l.tds_rate or 10.0,
				"gst_applicable": l.gst_applicable,
				"landlord_gstin": l.landlord_gstin,
			}
		)
	return rows


@frappe.whitelist()
def get_compliance_landlord_defaults(compliance_name):
	"""Return branch details and landlord schedule rows for a Rent Compliance."""
	if not compliance_name:
		return {}
	comp = frappe.get_doc("Compliance", compliance_name)
	if not comp.is_rent:
		frappe.throw(_("{0} is not marked as Rent & Lease.").format(compliance_name))
	return {
		"sol_id": comp.sol_id or "",
		"branch_name": comp.branch_name or "",
		"landlord_schedules": _build_landlord_schedule_rows(comp),
	}


@frappe.whitelist()
def generate_monthly_rent_schedule_for_compliance(compliance_name, month=None, year=None):
	"""Generate a single month's Rent Payment Schedule from Compliance master and Landlord Item."""
	today = getdate()
	month = month or month_name[today.month]
	year = int(year or today.year)

	comp = frappe.get_doc("Compliance", compliance_name)
	if not comp.is_rent:
		frappe.throw(_("{0} is not marked as Rent & Lease.").format(compliance_name))

	# Check if already exists
	existing = frappe.db.exists(
		"Rent Payment Schedule",
		{
			"compliance": compliance_name,
			"rent_month": month,
			"rent_year": year,
		},
	)
	if existing:
		return frappe.get_doc("Rent Payment Schedule", existing)

	schedule = frappe.get_doc(
		{
			"doctype": "Rent Payment Schedule",
			"compliance": comp.name,
			"sol_id": comp.sol_id,
			"branch_name": comp.branch_name,
			"rent_month": month,
			"rent_year": year,
			"due_date": today,
			"landlord_schedules": _build_landlord_schedule_rows(comp),
		}
	)

	schedule.flags.ignore_permissions = True
	schedule.insert()
	return schedule


def generate_all_monthly_rent_schedules():
	"""Scheduled Cron: Auto-generate current month's rent schedule for all active rent properties."""
	today = getdate()
	cur_month = month_name[today.month]
	cur_year = today.year

	rent_compliances = frappe.get_all(
		"Compliance",
		filters={"is_rent": 1, "is_active": 1},
		pluck="name",
	)
	count = 0
	for c_name in rent_compliances:
		try:
			generate_monthly_rent_schedule_for_compliance(c_name, cur_month, cur_year)
			count += 1
		except Exception as e:
			frappe.logger("rent_schedule").error(f"Failed to generate rent schedule for {c_name}: {e}")
	return count


def apply_auto_rent_increments():
	"""Scheduled Cron (BRD Sec 9):
	Revised monthly rent = Existing monthly rent * (1 + Increment percentage / 100)
	Triggers when next_increment_date <= today.
	"""
	today = getdate(nowdate())

	compliances = frappe.get_all(
		"Compliance",
		filters={
			"is_rent": 1,
			"is_active": 1,
			"next_increment_date": ["<=", today],
			"increment_percentage": [">", 0],
		},
		fields=[
			"name",
			"compliance_name",
			"monthly_rent",
			"increment_percentage",
			"increment_frequency",
			"next_increment_date",
		],
	)

	for c in compliances:
		doc = frappe.get_doc("Compliance", c.name)
		old_rent = flt(doc.monthly_rent)
		inc_pct = flt(doc.increment_percentage)

		# Revised rent formula as per BRD
		new_rent = round(old_rent * (1.0 + (inc_pct / 100.0)), 2)
		doc.monthly_rent = new_rent

		# Compute next increment date
		months_to_add = INCREMENT_FREQ_MAP.get(doc.increment_frequency, 12)
		doc.next_increment_date = add_months(getdate(doc.next_increment_date), months_to_add)

		doc.flags.ignore_permissions = True
		doc.save()

		doc.add_comment(
			"Comment",
			f"Automatic Rent Escalation Applied: Monthly Rent revised from ₹{old_rent} to ₹{new_rent} (+{inc_pct}%). Next Increment Date: {doc.next_increment_date}",
		)
		frappe.logger("rent_increment").info(f"Escalation applied for {doc.name}: {old_rent} -> {new_rent}")


ADMIN_PORTAL_ROLES = {"System Manager", "Compliance Master", "Compliance Executive", "Compliance User"}
REVIEWER_ROLES = {"System Manager", "Compliance Master", "Compliance Checker"}


def _ensure_role(allowed_roles):
	if not (set(frappe.get_roles()) & allowed_roles):
		frappe.throw(_("You are not authorized to perform this action."), frappe.PermissionError)


@frappe.whitelist()
def get_admin_invoice_queue(status_filter=None, month=None, year=None):
	"""Return Rent Schedule Item rows requiring invoices for the Admin Invoice Portal."""
	_ensure_role(ADMIN_PORTAL_ROLES | REVIEWER_ROLES)

	conditions = ["(rsi.payment_mode = 'External Bank - NEFT' OR rsi.gst_applicable = 1)"]
	values = {}

	if status_filter and status_filter != "All":
		conditions.append("rsi.invoice_status = %(status_filter)s")
		values["status_filter"] = status_filter
	if month:
		conditions.append("rps.rent_month = %(month)s")
		values["month"] = month
	if year:
		conditions.append("rps.rent_year = %(year)s")
		values["year"] = int(year)

	where_clause = " AND ".join(conditions)
	return frappe.db.sql(
		f"""
		SELECT
			rps.name AS schedule_name,
			rps.compliance,
			rps.sol_id,
			rps.branch_name,
			rps.zone,
			rps.rent_month,
			rps.rent_year,
			rps.status AS schedule_status,
			rps.rejection_reason AS schedule_rejection_reason,
			rsi.name AS item_name,
			rsi.landlord_name,
			rsi.payment_mode,
			rsi.gst_applicable,
			rsi.gst_invoice_received,
			rsi.gross_rent,
			rsi.gst_amount,
			rsi.tds_amount,
			rsi.net_payable,
			rsi.invoice_number,
			rsi.invoice_date,
			rsi.invoice_amount,
			rsi.invoice_file,
			rsi.invoice_status,
			rsi.return_remarks,
			rsi.resubmitted_on
		FROM `tabRent Schedule Item` rsi
		INNER JOIN `tabRent Payment Schedule` rps ON rps.name = rsi.parent
		WHERE {where_clause}
		ORDER BY
			FIELD(rsi.invoice_status, 'Rejected', 'Pending', 'Uploaded', 'Verified'),
			rps.rent_year DESC,
			rps.modified DESC
		""",
		values,
		as_dict=True,
	)


@frappe.whitelist()
def upload_or_resubmit_invoice(
	schedule_name,
	item_name,
	invoice_number,
	invoice_date,
	invoice_amount,
	invoice_file,
):
	"""Allow Admin to upload a pending invoice or resubmit a rejected invoice."""
	_ensure_role(ADMIN_PORTAL_ROLES)
	if not invoice_file:
		frappe.throw(_("Invoice Attachment is required."))

	doc = frappe.get_doc("Rent Payment Schedule", schedule_name)
	if doc.status in ("Approved", "Paid"):
		frappe.throw(_("Cannot modify invoices on an {0} schedule.").format(doc.status))

	target = next((r for r in doc.landlord_schedules if r.name == item_name), None)
	if not target:
		frappe.throw(_("Landlord schedule row {0} not found.").format(item_name))

	was_rejected = target.invoice_status == "Rejected"
	target.invoice_number = invoice_number
	target.invoice_date = invoice_date
	target.invoice_amount = flt(invoice_amount)
	target.invoice_file = invoice_file
	target.invoice_status = "Uploaded"
	target.gst_invoice_received = 1 if target.gst_applicable else 0
	if was_rejected:
		target.resubmitted_on = now_datetime()

	doc.flags.ignore_permissions = True
	doc.save()

	action_label = "resubmitted" if was_rejected else "uploaded"
	doc.add_comment(
		"Comment",
		_("Invoice {0} {1} by {2} for {3}.").format(
			invoice_number or "", action_label, frappe.session.user, target.landlord_name
		),
	)
	return {"status": doc.status, "invoice_status": target.invoice_status}


@frappe.whitelist()
def review_schedule_invoice(schedule_name, item_name, action, remarks=None):
	"""Verify or Reject an individual Rent Schedule Item invoice with return remarks."""
	_ensure_role(REVIEWER_ROLES)
	if action not in ("Verify", "Reject"):
		frappe.throw(_("Invalid action: {0}").format(action))
	if action == "Reject" and not (remarks or "").strip():
		frappe.throw(_("Return remarks are mandatory when rejecting an invoice."))

	doc = frappe.get_doc("Rent Payment Schedule", schedule_name)
	if doc.status in ("Approved", "Paid"):
		frappe.throw(_("Cannot review invoices on an {0} schedule.").format(doc.status))

	target = next((r for r in doc.landlord_schedules if r.name == item_name), None)
	if not target:
		frappe.throw(_("Landlord schedule row {0} not found.").format(item_name))

	if action == "Verify":
		if not target.invoice_file:
			frappe.throw(_("Cannot verify without an uploaded invoice attachment."))
		target.invoice_status = "Verified"
		target.return_remarks = ""
	else:
		target.invoice_status = "Rejected"
		target.return_remarks = remarks.strip()
		doc.rejection_reason = remarks.strip()

	doc.flags.ignore_permissions = True
	doc.save()
	doc.add_comment(
		"Comment",
		_("Invoice for {0} marked as {1} by {2}.{3}").format(
			target.landlord_name,
			target.invoice_status,
			frappe.session.user,
			f" Remarks: {remarks.strip()}" if action == "Reject" else "",
		),
	)
	return {"status": doc.status, "invoice_status": target.invoice_status}


@frappe.whitelist()
def make_payment_entries(schedule_name, submit=0):
	"""Create Payment Entry drafts (or submit) for each landlord row in an approved rent schedule."""
	_ensure_role(REVIEWER_ROLES | ADMIN_PORTAL_ROLES)
	doc = frappe.get_doc("Rent Payment Schedule", schedule_name)
	if doc.status not in ("Approved", "Paid", "Invoices Uploaded"):
		frappe.throw(_("Payment Entries can be created only for Approved/Invoices Uploaded schedules."))

	company = doc.company or frappe.db.get_value("Compliance", doc.compliance, "company")
	paid_from = (
		frappe.db.get_value("Company", company, "default_cash_account")
		or frappe.db.get_value("Account", {"account_name": "Cash", "company": company, "is_group": 0}, "name")
	)
	paid_to = (
		frappe.db.get_value("Account", {"account_name": "Landlord Payable", "company": company, "is_group": 0}, "name")
		or frappe.db.get_value("Company", company, "default_payable_account")
	)
	if not paid_from or not paid_to:
		frappe.throw(_("Default cash/payable account not found for company {0}.").format(company))

	cost_center = frappe.db.get_value("Compliance", doc.compliance, "branch")
	created = []
	skipped = []
	for row in doc.landlord_schedules:
		amount = flt(row.net_payable)
		if amount <= 0:
			continue
		reference_no = f"{doc.name}:{row.name}"
		existing = frappe.db.exists(
			"Payment Entry",
			{"compliance": doc.compliance, "party_type": "Supplier", "party": row.landlord_name, "reference_no": reference_no, "docstatus": ["!=", 2]},
		)
		if existing:
			skipped.append(existing)
			continue

		pe = frappe.get_doc(
			{
				"doctype": "Payment Entry",
				"payment_type": "Pay",
				"party_type": "Supplier",
				"party": row.landlord_name,
				"company": company,
				"posting_date": nowdate(),
				"paid_from": paid_from,
				"paid_to": paid_to,
				"paid_amount": amount,
				"received_amount": amount,
				"reference_no": reference_no,
				"reference_date": nowdate(),
				"mode_of_payment": "Cash" if row.payment_mode == "Sahayog Savings Account" else "Bank",
				"compliance": doc.compliance,
				"cost_center": cost_center,
				"remarks": f"Rent {doc.rent_month} {doc.rent_year} | {doc.name} | {row.landlord_name} | Gross {row.gross_rent} TDS {row.tds_amount} GST {row.gst_amount} Net {row.net_payable}",
			}
		)
		pe.setup_party_account_field()
		pe.set_missing_values()
		pe.set_missing_ref_details()
		pe.insert(ignore_permissions=True)
		if int(submit or 0):
			pe.submit()
		created.append(pe.name)

	if not created and not skipped:
		frappe.throw(_("No payable landlord rows found."))

	return {"created": created, "skipped": skipped}


@frappe.whitelist()
def get_neft_export_rows(schedule_name):
	"""Return NEFT/export rows for landlord schedule (External Bank - NEFT)."""
	_ensure_role(REVIEWER_ROLES | ADMIN_PORTAL_ROLES)
	doc = frappe.get_doc("Rent Payment Schedule", schedule_name)
	rows = []
	for row in doc.landlord_schedules:
		if row.payment_mode != "External Bank - NEFT":
			continue
		rows.append(
			{
				"schedule": doc.name,
				"compliance": doc.compliance,
				"month": doc.rent_month,
				"year": doc.rent_year,
				"sol_id": doc.sol_id,
				"branch_name": doc.branch_name,
				"landlord_name": row.landlord_name,
				"landlord_pan": row.landlord_pan,
				"bank_name": row.bank_name,
				"bank_account_no": row.bank_account_no,
				"ifsc_code": row.ifsc_code,
				"gross_rent": row.gross_rent,
				"tds_amount": row.tds_amount,
				"gst_amount": row.gst_amount,
				"net_payable": row.net_payable,
				"invoice_number": row.invoice_number,
				"invoice_status": row.invoice_status,
			}
		)
	return rows
