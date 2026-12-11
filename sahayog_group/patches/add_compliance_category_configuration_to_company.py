from frappe.custom.doctype.custom_field.custom_field import create_custom_fields


def execute():
	create_custom_fields(
		{
			"Company": [
				{
					"fieldname": "compliance_category_configuration_tab",
					"label": "Compliance Category Configuration",
					"fieldtype": "Tab Break",
					"insert_after": "dashboard_tab",
				},
				{
					"fieldname": "compliance_category_configuration",
					"label": "Compliance Category Configuration",
					"fieldtype": "Table",
					"options": "Compliance Configuration",
					"insert_after": "compliance_category_configuration_tab",
				},
			]
		},
		update=True,
	)
