// Copyright (c) 2026, Talib Sheikh and contributors
// For license information, please see license.txt

frappe.ui.form.on("Compliance", {

	setup(frm) {
		frm.set_query("branch", () => {
			return {
				query: "sahayog_group.sahayog_group.doctype.compliance.compliance.cost_center_query",
				filters: {
					is_group: 0,
				},
			};
		});

		frm.set_query("landlord_name", "landlords", () => {
			return {
				filters: {
					supplier_group: "Landlord"
				}
			};
		});

		frm.set_query("role", "assignments", () => {
			return {
				filters: {
					is_compliance: 1
				}
			};
		});

		// User options depend on the row's Role: only users holding that
		// Role are offered (e.g. Department Head -> Department Head users).
		frm.set_query("user", "assignments", (doc, cdt, cdn) => {
			const row = cdt && cdn ? locals[cdt] && locals[cdt][cdn] : null;
			return {
				query: "sahayog_group.sahayog_group.doctype.compliance.compliance.user_role_query",
				filters: {
					role: row ? row.role || "" : "",
				},
			};
		});
	},

	refresh(frm) {

 
		if (frm.is_new()) {
			set_company_by_rent(frm);
		}
		set_category_indicator(frm);
		load_requests_table(frm);
		calculate_period_duration_months(frm);
		setup_landlord_supplier_button(frm);
		setup_accounting_buttons(frm);
		render_rent_accounting_intro(frm);
		load_landlord_payment_history(frm);
	},


	validate(frm) {
		if (frm.doc.is_rent) {
			const rows = frm.doc.landlords || [];
			if (rows.length > 0) {
				const total = rows.reduce((acc, r) => acc + flt(r.share_ratio), 0);
				const rounded_total = Math.round(total * 100) / 100;
				if (rounded_total !== 100) {
					frappe.msgprint({
						title: __("Share Ratio Validation"),
						indicator: "red",
						message: __("Total Share Ratio of all landlords must be exactly 100%. Currently it is {0}%.", [rounded_total])
					});
					frappe.validated = false;
				}
			}
		}
	},

	is_rent(frm) {
		if (frm._syncing_type) return;
		handle_type_checkbox(frm, "is_rent", "Rent & Lease", "Agreement");
		if (frm.doc.is_rent) {
			if (!frm.doc.recurrence) frm.set_value("recurrence", "Monthly");
			if (!frm.doc.no_of_owners) frm.set_value("no_of_owners", 1);
		}
		setup_landlord_supplier_button(frm);
	},

	is_doctor(frm) {
		if (frm._syncing_type) return;
		handle_type_checkbox(frm, "is_doctor", "Professional Registrations", "Agreement");
	},

	is_vehicle(frm) {
		if (frm._syncing_type) return;
		handle_type_checkbox(frm, "is_vehicle", "Vehicle Compliance", "Licence");
	},

	is_insurance(frm) {
		if (frm._syncing_type) return;
		handle_type_checkbox(frm, "is_insurance", "Insurance / Risk Transfer", "Agreement");
	},

	category(frm) {
		if (frm._syncing_type) return;
		sync_type_from_category(frm);
	},

	department(frm) {
		fill_department_head(frm);
	},

	request_tab(frm) {
		load_requests_table(frm);
	},

	monthly_rent(frm) {
		calculate_rent_increments_client(frm);
		apply_default_tds_for_landlords(frm);
	},
	increment_type: calculate_rent_increments_client,
	increment_percentage: calculate_rent_increments_client,
	increment_amount: calculate_rent_increments_client,
	increment_frequency: calculate_rent_increments_client,
	custom_increment_months: calculate_rent_increments_client,

	start_date(frm) {
		calculate_period_duration_months(frm);
		calculate_rent_increments_client(frm);
	},

	end_date(frm) {
		calculate_period_duration_months(frm);
		calculate_rent_increments_client(frm);
	},
});

frappe.ui.form.on("Compliance Assignment Item", {
	// User options are filtered by the row's Role (see setup set_query), so
	// changing Role invalidates the previously selected User.
	role(frm, cdt, cdn) {
		const row = locals[cdt] ? locals[cdt][cdn] : null;
		if (row && row.user) {
			frappe.model.set_value(cdt, cdn, "user", "");
		}
		frm.refresh_field("user", cdn, cdt);
	},
});

