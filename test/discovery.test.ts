import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonSettings } from '../src/comparison-settings.ts';
import { localSettings } from '../src/local-settings.ts';
import { cards } from '../src/cards.ts';
import { createDiscovery } from '../src/discovery.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, OfferError, type OfferSource } from '../src/engine/offers.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { readJson, startApp } from './fixtures/http.ts';

const item = { name: 'Orbit headphones', partNumber: 'OM-42', variant: 'Black', condition: 'new', market: 'US' };
const preview = '/api/discovery/preview';
const search = '/api/discovery/search';

function local(offers: OfferSource) {
  return { cards, mode: 'live', deals: fixtureDeals, comparison: {
    mode: 'live', provider: 'perplexity', offers, lookup: async () => { throw new Error('unexpected catalog lookup'); },
  } } as const;
}

test('the local launcher enables discovery with the configured search provider and keeps demo offline', () => {
  for (const provider of ['perplexity', 'serper']) {
    const env: NodeJS.ProcessEnv = provider === 'perplexity' ? { PERPLEXITY_API_KEY: 'example-only' }
      : { COMPARISON_PROVIDER: provider, SERPER_API_KEY: 'example-only' };
    localSettings(env, false, () => ({}));
    const configured = comparisonSettings(env, 'live', true);
    assert.equal(configured?.provider, provider);
    assert.equal(typeof configured?.offers?.find, 'function');
    assert.throws(() => comparisonSettings(env, 'live', false), /loopback/);
    localSettings(env, true, () => ({}));
    assert.equal(comparisonSettings(env, 'fixture', true)?.offers, undefined);
  }
});

test('discovery is local live only, explicit, exact-previewed and sends one request for an arbitrary model', async t => {
  const sent: object[] = [];
  const offers = createPerplexityOfferSource('example-only', { fetch: async (url, init) => {
    assert.equal(init?.redirect, 'error');
    sent.push({ url, method: init?.method, provider: 'perplexity', fields: JSON.parse(String(init?.body)) });
    return Response.json({ results: [
      { url: 'https://a.example/om', title: 'Orbit headphones OM-42 black (new)', snippet: 'Price: $215' },
      { url: 'https://b.example/w', title: 'Orbit OM42 white (new)', snippet: 'Price: $199' },
      { url: 'https://c.example/b', title: 'Orbit OM-42 black used', snippet: 'Price: $159' },
      { url: 'https://d.example/b', title: 'Orbit black', snippet: 'OM-42 $145' },
      { url: 'https://m.example/b', title: 'Other OM-42 black (new)', snippet: 'Price: $75' },
      { url: 'https://e.example/b', title: 'Orbit OM-42X black (new)', snippet: 'Price: $49' },
      { url: 'https://127.0.0.1/b', title: 'Orbit headphones OM-42 black (new)', snippet: 'Price: $129' },
      { url: 'javascript:void(0)', title: 'Orbit headphones OM-42 black (new)', snippet: 'Price: $119' },
    ] });
  } });
  const { request, visit, post } = await startApp(t, local(offers));
  const { html, cookie } = await visit();
  assert.match(html, /href="\/discover"/);
  const page = await request('/discover');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy')!, /form-action 'none'/);
  assert.equal((await request('/reader/discovery.js')).status, 200);
  assert.equal((await post(preview, item)).status, 403);
  assert.equal((await request(search, { method: 'POST' })).status, 403);
  const plan = await readJson(await post(preview, item, cookie), 200);
  assert.deepEqual(sent, []);
  assert.equal(plan.item.currency, 'USD');
  assert.match(plan.request.fields.query, /^Orbit headphones OM-42 Black new /);
  assert.doesNotMatch(JSON.stringify(plan), /example-only/);
  const body = { ...item, approval: plan.approval };
  const data = await readJson(await post(search, body, cookie), 200);
  assert.deepEqual(sent, [plan.request]);
  assert.deepEqual(data.leads.map((lead: any) => [lead.url, lead.priceCents]), [
    ['https://a.example/om', 21500], ['https://b.example/w', null], ['https://c.example/b', null], ['https://d.example/b', null], ['https://m.example/b', null],
  ]);
  assert.ok(data.leads.slice(1).every((lead: any) => lead.review.length));
  assert.ok(Date.parse(data.retrievedAt));
  assert.doesNotMatch(JSON.stringify(data), /snippet|winner|stock|checkout|example-only/);
  assert.equal((await post(search, body, cookie)).status, 409);
  assert.equal(sent.length, 1);
  for (const mode of ['live', 'fixture'] as const) {
    const other = await startApp(t, { mode, deals: fixtureDeals });
    for (const path of ['/discover', '/reader/discovery.js', '/reader/discovery.css']) assert.equal((await other.request(path)).status, 404);
    assert.equal((await other.post(preview, item)).status, 404);
  }
});

