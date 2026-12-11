from frappe.custom.doctype.custom_field.custom_field import create_custom_fields


def execute():
	create_custom_fields(
		{
			"Role": [
				{
					"fieldname": "is_compliance",
					"label": "Is Compliance",
					"fieldtype": "Check",
					"default": "0",
					"insert_after": "two_factor_auth",
					"allow_in_quick_entry": 1,
				}
			]
		},
		update=True,
	)
