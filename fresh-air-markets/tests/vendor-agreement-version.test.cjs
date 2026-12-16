const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validatePortalApplication, VENDOR_AGREEMENT_VERSION } = require('../.test-build/portal-intake.js');
const { PREVIOUS_VENDOR_AGREEMENT_VERSION } = require('../.test-build/vendor-agreement-version.js');

test('intake only accepts the current vendor agreement version', () => {
  const payload = {
    registrationType: 'Vendor', firstName: 'Example', lastName: 'Vendor', email: 'vendor@example.com',
    phone: '555-0100', businessName: 'Example stand', vendorCategory: 'Produce',
    dates: ['2027-01-02'], agreementAccepted: true, signatureName: 'Example Vendor',
  };
  assert.equal(validatePortalApplication({ ...payload, agreementVersion: VENDOR_AGREEMENT_VERSION }).ok, true);
  for (const version of [undefined, PREVIOUS_VENDOR_AGREEMENT_VERSION, 'unknown']) {
    const result = validatePortalApplication({ ...payload, agreementVersion: version });
    assert.equal(result.ok, false);
    assert.match(result.errors.join(' '), /review the current agreement/);
  }
});