frappe.ui.form.on("Compliance Landlord Item", {
	landlords_add(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		const other_total = (frm.doc.landlords || [])
			.filter((r) => r.name !== row.name)
			.reduce((acc, r) => acc + flt(r.share_ratio), 0);
		const remaining = Math.max(0, 100 - other_total);
		frappe.model.set_value(cdt, cdn, "share_ratio", remaining);
	},

	share_ratio(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		const current_val = flt(row.share_ratio);
		const other_total = (frm.doc.landlords || [])
			.filter((r) => r.name !== row.name)
			.reduce((acc, r) => acc + flt(r.share_ratio), 0);
		const max_allowed = Math.max(0, 100 - other_total);

		if (current_val > max_allowed) {
			frappe.msgprint({
				message: __("Share ratio cannot exceed remaining limit of {0}%. Value reset to {0}%.", [max_allowed]),
				indicator: "orange",
				title: __("Share Ratio Limit Exceeded"),
			});
			frappe.model.set_value(cdt, cdn, "share_ratio", max_allowed);
		} else if (current_val < 0) {
			frappe.msgprint({
				message: __("Share ratio cannot be negative."),
				indicator: "red",
				title: __("Invalid Share Ratio"),
			});
			frappe.model.set_value(cdt, cdn, "share_ratio", 0);
		}
	},

	landlord_pan(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		const pan = String(row.landlord_pan || "").toUpperCase();
		if (pan !== (row.landlord_pan || "")) {
			frappe.model.set_value(cdt, cdn, "landlord_pan", pan);
		}
		if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
			frappe.show_alert({
				message: __("Landlord PAN must be 10 characters: 5 letters, 4 digits, 1 letter (for example ABCDE1234F)."),
				indicator: "red",
			}, 7);
		}
	},

	sahayog_account_no(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		const value = String(row.sahayog_account_no || "");
		if (value && value.length !== 15) {
			frappe.show_alert({
				message: __("Sahayog Savings A/c No must be exactly 15 digits (you entered {0}).", [value.length]),
				indicator: "red",
			}, 7);
		}
	},
});

function set_category_indicator(frm) {
	if (!frm.doc.category) {
		frm.page.clear_indicator();
		return;
	}
	frappe.db.get_value("Compliance Category", frm.doc.category, "category").then((r) => {
		const label = (r && r.message && r.message.category) || frm.doc.category;
		frm.page.set_indicator(label, "blue");
	});
}

function fill_department_head(frm) {
	if (!frm.doc.department) return;
	frappe.db.get_value("Compliance Department", frm.doc.department, "department_head").then((r) => {
		const head = r && r.message && r.message.department_head;
		if (!head) return;
		frappe.db.get_value("User", head, "full_name").then((res) => {
			const fullName = (res && res.message && res.message.full_name) || head;
			const row = (frm.doc.assignments || []).find((x) => x.role === "Department Head");
			if (row) {
				frappe.model.set_value(row.doctype, row.name, "user", head);
				frappe.model.set_value(row.doctype, row.name, "name1", fullName);
			} else {
				frm.add_child("assignments", { role: "Department Head", user: head, name1: fullName });
			}
			frm.refresh_field("assignments");
		});
	});
}

function load_requests_table(frm) {
	if (!frm.fields_dict.html_filg) return;
	if (frm.doc.is_rent) {
		frm.fields_dict.html_filg.$wrapper.html("");
		return;
	}
	frappe.call({
		method: "sahayog_group.sahayog_group.doctype.compliance.compliance.get_requests_html",
		args: { compliance_name: frm.doc.name || "" },
		callback(r) {
			frm.fields_dict.html_filg.$wrapper.html((r && r.message) || "");
		},
	});
}