test('discovery declines unapproved fields and common personal details before sending', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const fields of [
    { prompt: 'private' }, { zip: '12345' }, { url: 'https://example.org/' }, { currency: 'USD' }, { notes: 'private' },
    { market: 'ZZ' }, { market: '__proto__' }, { condition: 'broken' }, { name: '' }, { name: 'A'.repeat(91) },
    { variant: 'example@example.com' }, { variant: 'www.example.com' }, { name: 'https://example.com' },
    { name: 'Example １２３４５' }, { name: 'Example 123 Fourth Street' }, { variant: '555-010-1234' },
    { partNumber: 'A@B' }, { partNumber: 'https://bad.example' }, { partNumber: '123456789' },
  ]) assert.deepEqual(discovery.preview('reader', { ...item, ...fields }), { error: 'invalid' });
});

test('approval expires, is reader-bound and consumed on edit, cancel, failed and overlapping searches', async () => {
  let now = 10;
  let calls = 0;
  const discovery = createDiscovery('perplexity', { find: async () => {
    calls++;
    throw new OfferError('rate_limited', 10);
  } }, () => now);
  function approved() {
    const plan = discovery.preview('reader', item);
    assert.ok(!('error' in plan));
    return { ...item, approval: plan.approval };
  }
  const before = approved();
  assert.deepEqual(await discovery.search('other', before), { error: 'expired' });
  discovery.cancel('reader', before.approval);
  assert.deepEqual(await discovery.search('reader', before), { error: 'expired' });
  const old = approved();
  now += 120_000;
  assert.deepEqual(await discovery.search('reader', old), { error: 'expired' });
  for (const change of [{ market: 'JP' }, { partNumber: 'OM-43' }, { condition: 'used' }, { variant: 'Red' }]) {
    const original = approved();
    assert.deepEqual(await discovery.search('reader', { ...original, ...change }), { error: 'expired' });
    assert.deepEqual(await discovery.search('reader', original), { error: 'expired' });
  }
  assert.equal(calls, 0);
  const current = approved();
  const running = discovery.search('reader', current);
  assert.deepEqual(await discovery.search('reader', approved()), { error: 'busy' });
  assert.deepEqual(await running, { error: 'rate_limited' });
  assert.deepEqual(await discovery.search('reader', current), { error: 'expired' });
  assert.deepEqual(await discovery.search('reader', approved()), { error: 'rate_limited' });
  assert.equal(calls, 1);
  now += 10_000;
  await discovery.search('reader', approved());
  assert.equal(calls, 2);
});

test('Japan keeps only isolated whole JPY amounts for domestic Sony leads', async () => {
  const camera = { name: 'Sony A7 V', partNumber: 'ILCE-7M5', market: 'JP', condition: 'new' };
  const title = '【新品】Sony α7 V ILCE-7M5 ボディ';
  // Invented .jp hosts exercise country detection offline. The double never reads a seller page.
  const results = ['販売価格：389,000円（税込）', '￥380,000', '¥2,000/月', '¥3.50', '¥399,000 ¥299,000', '会員価格 310,000円']
    .map((snippet, i) => ({ url: 'https://example-shop-' + i + '.jp/p', title, snippet }));
  results.push({ url: 'https://example-shop-import.jp/p', title: title + ' 並行輸入品', snippet: '¥390,000' },
    { url: 'https://shop.example/p', title, snippet: '¥370,000' });
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const discovery = createDiscovery('perplexity', offers);
  const plan = discovery.preview('reader', camera);
  assert.ok(!('error' in plan));
  assert.equal(plan.item.currency, 'JPY');
  assert.match(JSON.stringify(plan.request.fields), /国内正規品/);
  const response = await discovery.search('reader', { ...camera, approval: plan.approval });
  assert.ok(!('error' in response));
  assert.deepEqual(response.leads.map(row => row.priceCents), [38900000, 38000000, null, null, null, null]);
});

