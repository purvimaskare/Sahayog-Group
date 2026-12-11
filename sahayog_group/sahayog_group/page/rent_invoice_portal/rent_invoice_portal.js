frappe.pages["rent-invoice-portal"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Admin Rent Invoice Portal"),
		single_column: true,
	});

	const months = [
		"",
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December",
	];

	const status_field = page.add_field({
		label: __("Invoice Status"),
		fieldtype: "Select",
		fieldname: "status_filter",
		options: ["All", "Rejected", "Pending", "Uploaded", "Verified"],
		default: "All",
		change: () => load_queue(),
	});

	const month_field = page.add_field({
		label: __("Rent Month"),
		fieldtype: "Select",
		fieldname: "month",
		options: months,
		change: () => load_queue(),
	});

	const year_field = page.add_field({
		label: __("Rent Year"),
		fieldtype: "Int",
		fieldname: "year",
		default: new Date().getFullYear(),
		change: () => load_queue(),
	});

	page.set_primary_action(__("Refresh"), () => load_queue(), "refresh");

	const $container = $('<div class="rent-invoice-portal-body p-3"></div>').appendTo(page.body);
	let current_rows = [];

	const is_reviewer = () =>
		frappe.user_roles.includes("System Manager") ||
		frappe.user_roles.includes("Compliance Master") ||
		frappe.user_roles.includes("Compliance Checker");

	const status_badge = (st) => {
		const colors = {
			Pending: "orange",
			Uploaded: "blue",
			Verified: "green",
			Rejected: "red",
		};
		const c = colors[st] || "gray";
		return `<span class="indicator-pill ${c}">${frappe.utils.escape_html(st || "Pending")}</span>`;
	};

	function load_queue() {
		$container.html(`<div class="text-muted p-4">${__("Loading invoice queue...")}</div>`);
		frappe.call({
			method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.get_admin_invoice_queue",
			args: {
				status_filter: status_field.get_value() || "All",
				month: month_field.get_value() || "",
				year: year_field.get_value() || "",
			},
			callback: (r) => {
				current_rows = r.message || [];
				render_table(current_rows);
			},
		});
	}

	function render_table(rows) {
		if (!rows.length) {
			$container.html(`<div class="text-muted p-4">${__("No matching rent invoices found.")}</div>`);
			return;
		}

		const can_review = is_reviewer();
		const body_html = rows
			.map((row, idx) => {
				const can_upload = row.schedule_status !== "Approved" && row.schedule_status !== "Paid";
				const action_label = row.invoice_status === "Rejected" ? __("Resubmit") : __("Upload / Edit");
				const file_link = row.invoice_file
					? `<a href="${frappe.utils.escape_html(row.invoice_file)}" target="_blank">${__("View File")}</a>`
					: `<span class="text-muted">-</span>`;
				const remarks = row.return_remarks
					? `<div class="text-danger small">${frappe.utils.escape_html(row.return_remarks)}</div>`
					: `<span class="text-muted">-</span>`;

				let actions = "";
				if (can_upload && row.invoice_status !== "Verified") {
					actions += `<button class="btn btn-xs btn-primary mr-1 js-upload-inv" data-idx="${idx}">${action_label}</button>`;
				}
				if (can_review && can_upload && row.invoice_file && row.invoice_status !== "Verified") {
					actions += `<button class="btn btn-xs btn-success mr-1 js-verify-inv" data-idx="${idx}">${__("Verify")}</button>`;
				}
				if (can_review && can_upload && row.invoice_file && row.invoice_status !== "Rejected") {
					actions += `<button class="btn btn-xs btn-danger js-reject-inv" data-idx="${idx}">${__("Reject")}</button>`;
				}

				return `
					<tr>
						<td><a href="/app/rent-payment-schedule/${encodeURIComponent(row.schedule_name)}">${frappe.utils.escape_html(row.schedule_name)}</a></td>
						<td>${frappe.utils.escape_html(row.sol_id || "-")} / ${frappe.utils.escape_html(row.branch_name || "-")}</td>
						<td>${frappe.utils.escape_html(row.rent_month)} ${row.rent_year}</td>
						<td>${frappe.utils.escape_html(row.landlord_name)}<div class="small text-muted">${frappe.utils.escape_html(row.payment_mode || "")}${row.gst_applicable ? " (GST)" : ""}</div></td>
						<td class="text-right">${format_currency(row.net_payable)}</td>
						<td>${frappe.utils.escape_html(row.invoice_number || "-")}<div>${file_link}</div></td>
						<td>${status_badge(row.invoice_status)}</td>
						<td>${remarks}</td>
						<td style="white-space:nowrap;">${actions || "-"}</td>
					</tr>
				`;
			})
			.join("");

		$container.html(`
			<div class="table-responsive">
				<table class="table table-bordered table-hover bg-white">
					<thead>
						<tr>
							<th>${__("Schedule")}</th>
							<th>${__("SOL / Branch")}</th>
							<th>${__("Period")}</th>
							<th>${__("Landlord")}</th>
							<th class="text-right">${__("Net Payable")}</th>
							<th>${__("Invoice")}</th>
							<th>${__("Status")}</th>
							<th>${__("Return Remarks")}</th>
							<th>${__("Actions")}</th>
						</tr>
					</thead>
					<tbody>${body_html}</tbody>
				</table>
			</div>
		`);
	}

	function open_upload_dialog(row) {
		const d = new frappe.ui.Dialog({
			title: row.invoice_status === "Rejected" ? __("Resubmit Rejected Invoice") : __("Upload Invoice"),
			fields: [
				{
					fieldname: "return_remarks_banner",
					fieldtype: "HTML",
					options: row.return_remarks
						? `<div class="alert alert-danger mb-3"><strong>${__("Return Remarks")}:</strong> ${frappe.utils.escape_html(row.return_remarks)}</div>`
						: "",
				},
				{
					fieldname: "invoice_number",
					fieldtype: "Data",
					label: __("Invoice Number"),
					default: row.invoice_number || "",
					reqd: 1,
				},
				{
					fieldname: "invoice_date",
					fieldtype: "Date",
					label: __("Invoice Date"),
					default: row.invoice_date || frappe.datetime.get_today(),
					reqd: 1,
				},
				{
					fieldname: "invoice_amount",
					fieldtype: "Currency",
					label: __("Invoice Amount"),
					default: row.invoice_amount || row.gross_rent || 0,
					reqd: 1,
				},
				{
					fieldname: "invoice_file",
					fieldtype: "Attach",
					label: __("Invoice Attachment"),
					default: row.invoice_file || "",
					reqd: 1,
				},
			],
			primary_action_label: row.invoice_status === "Rejected" ? __("Resubmit") : __("Save Invoice"),
			primary_action(values) {
				frappe.call({
					method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.upload_or_resubmit_invoice",
					args: {
						schedule_name: row.schedule_name,
						item_name: row.item_name,
						...values,
					},
					callback: () => {
						d.hide();
						frappe.show_alert({ message: __("Invoice saved successfully."), indicator: "green" });
						load_queue();
					},
				});
			},
		});
		d.show();
	}

	function handle_review(row, action) {
		if (action === "Verify") {
			frappe.confirm(__("Verify invoice for {0}?", [row.landlord_name]), () => {
				frappe.call({
					method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.review_schedule_invoice",
					args: { schedule_name: row.schedule_name, item_name: row.item_name, action: "Verify" },
					callback: () => {
						frappe.show_alert({ message: __("Invoice verified."), indicator: "green" });
						load_queue();
					},
				});
			});
			return;
		}

		frappe.prompt(
			[{ fieldname: "remarks", fieldtype: "Small Text", label: __("Return Remarks"), reqd: 1 }],
			(v) => {
				frappe.call({
					method: "sahayog_group.sahayog_group.doctype.rent_payment_schedule.rent_payment_schedule.review_schedule_invoice",
					args: {
						schedule_name: row.schedule_name,
						item_name: row.item_name,
						action: "Reject",
						remarks: v.remarks,
					},
					callback: () => {
						frappe.show_alert({ message: __("Invoice rejected with remarks."), indicator: "orange" });
						load_queue();
					},
				});
			},
			__("Reject Invoice"),
			__("Reject")
		);
	}

	$container.on("click", ".js-upload-inv", function () {
		const row = current_rows[$(this).data("idx")];
		if (row) open_upload_dialog(row);
	});
	$container.on("click", ".js-verify-inv", function () {
		const row = current_rows[$(this).data("idx")];
		if (row) handle_review(row, "Verify");
	});
	$container.on("click", ".js-reject-inv", function () {
		const row = current_rows[$(this).data("idx")];
		if (row) handle_review(row, "Reject");
	});

	load_queue();
};
