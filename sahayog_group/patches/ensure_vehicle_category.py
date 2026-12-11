import frappe


def execute():
	"""Ensure Vehicle category exists in Compliance Category."""
	cat = "Vehicle"
	if not frappe.db.exists("Compliance Category", {"category": cat}):
		doc = frappe.get_doc(
			{
				"doctype": "Compliance Category",
				"category": cat,
				"description": "Compliance related to vehicle registration, insurance, PUC, permits, and fitness certificates.",
				"is_active": 1,
			}
		)
		doc.insert(ignore_permissions=True)
		frappe.db.commit()