test('Serper uses the approved payload and provider failures consume the allowance with no fallback', async () => {
  const sent: object[] = [];
  const source = createShoppingOfferSource('example-only', { fetch: async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ error: 'rejected', shopping: [] });
  } });
  const discovery = createDiscovery('serper', source);
  for (let i = 0; i < 10; i++) {
    const plan = discovery.preview('reader', item);
    assert.ok(!('error' in plan));
    assert.deepEqual(await discovery.search('reader', { ...item, approval: plan.approval }), { error: 'unavailable' });
    assert.deepEqual(sent[i], plan.request.fields);
  }
  assert.deepEqual(discovery.preview('reader', item), { error: 'allowance_used' });
  assert.equal(sent.length, 10);
});

test('a notebook line name cannot substitute for an exact processor tier or storage configuration', async () => {
  const results = ['M5', 'M5 Max', 'M5 Pro', 'M5 Pro 2 TB'].map((chip, i) => ({
    title: 'MacBook Pro ' + chip + (i === 3 ? '' : ' 1 TB'), url: 'https://store' + i + '.example/p', snippet: 'Price: $1999',
  }));
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const discovery = createDiscovery('perplexity', offers);
  const model = { name: 'MacBook Pro', variant: 'M5 Pro 1TB', condition: 'any', market: 'US' };
  const plan = discovery.preview('reader', model);
  assert.ok(!('error' in plan));
  const response = await discovery.search('reader', { ...model, approval: plan.approval });
  assert.ok(!('error' in response));
  assert.deepEqual(response.leads.map(row => row.priceCents), [null, null, 199900, null]);
});

test('separated account numbers, compact postcodes, street addresses and IP paths stay out of previews', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const value of ['0000 0000 0000 0000', '0000-0000-0000-0000', '123 Example Drive', '123 Maple Court',
    '555/010/1234', '90 210', '902 10', '9 0 2 1 0', '192.0.2.1/p', 'SW1A1AA', 'W1A0AX']) {
    for (const field of ['name', 'variant', 'partNumber']) {
      assert.deepEqual(discovery.preview('reader', { ...item, [field]: value }), { error: 'invalid' });
    }
  }
  for (const variant of ['24-105 mm', '16/512 GB']) {
    assert.ok(!('error' in discovery.preview('reader', { ...item, variant })), variant);
  }
  for (const partNumber of ['MJ2W4LL/A', 'MHWX4LL/A', 'MX2026LL/A', 'ILCE-7M5/B']) {
    const result = discovery.preview('reader', { ...item, name: 'MacBook Pro 14', variant: 'M5 Pro 24 GB 1 TB Solid State Drive', partNumber });
    assert.ok(!('error' in result), partNumber);
  }
});

test('Japan withholds contradictory condition labels and camera accessories', async () => {
  const title = '【新品】Sony α7 V ILCE-7M5 ボディ';
  // Invented .jp hosts exercise country detection offline only.
  const results = ['Used', 'Refurbished', 'Open Box', '中古', '保護フィルム', '液晶保護ガラス', ''].map((extra, i) => ({
    title: title + ' ' + extra, url: 'https://example-accessory-' + i + '.jp/p', snippet: '¥389,000',
  }));
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const leads = await offers.find({ text: 'Sony A7 V', partNumber: 'ILCE-7M5', country: 'JP', currency: 'JPY' });
  assert.deepEqual(leads.filter(row => row.priceCents !== null).map(row => row.title), [title]);
  assert.ok(leads.every(row => !/Used|Refurbished|Open Box|中古/.test(row.title) || row.condition !== 'new'));
});

