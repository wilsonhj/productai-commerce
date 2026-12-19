import assert from 'node:assert/strict';
import test from 'node:test';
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
