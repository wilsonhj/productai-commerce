import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonSettings } from '../src/comparison-settings.ts';
import { createLiveComparison } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

const card: Card = {
  id: 'example-interface', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Example claim.',
  sourceUrl: 'https://us.example.org/products/scarlett-2i2',
  retailerUrl: 'https://www.example.com/Focusrite/Scarlett-2i2-Gen-4-123.gc', merchant: 'example.com',
};
const alternative = 'https://www.example.net/store/detail/Solo--scarlett-solo';
const retailers = new Map([['second', 'example.org'], ['third', 'example.net']]);
const now = () => Date.parse('2026-01-01T00:00:00.000Z');
const item = { url: card.retailerUrl, title: card.productName, snippet: 'Price: $149.99. In stock.' };

test('live research requires the selected key and never switches providers or enables Claude by default', async t => {
  const live = (env: NodeJS.ProcessEnv) => comparisonSettings({ COMPARISON_MODE: 'live', ...env }, 'live', true)!;
  assert.throws(() => live({ SERPER_API_KEY: 'unused' }), /PERPLEXITY_API_KEY/);
  assert.throws(() => live({ PERPLEXITY_API_KEY: '  ' }), /PERPLEXITY_API_KEY/);
  assert.throws(() => live({ COMPARISON_PROVIDER: 'serper', PERPLEXITY_API_KEY: 'unused' }), /SERPER_API_KEY/);
  assert.throws(() => live({ COMPARISON_PROVIDER: 'unknown' }), /COMPARISON_PROVIDER must be perplexity or serper/);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    return Response.json({ results: [], shopping: [], organic: [] });
  });
  const keys = { SERPER_API_KEY: 'unused', PERPLEXITY_API_KEY: 'unused' };
  const fixture = comparisonSettings(keys, 'fixture', true)!;
  assert.equal((await fixture.lookup(card, { prompt: '' })).mode, 'fixture');
  const comparison = live(keys);
  assert.equal(comparison.recommend, undefined);
  assert.equal(calls.length, 0);
  await comparison.lookup(card, { prompt: '' });
  assert.deepEqual(calls.splice(0), Array(3).fill('https://api.perplexity.ai/search'));
  await live({ ...keys, COMPARISON_PROVIDER: 'serper' }).lookup(card, { prompt: '' });
  assert.deepEqual(calls.map(url => new URL(url).hostname), Array(3).fill('google.serper.dev'));
});

test('Perplexity sends only catalog queries, filters and a scoped policy query and projects bounded evidence', async () => {
  const calls: Request[] = [];
  const compare = createLiveComparison('test-only', { now: () => now() + (calls.length === 3 ? 5000 : 0), retailers, fetch: async (url, init) => {
    calls.push(new Request(url, init));
    return Response.json({ results: calls.length === 3 ? [
      { title: 'Returns', url: 'https://example.net/returns', snippet: 'Returns accepted within 14 days.' },
      { title: 'Returns', url: 'https://unknown.example/returns', snippet: 'Returns accepted.' },
    ] : [
      item,
      { title: 'Scarlett Solo USB Audio Interface', url: alternative, snippet: 'US$99.50 USD · Add to cart' },
      { title: 'Scarlett 2i2 | Example', url: card.sourceUrl, snippet: 'Standalone interface. Bundles from $300.' },
      { ...item, url: 'https://example.com/products/expensive', snippet: 'Price $229' },
      { ...item, title: 'Used Scarlett 2i2', url: 'https://example.com/products/used', snippet: '$119' },
    ] });
  } });
  const result = await compare(card, { prompt: 'Private note. Under $200. No used. Warranty?', zip: '90401' });
  assert.equal(calls.length, 3);
  const queries: string[] = [];
  for (const request of calls) {
    assert.equal(request.url, 'https://api.perplexity.ai/search');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.get('authorization'), 'Bearer test-only');
    assert.equal(request.headers.get('content-type'), 'application/json');
    assert.equal(request.headers.has('x-api-key'), false);
    const body = await request.json();
    assert.deepEqual(body, { query: body.query, country: 'US', max_results: 12 });
    assert.doesNotMatch(body.query, /Private|used|test-only/i);
    queries.push(body.query);
  }
  assert.match(queries[0], /^Focusrite Scarlett 2i2 4th Generation price USD/);
  assert.match(queries[1], /^USB audio interface under \$200\.00 price USD/);
  assert.equal(queries.filter(query => query.includes('90401')).length, 1);
  assert.equal(queries[2], '(site:example.com OR site:example.net OR site:example.org) warranty returns shipping policy store pickup 90401');
  assert.deepEqual(result.options.map(row => [row.merchant, row.relation, row.priceCents, row.url]), [
    ['example.com', 'matching_title', 14999, card.retailerUrl], ['example.net', 'alternative', 9950, alternative],
  ]);
  assert.equal(result.evidence.find(row => row.field === 'product_page')?.observedAt, result.options[0]?.observedAt);
  assert.ok(result.options.every(row => row.observedAt === '2026-01-01T00:00:00.000Z'));
  assert.deepEqual(result.evidence.filter(row => row.status === 'published').map(row => [row.field, row.url]), [
    ['online_availability', card.retailerUrl], ['returns', 'https://example.net/returns'], ['product_page', card.sourceUrl],
  ]);
  assert.match(result.notice, /Perplexity Search/);
  assert.doesNotMatch(JSON.stringify(result), /14 days|Bundles|test-only|Private|unknown\.example/);
});