test('notebook prices require one configuration in the title without accessory or snippet conflicts', async () => {
  const exact = 'MacBook Pro 14-inch M5 Pro 24GB 1TB';
  const results = [
    [exact], [exact + ' sleeve'], [exact + ' hard case'], ['MacBook Pro 16-inch M5 Pro 14-core 1TB'],
    [exact + ' / 2 TB'], [exact, 'M5 Max 2TB'], ['MacBook Pro M5 Pro 14-core 1TB'], [exact, 'M5 Pro 2TB'],
  ].map(([title, note], i) => ({ title, url: 'https://shop' + i + '.example/p', snippet: (note ?? 'Price:') + ' $1999' }));
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const discovery = createDiscovery('perplexity', offers);
  const model = { name: 'MacBook Pro', variant: '14 M5 Pro 1TB', condition: 'any', market: 'US' };
  const plan = discovery.preview('reader', model);
  assert.ok(!('error' in plan));
  const response = await discovery.search('reader', { ...model, approval: plan.approval });
  assert.ok(!('error' in response));
  assert.deepEqual(response.leads.map(row => row.priceCents), [199900, null, null, null, null, null, null, null]);
});

test('Serper never assigns a domestic price to a foreign country domain', async () => {
  // The .ca and .co.uk hosts are invented country-suffix controls, never contacted.
  const shopping = ['example-store.ca', 'example-store.co.uk', 'shop.example'].map(source => ({
    title: 'Orbit headphones OM-42', link: 'https://' + source + '/p', source, price: '$99',
  }));
  const offers = createShoppingOfferSource('example-only', { fetch: async () => Response.json({ shopping }) });
  const leads = await offers.find({ text: item.name, partNumber: item.partNumber, country: 'US', currency: 'USD' });
  assert.deepEqual(leads.map(row => row.priceCents), [null, null, 9900]);
});

test('a part number inside a longer dashed or slashed code cannot establish an exact match', async () => {
  const results = ['OM-42-XL', 'OM-42/XL', 'XL-OM-42', 'OM42', 'OM-42 - Black', 'OM-42.'].map((part, i) => ({
    title: 'Orbit headphones ' + part, url: 'https://shop' + i + '.example/p', snippet: 'Price: $99',
  }));
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const leads = await offers.find({ text: item.name, partNumber: item.partNumber, country: 'US', currency: 'USD' });
  assert.deepEqual(leads.map(row => row.title), results.slice(3).map(row => row.title));
});

test('Japanese import, condition, sale, eligibility and availability caveats leave no price', async () => {
  const terms = ['海外仕様', '品切れ', '売切', '予約商品', 'ポイント利用後', '新品同様', '予約受付中', '販売停止',
    '入荷未定', '会員様限定', '開封済み', '海外向けモデル', '店頭受取限定', '法人限定', '日本国外モデル', '整備品', '現金限定'];
  const query = { text: 'Sony A7 V', partNumber: 'ILCE-7M5', country: 'JP', currency: 'JPY' };
  for (const term of terms) {
    // Invented .jp hosts used only by the in-memory transport to test market detection.
    const title = '【新品】Sony α7 V ILCE-7M5 ボディ';
    const shopping = [
      { source: 'A', link: 'https://example-camera-a.jp/p', title: title + ' ' + term, price: '¥389,000' },
      { source: 'B', link: 'https://example-camera-b.jp/p', title, snippet: term, price: '¥389,000' },
    ];
    const offers = createShoppingOfferSource('example-only', { fetch: async () => Response.json({ shopping }) });
    const leads = await offers.find(query);
    assert.ok(leads.every(lead => lead.priceCents === null), term);
  }
});

test('an exact notebook part number cannot override conflicting features or unavailable stock', async () => {
  const model = { name: 'MacBook Pro 16', partNumber: 'MGDN4LL/A', variant: 'M5 Pro 24GB 1TB', condition: 'new', market: 'US' };
  const exact = 'MacBook Pro 16 M5 Pro MGDN4LL/A 24GB 1TB (new)';
  const results = [
    [exact, 'macbook-pro-16-m5-pro-24-gb-1tb'],
    [exact, 'macbook-pro-16-m5-max-2tb'],
    [exact, 'macbook-pro-14-m5-pro-1tb'],
    [exact, 'macbook-pro-16-m5-pro-2tb'],
    [exact, 'macbook-pro-16-m5-pro-48gb-1tb'],
    [exact, 'p', '48GB model'],
    [exact.replace('24GB', '24GB/48GB'), 'p'],
    [exact, 'p', 'Out of stock'],
  ].map(([title, path, note], i) => ({
    title, url: 'https://shop' + i + '.example/' + path, snippet: (note ?? '') + ' Price: $1999',
  }));
  const offers = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
  const discovery = createDiscovery('perplexity', offers);
  const plan = discovery.preview('reader', model);
  assert.ok(!('error' in plan));
  const response = await discovery.search('reader', { ...model, approval: plan.approval });
  assert.ok(!('error' in response));
  assert.deepEqual(response.leads.map(row => row.priceCents), [199900, null, null, null, null, null, null, null]);
});

