import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bindResultUpdates, bindRetailerClicks, compareQuotes } from '../src/reader/compare.js';
import { renderComparison } from '../src/reader/page.ts';
import { cards } from '../src/cards.ts';

const pickup = { seller: 'Pickup', base: '3052.00', plan: '216.91', eligibility: 'confirmed' };
const delivery = { seller: 'Delivery', base: '3105.00', plan: '', eligibility: 'confirmed' };

test('rank comparable checkout totals, report gaps, and handle ties to the cent', () => {
  assert.match(compareQuotes([delivery, pickup], false), /Pickup.*\$3,052\.00.*Delivery.*\$53\.00 more/);
  assert.match(compareQuotes([pickup, { ...delivery, base: pickup.base }], false), /tie at \$3,052\.00/);
  assert.match(compareQuotes([pickup, { ...delivery, plan: '163.90' }], true), /Delivery.*\$3,268\.90.*\$0\.01 more/);
});

test('ranks repeat-seller quotes by their original option numbers', () => {
  const empty = { seller: '', base: '', plan: '', eligibility: 'pending' };
  const result = compareQuotes([{ ...delivery, seller: 'Pickup' }, empty, { ...pickup, seller: 'pickup' }], false);
  assert.match(result, /pickup \(Option 3\) has the lowest confirmed total at \$3,052\.00/);
  assert.match(result, /Pickup \(Option 1\) is \$3,105\.00 \(\$53\.00 more\)/);
});

test('identifies each option in a repeat-seller tie', () => {
  const result = compareQuotes([pickup, { ...pickup }], false);
  assert.match(result, /Pickup \(Option 1\) and Pickup \(Option 2\) tie at \$3,052\.00/);
});

test('identifies repeat-seller options in exclusion notes', () => {
  const result = compareQuotes([pickup, { ...pickup, eligibility: 'unavailable' }], false);
  assert.match(result, /^Pickup \(Option 1\) is the only confirmed total/);
  assert.match(result, /Pickup \(Option 2\): unavailable by your deadline\./);
});

test('unknown amounts and ineligible quotes cannot become the cheapest confirmed option', () => {
  for (const eligibility of ['pending', 'unavailable', 'different', 'excluded']) {
    assert.match(compareQuotes([{ ...pickup, eligibility }, delivery], false), /Delivery is the only confirmed/);
  }
  assert.match(compareQuotes([pickup, delivery], true), /Pickup is the only confirmed.*\$3,268\.91\.[\s\S]*Delivery: enter the protection quote/);
  assert.match(compareQuotes([{ ...pickup, base: '' }], false), /enter the checkout total/);
  // A zero checkout total is a slip, not a quote, and may not win. A zero plan is a real answer.
  assert.match(compareQuotes([{ ...pickup, base: '0', plan: '0' }, delivery], false), /^Delivery is the only confirmed total[\s\S]*Pickup: enter the checkout total/);
  assert.match(compareQuotes([{ ...pickup, base: '0.00' }], false), /Pickup: enter the checkout total/);
  assert.match(compareQuotes([{ ...pickup, plan: '0' }], true), /at \$3,052\.00/);
});

test('totals written the way checkouts print them are ranked, and malformed ones are unknown, never zero', () => {
  for (const base of ['$3,052.00', '3,052.00', '$ 3052', ' 3052.00 ']) {
    assert.match(compareQuotes([{ ...pickup, base }, delivery], false), /Pickup has the lowest confirmed total at \$3,052\.00/, base);
  }
  for (const base of ['3,05.00', '$', '30,52', '1,234,567,890.00', '-3052', '3052.001', 'N/A']) {
    assert.match(compareQuotes([{ ...pickup, base }, delivery], false), /Pickup: enter the checkout total/, base);
  }
});

test('a quote that is not confirmed is reported by its status whatever its total says', () => {
  const result = compareQuotes([{ ...pickup, base: 'N/A', eligibility: 'unavailable' }, delivery], false);
  assert.match(result, /^Delivery is the only confirmed total/);
  assert.match(result, /Pickup: unavailable by your deadline\./);
});

test('a plan typed before protection was switched off does not turn an empty row into a note', () => {
  const leftover = { seller: '', base: '', plan: '100', eligibility: 'pending' };
  assert.doesNotMatch(compareQuotes([pickup, delivery, leftover], false), /Option 3/);
  assert.match(compareQuotes([pickup, delivery, leftover], true), /Option 3: confirm the item/);
});

