import assert from 'node:assert/strict';
import test from 'node:test';
import { compareQuotes } from '../src/reader/compare.js';

const pickup = { seller: 'Pickup', base: '3052.00', plan: '216.91', eligibility: 'confirmed' };
const delivery = { seller: 'Delivery', base: '3105.00', plan: '', eligibility: 'confirmed' };

test('rank comparable checkout totals, report gaps, and handle ties to the cent', () => {
  assert.match(compareQuotes([delivery, pickup], false), /Pickup.*\$3,052\.00.*Delivery.*\$53\.00 more/);
  assert.match(compareQuotes([pickup, { ...delivery, base: pickup.base }], false), /tie at \$3,052\.00/);
  assert.match(compareQuotes([pickup, { ...delivery, plan: '163.90' }], true), /Delivery.*\$3,268\.90.*\$0\.01 more/);
});

test('unknown amounts and ineligible quotes cannot become the cheapest confirmed option', () => {
  for (const eligibility of ['pending', 'unavailable', 'different', 'excluded']) {
    assert.match(compareQuotes([{ ...pickup, eligibility }, delivery], false), /Delivery is the only confirmed/);
  }
  assert.match(compareQuotes([pickup, delivery], true), /Pickup is the only confirmed.*\$3,268\.91\.[\s\S]*Delivery: enter the protection quote/);
  assert.match(compareQuotes([{ ...pickup, base: '' }], false), /enter the checkout total/);
  assert.match(compareQuotes([{ ...pickup, base: '0', plan: '0' }], true), /at \$0\.00/);
});
