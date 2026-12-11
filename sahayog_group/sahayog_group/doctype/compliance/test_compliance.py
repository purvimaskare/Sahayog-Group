# Copyright (c) 2026, Talib Sheikh and Contributors
# See license.txt

import frappe
from frappe.tests import IntegrationTestCase


# On IntegrationTestCase, the doctype test records and all
# link-field test record dependencies are recursively loaded
# Use these module variables to add/remove to/from that list
EXTRA_TEST_RECORD_DEPENDENCIES = []  # eg. ["User"]
IGNORE_TEST_RECORD_DEPENDENCIES = []  # eg. ["User"]


class IntegrationTestCompliance(IntegrationTestCase):
	"""Integration tests for Compliance type flags and defaults."""

	def _new_doc(self, **kwargs):
		return frappe.get_doc({"doctype": "Compliance", **kwargs})

	def test_only_one_type_allowed(self):
		doc = self._new_doc(compliance_name="Test", is_rent=1, is_doctor=1)
		self.assertRaises(frappe.ValidationError, doc.validate_type_flags)

	def test_doctor_defaults(self):
		doc = self._new_doc(compliance_name="Test", is_doctor=1)
		doc.apply_type_defaults()
		self.assertEqual(doc.category, "Professional Registrations")
		self.assertEqual(doc.obligation_type, "Agreement")

	def test_vehicle_defaults(self):
		doc = self._new_doc(compliance_name="Test", is_vehicle=1)
		doc.apply_type_defaults()
		self.assertEqual(doc.category, "Vehicle Compliance")
		self.assertEqual(doc.obligation_type, "Licence")

	def test_rent_defaults(self):
		doc = self._new_doc(compliance_name="Test", is_rent=1)
		doc.apply_type_defaults()
		self.assertEqual(doc.category, "Rent & Lease")
		self.assertEqual(doc.obligation_type, "Agreement")

	def test_insurance_defaults(self):
		doc = self._new_doc(compliance_name="Test", is_insurance=1)
		doc.apply_type_defaults()
		self.assertEqual(doc.category, "Insurance / Risk Transfer")
		self.assertEqual(doc.obligation_type, "Agreement")

	def test_doctor_requires_name(self):
		doc = self._new_doc(compliance_name="Test", is_doctor=1)
		self.assertRaises(frappe.ValidationError, doc.validate_type_details)

	def test_vehicle_requires_registration(self):
		doc = self._new_doc(compliance_name="Test", is_vehicle=1)
		self.assertRaises(frappe.ValidationError, doc.validate_type_details)
