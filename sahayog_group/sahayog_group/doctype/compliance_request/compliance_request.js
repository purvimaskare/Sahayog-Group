// Copyright (c) 2026, Talib Sheikh and contributors
// For license information, please see license.txt

frappe.ui.form.on("Compliance Request", {
	onload(frm) {
		if (frm.is_new() && frm.doc.compliance) {
			set_compliance_defaults(frm);
		}
	},

	compliance: set_compliance_defaults,

	refresh(frm) {
		if (frm.is_new()) return;

		const user = frappe.session.user;
		const d = frm.doc;
		const s = d.status;
		const is_owner = [d.responsible_person, d.backup_owner].includes(user);
		const is_reviewer = d.reviewer === user;
		const is_manager = [d.reviewer, d.department_head].includes(user);
		const path = "sahayog_group.sahayog_group.doctype.compliance_request.compliance_request.";

		// History buttons
		frm.add_custom_button(__("Audit Trail"), () => frappe.set_route("List", "Compliance Audit Log", { compliance_request: d.name }), __("History"));
		frm.add_custom_button(__("Evidence Versions"), () => frappe.set_route("List", "Evidence File Version", { compliance_request: d.name }), __("History"));

		// Audit controls: log evidence access
		const audit_api = "sahayog_group.sahayog_group.audit_controls.log_evidence_access";
		const log = (file, action) => frappe.call({ method: audit_api, args: { name: d.name, file_url: file || "", action: action } });
		if ((d.evidence_items || []).some((r) => r.file) && frm.__evidence_logged !== d.name) {
			frm.__evidence_logged = d.name;
			log(null, "Record Opened");
		}
		$(frm.wrapper).off("click.evlog").on("click.evlog", "a[href*='/files/']", function () {
			log($(this).attr("href"), "File Opened");
		});

		// Check unacknowledged alerts
		frappe.call({
			method: path + "get_pending_alert_count",
			args: { name: frm.doc.name },
			callback(r) {
				if (!r.message) return;
				frm.add_custom_button(__("Acknowledge Alert"), () => {
					frappe.call({
						method: path + "acknowledge_alerts",
						args: { name: frm.doc.name },
						freeze: true,
						callback: () => frm.reload_doc(),
					});
				});
			},
		});

		const call = (method, args) => {
			frappe.call({
				method: path + method,
				args: Object.assign({ name: frm.doc.name }, args),
				freeze: true,
				callback: () => frm.reload_doc(),
			});
		};

		const guard = () => {
			if (frm.is_dirty()) {
				frappe.msgprint(__("Please save the record first."));
				return false;
			}
			return true;
		};

		const add = (label, handler, primary) => {
			frm.add_custom_button(__(label), () => { if (guard()) handler(); });
			if (primary && frm.change_custom_button_type) {
				frm.change_custom_button_type(__(label), null, "primary");
			}
		};

		const simple = (label, primary) => add(label, () => call("run_action", { action: label }), primary);
		const asking = (label, fields, primary) => add(label, () => {
			frappe.prompt(fields, (v) => call("run_action", Object.assign({ action: label }, v)), __(label), __(label));
		}, primary);

		const working = ["In Progress", "Application Submitted", "Awaiting Authority / Third Party"];

		if (is_owner) {
			if (["Draft", "Upcoming", "Action Required"].includes(s)) simple("Start Work", true);
			if (s === "In Progress") simple("Submit Application");
			if (s === "Application Submitted") simple("Mark Awaiting Authority");
			if (working.includes(s) || ["Blocked / At Risk", "Overdue", "Upcoming", "Action Required", "Exception Approved"].includes(s)) {
				asking("Request Exception", [
					{ fieldname: "reason", fieldtype: "Small Text", label: __("Exception Justification / Reason"), reqd: 1 },
					{ fieldname: "revised_date", fieldtype: "Date", label: __("Revised Extension Date"), reqd: 1 },
					{ fieldname: "exception_attachment", fieldtype: "Attach", label: __("Authority Communication / Proof") },
				]);
			}
			if (working.includes(s)) {
				simple("Request Closure", s !== "Application Submitted" && s !== "In Progress" ? true : false);
				asking("Mark Blocked", [
					{ fieldname: "blocker", fieldtype: "Small Text", label: __("Blocker"), reqd: 1 },
					{ fieldname: "next_action", fieldtype: "Small Text", label: __("Next Action (mitigation plan)"), reqd: 1 },
				]);
			}
			if (["Blocked / At Risk", "Exception Approved", "Overdue"].includes(s)) simple("Resume Work", true);
			if (s === "Exception Approved") simple("Request Closure");
		}

		if (is_reviewer && s === "Completion Submitted") {
			add("Approve", () => frappe.confirm(__("Are you sure you want to approve this record?"), () => call("run_action", { action: "Approve" })), true);
			asking("Reject", [{ fieldname: "reason", fieldtype: "Small Text", label: __("Rejection Reason"), reqd: 1 }]);
		}

		const is_admin = frappe.user_roles.includes("Compliance Master") || frappe.user_roles.includes("System Manager");
		if ((is_manager || is_admin || d.unit_head === user) && s === "Exception Requested") {
			add("Approve Exception", () => frappe.confirm(__("Are you sure you want to approve this exception and extend the deadline?"), () => call("run_action", { action: "Approve Exception" })), true);
			asking("Reject Exception", [{ fieldname: "reason", fieldtype: "Small Text", label: __("Rejection Reason"), reqd: 1 }]);
		}

		if (is_manager && s === "Closed / Completed") {
			asking("Reopen", [{ fieldname: "reason", fieldtype: "Small Text", label: __("Reason for Reopening"), reqd: 1 }]);
		}

		if (d.department_head === user && !["Closed / Completed", "Superseded / Inactive"].includes(s)) {
			add("Reassign", () => {
				frappe.prompt([
					{ fieldname: "new_responsible", fieldtype: "Link", options: "User", label: __("New Responsible Person"), reqd: 1 },
					{ fieldname: "new_backup", fieldtype: "Link", options: "User", label: __("New Backup Owner") },
					{ fieldname: "reason", fieldtype: "Small Text", label: __("Reason"), reqd: 1 },
				], (v) => call("reassign", v), __("Reassign"), __("Reassign"));
			});
		}
	},
});

