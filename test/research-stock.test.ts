import assert from 'node:assert/strict';
import test from 'node:test';
import { createStockTracker } from '../src/reader/compare.js';
import { researchForm } from './fixtures/research-form.ts';

test('refresh stock after live research only from direct retailer observations', async () => {
  const page = { title: 'Model', merchant: 'Shop', url: 'https://shop.example/item', stock: 'out_of_stock',
    priceCents: 12300, currency: 'EUR', checkedAt: '2026-12-01T18:20:00Z', relation: 'matching_title' };
  const calls: unknown[][] = [];
  const answer = { mode: 'live', options: [], evidence: [], retailerObservations: [page] };
  const form = researchForm(async () => Response.json(answer), 'live', rows => calls.push(rows));
  await form.submit();
  assert.deepEqual(calls, [[page]]);
  answer.retailerObservations = [];
  await form.submit();
  assert.equal(calls.length, 1);
});

test('live research forwards stock changes even without a displayed seller price', async () => {
  const update = { url: 'https://shop.example/item', stock: 'out_of_stock', checkedAt: '2026-12-01T18:20:00Z' };
  const calls: unknown[][] = [];
  const answer = { mode: 'live', options: [], evidence: [], stockUpdates: [update] };
  await researchForm(async () => Response.json(answer), 'live', rows => calls.push(rows)).submit();
  assert.deepEqual(calls, [[update]]);
  await researchForm(async () => Response.json({ ...answer, mode: 'fixture' }), 'fixture', rows => calls.push(rows)).submit();
  for (const invalid of [[null], { length: 1 }, [{ ...update, checkedAt: 'invalid' }]]) {
    const bad = researchForm(async () => Response.json({ ...answer, stockUpdates: invalid }), 'live', rows => calls.push(rows));
    await bad.submit();
    assert.match(bad.status.textContent, /response could not be read/);
  }
  assert.equal(calls.length, 1);
});

test('research and retailer replies apply the newest known stock per listing, with sold out winning ties', () => {
  const tracker = createStockTracker();
  const url = 'https://shop.example/item';
  const sold = { url, stock: 'out_of_stock', checkedAt: '2026-12-01T18:20:00Z' };
  const available = { url, stock: 'in_stock', checkedAt: '2026-12-01T18:19:00Z' };
  tracker.update([sold]);
  for (const update of [available, { ...available, checkedAt: '2026-12-01T19:20:00+01:00' },
    { ...available, checkedAt: 'invalid' }, { ...sold, stock: 'unknown', checkedAt: '2026-12-01T18:22:00Z' }]) {
    tracker.update([update]);
    assert.equal(tracker.soldOut('https://www.SHOP.example/item/#details'), true);
    assert.equal(tracker.soldOut('https://shop.example/other'), false);
  }
  tracker.update([{ ...available, checkedAt: '2026-12-01T18:21:00Z' }]);
  tracker.update([sold]);
  assert.equal(tracker.soldOut(url), false);
  tracker.update([{ ...sold, checkedAt: '2026-12-01T18:21:00Z' }]);
  assert.equal(tracker.soldOut(url), true);
});
