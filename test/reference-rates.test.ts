import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceRates } from '../src/reference-rates.ts';
import { startApp, readJson } from './fixtures/http.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';

const now = Date.UTC(2026, 5, 15, 12);
const path = '/api/discovery/rates';
const table = { asOf: '2026-06-12', rates: { EUR: 1, USD: 1.2, JPY: 180 } };
const daily = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <gesmes:subject>Reference rates</gesmes:subject>
  <gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender>
  <Cube><Cube time='2026-06-12'>
    <Cube currency='USD' rate='1.20'/>
    <Cube currency='JPY' rate='180'/>
    <Cube currency='SEK' rate='11.5'/>
  </Cube></Cube>
</gesmes:Envelope>`;
const xml = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/xml; charset=UTF-8' } });

test('rates are local live only, initiated by the reader with no price, market, key or product data', async t => {
  let requests = 0;
  const rateFetch: typeof fetch = async (url, init) => {
    requests++;
    assert.equal(url, 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.body, undefined);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.deepEqual(init?.headers, { Accept: 'application/xml, text/xml' });
    assert.ok(init?.signal);
    return xml(daily);
  };
  const app = await startApp(t, {
    mode: 'live', deals: fixtureDeals, now: () => now,
    comparison: { mode: 'live', provider: 'perplexity', rateFetch,
      offers: { find: async () => assert.fail('no product search') }, lookup: async () => assert.fail() },
  });
  const { cookie } = await app.visit();
  for (const route of ['/discover', '/reader/cross-border.js', '/reader/cross-border.css', '/reader/landed-costs.js', '/reader/landed-costs.css']) {
    assert.equal((await app.request(route)).status, 200);
  }
  assert.equal((await app.post(path, {})).status, 403);
  assert.equal((await app.request(path, { method: 'POST', headers: { Cookie: cookie } })).status, 403);
  assert.equal((await app.post(path, { price: 100 }, cookie)).status, 400);
  const fixture = await startApp(t, { mode: 'fixture', deals: fixtureDeals });
  assert.equal((await fixture.post(path, {}, cookie)).status, 404);
  for (const asset of ['/reader/cross-border.js', '/reader/landed-costs.js', '/reader/landed-costs.css']) {
    assert.equal((await fixture.request(asset)).status, 404, asset);
  }
  assert.equal(requests, 0);
  assert.deepEqual(await readJson(await app.post(path, {}, cookie), 200), table);
  assert.equal(requests, 1);
});

test('one read serves concurrent pairs and expires at the calendar boundary even inside the cache interval', async () => {
  let time = Date.UTC(2026, 5, 16, 23, 55);
  let calls = 0;
  const rates = referenceRates(() => time, async () => { calls++; return xml(daily); });
  assert.deepEqual(await Promise.all([rates(), rates()]), [table, table]);
  assert.deepEqual(await rates(), table);
  assert.equal(calls, 1);
  time += 5 * 60_000;
  assert.equal(await rates(), undefined);
  assert.equal(calls, 2);
});

test('stale, future, invalid, duplicated, oversized and untrusted responses leave manual input available', async () => {
  for (const response of [
    new Response('', { status: 302 }), new Response(daily), xml(' '.repeat(32_769) + daily),
    ...['2026-06-10', '2026-06-16', '2026-06-31'].map(date => xml(daily.replace(table.asOf, date))),
    ...['0', 'NaN', '1e9', '-3'].map(amount => xml(daily.replace('1.20', amount))),
    xml(daily.replace('SEK', 'JPY')), xml(daily.replace('SEK', 'EUR')), xml(daily + daily),
    xml(daily.replace('USD', 'XXX')), xml(daily.replace('180', '180\' bogus=\'1')),
    xml(daily.replace('<Cube>', '<!-- <Cube> -->')), xml(daily.replace('<Cube>', '<!DOCTYPE a><Cube>')),
  ]) assert.equal(await referenceRates(() => now, async () => response)(), undefined);
});

test('a failed rate request pauses reads for 30 seconds without leaking provider details', async t => {
  let calls = 0;
  let time = now;
  const { post, visit } = await startApp(t, {
    mode: 'live', deals: fixtureDeals, now: () => time,
    comparison: { mode: 'live', provider: 'perplexity', offers: { find: async () => [] },
      lookup: async () => assert.fail(), rateFetch: async () => {
        if (++calls === 1) throw Error('private diagnostic');
        return xml(daily);
      } },
  });
  const { cookie } = await visit();
  for (let i = 0; i < 2; i++) assert.deepEqual(await readJson(await post(path, {}, cookie), 502), { error: 'unavailable' });
  assert.equal(calls, 1);
  time += 30_000;
  assert.deepEqual(await readJson(await post(path, {}, cookie), 200), table);
});
