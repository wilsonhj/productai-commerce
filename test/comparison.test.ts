import assert from 'node:assert/strict';
import test from 'node:test';
import { advisorEnvironment, createComparisonAdvisor, readDecisionReply } from '../src/comparison-ai.ts';
import { createLiveComparison, fixtureComparison, preferences } from '../src/comparison.ts';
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
    provider: 'serper',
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
    provider: 'serper',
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

test('interface alternatives distinguish accessories for an interface from the interface itself', async () => {
  const shopping = [
    listing('USB-C cable compatible with Focusrite Scarlett 2i2 audio interface', '$12', 'cable'),
    listing('Focusrite Scarlett 2i2 audio interface USB cable', '$14', 'also-cable'),
    listing('Power supply for Focusrite Scarlett 2i2 USB Audio Interface', '$20', 'power-supply'),
    listing('Focusrite Scarlett 2i2 USB Audio Interface Power Supply', '$19', 'power'),
    listing('Focusrite Scarlett 2i2 User Manual', '$8', 'manual'),
    listing('Focusrite Scarlett Solo audio interface with USB cable', '$99', 'interface'),
    listing('USB audio interface for Mac', '$95', 'mac-interface'),
  ];
  const compare = createLiveComparison('test-only', {
    provider: 'serper',
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }),
  });
  const result = await compare(card, { prompt: 'Compare interfaces' });
  assert.deepEqual(result.options.map(option => option.url), ['https://example.com/interface', 'https://example.com/mac-interface']);
});

test('one scoped policy request attributes each source to its own validated retailer', async () => {
  const dispatches: Array<{ path: string; query: string }> = [];
  const compare = createLiveComparison('test-only', {
    provider: 'serper',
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

  let advisorEvidence: unknown;
  await createComparisonAdvisor(async prompt => {
    advisorEvidence = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1)).evidence;
    return { picks: [] };
  })(card, { prompt: 'Prioritize pickup' }, result);
  assert.deepEqual(advisorEvidence, result.evidence.map(({ merchant, field, status }) => ({ merchant, field, status })));
});

test('a promo code mentioned in refund terms does not establish a retailer deal', async () => {
  const organic = [
    { title: 'Returns and refunds', link: 'https://example.com/returns', snippet: 'Refunds exclude the value of any promo code.' },
    { title: 'Order FAQ', link: 'https://example.com/help', snippet: 'Refunds exclude the value of any promo code.' },
    { title: card.productName, link: card.retailerUrl, snippet: 'Refunds exclude the value of any promo code.' },
  ];
  const compare = createLiveComparison('test-only', {
    provider: 'serper',
    fetch: async url => Response.json(String(url).endsWith('/search') ? { organic } : { shopping: [] }),
  });
  const policy = await compare(card, { prompt: 'Compare discounts and returns' });
  assert.equal(policy.evidence.find(row => row.field === 'returns')?.status, 'published');
  assert.equal(policy.evidence.find(row => row.field === 'deals')?.status, 'needs_confirmation');
  organic.push({ title: 'Current promotions', link: 'https://example.com/promotions',
    snippet: 'Use a promo code on eligible items. Refunds reflect the price paid.' });
  const promotion = await compare(card, { prompt: 'Compare discounts and returns' });
  assert.equal(promotion.evidence.find(row => row.field === 'deals')?.url, 'https://example.com/promotions');
});