test('discovery only links an enabled shortlist, and the catalog serves local branded assets', async t => {
  const settings = local({ find: async () => assert.fail('unexpected lookup') });
  const instance = await startApp(t, settings);
  assert.doesNotMatch(await (await instance.request('/discover')).text(), /href="\/shortlist"/);
  for (const [path, type] of [['/photos/nikon-z6-iii.webp', 'image/webp'], ['/jakarta.woff2', 'font/woff2']]) {
    const file = await instance.request(path);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), type);
    assert.ok((await file.arrayBuffer()).byteLength > 1000);
  }
  const withShortlist = await startApp(t, { ...settings,
    shortlistResearch: { apiKey: 'example-only', fetch: async () => assert.fail('unexpected lookup') } });
  const page = await (await withShortlist.request('/discover')).text();
  assert.match(page, /href="\/shortlist"/);
  assert.match(page, /href="#cross-border"/);
  assert.match(page, /id="cross-border"/);
  assert.equal((await withShortlist.request('/shortlist')).status, 200);
});

test('discovery accepts product numbers that look like a ZIP code only with evidence that they are product numbers', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const fields of [
    { name: 'LEGO Titanic 10294' }, { name: 'LEGO Titanic', partNumber: '10294' }, { name: 'LEGO Star Wars 75192 Millennium Falcon' },
    { name: 'Playmobil Police Station 70326' }, { name: 'Intel Core i7 14700' }, { name: 'Anker 737 power bank 24000 mAh' },
    { name: 'Frigidaire 15000 BTU window AC' }, { name: 'Logitech Superlight 2', variant: '32000 DPI' },
    { name: 'Sony FE 70-200 f/2.8 GM' },
  ]) assert.ok(!('error' in discovery.preview('reader', { market: 'US', condition: 'new', ...fields })), JSON.stringify(fields));
  for (const fields of [
    { name: 'Camera 90210' }, { name: 'LEGO New York 10001' }, { name: 'LEGO store 10001' }, { name: 'LEGO 10115 Berlin' },
    { name: 'LEGO Titanic 10294-1234' }, { name: 'LEGO Titanic 10294', variant: 'pickup' }, { name: 'LEGO 90210 10001' },
    { name: 'LEGO Titanic NY 10001' }, { name: 'Camera near me', partNumber: '10001' }, { name: 'LEGO Titanic 90210' },
    // This app has no Dutch, PO box or French phone check, so a product number must not open a path for them.
    { name: 'LEGO Titanic 10294', variant: '1012AB' }, { name: 'LEGO Titanic 10294', variant: '01 42 68 53 00' },
    { name: 'LEGO Titanic 10294', variant: 'P O Box 9' }, { name: '123 Example Way', partNumber: '90210' },
    { name: 'LEGO Star Wars 75192 NSW 2000' },
    // Punctuation that joins the number to something else, and an address split across the fields.
    { name: 'LEGO.10115' }, { name: 'LEGO 1.10001' }, { name: 'LEGO City f/2.8.60380' }, { name: 'LEGO', partNumber: '10294', variant: 'DG.10294' },
    { name: '123 Sunset', partNumber: '00184', variant: 'Dr' }, { name: 'LEGO Titanic 90', partNumber: '12345' },
    { name: 'Camera_PO Box', partNumber: '90210' },
  ]) assert.deepEqual(discovery.preview('reader', { market: 'US', condition: 'new', ...fields }), { error: 'invalid' }, JSON.stringify(fields));
});

