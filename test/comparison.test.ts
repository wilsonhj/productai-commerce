import assert from 'node:assert/strict';
import test from 'node:test';
import { advisorEnvironment, createComparisonAdvisor, readDecisionReply } from '../src/comparison-ai.ts';
import { createLiveComparison, fixtureComparison, preferences } from '../src/comparison.ts';
import type { Card, ComparisonOption, ComparisonResult } from '../src/contract.ts';

const card: Card = {
  id: 'example-interface', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Example claim.',
  sourceUrl: 'https://example.com/source', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};
const time = Date.parse('2026-01-01T00:00:00Z');

function listing(title: string, price: string, path: string, source = 'example.com') {
  return { title, price, source, link: `https://example.com/${path}` };
}

test('example research is labelled, stays on reserved domains and obeys a budget', async () => {
  const example = await fixtureComparison(card, { prompt: '' });
  assert.equal(example.mode, 'fixture');
  assert.match(example.notice, /^Example data\./);
  assert.deepEqual(example.options.map(option => option.relation), ['matching_title', 'alternative']);
  const links = [...example.options, ...example.evidence].flatMap(row => row.url ?? []);
  assert.deepEqual([...new Set(links.map(link => new URL(link).hostname))].sort(), ['example.com', 'example.org']);
  const published = example.evidence.filter(fact => fact.status === 'published');
  assert.deepEqual(published.map(fact => fact.field).sort(), ['delivery', 'returns']);
  assert.ok(published.every(fact => fact.text.startsWith('Example data.')));

  const cheaper = await fixtureComparison(card, { prompt: 'Under $120' });
  assert.deepEqual(cheaper.options.map(option => option.relation), ['alternative']);
});

test('one live run sends two product searches and one store search, and none of them carries private words', async () => {
  const calls: { url: string; init: RequestInit; q: string }[] = [];
  const compare = createLiveComparison(' test-only ', {
    provider: 'serper', now: () => time,
    fetch: async (url, init = {}) => {
      calls.push({ url: String(url), init, q: JSON.parse(String(init.body)).q });
      return Response.json({ shopping: [], organic: [] });
    },
  });
  await compare(card, { prompt: 'A birthday gift for Rosalind in Fernvale. Under $150.', zip: '90401' });
  assert.deepEqual(calls.map(call => call.url), [
    'https://google.serper.dev/shopping', 'https://google.serper.dev/shopping', 'https://google.serper.dev/search',
  ]);
  for (const { init, q } of calls) {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(new Headers(init.headers).get('x-api-key'), 'test-only');
    assert.doesNotMatch(q, /birthday|gift|Rosalind|Fernvale/i);
  }
  const [product, alternatives, stores] = calls.map(call => call.q);
  assert.match(product, /Scarlett 2i2/);
  assert.match(alternatives, /audio interface.* under \$150\.00$/);
  assert.deepEqual([product, alternatives, stores].map(q => q.includes('90401')), [false, false, true]);
});

const sellers = new Map([['north audio', 'example.net'], ['south audio', 'example.org'], ['west audio', 'shop.example']]);

async function offersFrom(shopping: unknown[], prompt = '') {
  const compare = createLiveComparison('test-only', {
    provider: 'serper', now: () => time, retailers: sellers,
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }),
  });
  return (await compare(card, { prompt })).options;
}

test('the same offer found twice is listed once, by its direct link where there is one', async () => {
  const viaGoogle = { ...listing(card.productName, '$149.99', ''), link: 'https://www.google.com/shopping/product/123' };
  const options = await offersFrom([
    viaGoogle,
    listing(card.productName, '$155', 'dearer'),
    listing('Focusrite Scarlett 2i2 4th Gen', '$149.99', 'direct'),
    listing(card.productName, '$149.99', 'direct-again'),
  ]);
  assert.deepEqual(options.map(option => [option.priceCents, option.url]), [
    [14999, 'https://example.com/direct'], [15500, 'https://example.com/dearer'],
  ]);
  assert.equal(new Set(options.map(option => option.id)).size, 2);
});

