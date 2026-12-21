import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateLandedCosts } from '../src/reader/landed-costs.js';

const pair = {
  homeCurrency: 'USD', homeCents: 10000, foreignCurrency: 'JPY', foreignCents: 1200000, convertedCents: 8000,
};
const charges = {
  'local-shipping': '5', 'local-tax': '8.5', 'local-other': '0',
  'import-shipping': '10', 'import-tax': '6.2', 'import-duty': '3', 'import-other': '2.50', 'import-fx': '2.75',
  'import-vat': '0',
};

test('landed costs add each charge once and apply the card percentage only to the converted item', () => {
  assert.deepEqual(estimateLandedCosts(pair, charges), {
    local: 11350, imported: 10390, fee: 220, missing: [], invalid: [], exportItem: 8000, difference: -960, breakEven: 3350,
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
  assert.equal(estimateLandedCosts(pair, {}).missing.length, 9);
  const zeros = Object.fromEntries(Object.keys(charges).map(key => [key, '0']));
  assert.equal(estimateLandedCosts(pair, zeros).difference, -2000);
});

test('invalid charges and percentages never produce a comparison', () => {
  for (const raw of ['-1', '+1', '1e3', '1.005', '1.', '1,000', '1,5%', 'NaN', '10000000000']) {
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
  const whole = { ...charges, 'import-fx': '1', 'local-tax': '1', 'import-tax': '50', 'import-other': '0', 'import-vat': '0' };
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
  assert.ok(estimateLandedCosts(euro, {}).missing.includes('import-duty'));
});

test('two local offers need neither duty nor card conversion', () => {
  const local = { ...pair, homeMarket: 'US', foreignMarket: 'US', foreignCurrency: 'USD', foreignCents: 8000 };
  assert.equal(estimateLandedCosts(local, {}).missing.length, 6);
  assert.equal(estimateLandedCosts(local, charges).imported, 9870);
});

test('a pasted charge keeps its value: surrounding spaces, a percent sign on the fee and a decimal comma', () => {
  const pasted = { ...charges, 'import-shipping': ' 10 ', 'local-tax': '8,5', 'import-other': '2,50', 'import-fx': '2.75 %' };
  assert.deepEqual(estimateLandedCosts(pair, pasted), estimateLandedCosts(pair, charges));
  assert.equal(estimateLandedCosts(pair, { ...charges, 'import-fx': '2,75%' }).fee, 220);
  // Whitespace alone is still a blank, not an invalid entry.
  assert.deepEqual(estimateLandedCosts(pair, { ...charges, 'import-shipping': '  ' }).missing, ['import-shipping']);
  // A comma followed by three digits could be a thousands separator, so it stays invalid, and only the fee takes %.
  for (const [field, raw] of [['import-shipping', '1,000'], ['import-shipping', '1,000.50'], ['import-shipping', '1.234,56'],
    ['import-shipping', '5%'], ['import-fx', '%3'], ['import-fx', '3%%']]) {
    assert.deepEqual(estimateLandedCosts(pair, { ...charges, [field]: raw }).invalid, [field], raw);
  }
});

test('EU market labels require explicit confirmation before duty can be omitted', () => {
  const eu = { ...pair, homeCurrency: 'EUR', foreignCurrency: 'EUR', foreignCents: 8000, homeMarket: 'FR', foreignMarket: 'DE' };
  const fields = estimateLandedCosts(eu, {}).missing;
  assert.ok(fields.includes('import-duty'));
  const confirmed = { ...charges, 'eu-circulation': true };
  assert.equal(estimateLandedCosts(eu, charges).imported, 10170);
  assert.equal(estimateLandedCosts(eu, confirmed).imported, 9870);
  assert.ok(estimateLandedCosts(eu, { 'eu-circulation': 'true' }).missing.includes('import-duty'));
  assert.ok(!fields.includes('import-fx'));
  const outside = { ...eu, homeMarket: 'FR', foreignMarket: 'GB', foreignCurrency: 'GBP' };
  assert.ok(estimateLandedCosts(outside, { 'eu-circulation': true }).missing.includes('import-duty'));
});

test('a foreign price that includes VAT is reduced by the stated rate before fees, totals and break-even', () => {
  const gb = { homeCurrency: 'USD', homeCents: 10000, foreignCurrency: 'GBP', foreignCents: 9600, convertedCents: 12000,
    homeMarket: 'US', foreignMarket: 'GB' };
  const values = { ...charges, 'import-vat': '20' };
  const result = estimateLandedCosts(gb, values);
  // USD 120.00 including 20% VAT is USD 100.00 before VAT; the 2.75% fee applies to that amount.
  assert.equal(result.exportItem, 10000);
  assert.equal(result.fee, 275);
  assert.equal(result.imported, 10000 + 1000 + 620 + 300 + 250 + 275);
  assert.equal(result.breakEven, 11350 - 10000);
  // Rounds half up once, to whole yen for a yen home price.
  const yen = { homeCurrency: 'JPY', homeCents: 200000, foreignCurrency: 'GBP', foreignCents: 600, convertedCents: 105000,
    homeMarket: 'JP', foreignMarket: 'GB' };
  const whole = { 'local-shipping': '0', 'local-tax': '0', 'local-other': '0', 'import-shipping': '0', 'import-tax': '0',
    'import-duty': '0', 'import-other': '0', 'import-fx': '0', 'import-vat': '10' };
  assert.equal(estimateLandedCosts(yen, whole).exportItem, 95500);
  // A blank rate is unknown like any charge; 0 leaves the price unchanged; over 100% is refused.
  const { 'import-vat': _, ...noVat } = charges;
  assert.deepEqual(estimateLandedCosts(gb, noVat).missing, ['import-vat']);
  assert.equal(estimateLandedCosts(gb, { ...values, 'import-vat': '0' }).exportItem, 12000);
  assert.deepEqual(estimateLandedCosts(gb, { ...values, 'import-vat': '100.01' }).invalid, ['import-vat']);
  // Two offers in the same market carry the same tax rules, so there is nothing to remove.
  const local = { ...gb, foreignMarket: 'US', foreignCurrency: 'USD', foreignCents: 12000 };
  assert.ok(!estimateLandedCosts(local, {}).missing.includes('import-vat'));
});