test('discovery does not read a brand name as a titled person', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const name of ['Dr. Martens 1460', 'Mr. Coffee 12 cup', 'Mr. Heater Buddy', 'Beats by Dr. Dre Studio']) {
    assert.ok(!('error' in discovery.preview('reader', { name, market: 'US', condition: 'new' })), name);
  }
  for (const name of ['Dr. Martensen camera', 'Mr. Coffeeman', 'Dr. Smith lens']) {
    assert.deepEqual(discovery.preview('reader', { name, market: 'US', condition: 'new' }), { error: 'invalid' }, name);
  }
});

test('an underscore does not join a postal code to the word beside it', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const fields of [{ name: 'Camera_90210' }, { name: 'Camera 90210_' }, { name: 'Camera', variant: 'x_10001_y' },
    { name: 'Camera 10294 lumens_90210' }, { name: 'Camera 24,000 - 12 TB_Dr' }]) {
    assert.deepEqual(discovery.preview('reader', { market: 'US', condition: 'new', ...fields }), { error: 'invalid' }, JSON.stringify(fields));
  }
});

test('discovery holds a unit, part number or set number to the same place checks', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const fields of [
    { name: '55 rue Saint Honore 75001 lm' }, { name: 'Deliver to Jane Doe, Damrak 70 Amsterdam 10115 Wh' },
    { name: '14 Elm Grove, apt 4, CA 90210 Wh' }, { name: 'Austin Texas 78701 lumens' }, { name: 'Tel 030 90182 Wh' },
    { name: '14 Elm Grove 10100 lb' }, { name: 'Jane Doe Berlin 10100 mAh' }, { name: 'Camera Berlin 10,115 Wh' },
    { name: 'Jane Doe 14 Elm Grove', partNumber: '02134' }, { name: 'LEGO John Smith 14 Elm Grove 10001' },
    { name: 'LEGO City 60380 Elm Way' }, { name: 'LEGO 10294 set 01 42 68' }, { name: 'LEGO 10294 set', variant: 'NY' },
    { name: 'LEGO City 10294 black' }, { name: 'NY Camera', partNumber: '10294' },
  ]) assert.deepEqual(discovery.preview('reader', { market: 'US', condition: 'new', ...fields }), { error: 'invalid' }, JSON.stringify(fields));
  for (const fields of [
    { name: 'Camera 24,000 BTU' }, { name: 'Anker 737 power bank 24,000 mAh' }, { name: 'Anker 737 24000mAh', partNumber: 'A1289' },
    { name: 'iRobot Roomba', partNumber: '12345' }, { name: 'Anker Prime power bank', variant: '27650mAh' },
    { name: 'DeWalt 20V MAX 12000 BTU heater' }, { name: 'Window AC 12000 btu' },
    // DC is a LEGO theme, not only a state code.
    { name: 'LEGO DC Batmobile 76139' },
    // An aperture is not a house number.
    { name: 'Nikon Z 24-120 f/4 S', variant: 'black' },
    { name: 'LEGO Titanic 10294', variant: '2 pack' }, { name: 'Anker power bank 26800 mAh', variant: '2 ft cable' },
    { name: 'Tamiya Wild One 1 Tb kit', partNumber: '58525' }, { name: 'Sony Xperia 256 GB bundle', partNumber: '10294' },
    { name: 'Anker 737 power bank 24000 mAh', variant: '2024 model' }, { name: 'Anker 737 power bank 24000 mAh', variant: '16/512 GB' },
  ]) assert.ok(!('error' in discovery.preview('reader', { market: 'US', condition: 'new', ...fields })), JSON.stringify(fields));
});