test('missing credentials and oversized provider bodies are handled without retries', async () => {
  let count = 0;
  const fetch: typeof globalThis.fetch = async () => {
    count++;
    return new Response(`{"shopping":[],"filler":"${'a'.repeat(513 * 1024)}"}`);
  };
  const missing = await createLiveComparison('', { provider: 'serper', fetch, now: () => time })(card, { prompt: '' });
  assert.equal(count, 0);
  assert.equal(missing.options.length, 0);
  await assert.rejects(createLiveComparison('test-only', { provider: 'serper', fetch, now: () => time })(card, { prompt: '' }),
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
    provider: 'serper',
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

test('the Claude reply reader accepts a bare object, a lone fenced object, or a fenced object inside prose', () => {
  const expected = { picks: [{ id: 'observed', reason: 'matching_title' }] };
  assert.deepEqual(readDecisionReply(decision), expected);
  assert.deepEqual(readDecisionReply(`\n${decision}\n`), expected);
  assert.deepEqual(readDecisionReply(`\`\`\`json\n${decision}\n\`\`\``), expected);
  assert.deepEqual(readDecisionReply(`\n  \`\`\`\n${decision}\n\`\`\`\n`), expected);
  assert.deepEqual(readDecisionReply(`Here is the shortlist:\n\`\`\`json\n${decision}\n\`\`\`\nLet me know if you need more.`), expected);
});

test('the Claude reply reader yields nothing for no object, two objects, or a truncated object', () => {
  assert.equal(readDecisionReply('I could not pick any listings.'), undefined);
  assert.equal(readDecisionReply(''), undefined);
  assert.equal(readDecisionReply(`${decision}\n${decision}`), undefined);
  assert.equal(readDecisionReply(decision.slice(0, -2)), undefined);
  assert.equal(readDecisionReply(`Picks: ${decision.slice(0, 30)}`), undefined);
});

test('the Claude reply reader does not guess at an object embedded in prose or one of several fences', () => {
  assert.equal(readDecisionReply('e.g. {"picks":[{"id":"a","reason":"alternative"}]} but I would not pick any.'), undefined);
  assert.equal(readDecisionReply(`Here is the shortlist:\n${decision}\nLet me know if you need more.`), undefined);
  assert.equal(readDecisionReply(`\`\`\`json\n${decision}\n\`\`\`\nor\n\`\`\`json\n${decision}\n\`\`\``), undefined);
  assert.equal(readDecisionReply(`\`\`\`json\n${decision} and more\n\`\`\``), undefined);
});

test('the Claude CLI environment keeps login, proxy and configuration variables and drops keys', () => {
  const forwarded = {
    HOME: '/home/op', PATH: '/usr/bin', USER: 'op', LANG: 'en_US.UTF-8',
    HTTPS_PROXY: 'http://proxy:1', HTTP_PROXY: 'http://proxy:2', NO_PROXY: 'localhost',
    https_proxy: 'http://proxy:3', http_proxy: 'http://proxy:4', no_proxy: '127.0.0.1',
    NODE_EXTRA_CA_CERTS: '/ca.pem', SSL_CERT_FILE: '/cert.pem', CLAUDE_CONFIG_DIR: '/cfg',
    XDG_CONFIG_HOME: '/xdg', TMPDIR: '/tmp/op',
  };
  const env = advisorEnvironment({
    ...forwarded, ANTHROPIC_API_KEY: 'provider', PERPLEXITY_API_KEY: 'search', SERPER_API_KEY: 'serper', AXIOMS_API_KEY: 'axioms',
    ACCESS_TOKEN: 'access', SOMETHING_ELSE: 'other', TERM: '',
  });
  assert.deepEqual(env, forwarded);
  assert.deepEqual(advisorEnvironment({ PATH: '/usr/bin', HOME: '' }), { PATH: '/usr/bin' });
});

function recordingCompare(queries: string[]) {
  return createLiveComparison('test-only', {
    provider: 'serper',
    now: () => time,
    fetch: async (destination, init) => {
      queries.push(JSON.parse(String(init?.body)).q);
      return Response.json(new URL(String(destination)).pathname === '/shopping'
        ? { shopping: [listing(card.productName, '$149.99', 'retailer')] } : { organic: [] });
    },
  });
}

test('a condition the shopper rules out is not searched for', async () => {
  const ruledOut: string[] = [];
  await recordingCompare(ruledOut)(card, { prompt: 'No used or open box please' });
  assert.equal(ruledOut.length, 3);
  assert.ok(ruledOut.every(query => !/open box|used/i.test(query)), ruledOut.join(' | '));
  const preferred: string[] = [];
  await recordingCompare(preferred)(card, { prompt: 'Prefer open-box' });
  assert.ok(preferred.slice(0, 2).every(query => query.includes('open box')));
  const newOnly: string[] = [];
  await recordingCompare(newOnly)(card, { prompt: 'not used, new only' });
  assert.ok(newOnly.every(query => !/used|open box|refurbished/i.test(query)), newOnly.join(' | '));
  const swapped: string[] = [];
  await recordingCompare(swapped)(card, { prompt: "I don't want used. Refurbished is fine." });
  assert.ok(swapped.slice(0, 2).every(query => query.includes('Refurbished') && !/\bused\b/.test(query)), swapped.join(' | '));
});

test('explicit condition restrictions filter returned listings before the per-seller limit', async () => {
  const shopping = [
    listing('Used Scarlett Solo audio interface', '$60', 'used'),
    listing('Open-box Scarlett Solo audio interface', '$65', 'open-box'),
    listing('Scarlett Solo audio interface - Like-New', '$68', 'like-new'),
    listing('Brand-new Scarlett Solo audio interface', '$70', 'new'),
    listing('Scarlett Solo audio interface - New', '$75', 'also-new'),
    listing(card.productName, '$80', 'unknown'),
  ];
  const queries: string[] = [];
  const compare = createLiveComparison('test-only', {
    provider: 'serper',
    fetch: async (url, init) => {
      if (String(url).endsWith('/search')) return Response.json({ organic: [] });
      queries.push(JSON.parse(String(init?.body)).q);
      return Response.json({ shopping });
    },
  });
  const newOnly = await compare(card, { prompt: 'New only, no used or open-box' });
  assert.deepEqual(newOnly.options.map(option => option.url), ['https://example.com/new', 'https://example.com/also-new']);
  assert.ok(queries.every(query => /\bnew\b/i.test(query)));
  const excluded = await compare(card, { prompt: 'No used or open box please' });
  assert.deepEqual(excluded.options.map(option => option.condition), ['unspecified', 'new', 'new']);
});

test('example listings respect explicit condition restrictions', async () => {
  const excluded = await fixtureComparison(card, { prompt: 'No used or open-box please' });
  assert.deepEqual(excluded.options.map(option => option.condition), ['unspecified']);
  const newOnly = await fixtureComparison(card, { prompt: 'Only new listings please' });
  assert.deepEqual(newOnly.options, []);
});

test('a comma-separated list of excluded conditions ends at a separate positive request', async () => {
  const shopping = [
    listing('Used Scarlett Solo', '$50', 'used'),
    listing('Refurbished Scarlett Solo', '$60', 'refurbished'),
    listing('Open-box Scarlett Solo', '$65', 'open-box'),
    listing('Brand-new Scarlett Solo', '$70', 'new'),
  ];
  const queries: string[] = [];
  const compare = createLiveComparison('test-only', {
    provider: 'serper',
    fetch: async (url, init) => {
      if (String(url).endsWith('/search')) return Response.json({ organic: [] });
      queries.push(JSON.parse(String(init?.body)).q);
      return Response.json({ shopping });
    },
  });
  const excluded = await compare(card, { prompt: 'No used, refurbished or open-box units' });
  assert.deepEqual(excluded.options.map(option => option.condition), ['new']);
  assert.ok(queries.every(query => !/used|refurbished|open box/i.test(query)));
  queries.length = 0;
  const accepted = await compare(card, { prompt: 'No used, refurbished is fine' });
  assert.ok(accepted.options.some(option => option.condition === 'refurbished'));
  assert.ok(accepted.options.every(option => option.condition !== 'used'));
  assert.ok(queries.every(query => /refurbished/i.test(query)));
  const acceptedList = await compare(card, { prompt: 'No used, refurbished or open-box units are fine' });
  assert.deepEqual(acceptedList.options.map(option => option.condition), ['refurbished', 'open_box']);
});

test('a ZIP adds pickup terms to the policy search instead of replacing it', async () => {
  const withZip: string[] = [];
  await recordingCompare(withZip)(card, { prompt: 'Is there a warranty?', zip: '90401' });
  assert.equal(withZip.length, 3);
  assert.equal(withZip[2], 'site:example.com warranty returns shipping policy store pickup 90401');
  const withoutZip: string[] = [];
  await recordingCompare(withoutZip)(card, { prompt: 'Is there a warranty?' });
  assert.equal(withoutZip.length, 3);
  assert.equal(withoutZip[2], 'site:example.com warranty returns shipping policy');
});

test('a budget written without a dollar sign or after the amount is applied', async () => {
  const accepted: Array<[string, number]> = [
    ['under 150', 15000], ['below 200', 20000], ['up to 150', 15000], ['no more than 150', 15000],
    ['max 150', 15000], ['maximum of 150', 15000], ['budget 150', 15000], ['budget of $150', 15000],
    ['budget is $150', 15000], ['$150 max', 15000], ['$150 or less', 15000], ['Under $99.50', 9950],
    ['budget is $1,200 max', 120000], ['under $150 in total', 15000],
    ['under 100 in total', 10000], ['budget 100 in total', 10000],
  ];
  for (const [prompt, cents] of accepted) {
    const queries: string[] = [];
    await recordingCompare(queries)(card, { prompt });
    assert.ok(queries[1].endsWith(` under $${(cents / 100).toFixed(2)}`), `${prompt}: ${queries[1]}`);
  }
  const rejected = ['under 150 lb', 'under 5 lbs', 'up to 24 in', 'up to 2 inch', 'under 512 gb', 'up to 2 tb',
    'up to 8 ch', 'up to 4 channels', 'under 6 ft', 'up to 192 khz', 'under 48 hz', 'under 100 w', 'under 12 v',
    'under 50 mm', 'under 30 cm', 'under 50%', 'under 2i2', 'below 4th', 'under 90401', 'budget friendly'];
  for (const prompt of rejected) {
    const queries: string[] = [];
    await recordingCompare(queries)(card, { prompt });
    assert.ok(!queries.some(query => query.includes(' under $')), `${prompt}: ${queries[1]}`);
  }
  assert.deepEqual((await fixtureComparison(card, { prompt: 'under 100' })).options.map(option => option.priceCents), [9900]);
  assert.deepEqual((await fixtureComparison(card, { prompt: 'under 150 lb' })).options.map(option => option.priceCents),
    [14900, 9900]);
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

async function readRetailer(shopping: unknown[], organic: unknown[] = []) {
  const compare = createLiveComparison('test-only', {
    provider: 'serper', now: () => time,
    fetch: async destination => Response.json(new URL(String(destination)).pathname === '/shopping' ? { shopping } : { organic }),
  });
  return compare(card, { prompt: '' });
}

test('an open-box, used or refurbished listing of the recommended product is the same item, not an alternative', async () => {
  const same = 'Focusrite Scarlett 2i2 USB Audio Interface Gen 4';
  const answer = await readRetailer([
    listing(`Open-box ${same}`, '$120', 'open-box'),
    listing(`${same} (Refurbished)`, '$125', 'refurbished'),
    listing('Used Focusrite Scarlett 2i2 USB Audio Interface Gen 3', '$70', 'used-gen-3'),
  ]);
  assert.deepEqual(answer.options.map(option => [option.relation, option.condition, option.priceCents]), [
    ['matching_title', 'open_box', 12000], ['matching_title', 'refurbished', 12500], ['alternative', 'used', 7000],
  ]);
});

test('labelled listings of the same item never take the places of new ones, or the reverse', async () => {
  const same = 'Focusrite Scarlett 2i2 USB Audio Interface Gen 4';
  const used = ['$80', '$85', '$90'].map((price, i) => listing(`Used ${same}`, price, `used-${i}`));
  const plain = ['$150', '$155', '$160'].map((price, i) => listing(same, price, `new-${i}`));
  for (const [rows, expected] of [[[...used, ...plain], [80, 85, 150, 155]], [[...plain, ...used], [150, 155, 80, 85]]] as const) {
    const answer = await readRetailer([...rows]);
    assert.deepEqual(answer.options.map(option => [option.relation, option.priceCents / 100]), expected.map(price => ['matching_title', price]));
  }
});

test('a retailer page that rules out pickup is not evidence of pickup', async () => {
  const status = async (snippet: string) => {
    const answer = await readRetailer([listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', '$150', 'matching')],
      [{ title: 'Pickup', link: 'https://example.com/pickup', snippet }]);
    return answer.evidence.find(fact => fact.field === 'pickup')?.status;
  };
  for (const snippet of ['Store pickup is not available for online orders.', "Curbside pickup isn't offered.",
    'Store pickup is no longer available. Shipping is available.', 'Store pickup? Currently unavailable.', 'No store pickup. Ready to ship.']) {
    assert.equal(await status(snippet), 'needs_confirmation', snippet);
  }
  for (const snippet of ['Store pickup is available at no extra cost.', 'Choose store pickup. Your order is ready in two hours.',
    'Store pickup is available. Curbside pickup is not available.']) {
    assert.equal(await status(snippet), 'published', snippet);
  }
});

test('a condition label in angle brackets still counts, in a title and in a prompt', async () => {
  const same = 'Focusrite Scarlett 2i2 USB Audio Interface Gen 4';
  const labelled = await readRetailer([listing(`${same} <Used>`, '$80', 'used'), listing(`<b>${same}</b>`, '$150', 'bold')]);
  assert.deepEqual(labelled.options.map(option => [option.title, option.condition]),
    [[`${same} (Used)`, 'used'], [same, 'unspecified']]);
  for (const other of ['<h3>', '<Sale>', '<Not Refurbished>', '<a href="https://example.com/used">']) {
    const answer = await readRetailer([listing(`${same} ${other}`, '$150', 'a')]);
    assert.deepEqual(answer.options.map(option => [option.title, option.relation, option.condition]), [[same, 'matching_title', 'unspecified']], other);
  }
  const { budgetCents, accepts } = preferences({ prompt: '<$2,000, used only, >20MP' });
  assert.deepEqual([budgetCents, accepts(150000, 'used'), accepts(150000, 'unspecified')], [200000, true, false]);
  for (const [prompt, cents, used, refurbished] of [
    ['new only<$200', null, false, false], ['budget<$500', 50000, true, true], ["Please don't show <$100 used units", null, false, true],
    ['anything <$200 used', null, true, true], [`Audio interface <$200.${' please'.repeat(80)}. New only`, null, false, false],
  ] as const) {
    const read = preferences({ prompt });
    assert.deepEqual([read.accepts(5000, 'used'), read.accepts(5000, 'refurbished')], [used, refurbished], prompt);
    if (cents) assert.equal(read.budgetCents, cents, prompt);
  }
  assert.equal(preferences({ prompt: 'Not like <https://shop.example/used/scarlett-2i2>, under $200' }).accepts(15000, 'unspecified'), true);
});

test('a long run of dashes in a search snippet is read quickly', async () => {
  const start = performance.now();
  await retailerFacts('Return policy', 'returns', `Return within 30 days <scratch${'-'.repeat(200_000)}>`);
  assert.ok(performance.now() - start < 1000);
});

test('the generation of the recommended interface can be written in words or without a space', async () => {
  for (const generation of ['Fourth Generation', 'Gen4', '4th Gen', 'Generation 4']) {
    const answer = await readRetailer([listing(`Focusrite Scarlett 2i2 ${generation} USB Audio Interface`, '$150', 'x')]);
    assert.deepEqual(answer.options.map(option => option.relation), ['matching_title'], generation);
  }
  assert.deepEqual((await readRetailer([listing('Focusrite Scarlett 2i2 Third Generation USB Audio Interface', '$150', 'x')])).options.map(option => option.relation),
    ['alternative']);
});

test('plural accessories are left out, and interfaces that mention one are kept', async () => {
  for (const title of ['Focusrite Scarlett 2i2 4th Gen Stickers', 'Focusrite Scarlett 2i2 Wall Mounts', 'Focusrite Scarlett 2i2 Decal',
    'Focusrite Scarlett 2i2 3rd & 4th Gen Hard Case', 'Focusrite Scarlett 2i2 Dust Covers for 3rd Gen']) {
    assert.deepEqual((await readRetailer([listing(title, '$12.99', 'x')])).options, [], title);
  }
  for (const title of ['Mackie Big Knob, 2x2 USB Audio Interface', 'Behringer USB Audio Interface to Record Song Covers',
    'Focusrite Scarlett 2i2 4th Gen Audio Interface and Mic Stands', 'Focusrite Scarlett 2i2 3rd Gen - Missing Knob',
    'Focusrite Scarlett 2i2 4th Gen Podcast Bundle - Mics, Headphones, Stands']) {
    assert.equal((await readRetailer([listing(title, '$189', 'x')])).options.length, 1, title);
  }
});

async function retailerFacts(title: string, path: string, snippet: string, host = 'example.com') {
  const answer = await readRetailer([listing('Focusrite Scarlett 2i2 USB Audio Interface Gen 4', '$150', 'matching')],
    [{ title, link: `https://${host}/${path}`, snippet }]);
  return Object.fromEntries(answer.evidence.filter(fact => fact.status === 'published').map(fact => [fact.field, fact.text]));
}

test('a shopper thread or another country\'s page is not the US retailer\'s policy', async () => {
  const snippet = 'Return items within 30 days for a refund.';
  for (const [path, host] of [['t5/Returns/return-policy/td-p/123', 'forums.example.com'], ['forum/threads/return-policy', 'example.com'], ['en-gb/returns', 'example.com'], ['en-de/returns', 'example.com'], ['uk/returns', 'example.com'],
    ['returns', 'uk.example.com']]) {
    assert.deepEqual(await retailerFacts('Return policy', path!, snippet, host), {}, `${host}/${path}`);
  }
  for (const [path, host] of [['en-us/returns', 'example.com'], ['us-en/returns', 'example.com'], ['returns', 'us.example.com'], ['help/returns', 'www.example.com'], ['hi-fi/returns', 'example.com'], ['hc/en-gb/articles/1-returns', 'support.example.com'],
    ['en-gb/returns', 'support.example.com'], ['s/article/return-policy', 'community.example.com']]) {
    assert.ok((await retailerFacts('Return policy', path!, snippet, host)).returns, `${host}/${path}`);
  }
});

test('policy evidence never says that a service is offered, because the text may rule it out', async () => {
  for (const [title, path, field, snippet] of [
    ['Shipping policy', 'shipping', 'delivery', 'We do not offer domestic shipping or free shipping. In-store purchase only.'],
    ['Warranty', 'warranty', 'warranty', 'Clearance items are sold as is with no warranty.'],
    ['Return policy', 'returns', 'returns', 'All sales are final. We do not accept returns, refunds or exchanges.'],
    ['Return policy', 'returns', 'returns', 'No hassle returns within 30 days.'],
  ] as const) assert.match((await retailerFacts(title, path, snippet))[field] ?? '', /can limit or rule out/, snippet);
});

test('availability evidence does not suggest that a sold-out item is in stock', async () => {
  const title = 'Focusrite Scarlett 2i2 USB Audio Interface Gen 4';
  for (const snippet of ['Sold out. Notify me when back in stock.', 'In stock. Red is sold out.']) {
    assert.match((await retailerFacts(title, 'matching', snippet)).online_availability ?? '', /in stock or sold out/, snippet);
  }
});
