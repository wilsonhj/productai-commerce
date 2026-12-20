import assert from 'node:assert/strict';
import { test } from 'node:test';
import { context, truthStub, withTruth } from './fixtures/case-server.ts';

test('a postal code split between a product URL and adjacent claim text blocks preview and approval', async t => {
  const stub = truthStub();
  const { call, caseId, client } = await withTruth(stub, {
    context: { ...context, destination: { country: 'GB', postalCode: 'SW1A 1AA' } },
  });
  t.after(() => client.close());

  // The last part of this sample postcode sits outside the URL in the claim.
  for (const claim of ['Laptop https://shop.example/zip/SW1A 1AA', 'Laptop https://SHOP.EXAMPLE/zip/SW1A  1AA']) {
    for (const approved of [undefined, claim]) {
      const result = await call('case_check_claim', { caseId, claim, ...(approved ? { approved } : {}) });
      assert.equal(result.isError, true);
      assert.equal(result.data.error, 'invalid_input');
      assert.match(result.data.message, /the postal code/);
      assert.deepEqual(stub.sent, []);
    }
  }

  const claim = 'Laptop https://shop.example/models/MX2026 supports two displays';
  const preview = await call('case_check_claim', { caseId, claim });
  assert.equal(preview.data.claim, claim);
  assert.deepEqual(stub.sent, []);
  assert.equal((await call('case_check_claim', { caseId, claim, approved: preview.data.claim })).isError, false);
  assert.deepEqual(stub.sent, [{ tool: 'check', claim, category: 'laptops' }]);
});

test('a decoded delimiter cannot hide a postal code behind a dot segment in a product link', async t => {
  const stub = truthStub();
  const { call, caseId, client } = await withTruth(stub, {
    context: { ...context, destination: { country: 'US', postalCode: '92780' } },
  });
  t.after(() => client.close());

  for (const path of ['a%3F/92/x/%252e%252e/780', 'a%23/92/x/%252e%252e/780', 'a%253F/92/x/%25252e%25252e/780']) {
    const claim = 'Laptop https://shop.example/' + path;
    for (const approved of [undefined, claim]) {
      const result = await call('case_check_claim', { caseId, claim, approved });
      assert.equal(result.data.error, 'invalid_input', path);
      assert.deepEqual(stub.sent, []);
    }
  }

  // The same encoding is valid when resolving the path leaves a different number.
  const claim = 'Laptop https://shop.example/a%3F/92/x/%252e%252e/781';
  const preview = await call('case_check_claim', { caseId, claim });
  assert.equal(preview.data.claim, claim);
  assert.deepEqual(stub.sent, []);
  assert.equal((await call('case_check_claim', { caseId, claim, approved: claim })).isError, false);
  assert.deepEqual(stub.sent, [{ tool: 'check', claim, category: 'laptops' }]);
});
