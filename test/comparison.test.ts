import assert from 'node:assert/strict';
import test from 'node:test';
import { createComparisonAdvisor, readDecisionReply } from '../src/comparison-ai.ts';
import { createLiveComparison, fixtureComparison } from '../src/comparison.ts';
import type { ComparisonResult } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

// All returned merchant links in the test transport are reserved example domains.
const card: Card = {
  id: 'test', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Fixture claim.',
  sourceUrl: 'https://example.org/manufacturer', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};
const time = Date.parse('2026-01-01T00:00:00.000Z');

function listing(title: string, price: string, path: string, source = 'example.com') {
  return { title, price, source, link: `https://example.com/${path}` };
}

test('fixture is labeled, uses example links, and honors a recognizable budget', async () => {
  const full = await fixtureComparison(card, { prompt: '' });
  assert.equal(full.mode, 'fixture');
  assert.match(full.notice, /^Example data\./);
  assert.equal(full.options.length, 2);
  assert.ok(full.options.every(option => ['example.com', 'example.org'].includes(new URL(option.url).hostname)));
  assert.ok(full.evidence.some(fact => fact.status === 'published' && fact.text.startsWith('Example data.')));
  const budget = await fixtureComparison(card, { prompt: 'Under $100' });
  assert.deepEqual(budget.options.map(option => option.priceCents), [9900]);
});

