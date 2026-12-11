import frappe

STANDARD_CATEGORIES = [
    {"category": "Rent & Lease", "description": "Compliance related to rental agreements, lease deeds, renewals, and property occupancy terms."},
    {"category": "Licence", "description": "Compliance related to statutory, municipal, operational, and business licences and their renewals."},
    {"category": "Vehicle", "description": "Compliance related to vehicle registration, insurance, PUC, permits, and fitness certificates."},
    {"category": "GST", "description": "Compliance related to GST registration, periodic returns, filings, and tax reconciliations."},
    {"category": "Doctor License", "description": "Compliance related to doctor registrations, medical council licences, and clinical practice renewals."},
    {"category": "Fire Safety", "description": "Compliance related to fire safety NOC, building occupancy approvals, and lift inspections."},
    {"category": "Biomedical Waste", "description": "Compliance related to biomedical waste authorisation, collection agreements, and disposal manifests."},
    {"category": "Pharmacy", "description": "Compliance related to pharmacy licences, laboratory permissions, and blood bank approvals."},
    {"category": "HR & Labour", "description": "Compliance related to employment registrations, statutory labour filings, and workplace rules."},
    {"category": "IT & Digital", "description": "Compliance related to domain renewals, SSL/TLS certificates, software licences, and data backups."},
    {"category": "Insurance", "description": "Compliance related to hospital, property, equipment, and professional indemnity insurance policies."},
]


def execute():
    """Seed the 11 standard short Compliance Categories."""
    for cat in STANDARD_CATEGORIES:
        if not frappe.db.exists("Compliance Category", {"category": cat["category"]}):
            frappe.get_doc({
                "doctype": "Compliance Category",
                "category": cat["category"],
                "description": cat["description"],
                "is_active": 1,
            }).insert(ignore_permissions=True)

    frappe.db.commit()
