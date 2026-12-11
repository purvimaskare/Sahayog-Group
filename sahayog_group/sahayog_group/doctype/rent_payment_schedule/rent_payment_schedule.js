// Copyright (c) 2026, Talib Sheikh and contributors
// For license information, please see license.txt

frappe.ui.form.on("Rent Payment Schedule", {
	setup(frm) {
		frm.set_query("compliance", () => ({
			filters: { is_rent: 1 },
		}));
		frm.set_query("landlord_name", "landlord_schedules", () => ({
			filters: { supplier_group: "Landlord" },
		}));
	},
	compliance(frm) {
		if (!frm.doc.compliance) {
			frm.clear_table("landlord_schedules");
			frm.refresh_field("landlord_schedules");
			return;
		}
		frappe.call({
			method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.get_compliance_landlord_defaults",
			args: { compliance_name: frm.doc.compliance },
			callback: (r) => {
				const data = r.message || {};
				frm.set_value("sol_id", data.sol_id || "");
				frm.set_value("branch_name", data.branch_name || "");
				frm.clear_table("landlord_schedules");
				(data.landlord_schedules || []).forEach((row) => {
					frm.add_child("landlord_schedules", row);
				});
				frm.refresh_field("landlord_schedules");
			},
		});
	},
	refresh(frm) {
		if (frm.is_new()) return;

		frm.add_custom_button(__("Admin Invoice Portal"), () => {
			frappe.set_route("rent-invoice-portal");
		});
		setup_approval_actions(frm);
		setup_invoice_review_actions(frm);
		setup_payment_actions(frm);
	},
});

function setup_invoice_review_actions(frm) {
	if (["Approved", "Paid"].includes(frm.doc.status)) return;

	const is_reviewer =
		frappe.user_roles.includes("Compliance Master") ||
		frappe.user_roles.includes("Compliance Checker") ||
		frappe.user_roles.includes("System Manager");

	const reviewable = (frm.doc.landlord_schedules || []).filter(
		(r) => (r.payment_mode === "External Bank - NEFT" || r.gst_applicable) && r.invoice_file
	);
	if (is_reviewer && reviewable.length) {
		frm.add_custom_button(__("Verify / Reject Invoice"), () => {
			const opts = reviewable.map((r) => `${r.name} | ${r.landlord_name} (${r.invoice_status || "Pending"})`);
			frappe.prompt(
				[
					{ fieldname: "row_choice", fieldtype: "Select", label: __("Landlord Invoice"), options: opts, reqd: 1 },
					{ fieldname: "action", fieldtype: "Select", label: __("Action"), options: ["Verify", "Reject"], reqd: 1 },
					{
						fieldname: "remarks",
						fieldtype: "Small Text",
						label: __("Return Remarks"),
						depends_on: "eval:doc.action=='Reject'",
						mandatory_depends_on: "eval:doc.action=='Reject'",
					},
				],
				(v) => {
					const item_name = v.row_choice.split(" | ")[0];
					frappe.call({
						method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.review_schedule_invoice",
						args: {
							schedule_name: frm.doc.name,
							item_name,
							action: v.action,
							remarks: v.remarks || "",
						},
						callback: () => frm.reload_doc(),
					});
				},
				__("Review Landlord Invoice"),
				__("Submit")
			);
		}, __("Actions"));
	}
}

function setup_approval_actions(frm) {
	const user = frappe.session.user;
	const is_admin = frappe.user_roles.includes("Compliance Master") || frappe.user_roles.includes("System Manager");

	// Button for Admin to trigger invoice verification and approval/rejection as per BRD
	if (frm.doc.status === "Invoices Uploaded" && is_admin) {
		frm.add_custom_button(__("Approve Schedule"), () => {
			frappe.confirm(__("Are you sure you want to approve this Rent Payment Schedule?"), () => {
				frm.set_value("status", "Approved");
				frm.set_value("approved_by", user);
				frm.set_value("approved_on", frappe.datetime.now_datetime());
				frm.save();
			});
		}, __("Actions"));

		frm.add_custom_button(__("Reject Schedule"), () => {
			frappe.prompt(
				[
					{
						fieldname: "reason",
						fieldtype: "Small Text",
						label: __("Rejection Reason"),
						reqd: 1,
					},
				],
				(v) => {
					frm.set_value("status", "Rejected");
					frm.set_value("rejection_reason", v.reason);
					frm.save();
				},
				__("Reject Rent Schedule"),
				__("Reject")
			);
		}, __("Actions"));
	}
}

function setup_payment_actions(frm) {
	const is_admin =
		frappe.user_roles.includes("Compliance Master") ||
		frappe.user_roles.includes("System Manager") ||
		frappe.user_roles.includes("Compliance Executive");

	if (!is_admin || !["Approved", "Invoices Uploaded", "Paid"].includes(frm.doc.status)) return;

	frm.add_custom_button(__("Create Payment Entries"), () => {
		frappe.confirm(__("Create Payment Entry for each landlord row (net payable)? Existing entries will be skipped."), () => {
			frappe.call({
				method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.make_payment_entries",
				args: { schedule_name: frm.doc.name, submit: 0 },
				freeze: true,
				callback: (r) => {
					const msg = r.message || {};
					frappe.msgprint({
						title: __("Payment Entries"),
						message: __("Created: {0}<br>Skipped (already exists): {1}", [
							(msg.created || []).join(", ") || "-",
							(msg.skipped || []).join(", ") || "-",
						]),
						indicator: "green",
					});
				},
			});
		});
	}, __("Actions"));

	frm.add_custom_button(__("Export NEFT Rows"), () => {
		frappe.call({
			method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.get_neft_export_rows",
			args: { schedule_name: frm.doc.name },
			freeze: true,
			callback: (r) => {
				const rows = r.message || [];
				if (!rows.length) {
					frappe.msgprint(__("No NEFT landlord rows found."));
					return;
				}
				const headers = Object.keys(rows[0]);
				const csv = [headers.join(",")].concat(
					rows.map((row) => headers.map((h) => `"${String(row[h] ?? "").replace(/"/g, '""')}"`).join(","))
				).join("\n");
				const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
				const link = document.createElement("a");
				link.href = URL.createObjectURL(blob);
				link.download = `${frm.doc.name}-neft.csv`;
				link.click();
				URL.revokeObjectURL(link.href);
			},
		});
	}, __("Actions"));
}