test('discovery keeps a telephone number or a spaced-out house number beside a set number refused', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const fields of [
    { name: 'LEGO Classic 10294 06 12 34 56 78' }, { name: '01 42 68 53 00 - LEGO - 10001' },
    { name: '7 - Damrak LEGO 70326' }, { name: '12a - Lindenweg Camera', partNumber: '10294' },
    { name: 'LEGO 3/12 - Baker', partNumber: '10001' }, { name: 'Camera 14, Elm 24000 mAh' },
    { name: 'Hauptstr. 5', partNumber: '10115' }, { name: 'Kalverstraat 92 Camera', partNumber: '10294' },
    { name: 'LEGO Sunset Hwy 21201' }, { name: 'TX LEGO City 10001' }, { name: 'J Smith WA Camera', partNumber: '90210' },
    // One word per case: a house number of one digit leaves only the street word to refuse on.
    ...['Kalverstraat', 'Herengracht', 'Tulpenlaan', 'Lindenweg', 'Hauptstr'].map(word => ({ name: `Camera ${word} 9 24000 mAh` })),
    { name: 'LEGO Park Ave 21201' }, { name: 'LEGO Sunset Blvd 21201' }, { name: 'LEGO Elm Rd 21201' }, { name: 'LEGO Oak Ln 21201' },
    // A compass letter or an initial does not hide the house number.
    { name: 'LEGO 14 W Elm Grove 10001' }, { name: 'Camera 108', partNumber: '10294', variant: 'J. Smith The Oaks' },
    // A house number split from its street: only a rotation, then only a reversal, joins them.
    { name: 'Elm Grove 24000 mAh', variant: '14' }, { name: 'Camera 14', partNumber: 'X1', variant: 'Elm Grove 24000 mAh' },
    // Street words that come before the house number.
    ...['Piazza', 'Piazzale', 'Viale', 'Vicolo', 'Corso', 'Strada', 'Paseo', 'Plaza', 'Avenida', 'Carrer', 'Camino',
      'Quai', 'Impasse', 'Chemin', 'Am Markt'].map(word => ({ name: `Camera ${word} 4 24000 mAh` })),
    // Lowercase state codes, beside the number or ending another field.
    { name: 'LEGO Titanic ny 10001' }, { name: 'LEGO Titanic 10001', variant: 'ny' },
  ]) assert.deepEqual(discovery.preview('reader', { market: 'US', condition: 'new', ...fields }), { error: 'invalid' }, JSON.stringify(fields));
});

test('discovery refuses postal codes that its five-digit check does not see', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  for (const [market, name] of [
    ['US', 'Camera 90,210'], ['GB', 'Camera M18  1AA'], ['AU', 'Camera NSW 2000'], ['AU', 'Camera VIC 3000'],
    ['NL', 'Camera 1012 AB'],
  ]) assert.deepEqual(discovery.preview('reader', { market, condition: 'new', name }), { error: 'invalid' }, `${market} ${name}`);
  for (const [market, name] of [
    ['NL', 'ASUS Dual RTX 4060 OC'], ['NL', 'Shimano Stradic 2500 FM'], ['NL', 'Sennheiser HD 600 EU plug'],
    ['NL', 'MSI RTX 4070 Ti'], ['NL', 'MSI RTX 4070 TI'], ['NL', 'AMD Radeon RX 9070 XT'], ['NL', 'Sabrent Rocket 4 Plus 7000 MB'], ['NL', 'Seagate 2000 GB portable drive'], ['NL', 'Ricoh SP 3710DN'], ['NL', 'Coway AP-1512HH'], ['NL', 'Miele G 7000 EU plug'],
    ['US', 'Sony 1012 AB'],
  ]) assert.ok(!('error' in discovery.preview('reader', { market, condition: 'new', name })), `${market} ${name}`);
});

const previewIn = (market: string, fields: { name: string; partNumber?: string; variant?: string }) =>
  createDiscovery('perplexity', { find: async () => assert.fail() })
    .preview('reader', { market, condition: 'new', ...fields });
const accepts = (market: string, fields: { name: string; partNumber?: string; variant?: string }) =>
  assert.ok(!('error' in previewIn(market, fields)), `${market} ${JSON.stringify(fields)}`);
const refuses = (market: string, fields: { name: string; partNumber?: string; variant?: string }) =>
  assert.deepEqual(previewIn(market, fields), { error: 'invalid' }, `${market} ${JSON.stringify(fields)}`);

test('discovery reads a state before four digits as a postcode only in Australia, in capitals with a space', () => {
  for (const name of ['Rode NT1000', 'Yamaha SA2200', 'ESI Act 2000', 'Commodore VIC 1541', 'Sansui SA 8100']) accepts('AU', { name });
  accepts('US', { name: 'Camera NSW 2000' });
});