test('a listing needs one US dollar price, a known seller, a safe link to that seller and the right kind of product', async () => {
  const good = listing(card.productName, '$149.99', 'interface');
  assert.equal((await offersFrom([good])).length, 1);
  assert.equal((await offersFrom([{ ...good, source: 'West Audio', link: 'https://www.shop.example/interface' }])).length, 1);
  const price = (value: unknown) => ({ ...good, price: value });
  const link = (value: string) => ({ ...good, link: value });
  for (const row of [
    price('£149.99'), price('CA$149.99'), price('149,99 €'), price('$140 - $160'), price('$140 to $160'), price('$0'), price(149.99),
    { ...good, source: 'Corner Stall' }, { ...good, source: 'North Audio' },
    link('https://buyer:secret@example.com/interface'), link('https://@example.com/interface'), link('https://example.com:8443/interface'),
    link('http://example.com/interface'), link('https://example.com/'), link('https://example.com.example.net/interface'),
    { ...good, source: 'West Audio', link: 'https://myshop.example/interface' },
    link('https://www.google.com/url?q=https://example.com/interface'),
    { ...good, title: 'Carrying case for Focusrite Scarlett 2i2' }, { ...good, title: 'Focusrite Scarlett 2i2 replacement knob' },
    null, 'interface',
  ]) {
    assert.deepEqual(await offersFrom([row]), [], JSON.stringify(row));
  }
});

test('a budget keeps offers up to and including the amount', async () => {
  const options = await offersFrom([
    listing(card.productName, '$150.01', 'over'), listing(card.productName, '$150', 'exact'),
    listing('Focusrite Scarlett Solo USB audio interface', '$99', 'solo'),
  ], 'Under $150');
  assert.deepEqual(options.map(option => option.priceCents), [15000, 9900]);
});