function calculate_rent_increments_client(frm) {
	if (!frm.doc.is_rent || !frm.doc.start_date || !frm.doc.end_date || !flt(frm.doc.monthly_rent)) {
		return;
	}

	const freq_map = {
		"Every 11 Months": 11,
		"Annual": 12,
		"Every 2 Years": 24,
		"Every 3 Years": 36,
		"Every 5 Years": 60,
	};

	let months_step = 12;
	if (frm.doc.increment_frequency === "Custom") {
		months_step = parseInt(frm.doc.custom_increment_months || 0, 10);
	} else {
		months_step = freq_map[frm.doc.increment_frequency] || 12;
	}

	if (months_step <= 0) {
		return;
	}

	const start_d = frappe.datetime.str_to_obj(frm.doc.start_date);
	const end_d = frappe.datetime.str_to_obj(frm.doc.end_date);

	if (start_d >= end_d) {
		return;
	}

	frm.clear_table("rent_increments");

	let current_rent = flt(frm.doc.monthly_rent);
	let cur_start = new Date(start_d.getTime());
	const inc_type = frm.doc.increment_type || "Percentage";
	const inc_pct = flt(frm.doc.increment_percentage);
	const inc_amt = flt(frm.doc.increment_amount);

	while (cur_start < end_d) {
		let next_date = new Date(cur_start.getTime());
		next_date.setMonth(next_date.getMonth() + months_step);

		let cur_end;
		if (next_date > end_d) {
			cur_end = new Date(end_d.getTime());
		} else {
			cur_end = new Date(next_date.getTime());
			cur_end.setDate(cur_end.getDate() - 1);
		}

		let inc_val = 0;
		if (cur_start > start_d) {
			if (inc_type === "Percentage") {
				inc_val = inc_pct;
				current_rent = Math.round((current_rent * (1.0 + (inc_pct / 100.0))) * 100) / 100;
			} else {
				inc_val = inc_amt;
				current_rent = Math.round((current_rent + inc_amt) * 100) / 100;
			}
		}

		let row = frm.add_child("rent_increments");
		row.effective_from = frappe.datetime.obj_to_str(cur_start);
		row.effective_to = frappe.datetime.obj_to_str(cur_end);
		row.increment_type = inc_type;
		row.increment_value = inc_val;
		row.revised_monthly_rent = current_rent;

		cur_start = next_date;
	}

	frm.refresh_field("rent_increments");
}

function setup_landlord_supplier_button(frm) {
	frm.remove_custom_button(__("Create Landlord"));
	if (frm.doc.is_rent) {
		frm.add_custom_button(__("Create Landlord"), () => {
			open_create_landlord_dialog(frm);
		});
	}
}

function setup_accounting_buttons(frm) {
	frm.remove_custom_button(__("General Ledger"), __("Accounting"));
	frm.remove_custom_button(__("Journal Entries"), __("Accounting"));
	frm.remove_custom_button(__("Payment Entries"), __("Accounting"));
	if (!frm.doc.is_rent || frm.is_new()) {
		return;
	}

	const suppliers = (frm.doc.landlords || []).map((r) => r.supplier || r.landlord_name).filter(Boolean);

	frm.add_custom_button(__("General Ledger"), () => {
		const opts = {};
		if (frm.doc.branch) opts.cost_center = frm.doc.branch;
		if (suppliers.length === 1) {
			opts.party_type = "Supplier";
			opts.party = suppliers[0];
		}
		frappe.set_route("query-report", "General Ledger", opts);
	}, __("Accounting"));

	frm.add_custom_button(__("Journal Entries"), () => {
		frappe.set_route("List", "Journal Entry", {
			user_remark: ["like", `%${frm.doc.name}%`]
		});
	}, __("Accounting"));

	frm.add_custom_button(__("Payment Entries"), () => {
		const filters = {
			party_type: "Supplier",
			compliance: frm.doc.name,
		};
		if (suppliers.length === 1) {
			filters.party = suppliers[0];
		} else if (suppliers.length > 1) {
			filters.party = ["in", suppliers];
		}
		frappe.set_route("List", "Payment Entry", filters);
	}, __("Accounting"));
}

