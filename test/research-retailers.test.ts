import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { readJson, startApp } from './fixtures/http.ts';
import { cards } from '../src/cards.ts';
import { createComparisonAdvisor } from '../src/comparison-ai.ts';
import type { ComparisonAdapter } from '../src/comparison.ts';
import { withRetailerObservations } from '../src/research-retailers.ts';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';
import { products } from '../src/cards.ts';
import { html as pageResponse, ld, product, scopedPiano } from './fixtures/retailer-metadata.ts';
import { listingObservation } from '../src/reader/compare.js';
import { createStockTracker } from '../src/reader/stock.js';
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
  // Each product keeps its priced new offer and the page that had no price, as a link.
  assert.deepEqual(result.retailerObservations?.map(o => [o.relation, o.priceCents]), [
    ['matching_title', 19000], ['matching_title', null], ['alternative', 19000], ['alternative', null],
    ['alternative', 19000], ['alternative', null],
  ]);
  const form = researchForm(async () => Response.json(result), 'live');
  await form.submit();
  const text = form.results.descendants.map(node => node.textContent).join(' ');
  assert.match(text, /Alternative · Canon/);
  assert.match(text, /Listed as new/);
  assert.match(text, /USD\s*190\.00/);
  assert.match(text, /Price unconfirmed at seller \(USD\) · Listed in stock/);
  // A link with no price never reaches the worksheet.
  assert.equal(form.results.descendants.filter(node => node.tag === 'button').length, 3);
});

test('a page without a current price stays a link only where its condition and market still fit', async () => {
  const unpriced = { ...row, priceCents: null };
  const rows = [unpriced, { ...unpriced, url: row.url + '-new', condition: 'new' as const },
    { ...unpriced, url: row.url + '-de', currency: 'EUR' as const }];
  const kept = async (prompt: string) => (await withRetailerObservations(search, async () => rows)(nord, { prompt }))
    .retailerObservations?.map(o => o.url.slice(row.url.length)) ?? [];
  assert.deepEqual(await kept('Compare US and German prices'), ['', '-new', '-de']);
  assert.deepEqual(await kept('Compare US and German prices under $100'), ['', '-new']);
  assert.deepEqual(await kept('Germany only'), ['-de']);
  // No condition stated is unconfirmed, not new: it can be linked for a new-only search but not as used.
  assert.deepEqual(await kept('new only'), ['', '-new']);
  assert.deepEqual(await kept('used only'), []);
  assert.deepEqual(await kept('open box only'), []);
  assert.deepEqual(await kept('no new items'), ['']);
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
  assert.deepEqual(fallback.interpretation, { requiredConditions: [], excludedConditions: [], conflictingConditions: [], budgetCents: null });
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

test('selected markets refresh stock independently of missing, over-budget and wrong-condition prices', async () => {
  const sold = { ...row, stock: 'out_of_stock' as const };
  const lookup = withRetailerObservations(search, async (_id, scope) => {
    assert.deepEqual(scope, { countries: ['US', 'DE'], includeExports: true });
    return [
      { ...sold, priceCents: null },
      { ...sold, url: row.url + '-expensive', condition: 'new' },
      { ...sold, url: row.url + '-unspecified', priceCents: 9000 },
      { ...row, url: row.url + '-de', currency: 'EUR' },
      { ...row, url: row.url + '-gb', currency: 'GBP' },
      { ...sold, reason: 'ambiguous' },
      { ...row, stock: 'unknown' },
    ];
  });
  const result = await lookup(nord, { prompt: 'US and German prices, new only, under $100' });
  assert.deepEqual(result.retailerObservations?.map(o => [o.url, o.priceCents, o.stock]), [[row.url, null, 'out_of_stock']]);
  assert.deepEqual(result.stockUpdates, ['', '-expensive', '-unspecified', '-de'].map(suffix => ({
    url: row.url + suffix, stock: suffix === '-de' ? 'in_stock' : 'out_of_stock', checkedAt: row.checkedAt,
  })));
  assert.deepEqual(result.priceUpdates?.map(o => [o.url, o.currency, o.priceCents]), [
    [row.url + '-expensive', 'USD', 19000], [row.url + '-unspecified', 'USD', 9000],
    [row.url + '-de', 'EUR', 19000], [row.url, 'USD', 19000],
  ]);
});

test('a hidden price change invalidates a copied quote without creating a research listing', async () => {
  const copied = { priceCents: 10000, currency: 'USD', observedAt: Date.parse('2026-12-01T18:00:00Z') };
  for (const [prompt, stock] of [['Sony a7 V under $110', 'in_stock'], ['Sony a7 V new only', 'unknown']] as const) {
    const lookup = withRetailerObservations(search, async () => [{ ...row, priceCents: 12000, stock }]);
    const answer = await lookup(sony, { prompt });
    const tracker = createStockTracker();
    const form = researchForm(async () => Response.json(answer), 'live', updates => tracker.update(updates));
    await form.submit();
    const change = listingObservation(copied, tracker.latest(row.url));
    assert.deepEqual([change?.previousCents, change?.priceCents], [10000, 12000], prompt);
    assert.equal(answer.retailerObservations, undefined);
    assert.deepEqual(answer.options, []);
    assert.ok(!form.results.descendants.some(node => node.tag === 'a' || node.tag === 'button'));
  }
});

test('a stock-only observation survives search failure', async () => {
  const lookup = withRetailerObservations(async () => { throw Error('offline'); }, async () => [{ ...row, priceCents: null }]);
  const result = await lookup(nord, { prompt: 'Compare prices' });
  assert.match(result.notice, /Search unavailable/);
  assert.deepEqual(result.stockUpdates, [{ url: row.url, stock: row.stock, checkedAt: row.checkedAt }]);
  assert.deepEqual(result.retailerObservations?.map(o => [o.url, o.priceCents]), [[row.url, null]]);
  assert.deepEqual(result.options, []);
});

test('the advisor never receives or selects a sold-out listing, even if its price was hidden', async () => {
  const sold = { ...row, stock: 'out_of_stock' as const };
  const lead = { id: 'sold', url: 'https://www.store.example/model/#reviews', title: nord.productName, currency: 'USD' as const,
    condition: 'new' as const, relation: 'matching_title' as const, observedAt: row.checkedAt, priceCents: 9000, merchant: row.merchant };
  const other = { ...lead, id: 'other', url: row.url + '-other' };
  const advise = createComparisonAdvisor(async prompt => {
    assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)!).options.map(option => option.id), ['other']);
    return { picks: [lead, other].map(({ id }) => ({ id, reason: 'compare_price' })) };
  });
  const request = { prompt: 'under $100' };
  const result = await search(nord, request);
  const lookup = withRetailerObservations(async () => ({ ...result, options: [lead, other] }), async () => [sold]);
  const answer = await lookup(nord, request);
  assert.deepEqual((await advise(nord, request, answer))?.picks.map(pick => pick.id), ['other']);
  assert.equal(await advise(nord, request, { ...answer, options: [lead] }), undefined);
  assert.equal(await advise(nord, request, { ...result, options: [lead], retailerObservations: [
    { ...sold, title: nord.productName, relation: 'matching_title' },
  ] }), undefined);
});