test('retailer facts use our own sentences and never repeat the page', async () => {
  const organic = [
    { title: 'Return policy', link: 'https://example.com/returns', snippet: 'Returns accepted within 45 days. Call 555-0100 with questions.' },
    { title: 'Store pickup', link: 'https://example.com/pickup', snippet: 'Store pickup is available at our Fernvale branch.' },
    { title: 'Warranty', link: 'https://example.com/warranty', snippet: 'Warranty coverage is handled by Rosalind on 555-0101.' },
  ];
  const result = await readRetailer([listing(card.productName, '$149.99', 'interface')], organic);
  assert.deepEqual(result.evidence.filter(fact => fact.status === 'published').map(fact => [fact.field, fact.url]), [
    ['pickup', 'https://example.com/pickup'], ['returns', 'https://example.com/returns'], ['warranty', 'https://example.com/warranty'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /555-|45 days|Fernvale|Rosalind/);
});

test('a search that fails leaves the others in use, adds a notice and hides the provider error', async () => {
  // Outcomes in call order: the two product searches, then the store search.
  const run = (outcomes: (() => Response)[]) => createLiveComparison('test-only', {
    provider: 'serper', now: () => time, fetch: async () => outcomes.shift()!(),
  })(card, { prompt: '' });
  const refused = () => new Response('quota spent by account 7781', { status: 503 });
  const dropped = (): Response => { throw new Error('socket closed for account 7781'); };
  const rejected = () => Response.json({ error: 'account 7781 is suspended', organic: [] });

  const listed = await run([dropped, () => Response.json({ shopping: [listing(card.productName, '$149.99', 'interface')] }), rejected]);
  assert.deepEqual(listed.options.map(option => option.url), ['https://example.com/interface']);
  const policyOnly = await run([refused, refused, () => Response.json({ organic: [
    { title: 'Return policy', link: 'https://example.com/returns', snippet: 'Returns accepted within 45 days.' },
  ] })]);
  assert.deepEqual(policyOnly.options, []);
  assert.equal(policyOnly.evidence.find(fact => fact.field === 'returns')?.status, 'published');
  for (const result of [listed, policyOnly]) {
    assert.ok(result.notice.startsWith('Some live sources were unavailable. '));
    assert.doesNotMatch(JSON.stringify(result), /7781|quota|socket|suspended/);
  }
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

test('policy facts belong to the retailer that published them, with eight fields for each of three sellers', async () => {
  const from = (source: string, host: string) => ({ title: card.productName, price: '$149.99', source, link: `https://${host}/interface` });
  const returns = (host: string) => ({ title: 'Return policy', link: `https://${host}/returns`, snippet: 'Returns accepted within 45 days.' });
  let storeSearch = '';
  const compare = createLiveComparison('test-only', {
    provider: 'serper', now: () => time, retailers: sellers,
    fetch: async (url, init) => {
      if (String(url).endsWith('/shopping')) {
        return Response.json({ shopping: [
          from('North Audio', 'example.net'), from('West Audio', 'www.shop.example'), from('South Audio', 'example.org'),
        ] });
      }
      storeSearch = JSON.parse(String(init?.body)).q;
      // One real page, then two hosts that only look like a seller, then a seller past the limit of three.
      return Response.json({ organic: [
        returns('help.example.net'), returns('shop.example.lookalike.example'), returns('myshop.example'), returns('example.org'),
      ] });
    },
  });
  const result = await compare(card, { prompt: 'Prioritize pickup' });
  assert.ok(storeSearch.startsWith('(site:example.com OR site:example.net OR site:shop.example) '), storeSearch);
  const fields = ['condition', 'deals', 'delivery', 'online_availability', 'pickup', 'returns', 'tax', 'warranty'];
  const byMerchant = Map.groupBy(result.evidence, fact => fact.merchant);
  assert.deepEqual([...byMerchant.keys()], ['example.com', 'example.net', 'shop.example']);
  for (const [merchant, facts] of byMerchant) assert.deepEqual(facts.map(fact => fact.field).sort(), fields, merchant);
  assert.deepEqual(result.evidence.filter(fact => fact.status === 'published').map(fact => [fact.merchant, fact.field, fact.url]), [
    ['example.net', 'returns', 'https://help.example.net/returns'],
  ]);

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

test('research without a key contacts nobody, and an oversized answer is refused without a retry', async () => {
  let calls = 0;
  const fetch = async () => {
    calls += 1;
    return Response.json({ shopping: [], organic: [], padding: 'x'.repeat(512 * 1024) });
  };
  const missing = await createLiveComparison('', { provider: 'serper', fetch, now: () => time })(card, { prompt: '' });
  assert.deepEqual([missing.mode, missing.options, calls], ['live', [], 0]);
  assert.ok(missing.evidence.every(fact => fact.status === 'needs_confirmation'));
  await assert.rejects(createLiveComparison('test-only', { provider: 'serper', fetch, now: () => time })(card, { prompt: '' }),
    { message: 'Comparison provider unavailable' });
  assert.equal(calls, 3);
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
  const option: ComparisonOption = {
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

test('free shipping that covers only sending an item back is not a delivery term', async () => {
  for (const snippet of ['Free shipping on return orders.', 'Free shipping on your return.', 'Free shipping on a return within 30 days.',
    'Free return shipping and a shipping rates table.', 'Free shipping labels when you ship it back.']) {
    const { evidence } = await readRetailer([], [{ title: 'Shipping policy', link: 'https://example.com/shipping', snippet }]);
    assert.equal(evidence.find(fact => fact.field === 'delivery')?.status, 'needs_confirmation', snippet);
  }
  const { evidence } = await readRetailer([], [{ title: 'Shipping policy', link: 'https://example.com/shipping', snippet: 'Free shipping on orders over $49.' }]);
  assert.equal(evidence.find(fact => fact.field === 'delivery')?.status, 'published');
});

test('warranty and tax pages count in the plural too, and a note about imports is not US sales tax', async () => {
  const published = async (title: string, snippet: string) =>
    (await readRetailer([], [{ title, link: 'https://example.com/help/page', snippet }])).evidence
      .filter(fact => fact.status === 'published').map(fact => fact.field);
  assert.deepEqual(await published('Warranties', 'Our warranties cover defects for one year.'), ['warranty']);
  assert.deepEqual(await published('Sales taxes', 'Sales taxes are added to your order.'), ['tax']);
  assert.deepEqual(await published('Taxes', 'We add tax at checkout.'), ['tax']);
  assert.deepEqual(await published('Taxes', 'Imports can owe taxes at checkout.'), []);
  assert.deepEqual(await published('Tax', 'Canadian orders pay sales tax.'), []);
});
