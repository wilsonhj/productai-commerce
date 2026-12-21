import assert from 'node:assert/strict';
import test from 'node:test';
import { renderLandedCosts } from '../src/reader/landed-costs.js';
import { page, pair } from './fixtures/landed-costs.ts';

test('a new rate for the same offers keeps entered charges, recalculates the totals and asks for a recheck', t => {
  const { root, input, type, result, press } = page(t);
  renderLandedCosts(root, pair, pair.key);
  type('import-fx', '3');
  type('import-shipping', '20');
  press('Set blank charges to zero');
  assert.match(result(), /USD\s420\.00 lower/);
  assert.doesNotMatch(root.text, /rate changed/);
  renderLandedCosts(root, { ...pair, convertedCents: 187500 }, pair.key);
  assert.equal(input('import-shipping').value, '20');
  assert.match(result(), /USD\s548\.75 lower/);
  assert.match(root.text, /The rate changed\. Recheck tax, duty and fees/);
});

test('charges are forgotten once either offer changes, even if the same offers return', t => {
  const { root, input, type } = page(t);
  renderLandedCosts(root, pair, pair.key);
  type('import-shipping', '20');
  renderLandedCosts(root, null, 'us|gb');
  assert.equal(root.hidden, true);
  renderLandedCosts(root, pair, pair.key);
  assert.equal(input('import-shipping').value, '');
  // A rate refresh that briefly withdraws the same pair keeps them.
  type('import-shipping', '20');
  renderLandedCosts(root, null, pair.key);
  renderLandedCosts(root, pair, pair.key);
  assert.equal(input('import-shipping').value, '20');
  // A different price arriving directly, with no withdrawal in between, also starts blank.
  renderLandedCosts(root, { ...pair, key: 'us|jp|310000', foreignCents: 31000000, convertedCents: 206667 }, 'us|jp|310000');
  assert.equal(input('import-shipping').value, '');
});

test('blank-to-zero fills whitespace too, and a bad percentage is not described as a currency amount', t => {
  const { root, input, type, result, press } = page(t);
  renderLandedCosts(root, { ...pair, homeCurrency: 'JPY', foreignCurrency: 'USD', homeCents: 37500000 }, pair.key);
  type('import-shipping', '   ');
  press('Set blank charges to zero');
  assert.equal(input('import-shipping').value, '0');
  type('import-fx', '2.5.0');
  assert.match(result(), /percentages from 0 to 100/);
  assert.doesNotMatch(result(), /whole yen/);
});