// Auto-populate Compliance metadata, assignments, evidence items, and default Due Date on selecting Compliance
function set_compliance_defaults(frm) {
	if (!frm.is_new() || !frm.doc.compliance) return;
	if (frm._defaults_loading_for === frm.doc.compliance) return;
	frm._defaults_loading_for = frm.doc.compliance;
	frappe.call({
		method: "sahayog_group.sahayog_group.doctype.compliance_request.compliance_request.get_compliance_defaults",
		args: { compliance: frm.doc.compliance },
		callback(r) {
			frm._defaults_loading_for = null;
			const data = r.message || {};
			const fields = [
				"category", "department", "company", "project", "risk_tier",
				"responsible_person", "backup_owner", "reviewer",
				"department_head", "unit_head", "central_compliance_owner",
				"validity_end",
			];
			fields.forEach((f) => {
				frm.set_value(f, data[f] || "");
			});
			if (data.due_date && (!frm.doc.due_date || frm.doc.due_date === frm._auto_due_date)) {
				frm._auto_due_date = data.due_date;
				frm.set_value("due_date", data.due_date);
			}
			frm.clear_table("evidence_items");
			(data.evidence_items || []).forEach((item) => {
				const row = frm.add_child("evidence_items");
				row.evidence_type = item.evidence_type;
				row.is_mandatory = item.is_mandatory;
				row.is_payment_proof = item.is_payment_proof;
			});
			frm.refresh_field("evidence_items");
		},
	});
}
