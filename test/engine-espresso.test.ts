import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compareCase } from '../src/engine/case.ts';
import { checkoutBrief } from '../src/engine/server.ts';
import { parseCase } from '../src/engine/load.ts';

// A second kind of purchase, with invented sellers and amounts: delivery instead of pickup, a discount,
// a required protection plan, a gift card paid later, an open-box unit and a sold-out seller. It keeps the
// engine honest about products that are not the laptop case.
const text = readFileSync(new URL('./fixtures/cases/espresso-example.json', import.meta.url), 'utf8');
const reference = readFileSync(new URL('../.agents/skills/compare-purchase-options/references/espresso-us.md', import.meta.url), 'utf8');
const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

test('with protection required, the discounted seller leads and the saving is between two confirmed totals', () => {
  const result = compareCase(parseCase(text));
  assert.deepEqual(result.ranked.map(a => [a.path, a.totalCents]), [['kitchen-a', 161695], ['maker-direct', 189027]]);
  assert.deepEqual([result.first, result.fallback, result.savingCents], ['kitchen-a', 'maker-direct', 27332]);
  assert.deepEqual(result.provisional, []);
});

test('each other path is held back for its own reason', () => {
  const result = compareCase(parseCase(text));
  assert.deepEqual(Object.fromEntries(result.unranked.map(a => [a.path, a.reason])), {
    'big-box-match': 'excluded', 'outlet-open-box': 'alternative', club: 'sold_out', 'shop-c': 'missing_line',
  });
  assert.deepEqual(result.unranked.find(a => a.path === 'shop-c')!.missing, ['plan']);
});

test('a gift card paid later is shown beside the total and never reduces what is paid at checkout', () => {
  const maker = compareCase(parseCase(text)).ranked.find(a => a.path === 'maker-direct')!;
  assert.deepEqual([maker.creditCents, maker.outOfPocketCents, maker.totalCents], [20000, 189027, 189027]);
});

test('without the protection plan the same case ranks on hardware totals and the missing plan no longer matters', () => {
  const c = parseCase(text);
  c.context.withProtection = false;
  const result = compareCase(c);
  assert.deepEqual(result.ranked.map(a => [a.path, a.totalCents]), [['kitchen-a', 148795], ['shop-c', 156516], ['maker-direct', 179127]]);
});

test('after the holiday blackout the match stays on hold until the competitor confirms ready stock', () => {
  const c = parseCase(text);
  c.context.purchaseOn = '2026-12-28';
  assert.equal(compareCase(c).first, null);
  c.evidence['e-quotes'].observedAt = '2026-12-28T17:00:00Z';
  const waiting = compareCase(c);
  assert.deepEqual(waiting.provisional, []);
  assert.equal(waiting.unranked.find(a => a.path === 'big-box-match')!.reason, 'match_unavailable');
  c.paths.find(p => p.id === 'kitchen-a')!.fulfilment.stock = 'ready';
  const result = compareCase(c);
  assert.deepEqual(result.provisional.map(a => [a.path, a.totalCents, a.estimated]), [['big-box-match', 163695, ['item', 'tax']]]);
  assert.equal(result.first, 'kitchen-a');
});

test('the worked example in the skill quotes the totals the engine gives', () => {
  for (const cents of [161695, 189027, 27332]) assert.ok(reference.includes(dollars(cents)), dollars(cents));
});

test('an unknown stock level keeps the quote visible without winning or creating a saving', () => {
  const c = parseCase(text);
  c.paths[0].fulfilment = { method: 'delivery', stock: 'unknown' };
  const result = compareCase(c);
  assert.deepEqual([result.first, result.fallback, result.savingCents], ['maker-direct', null, null]);
  const held = result.unranked.find(a => a.path === 'kitchen-a')!;
  assert.deepEqual([held.totalCents, held.reason], [161695, 'unknown_stock']);
  assert.match(held.nextCheck!, /confirm stock/i);
  assert.deepEqual(result.provisional, []);
});

test('store-level evidence cannot confirm a credit in a comparison or checkout brief, even with stock on hold', () => {
  for (const unknownStock of [true, false]) {
    const c = parseCase(text);
    const seller = c.paths[0];
    c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
    seller.lines.push({ kind: 'credit', cents: 49900, status: 'confirmed', redeem: 'same_transaction', evidence: 'weak' });
    if (unknownStock) seller.fulfilment = { method: 'delivery', stock: 'unknown' };
    const assessment = compareCase(c).unranked.find(a => a.path === seller.id)!;
    const brief = checkoutBrief(c, seller.id) as typeof assessment;
    for (const row of [assessment, brief]) {
      assert.equal(row.reason, unknownStock ? 'unknown_stock' : 'unconfirmed_amount');
      assert.equal(row.totalCents, 161695);
      assert.deepEqual([row.creditCents, row.outOfPocketCents], [null, null]);
      assert.deepEqual(row.unconfirmed, ['credit']);
      assert.match(row.nextCheck!, /credit/);
      if (unknownStock) assert.match(row.nextCheck!, /stock/);
    }
  }
});