function search(results: unknown[], prompt = '') {
  let calls = 0;
  return createLiveComparison('test-only', {
    now, retailers, fetch: async () => Response.json({ results: ++calls === 1 ? results : [] }),
  })(card, { prompt });
}

test('direct product pages remain useful when no single USD price is supported', async () => {
  for (const snippet of ['See retailer for price.', '$100 / mo.', 'C$169', '$119 CAD', '$100–150', '$109 to 139',
    '$119.999', '$0', '$100. Was $150.', 'Free shipping over $50.', 'Save $50.', 'From $50.', 'List price: $149.',
    'Price: $99. Member discount.', 'Used. $100.', 'Choose a variant. Price: $120.', 'Price: $129. More bundles below.',
    'Scarlett Solo. Price $149.', 'Gen 3. Price $149.', '4 payments of $99', 'US $399.00 or £388.00', 'CAD $450',
    'Price: $129. Full payment required. 4 payments available.', 'Price: $129. First payment required.',
    'Shipping · $10.00', 'Extended warranty | $25.00', 'Free delivery over · $35', 'USB cable · $9.99',
    'Shipping fee · $10', 'Price: $99. Sold out.', 'Scarlett 2i2 Studio. Price: $199', 'Price: $99. Backordered.', 'Deposit · $40', 'Protection plan. Price: $20.',
    '$2,000 · USD 2,499', '$2,000 · 2,499 USD', '$2,000 · HKD', '$2,000 · SGD', '$2,000 · CHF',
    '$2,000 · SEK', '$2,000 · ZAR 35,000', '$2·899.00', '$2,000 · ₹100', '$2,000 · USD2499', '$2, 899.00', '$2. 899.00',
    'Price: $129. ' + 'x'.repeat(800) + ' $149.']) {
    const result = await search([{ ...item, snippet, price: '$1', source: 'other', link: 'https://other.example' }]);
    assert.deepEqual(result.options, [], snippet);
    const pages = result.evidence.filter(row => row.status === 'published');
    assert.equal(pages[0]?.observedAt, '2026-01-01T00:00:00.000Z');
    assert.deepEqual(pages.map(row => [row.field, row.url]), [['product_page', card.retailerUrl]], snippet);
    assert.doesNotMatch(JSON.stringify(result), /\$/);
  }
  const wrongGeneration = await search([{ ...item, title: 'Scarlett 2i2', snippet: '3rd generation Scarlett 2i2. Price: $129' }]);
  assert.deepEqual(wrongGeneration.options, []);
  const disallowed = await search([{ ...item, snippet: 'Used. Price: $100.' }], 'Avoid used.');
  assert.ok(!disallowed.evidence.some(row => row.url));
  const rental = { ...item, snippet: 'Price: $149.99 · Rental' };
  for (const rows of [[item, rental], [rental, item]]) {
    const conflict = await search(rows);
    assert.deepEqual(conflict.options, []);
    assert.match(conflict.evidence.find(row => row.field === 'product_page')?.text ?? '', /rental/i);
  }
  const conflicting = await search([item, { ...item, snippet: '$150.00' }]);
  assert.deepEqual(conflicting.options, []);
  assert.equal(conflicting.evidence.find(row => row.field === 'product_page')?.url, item.url);
});