test('the comparison route keeps filtered observations separate from listings and recommendations', async t => {
  const listing = { id: 'lead', url: row.url, title: nord.productName, currency: row.currency, merchant: row.merchant,
    condition: 'new' as const, relation: 'matching_title' as const, observedAt: row.checkedAt, priceCents: 9000 };
  const lookup = withRetailerObservations(async (card, input) => ({
    ...await search(card, input), options: [listing],
  }), async () => [{ ...row, stock: 'out_of_stock' }]);
  let calls = 0;
  const recommend = createComparisonAdvisor(async () => {
    calls++;
    return { picks: [{ id: listing.id, reason: 'matching_title' }] };
  });
  const app = await startApp(t, {
    mode: 'live', deals: fixtureDeals, cards, comparison: { mode: 'live', lookup, recommend },
  });
  const result = await readJson(await app.post('/api/comparison', { cardId: nord.id, prompt: 'under $100' }), 200);
  assert.deepEqual(result.stockUpdates, [{ url: row.url, stock: 'out_of_stock', checkedAt: row.checkedAt }]);
  assert.deepEqual(result.priceUpdates, [{ url: row.url, stock: 'out_of_stock', checkedAt: row.checkedAt,
    currency: 'USD', priceCents: 19000 }]);
  assert.equal(result.retailerObservations, undefined);
  assert.equal(result.decision, undefined);
  assert.deepEqual(result.options, [listing]);
  assert.equal(calls, 0);
});

