import assert from 'node:assert/strict';
import test from 'node:test';
import { createStockTracker } from '../src/reader/stock.js';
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

test('invalid or example price updates cannot change a copied listing', async () => {
  const update = { url: 'https://shop.example/item', stock: 'in_stock', checkedAt: '2026-12-01T18:20:00Z',
    currency: 'USD', priceCents: 12000 };
  const calls: unknown[][] = [];
  const submit = async (mode: string, priceUpdates: unknown) => {
    const form = researchForm(async () => Response.json({ mode, options: [], evidence: [], priceUpdates }), mode, rows => calls.push(rows));
    await form.submit();
    return form.status.textContent;
  };
  await submit('fixture', [update]);
  for (const invalid of [[null], [{ ...update, priceCents: 0 }], [{ ...update, priceCents: 1.25 }],
    [{ ...update, currency: 'CAD' }], [{ ...update, checkedAt: 'invalid' }]]) {
    assert.match(await submit('live', invalid), /response could not be read/);
  }
  assert.deepEqual(calls, []);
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

test('the tracker keeps the newest priced or stock observation of each listing for copied worksheet rows', () => {
  const tracker = createStockTracker();
  const url = 'https://shop.example/item';
  const checked = { url, stock: 'in_stock', currency: 'USD', priceCents: 259900, exportFrom: 'DE', checkedAt: '2026-12-01T18:20:00Z' };
  tracker.update([checked]);
  assert.deepEqual(tracker.latest('https://www.shop.example/item/'), { ...checked, time: Date.parse(checked.checkedAt) });
  // An older, same-time, undated or inconclusive reply never replaces it.
  for (const update of [{ ...checked, priceCents: 1, checkedAt: '2026-12-01T18:19:00Z' }, { ...checked, priceCents: 1 },
    { ...checked, priceCents: 1, checkedAt: 'invalid' }, { url, stock: 'unknown', checkedAt: '2026-12-01T18:30:00Z' }]) {
    tracker.update([update]);
    assert.equal(tracker.latest(url)?.priceCents, 259900);
  }
  tracker.update([{ url, stock: 'unknown', currency: 'USD', priceCents: 289900, checkedAt: '2026-12-01T18:31:00Z' }]);
  assert.equal(tracker.latest(url)?.priceCents, 289900);
  assert.equal(tracker.latest(url)?.exportFrom, undefined);
  assert.equal(tracker.soldOut(url), false);
  tracker.update([{ url, stock: 'out_of_stock', checkedAt: '2026-12-01T18:32:00Z' }]);
  assert.equal(tracker.latest(url)?.stock, 'out_of_stock');
  assert.equal(tracker.latest('https://shop.example/other'), undefined);
});

test('live research forwards priced retailer observations alongside stock-only updates, so a copied listing sees a new price', async () => {
  const priced = { title: 'Model', merchant: 'Shop', url: 'https://shop.example/item', stock: 'in_stock',
    priceCents: 289900, currency: 'USD', checkedAt: '2026-12-01T18:20:00Z', relation: 'matching_title' };
  const stockOnly = { url: 'https://shop.example/item', stock: 'in_stock', checkedAt: '2026-12-01T18:20:00Z' };
  const filtered = { url: 'https://shop.example/other', stock: 'out_of_stock', checkedAt: '2026-12-01T18:20:00Z' };
  const calls: Record<string, unknown>[][] = [];
  const answer = { mode: 'live', options: [], evidence: [], retailerObservations: [priced], stockUpdates: [stockOnly, filtered] };
  await researchForm(async () => Response.json(answer), 'live', rows => calls.push(rows)).submit();
  assert.equal(calls.length, 1);
  const tracker = createStockTracker();
  tracker.update(calls[0]);
  assert.equal(tracker.latest('https://shop.example/item')?.priceCents, 289900);
  assert.equal(tracker.soldOut('https://shop.example/other'), true);
});