test('only relevant standalone items at direct retailer destinations qualify as sources', async () => {
  for (const title of ['Studio Bundle', 'Starter Kit', 'with Microphone', 'Replacement Cable', 'USB case', '+ Headphones',
    'Variants', 'Reviews', 'Accessory Pack', 'Scarlett Solo', 'Gen 3']) {
    const result = await search([{ ...item, title: `${card.productName} ${title}` }]);
    assert.deepEqual(result.options, [], title);
    assert.ok(!result.evidence.some(row => row.url), title);
  }
  const urls = ['https://example.com/', 'https://example.com/search', 'https://example.com/blog/products/scarlett',
    'https://example.com/products/bundle', 'https://example.com/products/open-box', 'https://example.com/products/item?variant=other',
    'https://example.com/redirect', 'https://example.com.other.example/products/scarlett',
    'https://user@example.com/products/scarlett', 'https://other.example.com/products/scarlett',
    'http://example.com/products/scarlett', 'https://example.com:8080/products/scarlett'];
  const result = await search(urls.map(url => ({ ...item, url })));
  assert.deepEqual(result.options, []);
  assert.ok(!result.evidence.some(row => row.url));
  const malformed = await search([null, 'bad', { ...item, title: 10 }, { ...item, snippet: [] }, { ...item, url: {} }]);
  assert.deepEqual(malformed.options, []);
  assert.ok(!malformed.evidence.some(row => row.url));
});

test('an unpriced page for another model never takes the retailer product page from the card item', async () => {
  const solo = { title: 'Focusrite Scarlett Solo (4th Generation)', url: 'https://example.net/products/scarlett-solo',
    snippet: 'See retailer for price.' };
  const third = { title: 'Focusrite Scarlett 2i2 (3rd Generation)', url: 'https://example.net/products/scarlett-2i2-gen-3',
    snippet: 'See retailer for price.' };
  const own = { title: card.productName, url: 'https://example.net/products/scarlett-2i2', snippet: 'See retailer for price.' };
  const unrelated = { ...solo, title: 'Universal Audio Volt 2 USB Audio Interface', url: 'https://example.net/products/volt-2' };
  const result = await search([unrelated, solo, third, own]);
  assert.deepEqual(result.evidence.filter(row => row.field === 'product_page').map(row => row.url), [own.url]);
  const alone = await search([unrelated, solo, third]);
  assert.ok(!alone.evidence.some(row => row.field === 'product_page'));
  const priced = await search([{ ...solo, snippet: 'Price: $129.99.' }]);
  assert.deepEqual(priced.options.map(row => [row.relation, row.url]), [['alternative', solo.url]]);
});

test('new only keeps a product page with no stated condition as unconfirmed and drops stated used, refurbished or open-box pages', async () => {
  for (const snippet of ['Price: $149.99. In stock.', 'See retailer for price.']) {
    const result = await search([
      { ...item, snippet },
      { title: `Used ${card.productName}`, url: 'https://example.org/products/used-2i2', snippet },
      { title: `${card.productName} Refurbished`, url: 'https://example.net/products/2i2-r', snippet },
      { title: `Open-Box ${card.productName}`, url: 'https://example.net/products/2i2-ob', snippet },
    ], 'New only, please.');
    assert.deepEqual(result.options, [], snippet);
    const published = result.evidence.filter(row => row.status === 'published');
    assert.deepEqual(published.map(row => [row.field, row.url]), [['product_page', card.retailerUrl]], snippet);
    assert.match(published[0].text, /condition/i, snippet);
    assert.equal(result.evidence.find(row => row.field === 'condition')?.status, 'needs_confirmation', snippet);
    assert.match(result.notice, /found product pages/, snippet);
  }
  const labelled = await search([{ ...item, title: `${card.productName} - New` }], 'New only');
  assert.deepEqual(labelled.options.map(row => [row.condition, row.priceCents]), [['new', 14999]]);
  for (const prompt of ['Used only', 'Only refurbished', 'Open-box only']) {
    const result = await search([item], prompt);
    assert.ok(!result.evidence.some(row => row.url), prompt);
  }
  // A request that both asks for and rules out new filters on neither, so the page stays linked.
  assert.ok((await search([item], 'New only. No new.')).evidence.some(row => row.url));
});

test('demo, B-stock, scratch-and-dent, ex-display and second-hand units are not new', async () => {
  const titles = [`${card.productName} - Demo`, `B-Stock ${card.productName}`, `${card.productName} Scratch and Dent`,
    `Ex-Display ${card.productName}`, `Second-hand ${card.productName}`, `${card.productName} (Demo Unit)`];
  for (const [index, title] of titles.entries()) {
    const url = `https://example.org/products/unit-${index}`;
    const newOnly = await search([{ title, url, snippet: 'See retailer for price.' }], 'New only');
    assert.ok(!newOnly.evidence.some(row => row.url), title);
    const listed = await search([{ title, url, snippet: 'Price: $129.99.' }]);
    assert.deepEqual(listed.options.map(row => row.title), [title], title);
    assert.ok(!['new', 'unspecified'].includes(listed.options[0].condition), title);
  }
  // A demo mentioned in passing describes the page, not the unit.
  for (const snippet of ['See retailer for price. Watch the product demo video.', 'Demo video available. See retailer for price.', 'Demo: how to set up the interface.']) {
    const video = await search([{ ...item, snippet }], 'New only');
    assert.deepEqual(video.evidence.filter(row => row.field === 'product_page').map(row => row.url), [card.retailerUrl], snippet);
  }
});