// The first Canon page PROCAM publishes, reduced to the one reviewed target.
const canon = products.find(item => item.id === 'canon-r6-iii')!;
const procamOnly = [{ ...canon, targets: canon.targets.filter(target => new URL(target.url).hostname === 'procam.com') }];
const procamPage = (body: string) => () => retailerSnapshots(canon.id, async () => pageResponse(body), procamOnly);
const offered = (extra: Record<string, unknown>) => ld(product('7084C002', { price: '2599.00', ...extra }));
const linked = async (read: () => ReturnType<typeof retailerSnapshots>, prompt: string) =>
  (await withRetailerObservations(search, read)(canon, { prompt })).retailerObservations;
const requireNew = 'Canon EOS R6 Mark III, new only';

test('a page that declares its one offer is not new is hidden when the shopper requires new or excludes that condition', async () => {
  for (const [declared, kind] of [
    ['https://schema.org/UsedCondition', 'used'], ['RefurbishedCondition', 'refurbished'],
    [{ '@id': 'http://schema.org/DamagedCondition' }, 'damaged'], ['https://schema.org/OpenBox', 'open_box'],
  ] as const) {
    const read = procamPage(offered({ itemCondition: declared }));
    const [row] = await read();
    assert.deepEqual([row.reason, row.declaredCondition, row.priceCents, row.stock, row.condition],
      ['ambiguous', kind, null, 'unknown', undefined], kind);
    assert.equal(await linked(read, requireNew), undefined, kind);
    // Nothing asked about condition, so the seller link stays, still without a price.
    const open = await linked(read, 'Canon EOS R6 Mark III');
    assert.deepEqual(open?.map(o => [o.declaredCondition, o.priceCents]), [[kind, null]], kind);
    const form = researchForm(async () => Response.json({ ...await search(sony, { prompt: '' }), retailerObservations: open }), 'live');
    await form.submit();
    const text = form.results.descendants.map(node => node.textContent).join(' ');
    assert.match(text, { used: /Listed as used/, refurbished: /Listed as refurbished/,
      damaged: /Listed as damaged/, open_box: /Listed as open box/ }[kind]);
  }
  const used = procamPage(offered({ itemCondition: 'UsedCondition' }));
  assert.equal(await linked(used, 'Canon EOS R6 Mark III, no used units'), undefined);
  assert.equal((await linked(used, 'Canon EOS R6 Mark III, used only'))?.length, 1);
  assert.equal(await linked(used, 'Canon EOS R6 Mark III, refurbished only'), undefined);
  // A damaged unit is no better than a used one.
  assert.equal(await linked(procamPage(offered({ itemCondition: 'DamagedCondition' })), 'Canon EOS R6 Mark III, no used units'), undefined);
});

test('a page that does not declare one condition for one offer stays an ambiguous link', async () => {
  const two = product('7084C002');
  const bodies = {
    'two offers': ld({ ...two, offers: [{ ...two.offers, itemCondition: 'NewCondition' }, { ...two.offers, itemCondition: 'UsedCondition' }] }),
    'copies that disagree': offered({ itemCondition: 'NewCondition' }) + offered({ itemCondition: 'UsedCondition' }),
    'one copy silent about another kind': offered({ itemCondition: 'UsedCondition' }) + offered({ itemCondition: 'RefurbishedCondition' }),
    'an unknown value': offered({ itemCondition: 'Good' }),
    'another product': ld(product('OTHER', { itemCondition: 'UsedCondition' })),
    'a copy without one offer': offered({ itemCondition: 'UsedCondition' }) + ld({ ...two, offers: [two.offers, two.offers] }),
  };
  for (const [name, body] of Object.entries(bodies)) {
    const read = procamPage(body);
    const [row] = await read();
    assert.deepEqual([row.reason, row.declaredCondition], ['ambiguous', undefined], name);
    assert.equal((await linked(read, requireNew))?.length, 1, name);
  }
});

test('a microdata page that declares its offer used is hidden from a new-only search', async () => {
  const body = scopedPiano('EUR').replace('<meta itemprop="price" content="2249">',
    '<meta itemprop="price" content="2249"><link itemprop="itemCondition" href="https://schema.org/UsedCondition">');
  const read = async () => (await retailerSnapshots(nord.id, async url => pageResponse(
    new URL(String(url)).hostname === 'www.thomann.de' ? body : ''))).filter(item => item.merchant === 'thomann.de');
  assert.deepEqual((await read()).map(item => [item.reason, item.declaredCondition]), [['ambiguous', 'used']]);
  assert.equal((await withRetailerObservations(search, read)(nord, { prompt: 'German prices, new only' })).retailerObservations, undefined);
});