test('discovery accepts a round comma figure before its unit whatever else the name says', () => {
  for (const name of ['LG 14,000 BTU 115 Volt', 'Anker 10,000 mAh 2 Port', 'Midea 12,000 BTU 1 Ton',
    'Honeywell 10,000 BTU 450 Sq Ft']) accepts('US', { name });
  refuses('US', { name: 'Camera 10,115 lb' });
  refuses('US', { name: 'Camera Berlin 10,115 lb' });
});

test('discovery refuses a short number directly before a code unless a unit follows the code', () => {
  for (const fields of [
    { name: 'LEGO Unter den Linden 7 10117' }, { name: 'LEGO Elm Grove 7, 10001' }, { name: 'Playmobil Elm Grove 7 70130' },
    { name: 'Camera Jungfernstieg 7', partNumber: '20354' }, { name: 'iRobot Roomba 694', partNumber: '12345' },
    { name: 'Camera Elm Grove 12a', partNumber: '10001' },
    { name: 'LEGO Baker 221B 75000' },
  ]) refuses('US', fields);
  accepts('US', { name: 'Anker 737 24000 mAh' });
  // Model names ending in digits and a capital, or joined to a word, are not house numbers.
  for (const name of ['Canon EOS 90D', 'Galaxy A54 5G', 'Ghostbusters Ecto-1A']) accepts('US', { name, partNumber: '12345' });
});

test('discovery sees a house number however it is written', () => {
  for (const address of ['12bis Faubourg Saint Antoine', '7ter Faubourg Saint Antoine', '14Elm Grove', '14th Broadway',
    'No.14 Elm Grove', 'Nr.14 Elm Grove', 'N.14 Elm Grove', '14 J R Tolkien Grove', '14 J. R. Tolkien Grove', '14 N W Elm Grove']) {
    refuses('US', { name: `LEGO ${address} 10001` });
  }
});

test('discovery reads a product word after a number as no house number', () => {
  for (const words of ['2 Port', '3 Ports', '115 Volt', '115 Volts', '20 V Max', '6 Inch', '1 Piece', '8 Pieces', '2 pcs', '1 Button',
    '11 Buttons']) accepts('US', { name: `Anker 24000 mAh ${words}` });
  for (const name of ['Elgato Stream Deck MK.2', 'Siemens EQ.6 plus', 'Kindle Paperwhite 12th Gen',
    'Focusrite Scarlett 4th generation']) accepts('US', { name: `${name} 24000 mAh` });
});

test('discovery keeps graphics, reel and size endings out of the Dutch postcode rule', () => {
  for (const name of ['Sapphire Pulse 7800 XT', 'Gainward 4070 OC', 'Zotac 4070 TI', 'Tefal OptiGrill 2000 XL',
    'Shimano Stradic 2500 FM', 'Logitech Brio 4000 HD', 'Canon EOS 1500 DC', 'Melitta Caffeo 1500 SE']) accepts('NL', { name });
  refuses('NL', { name: 'Camera 1500 DC' });
});

test('a large city beside a five-digit number is refused whatever the brand or field', () => {
  const discovery = createDiscovery('perplexity', { find: async () => assert.fail() });
  const check = (fields: { name: string; partNumber?: string }) => 'error' in discovery.preview('reader', { market: 'US', condition: 'new', ...fields });
  for (const [town, code] of [
    ['Columbus', '43215'], ['Fort Worth', '76102'], ['San Jose', '95112'], ['Charlotte', '28202'], ['Nashville', '37203'],
    ['Louisville', '40202'], ['Cincinnati', '45202'], ['Baltimore', '21201'], ['Plano', '75023'], ['Sacramento', '95814'],
    ['Karlsruhe', '76131'], ['Wuppertal', '42103'], ['Bochum', '44787'], ['Murcia', '30001'], ['Dijon', '21000'], ['Münster', '48143'],
  ]) {
    for (const fields of [{ name: `LEGO Jane Doe ${town} ${code}` }, { name: `Jane Doe ${town}`, partNumber: code }]) {
      assert.ok(check(fields), JSON.stringify(fields));
    }
  }
  assert.ok(check({ name: 'Jane Doe Karlsruhe 76150 lb' }));
  for (const fields of [{ name: 'LEGO Titanic 10294' }, { name: 'LEGO Architecture Paris 21044' }, { name: 'LEGO Disney Castle 43222' }]) {
    assert.ok(!check(fields), JSON.stringify(fields));
  }
});