function render_rent_accounting_intro(frm) {
	frm.set_intro(null);
	const wrapper = frm.fields_dict.rent_accounting_overview_html
		? frm.fields_dict.rent_accounting_overview_html.$wrapper
		: null;
	if (!frm.doc.is_rent || frm.is_new()) {
		if (wrapper) wrapper.html("");
		return;
	}

	frappe.call({
		method: "sahayog_group.sahayog_group.doctype.compliance.compliance.get_rent_accounting_summary",
		args: { compliance_name: frm.doc.name },
		callback: function (r) {
			const data = r.message || {};
			const format_link = (doctype, value) => {
				if (!value) {
					return `<span class="indicator-pill red no-indicator-dot" style="font-size: 11px;">Not Set</span>`;
				}
				const text = frappe.utils.escape_html(String(value));
				return doctype ? frappe.utils.get_form_link(doctype, String(value), true, text) : text;
			};

			const status_icon = (ok) => ok
				? `<span style="color: var(--green-500, #28a745); font-weight: 700;">&#10003;</span>`
				: `<span style="color: var(--red-500, #dc3545); font-weight: 700;">&#10007;</span>`;

			const render_badges = (badges) => (badges || [])
				.map((b) => `<span class="indicator-pill ${b.color} no-indicator-dot" style="font-size: 11px; padding: 2px 8px;">${frappe.utils.escape_html(b.text)}</span>`)
				.join("");

			const render_row = (label, value, doctype, badges) => `
				<div style="padding: 12px 0; border-top: 1px solid var(--border-color, #ebeff2); display: flex; flex-direction: column; gap: 6px;">
					<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
						<span style="font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.4px; color: var(--text-muted, #6c7680);">
							${status_icon(Boolean(value))} ${label}
						</span>
						<div style="display: flex; gap: 4px; flex-wrap: wrap;">${render_badges(badges)}</div>
					</div>
					<div style="font-size: 13px; font-weight: 600; color: var(--text-color, #1f272e); word-break: break-word;">
						${format_link(doctype, value)}
					</div>
				</div>
			`;

			const landlords = data.landlords || [];
			const cards_source = landlords.length ? landlords : [{}];
			const cards_html = cards_source.map((ll, idx) => {
				const bank_badges = [];
				if (ll.bank_account_no) {
					bank_badges.push({ text: `A/c: ${ll.bank_account_no}`, color: "gray" });
				}
				if (ll.bank_type) {
					bank_badges.push({
						text: ll.bank_type,
						color: ll.bank_type === "Sahayog Society" ? "cyan" : "purple"
					});
				}
				bank_badges.push({ text: "CR (Payout)", color: "green" });

				const share_pill = ll.supplier
					? `<span class="indicator-pill blue no-indicator-dot" style="font-size: 12px; font-weight: 600; padding: 3px 10px;">Share Ratio: ${flt(ll.share_ratio)}%</span>`
					: `<span class="indicator-pill red no-indicator-dot" style="font-size: 11px;">Not Linked</span>`;

				return `
					<div style="width: 100%; display: flex; flex-direction: column; border: 1px solid var(--border-color, #d1d8dd); border-radius: 8px; background: var(--card-bg, #ffffff);">
						<div style="background: #f8f9fa; border-bottom: 1px solid var(--border-color, #ebeff2); border-radius: 8px 8px 0 0; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
							<div style="display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; flex-wrap: wrap;">
								<span style="border: 1px solid var(--border-color, #d1d8dd); background: #ffffff; color: var(--text-color, #1f272e); font-size: 13px; font-weight: 800; padding: 2px 10px; border-radius: 6px;">
									Landlord #${idx + 1}
								</span>
								<span style="font-size: 14px; font-weight: 700; color: var(--text-color, #1f272e); word-break: break-word;">
									${status_icon(Boolean(ll.supplier))} ${format_link("Supplier", ll.supplier)}
								</span>
							</div>
							<div style="flex-shrink: 0;">${share_pill}</div>
						</div>
						<div style="padding: 4px 16px 12px; display: flex; flex-direction: column;">
							${render_row("Bank Account", ll.bank_account, "Bank Account", bank_badges)}
							${render_row("Payable Account (GL)", ll.payable_account, "Account", [
								{ text: "CR (Booking)", color: "orange" },
								{ text: "DR (Payment)", color: "blue" }
							])}
						</div>
					</div>
				`;
			}).join("");

			if (wrapper) {
				wrapper.html(`
					<div style="padding: 4px 0;">
						<div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding-bottom: 12px; margin-bottom: 16px; border-bottom: 1px solid var(--border-color, #e2e8f0);">
							<div style="font-size: 14px; font-weight: 700; color: var(--text-color, #1f272e);">
								Rent Accounting Setup Checklist
							</div>
							<div style="display: flex; align-items: center; gap: 6px; font-size: 13px; background: var(--card-bg, #ffffff); border: 1px solid var(--border-color, #d1d8dd); border-radius: 6px; padding: 5px 12px;">
								${status_icon(Boolean(data.branch))}
								<span style="color: var(--text-muted, #6c7680);">Cost Center (Branch):</span>
								<b>${format_link("Cost Center", data.branch)}</b>
							</div>
						</div>
						<div style="display: flex; flex-direction: column; gap: 18px;">
							${cards_html}
						</div>
					</div>
				`);
			}
		}
	});
}

function load_landlord_payment_history(frm) {
	const wrapper = frm.fields_dict.landlord_payment_history_html
		? frm.fields_dict.landlord_payment_history_html.$wrapper
		: null;
	if (!wrapper) return;
	if (!frm.doc.is_rent || frm.is_new()) {
		wrapper.html("");
		return;
	}
	frappe.call({
		method: "sahayog_group.sahayog_group.doctype.compliance.compliance.get_landlord_payment_history_html",
		args: { compliance_name: frm.doc.name },
		callback: function (r) {
			wrapper.html((r && r.message) || "");
		}
	});
}

