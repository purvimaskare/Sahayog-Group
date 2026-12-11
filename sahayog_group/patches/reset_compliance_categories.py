import frappe

from sahayog_group.patches.seed_compliance_categories import execute as seed_categories


def execute():
    """Delete legacy Compliance Categories, reset CC- series, and seed the 11 standard categories."""
    for name in frappe.get_all("Compliance Category", pluck="name"):
        frappe.delete_doc("Compliance Category", name, force=1, ignore_permissions=True)

    frappe.db.sql("DELETE FROM `tabSeries` WHERE name = %s", ("CC-",))
    frappe.db.commit()

    seed_categories()
