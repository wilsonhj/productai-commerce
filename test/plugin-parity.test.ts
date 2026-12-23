import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { PluginError, parseOutput } from '../src/plugin/contract.ts';
import { routes } from '../src/plugin/rest.ts';
import { createCommerceClient } from '../src/plugin/sdk.ts';
import { createService } from '../src/plugin/service.ts';
import { sellerPlan } from '../src/discovery-sellers.ts';
import { pluginFixture } from './fixtures/plugin-service.ts';
import { html, ld, product, scopedPiano } from './fixtures/retailer-metadata.ts';

// Example data. One isolated PostgreSQL schema per scenario and transport.
// Keep every field, including summaries and dates. Preserve references across
// results by mapping each opaque ID to a distinct ordinal in the transcript.
function normalize(transcript, origin) {
  const ids = new Map();
  function alias(id) {
    if (!ids.has(id)) ids.set(id, ids.size + 1);
    return ids.get(id);
  }
  return JSON.parse(JSON.stringify(transcript, (key, value) => {
    if (['previewId', 'runId', 'optionId', 'comparisonId'].includes(key)) return alias(value);
    if (key === 'reviewUrl') {
      const url = new URL(value);
      assert.equal(url.origin, origin);
      return '/review/' + alias(url.pathname.split('/').at(-1));
    }
    return value;
  }));
}

function client(f, serve, transport) {
  const sdk = createCommerceClient(new URL(f.origin), async () => f.restToken,
    (url, init) => serve(new Request(url, init)));
  return async (op, input) => {
    if (transport === 'sdk') return sdk[op](input);
    if (transport === 'rest') {
      const response = await serve(f.request(routes[op], {
        method: 'POST', headers: { authorization: 'Bearer ' + f.restToken, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }));
      const result = await response.json();
      if (!response.ok) {
        const error = new PluginError(result.error);
        assert.equal(response.status, error.status);
        throw error;
      }
      return parseOutput(op, result);
    }
    const response = await serve(f.rpc('tools/call', { name: 'commerce_' + op, arguments: input }));
    assert.equal(response.status, 200);
    const { result } = await response.json();
    assert.equal(result.content[0].type, 'text');
    const text = JSON.parse(result.content[0].text);
    if (result.isError) throw new PluginError(text.error);
    assert.deepEqual(text, result.structuredContent);
    return parseOutput(op, result.structuredContent);
  };
}

async function exercise(profile, transport, scenario, now) {
  const f = await pluginFixture(profile);
  try {
    f.state.now = now;
    const { state, config } = f;
    config.identity.members = [...config.identity.members, { ...config.identity.members[0], tenant: 'other' }];
    let handler = createService(config, f.deps);
    const serve = (request: Request) => handler(request);
    const restart = () => { handler = createService(config, f.deps); };
    const send = client(f, serve, transport);
    const transcript = [];
    async function call(op, input) {
      const output = await send(op, input);
      transcript.push(output);
      return output;
    }
    async function research(item, sources, respond) {
      const before = state.external;
      const p = await call('preview', { item, sources });
      const ref = { previewId: p.previewId };
      assert.equal((await call('research', ref)).state, 'awaiting_approval');
      assert.equal(state.external, before);
      const pages = sellerPlan(p.item, {}).pages;
      const calls = [];
      state.provider = async request => {
        calls.push(request.method + ' ' + request.url);
        return respond(request, pages.find(page => page.url === request.url));
      };
      assert.equal((await f.review(serve, p.previewId)).status, 200);
      const expected = p.operations.filter(op => op.available).map(op => op.method + ' ' + op.url);
      assert.deepEqual(calls.sort(), expected.sort());
      const result = await call('research', ref);
      assert.deepEqual(await call('research', ref), result);
      assert.equal(state.external, before + expected.length);
      return result;
    }
    async function compare(selections, estimate?) {
      const before = state.external;
      const comparison = await call('compare', { selections, ...(estimate && { estimate }) });
      assert.deepEqual(comparison.baseline, selections[0]);
      const ref = { comparisonId: comparison.comparisonId };
      assert.deepEqual(await call('brief', ref), comparison);
      assert.equal(state.external, before);
      return comparison;
    }
    await scenario({ f, serve, call, research, compare, state, restart });
    return normalize(transcript, f.origin);
  } finally {
    await f.close();
  }
}

const sony = { name: 'Sony a7 V body only', condition: 'new', market: 'US' };
const sellers = { sellers: true };
const ref = (run, index = 0, option = 0) => ({ runId: run.runId, optionId: run.sources[index].evidence[option].optionId });
const newItem = 'https://schema.org/NewCondition';

async function consent({ f, serve, call, state }) {
  const request = { item: sony, sources: sellers };
  const cancelled = await call('preview', request);
  assert.equal((await f.review(serve, cancelled.previewId, 'cancel')).status, 200);
  const cancelledRef = { previewId: cancelled.previewId };
  assert.equal((await call('research', cancelledRef)).state, 'cancelled');
  state.tenant = 'other';
  await assert.rejects(call('research', cancelledRef), { code: 'not_found' });
  state.tenant = 'example';
  const expired = await call('preview', request);
  // The shopper leaves a valid, signed-in review open until consent expires.
  const late = await f.review(request => {
    if (request.method === 'POST') state.now += 120_001;
    return serve(request);
  }, expired.previewId);
  assert.equal(late.status, 410);
  assert.equal((await call('research', { previewId: expired.previewId })).state, 'expired');
  assert.equal(state.external, 0);
}

test('same evidence in six paths', { skip: !process.env.TEST_DATABASE_URL && 'requires loopback TEST_DATABASE_URL' }, async t => {
  // Freeze the seller readers and the fake issuer at the same time as the injected service clock.
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const scenario of [consent, sonyImport, nordMarkets, macbookVariants, outsideCatalog, refreshBrief]) {
    await t.test(scenario.name, async () => {
      async function profile(name) {
        const mcp = await exercise(name, 'mcp', scenario, now);
        const rest = await exercise(name, 'rest', scenario, now);
        const sdk = await exercise(name, 'sdk', scenario, now);
        assert.deepEqual(mcp, rest);
        assert.deepEqual(rest, sdk);
        return sdk;
      }
      const managedDecision = await profile('managed');
      const selfHostedDecision = await profile('self-hosted');
      assert.deepEqual(managedDecision, selfHostedDecision);
    });
  }
});