function open_create_landlord_dialog(frm) {
	const d = new frappe.ui.Dialog({
		title: __("Create Landlord"),
		fields: [
			{
				fieldname: "sec_basic",
				fieldtype: "Section Break",
				label: __("Basic & Personal Details")
			},
			{
				fieldname: "supplier_name",
				fieldtype: "Data",
				label: __("Landlord Name"),
				reqd: 1
			},
			{
				fieldname: "gender",
				fieldtype: "Select",
				options: "\nMale\nFemale\nOther",
				label: __("Gender")
			},
			{
				fieldname: "col_basic",
				fieldtype: "Column Break"
			},
			{
				fieldname: "pan",
				fieldtype: "Data",
				label: __("Landlord PAN"),
				length: 10
			},
			{
				fieldname: "share_ratio",
				fieldtype: "Percent",
				label: __("Share Ratio (%)"),
				default: 100,
				hidden: 1
			},
			{
				fieldname: "sec_contact",
				fieldtype: "Section Break",
				label: __("Contacts")
			},
			{
				fieldname: "contact_mobile",
				fieldtype: "Data",
				label: __("Mobile No"),
				length: 10
			},
			{
				fieldname: "col_contact",
				fieldtype: "Column Break"
			},
			{
				fieldname: "contact_email",
				fieldtype: "Data",
				label: __("Email ID")
			},
			{
				fieldname: "address_details_section",
				fieldtype: "Section Break",
				label: __("Address Details")
			},
			{
				fieldname: "landlord_address",
				fieldtype: "Small Text",
				label: __("Landlord Address")
			},
			{
				fieldname: "column_break_wngi",
				fieldtype: "Column Break"
			},
			{
				fieldname: "city",
				fieldtype: "Data",
				label: __("City / Town")
			},
			{
				fieldname: "state",
				fieldtype: "Data",
				label: __("State")
			},
			{
				fieldname: "pincode",
				fieldtype: "Data",
				label: __("Postal Code / PIN"),
				length: 6
			},
			{
				fieldname: "sec_payment",
				fieldtype: "Section Break",
				label: __("Bank Account Details")
			},
			{
				fieldname: "landlord_payment_mode",
				fieldtype: "Select",
				label: __("Payment Mode"),
				options: "Sahayog Savings Account\nExternal Bank - NEFT",
				default: "Sahayog Savings Account",
				reqd: 1
			},
			{
				fieldname: "bank_name",
				fieldtype: "Data",
				label: __("Bank Name"),
				depends_on: "eval:doc.landlord_payment_mode=='External Bank - NEFT'"
			},
			{
				fieldname: "col_payment",
				fieldtype: "Column Break"
			},
			{
				fieldname: "sahayog_account_no",
				fieldtype: "Data",
				label: __("Sahayog Savings A/c No"),
				length: 15,
				depends_on: "eval:doc.landlord_payment_mode=='Sahayog Savings Account'"
			},
			{
				fieldname: "bank_account_no",
				fieldtype: "Data",
				label: __("Bank Account No"),
				depends_on: "eval:doc.landlord_payment_mode=='External Bank - NEFT'"
			},
			{
				fieldname: "ifsc_code",
				fieldtype: "Data",
				label: __("IFSC Code"),
				length: 11,
				depends_on: "eval:doc.landlord_payment_mode=='External Bank - NEFT'"
			},
			{
				fieldname: "sec_tax",
				fieldtype: "Section Break",
				label: __("Tax Compliance (TDS & GST)")
			},
			{
				fieldname: "tds_applicable",
				fieldtype: "Check",
				label: __("TDS Applicable"),
				default: 1
			},
			{
				fieldname: "tds_rate",
				fieldtype: "Percent",
				label: __("TDS Rate (%)"),
				default: 10,
				depends_on: "eval:doc.tds_applicable==1"
			},
			{
				fieldname: "col_tax",
				fieldtype: "Column Break"
			},
			{
				fieldname: "gst_applicable",
				fieldtype: "Check",
				label: __("GST Applicable"),
				default: 0
			},
			{
				fieldname: "landlord_gstin",
				fieldtype: "Data",
				label: __("Landlord GSTIN"),
				length: 15,
				depends_on: "eval:doc.gst_applicable==1"
			}
		],
		primary_action_label: __("Create"),
		primary_action: function (values) {
			// Validation
			if (values.pan) {
				const pan = values.pan.trim().toUpperCase();
				values.pan = pan;
				if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
					frappe.msgprint(__("Landlord PAN is not valid. It must be 10 characters (e.g. ABCDE1234F)."));
					return;
				}
			}

			if (values.landlord_payment_mode === "Sahayog Savings Account") {
				const acc = (values.sahayog_account_no || "").trim();
				if (!acc) {
					frappe.msgprint(__("Sahayog Savings A/c No is mandatory."));
					return;
				}
				if (!/^\d{15}$/.test(acc)) {
					frappe.msgprint(__("Sahayog Savings A/c No must be exactly 15 digits."));
					return;
				}
			} else if (values.landlord_payment_mode === "External Bank - NEFT") {
				if (!values.bank_name) {
					frappe.msgprint(__("Bank Name is mandatory."));
					return;
				}
				if (!values.bank_account_no) {
					frappe.msgprint(__("Bank Account No is mandatory."));
					return;
				}
				const ifsc = (values.ifsc_code || "").trim().toUpperCase();
				values.ifsc_code = ifsc;
				if (!ifsc) {
					frappe.msgprint(__("IFSC Code is mandatory."));
					return;
				}
				if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
					frappe.msgprint(__("IFSC Code must be 11 characters (e.g. SBIN0001234)."));
					return;
				}
			}

			if (values.contact_mobile) {
				const mob = (values.contact_mobile || "").trim();
				if (!/^\d{10}$/.test(mob)) {
					frappe.msgprint(__("Mobile No must be exactly 10 digits."));
					return;
				}
			}

			const share_ratio = values.share_ratio;
			const tds_applicable = values.tds_applicable ? 1 : 0;
			const tds_rate = tds_applicable ? (flt(values.tds_rate) || 10) : 0;
			const gst_applicable = values.gst_applicable ? 1 : 0;
			const landlord_gstin = gst_applicable ? (values.landlord_gstin || "").trim().toUpperCase() : "";
			const landlord_address = (values.landlord_address || "").trim();
			const city = (values.city || "").trim();
			const state = (values.state || "").trim();
			const pincode = (values.pincode || "").trim();

			frappe.call({
				method: "sahayog_group.sahayog_group.rent_landlord_validation.create_landlord_supplier",
				args: { values: values },
				freeze: true,
				freeze_message: __("Creating Landlord Supplier..."),
				callback: function (r) {
					if (!r.exc && r.message) {
						d.hide();
						frappe.show_alert({
							message: __("Landlord {0} created successfully.", [r.message.name]),
							indicator: "green"
						});

						// Add or select in child table
						const landlords = frm.doc.landlords || [];
						let target_row = landlords.find((row) => !row.landlord_name);
						if (!target_row) {
							target_row = frm.add_child("landlords");
						}
						target_row.landlord_name = r.message.name;
						if (share_ratio !== undefined && share_ratio !== null && share_ratio !== "") {
							target_row.share_ratio = share_ratio;
						}
						target_row.tds_applicable = tds_applicable;
						target_row.tds_rate = tds_rate;
						target_row.gst_applicable = gst_applicable;
						target_row.landlord_gstin = landlord_gstin;
						target_row.landlord_address = landlord_address;
						target_row.city = city;
						target_row.state = state;
						target_row.pincode = pincode;
						frm.script_manager.trigger("landlord_name", target_row.doctype, target_row.name);
						frm.refresh_field("landlords");
					}
				}
			});
		}
	});

	d.show();
	d.$wrapper.find(".modal-dialog").addClass("modal-xl").css("max-width", "950px");
}

