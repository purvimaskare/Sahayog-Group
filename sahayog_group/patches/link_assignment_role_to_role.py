import frappe

from sahayog_group.sahayog_group.roles import ROLES

# Assignment Role changed from a hardcoded Select to a Link -> Role doctype
# (filtered by is_compliance=1 in the form). Remap the old functional
# select values stored in existing rows to their system Role names.
ROLE_REMAP = {
	"Responsible Person": "Compliance User",
	"Backup Owner": "Compliance User",
	"Reviewer": "Compliance Checker",
	"Unit Head": "Compliance Facility Head",
	"Central Compliance Owner": "Compliance Coordinator",
	# "Department Head" is unchanged - it is already a Role name.
}


def execute():
	# All compliance system roles must be selectable in the Assignment tab.
	for role in ROLES:
		if frappe.db.exists("Role", role):
			frappe.db.set_value("Role", role, "is_compliance", 1, update_modified=False)

	for old, new in ROLE_REMAP.items():
		frappe.db.set_value(
			"Compliance Assignment Item",
			{"role": old, "parenttype": "Compliance"},
			"role",
			new,
			update_modified=False,
		)

	frappe.db.commit()
