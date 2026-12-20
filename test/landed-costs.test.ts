import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateLandedCosts } from '../src/reader/landed-costs.js';

const pair = {
  homeCurrency: 'USD', homeCents: 10000, foreignCurrency: 'JPY', foreignCents: 1200000, convertedCents: 8000,
};
const charges = {
  'local-shipping': '5', 'local-tax': '8.5', 'local-other': '0',
  'import-shipping': '10', 'import-tax': '6.2', 'import-duty': '3', 'import-other': '2.50', 'import-fx': '2.75',
};

test('landed costs add each charge once and apply the card percentage only to the converted item', () => {
  assert.deepEqual(estimateLandedCosts(pair, charges), {
    local: 11350, imported: 10390, fee: 220, missing: [], invalid: [], difference: -960, breakEven: 3350,
  });
  const rerated = estimateLandedCosts({ ...pair, convertedCents: 12000 }, charges);
  assert.equal(rerated.fee, 330);
  assert.equal(rerated.difference, 3150);
  assert.equal(rerated.breakEven, -650);
  const tied = estimateLandedCosts(pair, { ...charges, 'import-duty': '12.60' });
  assert.equal(tied.difference, 0);
});

test('every blank charge withholds its total and the comparison, including after an estimate', () => {
  for (const field of Object.keys(charges)) {
    const result = estimateLandedCosts(pair, { ...charges, [field]: '' });
    assert.deepEqual(result.missing, [field]);
    assert.equal(result.difference, null);
    assert.equal(result.breakEven, null);
    assert.equal(result.imported, field.startsWith('local') ? 10390 : null);
    assert.equal(result.local, field.startsWith('import') ? 11350 : null);
  }
  assert.equal(estimateLandedCosts(pair, {}).missing.length, 8);
  const zeros = Object.fromEntries(Object.keys(charges).map(key => [key, '0']));
  assert.equal(estimateLandedCosts(pair, zeros).difference, -2000);
});

test('invalid charges and percentages never produce a comparison', () => {
  for (const raw of ['-1', '+1', '1e3', '1.005', '1.', '1,000', ' ', 'NaN', '10000000000']) {
    const result = estimateLandedCosts(pair, { ...charges, 'import-shipping': raw, 'local-tax': raw });
    assert.deepEqual(result.invalid, ['local-tax', 'import-shipping']);
    assert.equal(result.local, null);
    assert.equal(result.imported, null);
    assert.equal(result.difference, null);
  }
  const invalid = estimateLandedCosts(pair, { ...charges, 'import-fx': '100.01' });
  assert.deepEqual(invalid.invalid, ['import-fx']);
  assert.equal(invalid.fee, null);
  assert.equal(invalid.imported, null);
});

test('card fees round half up in home currency, including whole yen and large products', () => {
  const values = { ...charges, 'import-fx': '0.01' };
  assert.equal(estimateLandedCosts({ ...pair, convertedCents: 5000 }, values).fee, 1);
  assert.equal(estimateLandedCosts({ ...pair, convertedCents: 4999 }, values).fee, 0);
  const yen = {
    homeCurrency: 'JPY', homeCents: 200000, foreignCurrency: 'USD', foreignCents: 700, convertedCents: 105000,
  };
  const whole = { ...charges, 'import-fx': '1', 'local-tax': '1', 'import-tax': '50', 'import-other': '0' };
  const result = estimateLandedCosts(yen, whole);
  assert.equal(result.fee, 1100);
  assert.equal(result.imported, 112400);
  assert.deepEqual(estimateLandedCosts(yen, charges).invalid, ['local-tax', 'import-tax', 'import-other']);
  const large = estimateLandedCosts({ ...pair, convertedCents: 999999995001 }, { ...charges, 'import-fx': '99.99' });
  assert.equal(large.fee, 999899995001);
});

test('same-currency imports retain duty but omit conversion fees', () => {
  const euro = { ...pair, homeCurrency: 'EUR', foreignCurrency: 'EUR', foreignCents: 8000 };
  const result = estimateLandedCosts(euro, charges);
  assert.equal(result.imported, 10170);
  assert.equal(result.fee, null);
  assert.deepEqual(estimateLandedCosts(euro, {}).missing.slice(-1), ['import-duty']);
});

test('two local offers need neither duty nor card conversion', () => {
  const local = { ...pair, homeMarket: 'US', foreignMarket: 'US', foreignCurrency: 'USD', foreignCents: 8000 };
  assert.equal(estimateLandedCosts(local, {}).missing.length, 6);
  assert.equal(estimateLandedCosts(local, charges).imported, 9870);
});