function calculate_period_duration_months(frm) {
	if (frm.doc.start_date && frm.doc.end_date) {
		const s = frappe.datetime.str_to_obj(frm.doc.start_date);
		const e = frappe.datetime.str_to_obj(frm.doc.end_date);
		if (e >= s) {
			const diffDays = Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
			const months = Math.round(diffDays / 30.4375);
			frm.set_value("period_duration_months", months);
		} else {
			frm.set_value("period_duration_months", 0);
		}
	} else {
		frm.set_value("period_duration_months", 0);
	}
}

frappe.ui.form.on("Compliance Landlord Item", {
	landlords_add(frm, cdt, cdn) {
		const rows = frm.doc.landlords || [];
		let current_total = 0;
		rows.forEach((r) => {
			if (r.name !== cdn) {
				current_total += flt(r.share_ratio);
			}
		});
		let rem = Math.max(0, 100 - current_total);
		frappe.model.set_value(cdt, cdn, {
			share_ratio: rem,
			gender: "",
			landlord_pan: "",
			payment_mode: "",
			sahayog_account_no: "",
			bank_name: "",
			bank_account_no: "",
			ifsc_code: "",
			tds_applicable: 0,
			tds_rate: 10,
			gst_applicable: 0,
			landlord_gstin: "",
			contact_mobile: "",
			contact_email: "",
			landlord_address: "",
			city: "",
			state: "",
			pincode: ""
		});
	},
	share_ratio(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		const rows = frm.doc.landlords || [];
		let other_total = 0;
		rows.forEach((r) => {
			if (r.name !== cdn) {
				other_total += flt(r.share_ratio);
			}
		});
		const max_allowed = Math.max(0, Math.round((100 - other_total) * 100) / 100);
		const entered = flt(row.share_ratio);

		if (entered <= 0) {
			frappe.msgprint(__("Share Ratio must be greater than 0%."));
			frappe.model.set_value(cdt, cdn, "share_ratio", max_allowed > 0 ? max_allowed : 0);
		} else if (entered > max_allowed) {
			frappe.msgprint({
				title: __("Share Ratio Limit"),
				indicator: "orange",
				message: __("Remaining share is {0}%. You can only add up to {0}%.", [max_allowed])
			});
			frappe.model.set_value(cdt, cdn, "share_ratio", max_allowed);
		}
		apply_default_tds_for_landlords(frm, cdt, cdn);
	},
	landlords_add(frm, cdt, cdn) {
		apply_default_tds_for_landlords(frm, cdt, cdn);
	},
	tds_applicable(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		if (row.tds_applicable && !flt(row.tds_rate)) {
			frappe.model.set_value(cdt, cdn, "tds_rate", 10);
		}
	},
	landlord_name(frm, cdt, cdn) {
		const row = locals[cdt][cdn];
		if (!row.landlord_name) {
			frappe.model.set_value(cdt, cdn, {
				supplier: "",
				gender: "",
				landlord_pan: "",
				payment_mode: "",
				sahayog_account_no: "",
				bank_name: "",
				bank_account_no: "",
				ifsc_code: "",
				tds_applicable: 0,
				tds_rate: 10,
				gst_applicable: 0,
				landlord_gstin: "",
				contact_mobile: "",
				contact_email: "",
				landlord_address: "",
				city: "",
				state: "",
				pincode: ""
			});
			frm.refresh_field("landlords");
			return;
		}

		frappe.db.get_doc("Supplier", row.landlord_name).then((supp) => {
			const values = {
				supplier: supp.name,
				gender: supp.gender || "",
				landlord_pan: supp.pan || supp.tax_id || "",
				payment_mode: supp.landlord_payment_mode || "",
				sahayog_account_no: supp.sahayog_account_no || "",
				bank_name: supp.bank_name || "",
				bank_account_no: supp.bank_account_no || "",
				ifsc_code: supp.ifsc_code || "",
				gst_applicable: supp.gst_applicable || row.gst_applicable || 0,
				landlord_gstin: supp.landlord_gstin || supp.gstin || row.landlord_gstin || "",
				...(supp.tds_applicable !== undefined ? {
					tds_applicable: supp.tds_applicable ? 1 : 0,
					tds_rate: supp.tds_applicable ? flt(supp.tds_rate) : 0
				} : {}),
				contact_mobile: supp.contact_mobile || supp.mobile_no || "",
				contact_email: supp.contact_email || supp.email_id || "",
				landlord_address: supp.landlord_address || supp.primary_address || row.landlord_address || "",
				city: supp.city || row.city || "",
				state: supp.state || row.state || "",
				pincode: supp.pincode || row.pincode || ""
			};

			const apply_values = () => {
				if (frm.doc.is_rent) {
					const annual_rent = flt(frm.doc.monthly_rent) * (flt(row.share_ratio) / 100.0) * 12.0;
					if (annual_rent > 50000) {
						values.tds_applicable = 1;
						values.tds_rate = flt(values.tds_rate) || flt(row.tds_rate) || 10;
					}
				}
				frappe.model.set_value(cdt, cdn, values);
				frm.refresh_field("landlords");
			};

			const addr_promise = supp.supplier_primary_address
				? frappe.db.get_value("Address", supp.supplier_primary_address, ["address_line1", "city", "state", "pincode"])
					.then((r) => {
						const addr = r && r.message;
						if (!addr) return;
						if (addr.address_line1 && !values.landlord_address) values.landlord_address = addr.address_line1;
						if (addr.city) values.city = addr.city;
						if (addr.state) values.state = addr.state;
						if (addr.pincode) values.pincode = addr.pincode;
					})
				: Promise.resolve();

			const bank_promise = supp.default_bank_account
				? frappe.db.get_doc("Bank Account", supp.default_bank_account).then((bank) => {
					const payment_mode = (bank.bank || "").toLowerCase().includes("sahayog")
						? "Sahayog Savings Account"
						: "External Bank - NEFT";
					const account_no = bank.bank_account_no || "";
					values.payment_mode = payment_mode;
					values.sahayog_account_no = payment_mode === "Sahayog Savings Account" ? account_no : "";
					values.bank_name = payment_mode === "External Bank - NEFT"
						? ((bank.bank && bank.bank !== "Commercial Bank" ? bank.bank : supp.bank_name) || bank.bank || "")
						: "";
					values.bank_account_no = payment_mode === "External Bank - NEFT" ? account_no : "";
					values.ifsc_code = payment_mode === "External Bank - NEFT" ? (bank.branch_code || "") : "";
				})
				: Promise.resolve();

			Promise.all([addr_promise, bank_promise]).then(apply_values);
		});
	}
});