test('live adapter bounds requests, keeps valid listings, and narrows a label to exact configuration', async () => {
  const shopping = [
    listing('Focusrite Scarlett 2i2 USB-C Audio Interface Gen 4', '$149.95', 'matching'),
    listing('Focusrite Scarlett 2i2 USB-C Audio Interface Gen 4', '$149.95', 'matching'),
    listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 3', '$89.25', 'earlier-model'),
    listing('Open-box Scarlett Solo USB Audio Interface Gen 4', '$99', 'open-box'),
    listing('Guitar hard case for Scarlett 2i2 USB Audio Interface', '$25', 'accessory'),
    listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', 'C$99', 'foreign-currency'),
    listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', '$139–159', 'price-range'),
    listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', '$120', 'wrong-merchant', 'unknown vendor'),
    { ...listing('Scarlett Solo USB Audio Interface Gen 4', '$90', 'bad'), link: 'https://user@example.com/escape' },
    { ...listing('Scarlett Solo USB Audio Interface Gen 4', '$90', 'bad'), link: 'https://example.com.other.example/escape' },
    listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', '$450', 'over-budget'),
  ];
  const organic = [
    { title: 'Returns and exchanges', link: 'https://example.com/returns', snippet: 'Our policy offers free shipping on your return.' },
    { title: 'Domestic Shipping Policy', link: 'https://example.com/shipping', snippet: 'Domestic shipping rates apply. Call 800-555-0123.' },
    { title: 'Pickup', link: 'https://example.com/pickup', snippet: 'Store pickup is available. Ready today at Roseville.' },
    { title: 'Store policies', link: 'https://unrelated.example/return-policy', snippet: 'Bad external snippet.' },
  ];
  const dispatches: Array<{ path: string; query: string; init: RequestInit }> = [];
  const compare = createLiveComparison('test-only', {
    now: () => time,
    fetch: async (destination, init) => {
      const url = new URL(String(destination));
      assert.equal(url.origin, 'https://google.serper.dev');
      const body = JSON.parse(String(init?.body));
      dispatches.push({ path: url.pathname, query: body.q, init: init! });
      return Response.json(url.pathname === '/shopping' ? { shopping } : { organic });
    },
  });
  const answer = await compare(card, { prompt: 'Under $200. Private shopper notes. Open box is okay.', zip: '90401' });
  assert.equal(answer.mode, 'live');
  assert.deepEqual(dispatches.map(call => call.path), ['/shopping', '/shopping', '/search']);
  assert.ok(dispatches.every(({ query, init }) => !query.includes('Private') && init.redirect === 'error'
    && init.method === 'POST' && init.signal instanceof AbortSignal));
  assert.equal(dispatches.filter(call => call.query.includes('90401')).length, 1);
  assert.match(dispatches[2].query, /^site:example\.com .* store pickup 90401$/);
  assert.deepEqual(answer.options.map(option => [option.relation, option.priceCents, option.condition]), [
    ['matching_title', 14995, 'unspecified'], ['alternative', 8925, 'unspecified'], ['alternative', 9900, 'open_box'],
  ]);
  assert.equal(answer.options[0].observedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(answer.evidence.find(fact => fact.field === 'delivery')?.url, 'https://example.com/shipping');
  assert.equal(answer.evidence.find(fact => fact.field === 'online_availability')?.status, 'needs_confirmation');
  assert.ok(!JSON.stringify(answer).includes('555-0123'));
  assert.ok(!JSON.stringify(answer).includes('Roseville'));
});

test('provider refusals and malformed bodies fail soft while retaining validated options', async () => {
  let count = 0;
  const compare = createLiveComparison('test-only', {
    now: () => time,
    fetch: async () => {
      count++;
      if (count === 1) return Response.json({ shopping: [listing(card.productName, '$149.99', 'retailer')] });
      if (count === 2) return Response.json({ error: 'provider detail to suppress', shopping: [] }, { status: 429 });
      return new Response('not JSON');
    },
  });
  const answer = await compare(card, { prompt: '' });
  assert.equal(count, 3);
  assert.equal(answer.options.length, 1);
  assert.ok(answer.evidence.every(fact => fact.status === 'needs_confirmation'));
  assert.match(answer.notice, /Some live sources were unavailable/);
  assert.ok(!JSON.stringify(answer).includes('provider detail'));
});

test('one scoped policy request attributes each source to its own validated retailer', async () => {
  const dispatches: Array<{ path: string; query: string }> = [];
  const compare = createLiveComparison('test-only', {
    now: () => time,
    retailers: new Map([['second seller', 'example.org'], ['third seller', 'example.net']]),
    fetch: async (destination, init) => {
      const { pathname } = new URL(String(destination));
      const body = JSON.parse(String(init?.body));
      dispatches.push({ path: pathname, query: body.q });
      if (pathname === '/shopping') {
        return Response.json({ shopping: [
          listing(card.productName, '$145.99', 'primary'),
          { ...listing(card.productName, '$135.99', 'secondary', 'Second Seller'), link: 'https://example.org/secondary' },
          { ...listing(card.productName, '$125.99', 'third', 'Third Seller'), link: 'https://example.net/third' },
        ] });
      }
      return Response.json({ organic: [
        { title: 'Shipping policy', snippet: 'Domestic shipping rates apply.', link: 'https://example.com/shipping' },
        { title: 'Return policy', snippet: 'Returns accepted within 30 days.', link: 'https://example.org/returns' },
        { title: 'Store pickup', snippet: 'Store pickup is available. Ready today at Another Town.', link: 'https://example.net/pickup' },
        { title: 'Warranty policy', snippet: 'Find warranty eligibility.', link: 'https://example.org.lookalike.example/warranty' },
      ] });
    },
  });
  const result = await compare(card, { prompt: 'Compare pickups', zip: '90401' });
  assert.deepEqual(dispatches.map(call => call.path), ['/shopping', '/shopping', '/search']);
  assert.match(dispatches[2].query, /^\(site:example\.com OR site:example\.org OR site:example\.net\) .*90401$/);
  const published = result.evidence.filter(row => row.status === 'published');
  assert.deepEqual(published.map(row => [row.merchant, row.field, row.url]), [
    ['example.com', 'delivery', 'https://example.com/shipping'],
    ['example.org', 'returns', 'https://example.org/returns'],
    ['example.net', 'pickup', 'https://example.net/pickup'],
  ]);
  assert.ok(!JSON.stringify(result).includes('Another Town'));
  assert.equal(result.evidence.length, 24);
});

test('missing credentials and oversized provider bodies are handled without retries', async () => {
  let count = 0;
  const fetch: typeof globalThis.fetch = async () => {
    count++;
    return new Response(`{"shopping":[],"filler":"${'a'.repeat(513 * 1024)}"}`);
  };
  const missing = await createLiveComparison('', { fetch, now: () => time })(card, { prompt: '' });
  assert.equal(count, 0);
  assert.equal(missing.options.length, 0);
  await assert.rejects(createLiveComparison('test-only', { fetch, now: () => time })(card, { prompt: '' }),
    { message: 'Comparison provider unavailable' });
  assert.equal(count, 3);
});

// Filler that the preference patterns do not recognise, used to push constraints past character 300.
const filler = (length: number) => 'I mostly record vocals and acoustic guitar at home. '.repeat(20).slice(0, length);

test('a budget after character 300 of an accepted prompt still filters the fixture', async () => {
  const prompt = `${filler(345)} Under $100`;
  assert.ok(prompt.length > 300 && prompt.length <= 600);
  const result = await fixtureComparison(card, { prompt });
  assert.deepEqual(result.options.map(option => option.priceCents), [9900]);
});

test('a budget beyond the 600 character prompt limit is not parsed', async () => {
  const result = await fixtureComparison(card, { prompt: `${filler(600)} Under $100` });
  assert.deepEqual(result.options.map(option => option.priceCents), [14900, 9900]);
});

test('a condition preference after character 300 shapes the live searches', async () => {
  const queries: string[] = [];
  const compare = createLiveComparison('test-only', {
    now: () => time,
    fetch: async (destination, init) => {
      queries.push(JSON.parse(String(init?.body)).q);
      return Response.json(new URL(String(destination)).pathname === '/shopping' ? { shopping: [] } : { organic: [] });
    },
  });
  const prompt = `${filler(345)} Prefer open-box.`;
  assert.ok(prompt.length > 300 && prompt.length <= 600);
  await compare(card, { prompt });
  assert.ok(queries.length >= 2);
  assert.ok(queries.slice(0, 2).every(query => query.includes('open box')));
});

const decision = '{"picks":[{"id":"observed","reason":"matching_title"}]}';

test('the Claude reply reader accepts a bare, fenced, or prose-wrapped JSON object', () => {
  const expected = { picks: [{ id: 'observed', reason: 'matching_title' }] };
  assert.deepEqual(readDecisionReply(decision), expected);
  assert.deepEqual(readDecisionReply(`\n${decision}\n`), expected);
  assert.deepEqual(readDecisionReply(`\`\`\`json\n${decision}\n\`\`\``), expected);
  assert.deepEqual(readDecisionReply(`Here is the shortlist:\n${decision}\nLet me know if you need more.`), expected);
});

test('the Claude reply reader yields nothing for no object, two objects, or a truncated object', () => {
  assert.equal(readDecisionReply('I could not pick any listings.'), undefined);
  assert.equal(readDecisionReply(''), undefined);
  assert.equal(readDecisionReply(`${decision}\n${decision}`), undefined);
  assert.equal(readDecisionReply(decision.slice(0, -2)), undefined);
  assert.equal(readDecisionReply(`Picks: ${decision.slice(0, 30)}`), undefined);
});

test('a fenced Claude reply still passes through ID and reason validation', async () => {
  const option: ComparisonResult['options'][number] = {
    id: 'observed', title: card.productName, priceCents: 10000, currency: 'USD', condition: 'unspecified',
    merchant: 'example.com', relation: 'matching_title', url: 'https://example.com/listing', observedAt: '2026-01-01T00:00:00.000Z',
  };
  const live: ComparisonResult = { mode: 'live', options: [option], evidence: [], notice: '' };
  const reply = (picks: unknown) => readDecisionReply(`Sure.\n\`\`\`json\n${JSON.stringify({ picks })}\n\`\`\``);
  const accepted = await createComparisonAdvisor(async () => reply([{ id: 'observed', reason: 'compare_price' }]))(
    card, { prompt: 'cheap' }, live);
  assert.deepEqual(accepted?.picks.map(pick => pick.id), ['observed']);
  const rejected = await createComparisonAdvisor(async () => reply([
    { id: 'not-supplied', reason: 'compare_price' }, { id: 'observed', reason: 'free shipping' },
  ]))(card, { prompt: 'cheap' }, live);
  assert.equal(rejected, undefined);
});
