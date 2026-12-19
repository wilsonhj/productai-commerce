import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { createComparisonAdvisor } from '../src/comparison-ai.ts';
import type { ComparisonAdapter } from '../src/comparison.ts';
import { withRetailerObservations } from '../src/research-retailers.ts';
import { researchForm } from './fixtures/research-form.ts';

const sony = cards.find(row => row.id === 'sony-a7-v')!;
const nord = cards.find(row => row.id === 'nord-electro-7-hp')!;
const search: ComparisonAdapter = async () => ({ mode: 'live', options: [], evidence: [], notice: '' });
const row = { merchant: 'Example', url: 'https://store.example/model', currency: 'USD' as const,
  stock: 'in_stock' as const, priceCents: 19000, checkedAt: '2026-12-01T18:20:00Z' };

test('named camera comparison keeps only explicitly new seller prices, separate from provider listings', async () => {
  const reads: string[] = [];
  const lookup = withRetailerObservations(search, async id => {
    reads.push(id);
    return [row, { ...row, condition: 'new' }, { ...row, priceCents: null, condition: 'new' }];
  });
  const result = await lookup(sony, { prompt: 'Compare new Sony a7 V vs Canon R6 Mark III and Nikon Z6 III', zip: '90210' });
  assert.deepEqual(reads.sort(), ['canon-r6-iii', 'nikon-z6-iii', 'sony-a7-v']);
  assert.deepEqual(result.options, []);
  assert.deepEqual(result.retailerObservations?.map(o => o.relation), ['matching_title', 'alternative', 'alternative']);
  const form = researchForm(async () => Response.json(result), 'live');
  await form.submit();
  const text = form.results.descendants.map(node => node.textContent).join(' ');
  assert.match(text, /Alternative · Canon/);
  assert.match(text, /Listed as new/);
  assert.match(text, /USD\s*190\.00/);
});

test('read one keyboard catalog across markets, retain stock, and never compare a foreign price to a dollar budget', async () => {
  let reads = 0;
  const lookup = withRetailerObservations(search, async () => {
    reads++;
    return [row, { ...row, currency: 'EUR', stock: 'out_of_stock' }, { ...row, currency: 'GBP' }];
  });
  const prompt = 'Compare US and European prices';
  const result = await lookup(nord, { prompt });
  assert.equal(reads, 1);
  assert.deepEqual(result.retailerObservations?.map(o => o.currency), ['USD', 'EUR', 'GBP']);
  assert.equal(result.retailerObservations?.[1].stock, 'out_of_stock');
  assert.deepEqual((await lookup(nord, { prompt: prompt + ' under $200' })).retailerObservations, [result.retailerObservations![0]]);
  assert.equal((await lookup(nord, { prompt: 'under $100' })).retailerObservations, undefined);
  assert.deepEqual((await lookup(nord, { prompt: 'Germany only' })).retailerObservations?.map(o => o.currency), ['EUR']);
});

test('search and retailer outages are isolated and a total failure still fails', async () => {
  const fail = async (): Promise<never> => { throw Error('unavailable'); };
  const request = { prompt: 'Compare prices' };
  assert.deepEqual(await withRetailerObservations(search, fail)(nord, request), await search(nord, request));
  const fallback = await withRetailerObservations(fail, async () => [row])(nord, request);
  assert.match(fallback.notice, /Search unavailable/);
  assert.equal(fallback.retailerObservations?.length, 1);
  await assert.rejects(withRetailerObservations(fail, fail)(nord, request));
});

test('the dollar advisor is never asked to score amounts in other currencies', async () => {
  let sent = false;
  const advise = createComparisonAdvisor(async () => { sent = true; return { picks: [] }; });
  const request = { prompt: 'European prices' };
  await advise(nord, request, { ...await search(nord, request), options: [{ ...row, id: 'id', title: 'Piano', currency: 'EUR',
    condition: 'new', relation: 'matching_title', observedAt: row.checkedAt }] });
  assert.equal(sent, false);
});

test('an unavailable German storefront stays a manual link without creating an empty search group or an offer', async () => {
  const unavailable = { ...row, priceCents: null, currency: 'EUR' as const, stock: 'unknown' as const, reason: 'unavailable' as const };
  const result = await withRetailerObservations(search, async () => [
    row, unavailable, { ...unavailable, priceCents: 100 }, { ...unavailable, reason: 'manual' },
  ])(nord, { prompt: 'Compare US and German prices' });
  assert.deepEqual(result.retailerObservations?.map(o => o.priceCents), [row.priceCents, null]);
  assert.deepEqual(result.options, []);
  const form = researchForm(async () => Response.json(result), 'live');
  await form.submit();
  const text = form.results.descendants.map(node => node.textContent).join(' ');
  assert.match(text, /Check price at seller \(EUR\)/);
  assert.match(text, /Stock unconfirmed/);
  assert.doesNotMatch(text, /No listings found in this group/);
});