function apply_default_tds_for_landlords(frm, cdt, cdn) {
	if (!frm.doc.is_rent) return;
	const monthly_rent = flt(frm.doc.monthly_rent);
	if (monthly_rent <= 0) return;

	const targets = cdt && cdn ? [locals[cdt][cdn]].filter(Boolean) : (frm.doc.landlords || []);
	targets.forEach((row) => {
		const annual_rent = monthly_rent * (flt(row.share_ratio) / 100.0) * 12.0;
		if (annual_rent > 50000) {
			if (!row.tds_applicable) {
				frappe.model.set_value(row.doctype, row.name, "tds_applicable", 1);
			}
			if (!flt(row.tds_rate)) {
				frappe.model.set_value(row.doctype, row.name, "tds_rate", 10);
			}
		}
	});
}

function set_company_by_rent(frm) {
	const target_company = frm.doc.is_rent
		? "Sahayog Multistate Credit Co-op Society Pvt Ltd."
		: "Sahayog Super Multispecialty Hospital";
	if (frm.doc.company !== target_company) {
		frm.set_value("company", target_company);
	}
}

const COMPLIANCE_TYPE_MAP = {
	"Rent & Lease": { flag: "is_rent", obligation_type: "Agreement" },
	"Professional Registrations": { flag: "is_doctor", obligation_type: "Agreement" },
	"Vehicle Compliance": { flag: "is_vehicle", obligation_type: "Licence" },
	"Insurance / Risk Transfer": { flag: "is_insurance", obligation_type: "Agreement" },
};