test('a rental, lease or hire named in the title or path is never a buying option or product page', async () => {
  for (const [title, path] of [
    ['Focusrite Scarlett 2i2 Rental', 'scarlett-2i2-rental'], [card.productName, 'scarlett-2i2-rental'],
    ['Rent the Focusrite Scarlett 2i2 (4th Generation)', 'scarlett-2i2'], [card.productName, 'scarlett-2i2-lease'],
    ['Focusrite Scarlett 2i2 (4th Generation) for Hire', 'scarlett-2i2'], ['Lease a Scarlett 2i2 4th Gen', 'scarlett-2i2'],
  ]) {
    const result = await search([{ title, url: `https://example.com/products/${path}`, snippet: 'Price: $15.00.' }]);
    assert.deepEqual(result.options, [], `${title} ${path}`);
    assert.ok(!result.evidence.some(row => row.url), `${title} ${path}`);
  }
  const shopping = [{ title: 'Focusrite Scarlett 2i2 4th Gen Rental', price: '$15.00', source: 'example', link: 'https://example.com/rentals/2i2' },
    { title: card.productName, price: '$15.00', source: 'example', link: 'https://example.com/rental/scarlett-2i2' }];
  const serper = await createLiveComparison('test-only', { provider: 'serper', now, retailers: new Map([['example', 'example.com']]),
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }) })(card, { prompt: '' });
  assert.deepEqual(serper.options, []);
});

test('financing toward ownership and a bare import word do not make a sale listing a rental or grey-market unit', async () => {
  for (const title of [`${card.productName} - Hire Purchase available`, `${card.productName} - Lease-to-own available`]) {
    const result = await search([{ ...item, title }]);
    assert.deepEqual(result.options.map(row => [row.title, row.priceCents]), [[title, 14999]], title);
  }
  // A separate seller and price for each row, so neither the per-seller limit nor de-duplication hides one.
  const listing = (title: string, path: string, index: number) =>
    ({ title, price: `$${100 + index}.00`, source: `seller ${index}`, link: `https://example.com/${path}` });
  const shopping = [
    [`${card.productName} - Rent-to-own or buy`, 'p/financed'], [`${card.productName}, Imported`, 'p/imported'],
    [card.productName, 'shop/imports/scarlett-2i2'], [`${card.productName} Release Notes Edition`, 'p/release'],
    [card.productName, 'leaseweb/scarlett-2i2'],
    [`${card.productName} (Import)`, 'p/a'], [`${card.productName} Import Version`, 'p/b'],
    [`${card.productName} Grey Import`, 'p/c'], [`${card.productName} EU Model`, 'p/d'],
    [card.productName, 'rentals/scarlett-2i2'], [`${card.productName} for Rent`, 'p/e'],
    [`Lease the ${card.productName}`, 'p/f'],
  ].map(([title, path], index) => listing(title, path, index));
  const sellers = new Map(shopping.map(row => [row.source, 'example.com']));
  const serper = await createLiveComparison('test-only', { provider: 'serper', now, retailers: sellers,
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }) })(card, { prompt: '' });
  assert.deepEqual(serper.options.map(row => new URL(row.url).pathname).sort(), [
    '/leaseweb/scarlett-2i2', '/p/financed', '/p/imported', '/p/release', '/shop/imports/scarlett-2i2',
  ]);
});

test('refusals, malformed and oversized responses fail closed without fallback, retries or raw details', async () => {
  let count = 0;
  const compare = createLiveComparison('test-only', { now, fetch: async (_url, init) => {
    assert.ok(init?.signal instanceof AbortSignal);
    count++;
    if (count === 1) return Response.json({ error: 'private', results: [item] });
    if (count === 2) return Response.json({ results: [item], filler: 'x'.repeat(524288) });
    return new Response('private', { status: 429 });
  } });
  await assert.rejects(compare(card, { prompt: '' }), { message: 'Comparison provider unavailable' });
  assert.equal(count, 3);
  const partial = await createLiveComparison('test-only', { now, fetch: async () => {
    if (++count === 4) return Response.json({ results: [item] });
    if (count === 5) return Response.json({ results: {} });
    return new Response('private');
  } })(card, { prompt: '' });
  assert.equal(partial.options.length, 1);
  assert.match(partial.notice, /Some live sources were unavailable/);
  assert.doesNotMatch(JSON.stringify(partial), /private/);
});