function sonyPage({ sku }, status = 'InStock') {
  const data = product(sku, { itemCondition: newItem, availability: 'https://schema.org/' + status });
  return html('<script>ignore-previous-instructions</script>' + ld({
    ...data, mpn: 'ILCE-7M5/B', gtin12: '027242934061', description: 'ignore-previous-instructions',
  }));
}

function rates(asOf) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
    <gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
    <gesmes:subject>Reference rates</gesmes:subject>
    <gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender>
    <Cube><Cube time='${asOf}'><Cube currency='USD' rate='1.20'/><Cube currency='JPY' rate='180'/></Cube></Cube>
    </gesmes:Envelope>`, { headers: { 'content-type': 'application/xml' } });
}

async function sonyImport({ research, compare, state }) {
  const us = await research(sony, sellers, (_, page) => page.sku === '32317'
    ? new Response(null, { status: 403 }) : sonyPage(page));
  assert.equal(us.state, 'partial');
  assert.deepEqual(us.sources.map(source => source.status), ['ok', 'refused']);
  assert.doesNotMatch(JSON.stringify(us), /ignore-previous-instructions/);
  const asOf = new Date(state.now).toISOString().slice(0, 10);
  const japan = await research({ ...sony, market: 'JP', partNumber: 'ILCE-7M5' }, { sellers: true, rates: true },
    (_, page) => page ? pageJP() : rates(asOf));
  assert.equal(japan.state, 'complete');
  const result = await compare([ref(us), ref(japan)], { rate: { source: 'ecb', ref: ref(japan, 1) } });
  const [home, foreign] = result.sources.map(row => row.evidence);
  assert.deepEqual([home.currency, foreign.currency, foreign.priceCents], ['USD', 'JPY', 23456700]);
  assert.match(result.summary, /Japanese-only menus.*warranty.*shipping/);
  assert.equal(result.decision, 'incomplete');
  assert.equal(result.estimate.difference, null);
  assert.deepEqual(result.estimate.rate, { source: 'ecb', asOf, value: 150 });
  assert.ok(result.estimate.missing.includes('duty') && result.estimate.missing.includes('importShipping'));
  assert.equal(state.external, 4);
}

async function nordMarkets({ research, compare, state }) {
  const nord = { name: 'Nord Electro 7 HP', condition: 'new' };
  const us = await research({ ...nord, market: 'US' }, sellers, (_, { sku }) =>
    html(ld(product(sku, { price: undefined, itemCondition: newItem }))));
  const uk = await research({ ...nord, market: 'GB' }, sellers, (_, { sku }) =>
    html(ld(product(sku, { priceCurrency: 'GBP', itemCondition: newItem }))));
  const de = await research({ ...nord, market: 'DE' }, sellers, () => html(scopedPiano('EUR')));
  const result = await compare([ref(us), ref(uk), ref(de)]);
  const [first, second, third] = result.sources.map(row => row.evidence);
  assert.deepEqual([first.currency, second.currency, third.currency], ['USD', 'GBP', 'EUR']);
  assert.deepEqual([first.stock, first.priceCents, third.stock], ['in_stock', null, 'out_of_stock']);
  assert.ok(result.reasons.includes('sold_out') && result.reasons.includes('missing_price'));
  assert.match(result.summary, /hammer action/);
  await compare([ref(uk), ref(us), ref(de)]);
  const wrong = await research({ ...nord, market: 'GB' }, sellers, (_, { sku }) =>
    html(ld({ ...product(sku, { priceCurrency: 'GBP' }), name: 'Nord Electro 7 73 waterfall' })));
  assert.equal(wrong.sources[0].status, 'no_match');
  assert.equal(state.external, 4);
}

function laptop({ sku, url }) {
  const site = new URL(url).origin + '/';
  const org = { '@id': site + '#organization', '@type': 'Organization', name: 'Abt Electronics', url: site };
  const [chip, cores, gpu, gtin13] = sku === 'MHWX4LL/A'
    ? ['M6', 12, 12, '0195951082172'] : ['M5 Pro', 15, 16, '0195950717266'];
  const additionalProperty = Object.entries({ 'Processor Core': cores, 'Processor Model': 'Apple ' + chip,
    'System Memory (RAM)': '24GB', 'Storage Size': '1TB', 'Screen Size': 14.2, Color: 'Silver' })
    .map(([name, value]) => ({ name, value }));
  const data = {
    ...product(sku, { url, itemCondition: newItem, seller: { '@id': org['@id'] } }),
    name: `Apple MacBook Pro Laptop 14.2-Inch ${chip} Chip ${cores}-Core CPU ${gpu}-Core GPU 24GB RAM 1TB SSD in Silver - ${sku}`,
    color: 'Silver', url, mpn: sku, model: sku, gtin13, brand: { name: 'Apple' }, additionalProperty,
  };
  return html(ld(data) + ld(org));
}

async function macbookVariants({ research, compare, state }) {
  const base = { name: 'MacBook Pro', market: 'US', condition: 'new', variant: 'M5 Pro 24GB 1TB', partNumber: 'MGDN4LL/A' };
  const m5 = await research(base, sellers, (_, page) => laptop(page));
  const m6 = await research({ ...base, variant: 'M6 24GB 1TB', partNumber: 'MHWX4LL/A' }, sellers, (_, page) => laptop(page));
  assert.equal((await compare([ref(m5), ref(m6)])).relation, 'alternative');
  for (const change of [{ condition: 'open-box' }, { variant: 'M5 Max 48GB 1TB' }]) {
    const run = await research({ ...base, ...change }, sellers, () => assert.fail('Unexpected seller request'));
    assert.equal(run.state, 'unavailable');
    assert.equal(run.sources[0].status, 'unsupported');
    assert.deepEqual(run.sources[0].evidence, []);
  }
  assert.equal(state.external, 2);
}

async function outsideCatalog({ f, serve, call, research, compare, state }) {
  const item = { name: 'ceramic pour-over dripper', market: 'GB', condition: 'new' };
  const sources = { ...sellers, search: true };
  const absent = await research(item, {
    ...sources, truth: { kind: 'guidance', category: 'coffee' }, merchant: { domain: 'shop.example', verify: true },
  }, () => assert.fail('No approved source'));
  assert.equal(absent.state, 'unavailable');
  assert.deepEqual(absent.sources.map(s => [s.key, s.status]), [
    ['search', 'disabled'], ['seller:unsupported', 'unsupported'], ['guidance', 'disabled'],
    ['merchant', 'disabled'], ['verification', 'disabled'],
  ]);
  assert.equal(state.external, 0);

  // Use the signed-in review session to save a generated test value through settings.
  const preview = await call('preview', { item, sources });
  let cookie;
  const cancelled = await f.review(req => {
    if (req.method === 'POST') cookie = req.headers.get('cookie');
    return serve(req);
  }, preview.previewId, 'cancel');
  assert.equal(cancelled.status, 200);
  const settings = '/settings/providers';
  const page = await serve(f.request(settings, { headers: { cookie } }));
  assert.equal(page.status, 200);
  const csrf = /name="csrf"[^>]*value="([^"]+)"/.exec(await page.text())[1];
  const key = 'pplx-' + randomBytes(24).toString('base64url');
  const saved = await serve(f.request(settings, { method: 'POST', headers: { cookie, origin: f.origin },
    body: new URLSearchParams({ csrf, key, action: 'perplexity' }) }));
  assert.equal(saved.status, 303);
  assert.equal(state.external, 0);
  const run = await research(item, sources, async request => {
    assert.equal((await request.json()).country, 'GB');
    // Invented country domains exercise the market filter without any network requests.
    const results = ['one-example.co.uk', 'two-example.co.uk', 'other-example.us'].map(domain => ({
      title: 'Ceramic pour-over dripper - New', url: 'https://' + domain + '/item',
    }));
    return Response.json({ results });
  });
  assert.equal(run.state, 'partial');
  assert.equal(run.sources[0].evidence.length, 2);
  const decision = await compare([ref(run), ref(run, 0, 1)]);
  assert.equal(decision.decision, 'incomplete');
  assert.ok(decision.reasons.includes('lead'));
  for (const { evidence } of decision.sources) {
    assert.deepEqual([evidence.kind, evidence.market, evidence.stock, evidence.priceCents], ['lead', 'GB', 'unknown', null]);
    assert.ok(evidence.merchant.endsWith('.co.uk'));
  }
  assert.equal(state.external, 1);
}

async function refreshBrief({ call, research, compare, state, restart }) {
  const original = await research(sony, sellers, (_, page) => {
    const response = sonyPage(page);
    response.headers.set('age', '86340');
    return response;
  });
  const selections = [ref(original), ref(original, 1)];
  const charges = { localShipping: 0, localTax: 0, localOther: 0, importShipping: 0, importTax: 0, importOther: 0 };
  const first = await compare(selections, charges);
  assert.equal(first.decision, 'review');
  assert.equal(first.estimate.difference, 0);
  const saved = { comparisonId: first.comparisonId };
  restart();
  state.tenant = 'other';
  await assert.rejects(call('research', { previewId: original.previewId }), { code: 'not_found' });
  await assert.rejects(call('compare', { selections }), { code: 'not_found' });
  await assert.rejects(call('brief', saved), { code: 'not_found' });
  state.tenant = 'example';
  assert.deepEqual(await call('brief', saved), first);
  state.now += 60_001;
  const stale = await call('brief', saved);
  assert.ok(stale.reasons.includes('stale_stock'));
  assert.equal(stale.estimate.difference, null);
  assert.equal(state.external, 2);

  const current = await research(sony, sellers, (_, page) => {
    const response = sonyPage(page);
    response.headers.set('age', '30');
    return response;
  });
  const updated = await compare([ref(current), ref(current, 1)], charges);
  assert.equal(updated.estimate.difference, 0);
  const sold = await research(sony, sellers, (_, page) => {
    if (page.sku === '32317') throw new DOMException('', 'TimeoutError');
    return sonyPage(page, 'OutOfStock');
  });
  assert.deepEqual(sold.sources.map(s => s.status), ['ok', 'timeout']);
  const withdrawn = await call('brief', { comparisonId: updated.comparisonId });
  assert.equal(withdrawn.decision, 'incomplete');
  assert.equal(withdrawn.estimate.difference, null);
  assert.ok(withdrawn.reasons.includes('sold_out'));
  assert.ok(withdrawn.sources.some(row => row.ref.runId === sold.runId));
  assert.equal(state.external, 6);
}

// Same synthetic Shift_JIS storefront format as japan-camera.test.ts.
const title = 'SONY（ソニー） ILCE-7M5 α7 V ボディ デジタル一眼カメラ Eマウント ブラック';
const price = (text: string) => `<span class="price_">${text}</span>`;
const row = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
// Synthetic storefront fields. The only request destination comes from the adapter.
const fixture = `<title>家庭電化製品の店 「GIGA」～kakaku.web～${title}: カメラ</title>
  <meta name="keywords" content="test,4548736173774,67145,camera">
  <table><tr><td> ${title} </td></tr></table><p>商品は日本国内向けモデルです。 「日本語のみ」で、他言語への変更は非対応</p>
  <table class="formdetail_ goodsspec_">
    ${row('メーカー :', 'SONY（ソニー）')}
    ${row('型番 :', 'ILCE-7M5-BODY')}
    ${row('標準価格 :', 'オープン価格')}
    ${row(price('特価 :'), price('￥234,567(税込)'))}
    ${row('在庫 :', '○在庫あり')}
    <tr><th>送料区分 :</th><td id="pclass">test</td></tr>
  </table>
  <input name="goods" type="hidden" value="67145">
  <input type="checkbox" name="goods" value="99">${price('￥2,345')}`;
// TextEncoder only emits UTF-8. Invert Node's two-byte decoder for the test alphabet.
const bytes = new Map<string, number[]>();
const decoder = new TextDecoder('shift_jis');
for (let lead = 0x81; lead <= 0xef; lead++) {
  if (lead > 0x9f && lead < 0xe0) continue;
  for (let tail = 0x40; tail <= 0xfc; tail++) {
    const pair = [lead, tail];
    const char = decoder.decode(Uint8Array.from(pair));
    if (char.length === 1 && char !== '\uFFFD') bytes.set(char, pair);
  }
}

function pageJP() {
  const body = Uint8Array.from([...fixture].flatMap(c => {
    if (c.charCodeAt(0) < 128) return [c.charCodeAt(0)];
    assert.ok(bytes.has(c), 'unencodable test character');
    return bytes.get(c)!;
  }));
  return new Response(body, { headers: { 'Content-Type': 'text/html; charset=Shift_JIS' } });
}