test('the worksheet counts a retailer click for its card and sends no quote', async () => {
  const listeners = {};
  const root = { addEventListener: (type, listener) => { listeners[type] = listener; } };
  const beacons = [];
  const agent = { sendBeacon: (url, body) => { beacons.push([url, body]); return true; } };
  bindRetailerClicks(root, 'scarlett-2i2', agent);
  const link = { dataset: { event: 'retailer_click' } };
  listeners.click({ target: { closest: () => link } });
  listeners.auxclick({ button: 1, target: { closest: () => link } });
  listeners.click({ target: { closest: () => null } });
  assert.equal(beacons.length, 2);
  assert.equal(beacons[0][0], '/api/events');
  assert.deepEqual(JSON.parse(await beacons[0][1].text()), { cardId: 'scarlett-2i2', event: 'retailer_click' });

  const html = renderComparison({ ...cards[0], id: 'interface/test' }, 'live');
  assert.match(html, /<a class="source" href="[^"]+"[^>]*data-event="retailer_click">Check price at/);
  assert.match(html, /<form id="quote-comparison" data-card-id="interface\/test" hidden>/);
  assert.doesNotMatch(html, /pattern=/);
});

test('after the first comparison the result follows committed changes, never keystrokes', () => {
  const form = new EventTarget();
  const result = { textContent: '' };
  let updates = 0;
  bindResultUpdates(form, result, () => { updates += 1; result.textContent = 'Pickup is the only confirmed total at $3,052.00.'; });

  form.dispatchEvent(new Event('change'));
  assert.equal(updates, 0, 'nothing is compared before the shopper asks');

  const submit = new Event('submit', { cancelable: true });
  form.dispatchEvent(submit);
  assert.equal(submit.defaultPrevented, true);
  assert.equal(updates, 1);

  // Typing "2,799.99" passes through "2" and "2,": neither may be ranked or announced.
  form.dispatchEvent(new Event('input'));
  assert.equal(updates, 1);
  form.dispatchEvent(new Event('change'));
  assert.equal(updates, 2);
});

test('a ranking that includes extra protection says so', () => {
  const insured = { ...delivery, plan: '163.90' };
  assert.match(compareQuotes([pickup, insured], true), /^Delivery has the lowest confirmed total with extra protection at \$3,268\.90\./);
  assert.match(compareQuotes([pickup, delivery], true), /^Pickup is the only confirmed total with extra protection at \$3,268\.91\./);
  assert.match(compareQuotes([pickup, { ...pickup, seller: 'Other' }], true), /^Pickup and Other tie at \$3,268\.91 with extra protection\./);
  assert.doesNotMatch(compareQuotes([pickup, insured], false), /extra protection/);
});

test('the worksheet and the skill calculator agree on the same quote', () => {
  const helper = fileURLToPath(new URL('../.agents/skills/compare-purchase-options/scripts/quote-totals.mjs', import.meta.url));
  const quote = { name: 'Pickup', itemCents: 280000, taxCents: 25200, shippingCents: 0, feesCents: 0, planIncrementCents: 21691 };
  const run = spawnSync(process.execPath, [helper], { input: JSON.stringify([quote]), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const [{ baseCents, protectedCents }] = JSON.parse(run.stdout);
  const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  const row = { seller: 'Pickup', base: '3052.00', plan: '216.91', eligibility: 'confirmed' };
  assert.ok(compareQuotes([row], false).includes(`at ${usd(baseCents)}.`));
  assert.ok(compareQuotes([row], true).includes(`at ${usd(protectedCents)}.`));
});

test('every seller tied for second place is named', () => {
  const mail = { ...delivery, seller: 'Mail' };
  assert.match(compareQuotes([delivery, pickup, mail], false), /Pickup has the lowest confirmed total at \$3,052\.00\. Delivery and Mail are \$3,105\.00 \(\$53\.00 more\)\./);
});

test('a row holding only spaces is still an empty row', () => {
  const spaces = { seller: '', base: '  ', plan: ' ', eligibility: 'pending' };
  assert.doesNotMatch(compareQuotes([pickup, delivery, spaces], false), /Option 3/);
  assert.doesNotMatch(compareQuotes([pickup, delivery, spaces], true), /Option 3/);
});