function handle_type_checkbox(frm, active_flag, target_category, default_obligation) {
	frm._syncing_type = true;
	try {
		if (frm.doc[active_flag]) {
			["is_rent", "is_doctor", "is_vehicle", "is_insurance"].forEach((f) => {
				if (f !== active_flag && frm.doc[f]) frm.set_value(f, 0);
			});
			frm.set_value("category", target_category);
			if (!frm.doc.obligation_type || ["Agreement", "Licence"].includes(frm.doc.obligation_type)) {
				frm.set_value("obligation_type", default_obligation);
			}
		} else {
			if (frm.doc.category === target_category) frm.set_value("category", "");
			if (frm.doc.obligation_type === default_obligation) frm.set_value("obligation_type", "");
		}
		set_company_by_rent(frm);
	} finally {
		frm._syncing_type = false;
	}
}

function sync_type_from_category(frm) {
	const match = COMPLIANCE_TYPE_MAP[frm.doc.category];
	frm._syncing_type = true;
	try {
		["is_rent", "is_doctor", "is_vehicle", "is_insurance"].forEach((f) => {
			const should_check = match ? match.flag === f : 0;
			if (cint(frm.doc[f]) !== (should_check ? 1 : 0)) {
				frm.set_value(f, should_check ? 1 : 0);
			}
		});
		if (match) {
			if (!frm.doc.obligation_type) frm.set_value("obligation_type", match.obligation_type);
			if (match.flag === "is_rent") {
				if (!frm.doc.recurrence) frm.set_value("recurrence", "Monthly");
				if (!frm.doc.no_of_owners) frm.set_value("no_of_owners", 1);
			}
		}
		set_company_by_rent(frm);
		setup_landlord_supplier_button(frm);
	} finally {
		frm._syncing_type = false;
	}
}
