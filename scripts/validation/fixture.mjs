import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../src/app.ts';
import { createPerplexityOfferSource } from '../../src/engine/offers.ts';
import { fixtureDeals } from '../../src/deals/fixture.ts';

const cardId = 'scarlett-2i2';
const card = '/cards/' + cardId;
const host = 'cards.example.com';
const origin = 'https://' + host;
const loopback = '127.0.0.1';

// Terminate real TLS on loopback and preserve Host and Origin on the hop to Commerce.
// Trust only the test certificate and remove the temporary key on teardown.
async function fixtureProxy(t, hosted, pilot) {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-tls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keyFile = join(dir, 'key.pem');
  const cert = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-subj', '/CN=' + host, '-addext', 'subjectAltName=DNS:' + host, '-days', '1', '-keyout', keyFile], { stdio: ['ignore', 'pipe', 'ignore'] });
  const app = createApp({ mode: 'fixture', deals: fixtureDeals, hosted, pilot });
  app.listen(0, loopback);
  await once(app, 'listening');
  t.after(() => app.close());
  const proxy = https.createServer({ key: readFileSync(keyFile), cert }, (req, res) => {
    const upstream = http.request({
      host: loopback, port: app.address().port, path: req.url, headers: req.headers, method: req.method,
    }, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', error => res.destroy(error));
    req.pipe(upstream);
  });
  proxy.listen(0, loopback);
  await once(proxy, 'listening');
  t.after(() => proxy.close());

  return async (path, status, headers = {}, body) => {
    const req = https.request({
      host: loopback, port: proxy.address().port, servername: host, ca: cert,
      method: body === undefined ? 'GET' : 'POST', path, headers: { host, ...headers },
    });
    req.setTimeout(5000, () => req.destroy(new Error('TLS request timed out')));
    req.end(body);
    const [res] = await once(req, 'response');
    assert.equal(res.statusCode, status, path.split('?')[0]);
    let text = '';
    for await (const chunk of res) text += chunk;
    return { headers: res.headers, text };
  };
}

for (const profile of ['hosted', 'pilot']) {
  test('HTTPS loopback ' + profile, { timeout: 30000 }, async t => {
    const token = randomUUID();
    const operatorToken = randomUUID();
    const pilot = profile === 'pilot' ? { operatorToken, grantLimit: 2, feedbackEnabled: false } : undefined;
    const request = await fixtureProxy(t, { host, token }, pilot);
    const json = { origin, 'content-type': 'application/json' };
    const offers = '/api/offers/check';
    const check = JSON.stringify({ cardId });
    const login = (passphrase, status, headers = {}) => request('/pilot/access', status,
      { origin, 'content-type': 'application/x-www-form-urlencoded', ...headers },
      new URLSearchParams({ passphrase, returnTo: card }).toString());

    await request('/health', 403, { host: 'other.example.com' });
    assert.equal((await request('/health', 200)).headers['strict-transport-security'], 'max-age=31536000');
    await request(card, 401);
    await request(offers, 401, json, check);
    await request('/api/metrics', 401);
    const link = card + '?access=' + token;
    if (pilot) {
      assert.match((await request(link, 401)).text, /Passphrase/);
      await login('wrong', 401);
      await login(token, 403, { origin: 'https://other.example.com' });
    }
    const grant = pilot ? await login(token, 303) : await request(link, 303);
    assert.equal(grant.headers.location, card);
    assert.equal(grant.headers['cache-control'], 'no-store');
    const access = grant.headers['set-cookie'][0];
    for (const flag of ['HttpOnly', 'Secure', pilot ? 'SameSite=Lax' : 'SameSite=Strict']) {
      assert.ok(access.split('; ').includes(flag), flag);
    }
    const cookie = access.split(';')[0];
    const admitted = { ...json, cookie };
    assert.match((await request(card, 200, { cookie })).text, /data-mode="fixture"/);
    for (const action of ['preview', 'check', 'cancel', 'quotes']) {
      await request('/api/shortlist/' + action, 404, admitted, '{}');
    }
    assert.doesNotMatch((await request('/', 200, { cookie })).text, /href="\/shortlist"/);
    for (const path of ['/shortlist', '/reader/shortlist.js', '/reader/shortlist.css',
      '/reader/shortlist-live.js', '/reader/shortlist-live.css',
      '/reader/shortlist-quotes.js', '/reader/shortlist-quotes.css', '/shortlist/model.js', '/shortlist/link.js', '/shortlist/examples.js']) {
      await request(path, 404, { cookie });
    }
    await request(offers, 403, { ...admitted, origin: 'http://' + host }, check);
    await request('/api/comparison', 404, admitted, check);
    await request('/api/claims/check', 404, admitted, check);
    await request('/api/retailers/check', 404, admitted, check);
    assert.equal(JSON.parse((await request(offers, 200, admitted, check)).text).mode, 'fixture');
    await request('/api/metrics', pilot ? 401 : 200, { cookie });
    if (!pilot) return;

    await request('/api/metrics', 200, { authorization: 'Bearer ' + operatorToken });
    assert.ok(!(await login(token, 303, { cookie })).headers['set-cookie']);
    const second = (await login(token, 303)).headers['set-cookie'][0].split(';')[0];
    await login(token, 503);
    // The offer above and 29 events consume one grant's 30 writes.
    const event = JSON.stringify({ cardId, event: 'retailer_click' });
    for (let i = 1; i < 30; i++) await request('/api/events', 204, admitted, event);
    const limited = await request(offers, 429, admitted, check);
    const delay = Number(limited.headers['retry-after']);
    assert.ok(delay > 0 && delay <= 60);
    assert.equal(JSON.parse(limited.text).retryAfterSeconds, delay);
    await request('/api/comparison', 404, admitted, check);
    await request('/api/claims/check', 404, admitted, check);
    await request('/api/retailers/check', 404, admitted, check);
    await request(card, 200, { cookie });
    await request(offers, 200, { ...json, cookie: second }, check);
  });
}

const require = createRequire(import.meta.url);
const preview = 'http://127.0.0.1:3000';

async function audit(page, fixture = true) {
  // The masthead label covers the whole page. A worksheet with research enabled repeats it in that section,
  // which a default local fixture server shows and the container profile leaves out.
  if (fixture) {
    const research = await page.locator('.buying-research').count();
    const expected = Array(1 + research).fill('Example data');
    assert.deepEqual(await page.locator('.masthead .fixture-label, .buying-research .fixture-label').allInnerTexts(), expected);
    assert.equal(await page.locator('.fixture-label').count(), expected.length);
  } else assert.equal(await page.locator('.fixture-label').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow');
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const failures = await page.evaluate(async () => {
    const { violations } = await window.axe.run(document);
    return violations.filter(v => ['serious', 'critical'].includes(v.impact))
      .map(v => ({ rule: v.id, targets: v.nodes.map(n => n.target) }));
  });
  assert.deepEqual(failures, []);
}

async function checkEvidenceResize(page) {
  const desktop = page.viewportSize();
  const audio = page.locator('[data-id="nikon-zr"][data-requirement="audio"]');
  for (const size of [{ width: 390, height: 844 }, desktop]) {
    await audio.focus();
    await page.keyboard.press('Enter');
    const close = page.getByRole('button', { name: 'Close evidence' });
    await close.waitFor();
    await page.setViewportSize(size);
    await close.waitFor({ state: 'hidden' });
    assert.ok(await audio.evaluate(node => document.activeElement === node), 'keep focus on the same fact after resize');
  }
}

async function checkWideComparison(page) {
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 800 });
  // Reopen before the previous close event is delivered.
  await page.evaluate(async () => {
    const dialog = document.querySelector('#shortlist-dialog');
    const add = document.querySelector('[data-action="open-add"]');
    add.click();
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    dialog.close();
    add.click();
    await closed;
  });
  const options = page.getByRole('dialog').getByRole('checkbox');
  assert.equal(await options.count(), 4, 'a previous close must not erase the new choices');
  for (const option of await options.all()) await option.check();
  await page.getByRole('button', { name: 'Add selected' }).click();
  const scroller = page.getByRole('region', { name: 'Scrollable comparison' });
  const baseline = scroller.locator('.shortlist-baseline, tbody:first-of-type td:first-of-type');
  const positions = () => baseline.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
  const before = await positions();
  assert.equal(before.length, 2);
  assert.ok(await scroller.evaluate(node => {
    node.scrollLeft = node.scrollWidth;
    return node.scrollLeft > 0;
  }));
  assert.deepEqual(await positions(), before, 'the baseline heading and its facts stay pinned together');
  await audit(page);
  await page.setViewportSize(desktop);
}

// Copy the link, as the page would put it on the clipboard, without reading the real one.
async function copyLink(page) {
  await page.evaluate(() => {
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied.push(text); } } });
  });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await page.getByText(/^Link copied/).waitFor();
  return page.evaluate(() => window.copied.at(-1));
}

// A live comparison travels as public choices only. Quotes, a ZIP and results stay behind.
async function shareLiveComparison(page, local, dispatched) {
  const columns = () => page.locator('thead [data-candidate-label]').evaluateAll(nodes => nodes.map(node => node.dataset.candidateLabel));
  const section = page.locator('#shortlist-research');
  await page.goto(local + '/shortlist?model=canon-r6-iii');
  await section.locator('[name=intent]').selectOption('pickup');
  await section.locator('[name=share]').check();
  await section.locator('[name=zip]').fill('92705');
  await page.getByRole('region', { name: 'Your requirements' }).getByRole('checkbox').last().uncheck();
  const before = await columns();
  const link = await copyLink(page);
  assert.equal(link, local + '/shortlist?compare=canon-r6-iii,sony-a7-v,nikon-z6-iii,canon-r6-iii-open-box&without=claim&fulfillment=pickup');
  await audit(page, false);
  await section.locator('[name=market]').selectOption('DE');
  assert.equal(await page.locator('#shortlist-link-note').textContent(), '', 'a copied link that no longer matches is not called current');
  assert.match(await copyLink(page), /&market=DE&fulfillment=pickup$/);
  // A copy that finishes after another change must not claim the new comparison was copied.
  await page.evaluate(() => { navigator.clipboard.writeText = () => new Promise(resolve => { window.finishCopy = resolve; }); });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await section.locator('[name=market]').selectOption('GB');
  await page.evaluate(async () => { window.finishCopy(); await new Promise(resolve => { requestAnimationFrame(resolve); }); });
  assert.equal(await page.locator('#shortlist-link-note').textContent(), '');
  await page.goto(link);
  await section.locator('[name=candidate]').waitFor();
  assert.deepEqual(await columns(), before);
  assert.equal(await section.locator('[name=candidate]').inputValue(), 'canon-r6-iii');
  assert.equal(await section.locator('[name=intent]').inputValue(), 'pickup');
  assert.equal(await section.locator('[name=share]').isChecked(), false, 'sharing a ZIP is never carried over');
  assert.equal(await page.getByRole('region', { name: 'Your requirements' }).getByRole('checkbox').last().isChecked(), false);
  assert.equal(await page.locator('#shortlist-handoff').isVisible(), false);
  // A first configuration that cannot use retailer stock must not switch that source off for the one in the link.
  await page.goto(local + '/shortlist?compare=canon-r6-iii,sony-a7-v-open-box');
  await section.locator('[name=candidate]').waitFor();
  assert.equal(await section.locator('[name=candidate]').inputValue(), 'canon-r6-iii');
  assert.equal(await section.locator('[value=retailers]').isChecked(), true);
  await page.goto(local + '/shortlist?compare=retired-model,nikon-z6-iii');
  await page.getByText(/Part of this link isn’t available here/).waitFor();
  assert.deepEqual(await columns(), ['nikon-z6-iii']);
  await page.goto(local + '/shortlist?compare=fx5-kit');
  await page.getByText(/This link’s product isn’t in the list here/).waitFor();
  await audit(page, false);
  assert.deepEqual(dispatched, []);
}

// From a guide to the seller check for its model, with every choice still the shopper's.
async function followGuideToSellers(page, local, dispatched) {
  const requests = [];
  const record = request => { if (request.method() === 'POST') requests.push(new URL(request.url()).pathname); };
  page.on('request', record);
  await page.goto(local + '/cards/canon-r6-iii');
  await audit(page, false);
  await tabTo(page, 'a[href="/shortlist?model=canon-r6-iii#shortlist-research"]');
  await page.keyboard.press('Enter');
  const section = page.locator('#shortlist-research');
  const configuration = section.locator('[name=candidate]');
  await configuration.waitFor();
  const chosen = () => configuration.evaluate(select => select.selectedOptions[0].textContent);
  assert.equal(await chosen(), 'Canon EOS R6 Mark III · New');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'shortlist-research');
  assert.ok(await section.evaluate(node => {
    const { top } = node.getBoundingClientRect();
    return top >= -1 && top < innerHeight / 2;
  }), 'the seller check is in view');
  assert.match(await page.locator('thead th.shortlist-baseline').innerText(), /Canon EOS R6 Mark III/);
  assert.equal(await page.getByRole('button', { name: 'Camera bodies' }).getAttribute('aria-pressed'), 'true');
  await audit(page, false);
  const quoted = page.locator('#quote-controls [name=candidateId]');
  assert.equal(await quoted.evaluate(select => select.selectedOptions[0].textContent.trim()), 'Canon EOS R6 Mark III · New',
    'a quote added here is for the guide’s model');
  // Condition, market and fulfillment can change before anything is previewed.
  await configuration.selectOption({ label: 'Canon EOS R6 Mark III · Open box' });
  await section.locator('[name=market]').selectOption('GB');
  await section.locator('[name=intent]').selectOption('pickup');
  assert.deepEqual(requests, []);
  await page.reload();
  await configuration.waitFor();
  assert.equal(await chosen(), 'Canon EOS R6 Mark III · New');
  await section.getByRole('button', { name: 'Preview requests' }).click();
  await section.getByRole('button', { name: 'Approve and check once' }).waitFor();
  assert.match(await section.locator('[data-preview]').innerText(), /pictureline\.com/);
  await section.getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual(dispatched, []);
  await section.getByRole('link', { name: 'Back to the Canon EOS R6 Mark III guide' }).click();
  await page.waitForURL(local + '/cards/canon-r6-iii');

  await page.goto(local + '/shortlist?model=nord-electro-7-hp&condition=open-box&market=DE#shortlist-research');
  await configuration.waitFor();
  assert.equal(await chosen(), 'Nord Electro 7 HP · Open box');
  assert.equal(await section.locator('[name=market]').inputValue(), 'DE');
  await page.goto(local + '/shortlist?model=sony-a7-v&condition=used');
  await section.getByText(/Some choices in this link/).waitFor();
  await page.goto(local + '/shortlist?model=%3Cimg%20src=x%3E');
  await page.getByText(/This link’s product isn’t in the list here/).waitFor();
  assert.equal(await page.locator('main img[src="x"]').count(), 0);
  assert.equal(await chosen(), 'Sony a7 V · New');
  await audit(page, false);
  assert.deepEqual(dispatched, []);
  page.off('request', record);
}

async function checkSellerPreview(page, local, dispatched) {
  await page.goto(local + '/shortlist');
  const section = page.locator('#shortlist-research');
  const preview = section.getByRole('button', { name: 'Preview requests' });
  const approve = section.getByRole('button', { name: 'Approve and check once' });
  const market = section.locator('[name=market]');
  await preview.click();
  await approve.waitFor();
  const requests = section.locator('[data-preview]');
  assert.match(await requests.innerText(), /procam\.com/);
  assert.match(await requests.innerText(), /glazerscamera\.com/);
  assert.equal(await requests.locator('li').count(), 3);
  await audit(page, false);
  await market.selectOption('DE');
  assert.equal(await approve.count(), 0, 'the prior preview is invalid after changing markets');
  await preview.click();
  await section.getByText(/No reviewed seller/).waitFor();
  assert.equal(await approve.count(), 0);
  assert.deepEqual(dispatched, []);

  await page.getByRole('button', { name: 'Stage piano' }).click();
  await section.locator('[value=search]').uncheck();
  await preview.click();
  await approve.waitFor();
  assert.equal(await requests.locator('li').count(), 1);
  assert.match(await requests.innerText(), /thomann\.de/);
  assert.deepEqual(dispatched, []);
  await approve.click();
  await section.getByText(/Check complete/).waitFor();
  assert.deepEqual(dispatched, ['www.thomann.de']);
  assert.match(await section.locator('[data-results]').innerText(), /Could not get a current copy of the seller page/);
  await audit(page, false);

  await page.getByRole('button', { name: 'Camera bodies' }).click();
  await market.selectOption('US');
  const results = section.locator('[data-results]');
  const intent = section.locator('[name=intent]');
  const search = section.locator('[value=search]');
  const compare = page.getByRole('button', { name: 'Compare quotes' });
  const run = async () => {
    await preview.click();
    await approve.click();
    await section.getByText(/Check complete/).waitFor();
  };
  const retired = page.locator('.quote-brief, .quote-rank, .quote-totals');
  await compareWrittenQuotes(page, true);

  // A quote comparison started before approval cannot restore the old ranking.
  const comparing = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/shortlist/quotes', async route => {
    const response = await route.fetch();
    comparing.resolve();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await compare.click();
  await comparing.promise;
  await run();
  assert.match(await results.innerText(), /Listed in stock online/);
  const completed = page.waitForEvent('requestfinished', req => req.url().endsWith('/api/shortlist/quotes'));
  release.resolve();
  await completed;
  await page.getByText(/Compare quotes again/).waitFor();
  assert.equal(await retired.count(), 0);
  await compare.click();
  await page.locator('.quote-brief summary').click();

  // A second tab shares the reader cookie. Its open brief must retire too.
  const peer = await page.context().newPage();
  peer.setDefaultTimeout(8000);
  await peer.goto(local + '/shortlist');
  await peer.locator('#shortlist-research [type=submit]').waitFor();
  await compareWrittenQuotes(peer, true);
  const peerCompare = peer.getByRole('button', { name: 'Compare quotes' });
  await page.bringToFront();

  // Drop a real response after the server records the sellout. Even an open
  // brief is withdrawn before the request returns, including in print.
  await preview.click();
  await approve.waitFor();
  assert.equal(await page.locator('.quote-brief[open]').count(), 1);
  const arrived = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await page.route('**/api/shortlist/check', async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    arrived.resolve();
    await resume.promise;
    await route.abort();
  }, { times: 1 });
  await approve.click();
  await arrived.promise;
  await peer.locator('.quote-brief').waitFor({ state: 'detached' });
  assert.equal(await peerCompare.isDisabled(), true);
  await peer.emulateMedia({ media: 'print' });
  assert.equal(await peer.locator('.quote-brief, .quote-rank, .quote-totals').count(), 0);
  await peer.emulateMedia({ media: 'screen' });
  assert.equal(await retired.count(), 0);
  assert.equal(await compare.isDisabled(), true);
  assert.match(await results.innerText(), /Stale · previously in stock/);
  resume.resolve();
  await section.getByText(/could not finish/).waitFor();
  assert.match(await results.innerText(), /Stale · previously in stock/);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await retired.count(), 0);
  await page.emulateMedia({ media: 'screen' });
  await compare.click();
  await page.locator('#quote-results').getByText(/showed sold out/).waitFor();
  assert.equal(await retired.count(), 0);

  const held = page.locator('.quote-row').filter({ has: page.locator('.quote-hold') });
  const link = await held.getByRole('link', { name: /Review on/ }).boundingBox();
  const hold = await held.locator('.quote-hold').boundingBox();
  assert.ok(hold.y >= link.y + link.height, 'the hold starts below the seller link');

  await peerCompare.click();
  await peer.locator('#quote-results').getByText(/showed sold out/).waitFor();
  await peer.close();

  // A late Sony sellout still revokes its approval without filling Canon's panel.
  const delayed = Promise.withResolvers();
  await page.route('**/api/shortlist/check', async route => {
    const response = await route.fetch();
    await delayed.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await preview.click();
  await approve.click();
  await section.locator('[name=candidate]').selectOption('canon-r6-iii');
  assert.equal(await compare.isDisabled(), true);
  delayed.resolve();
  await page.getByText(/Seller information changed/).waitFor();
  assert.equal(await results.innerText(), '');
  assert.equal(dispatched.length, 7);
  await section.locator('[name=candidate]').selectOption('sony-a7-v');
  assert.match(await results.innerText(), /Stale · previously in stock/);

  // Delivery evidence cannot revoke a pickup confirmation at the same seller.
  const quotes = page.locator('#shortlist-quotes');
  await quotes.getByRole('button', { name: 'Edit quote' }).click();
  await quotes.locator('[name=method]').selectOption('pickup');
  await quotes.locator('[name=confirmed]').check();
  await quotes.getByRole('button', { name: 'Save quote' }).click();
  await compare.click();
  await quotes.locator('.quote-brief summary').click();
  await search.check();
  await run();
  assert.match(await results.innerText(), /Listed sold out online/);
  assert.equal(await quotes.locator('.quote-brief[open]').count(), 1);
  await search.uncheck();
  await run();
  assert.match(await results.innerText(), /Stale · formerly sold out/, 'changing search must keep unrelated stock history');

  await search.check();
  await intent.selectOption('pickup');
  await section.locator('[name=share]').check();
  await section.locator('[name=zip]').fill('01234');
  await run();
  assert.match(await results.innerText(), /Pickup policy/);
  await intent.selectOption('shipping');
  await intent.selectOption('pickup');
  assert.equal(await section.locator('[name=zip]').inputValue(), '');
  assert.doesNotMatch(await results.innerText(), /Pickup policy/, 'clearing consent retires ZIP-scoped results');
  assert.match(await results.innerText(), /Product discovery/);

  // The server can finish a check long before the network delivers its
  // response. A newer approval in a different tab takes precedence.
  await intent.selectOption('shipping');
  await section.locator('[value=retailers]').check();
  const late = await page.context().newPage();
  late.setDefaultTimeout(8000);
  await late.goto(local + '/shortlist');
  const earlier = late.locator('#shortlist-research');
  const received = Promise.withResolvers();
  const deliver = Promise.withResolvers();
  await late.route('**/api/shortlist/check', async route => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    received.resolve();
    await deliver.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await earlier.getByRole('button', { name: 'Preview requests' }).click();
  await earlier.getByRole('button', { name: 'Approve and check once' }).click();
  await received.promise;
  await run();
  assert.match(await results.innerText(), /Listed sold out online/);
  deliver.resolve();
  await earlier.getByText(/Check complete/).waitFor();
  assert.match(await earlier.innerText(), /Stale · previously in stock/);
  assert.doesNotMatch(await earlier.innerText(), /Listed in stock online/);
  await late.close();
}

async function compareWrittenQuotes(page, live = false) {
  if (!live) await page.getByRole('button', { name: 'MacBook for AI' }).click();
  const section = page.locator('#shortlist-quotes');
  const editor = section.locator('form');
  const field = name => editor.locator('[name="' + name + '"]');
  const sent = [];
  const observe = request => sent.push(request.method() + ' ' + new URL(request.url()).pathname);
  page.on('request', observe);
  const observed = await page.evaluate(() => {
    const date = new Date(Date.now() - 3600000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  await section.locator('[name=candidateId]').selectOption(live ? 'sony-a7-v' : 'm5-24');
  await section.getByRole('button', { name: 'Add quote' }).click();
  if (live) await field('storeId').selectOption('procam-com');
  await field('partNumber').selectOption(live ? 'ILCE7M5/B' : 'EX-M5P-24-1TB');
  await field('stock').selectOption('ready');
  for (const name of ['observedAt', 'stockAt']) await field(name).fill(observed);
  for (const name of ['shipping', 'duty', 'fee', 'discount', 'bonus']) await field(name).fill('0');
  await field('item').fill('1950');
  await field('tax').fill('150');
  await field('appraisal').fill('400');
  await field('redeem').selectOption('same_transaction');
  await field('confirmed').check();
  await field('tax').fill('151.25');
  assert.equal(await field('confirmed').isChecked(), false);
  await field('confirmed').check();
  await audit(page, !live);
  await editor.getByRole('button', { name: 'Save quote' }).click();
  assert.deepEqual(sent, [], 'editing and saving stay in the tab');
  const comparison = page.waitForRequest('**/api/shortlist/quotes');
  await section.getByRole('button', { name: 'Compare quotes' }).click();
  const cookie = await (await comparison).headerValue('cookie');
  assert.equal(Boolean(cookie), live, 'only live quote assessment needs the reader cookie');
  await section.locator('summary').click();
  const totals = await section.locator('.quote-totals').innerText();
  assert.match(totals, /USD 2,101\.25/);
  assert.match(totals, /USD 1,701\.25/);
  await audit(page, !live);
  assert.deepEqual(sent, ['POST /api/shortlist/quotes']);
  page.off('request', observe);
  if (!live) await keepQuotes(page);
}

// A removed configuration's quote is announced by name, returns with it, and can be deleted while away.
async function keepQuotes(page) {
  const announced = () => page.locator('#shortlist-status').textContent();
  await page.locator('thead th.shortlist-baseline').getByRole('button', { name: /^Remove / }).click();
  assert.match(await announced(), /is the new baseline\. The saved quote for MacBook Pro M5 Pro · 24 GB is kept in this tab/);
  await page.getByRole('button', { name: 'Add configurations', exact: true }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /M5 Pro · 24 GB.*New$/ }).check();
  await page.getByRole('button', { name: 'Add selected' }).click();
  assert.match(await announced(), /1 saved quote is back\./);
  await page.getByRole('button', { name: 'Clear shortlist' }).click();
  assert.match(await announced(), /1 saved quote is kept in this tab/);
  await audit(page);
  await page.getByRole('button', { name: 'Delete kept quotes' }).click();
  assert.equal(await page.locator('#quote-status').textContent(), '1 kept quote deleted.');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'quote-status');
}

async function compareConfigurations(page, mobile) {
  await tabTo(page, 'a[href="/shortlist"]');
  await page.keyboard.press('Enter');
  await page.waitForURL(preview + '/shortlist');
  const button = name => page.getByRole('button', { name, exact: true });
  const peer = page.getByLabel('Compare with baseline');
  const baseline = page.locator('thead th.shortlist-baseline');
  const fact = page.locator('td button[data-action="evidence"]').first();
  await fact.waitFor();
  await audit(page);
  const requests = [];
  const track = request => requests.push(request.method() + ' ' + request.resourceType());
  page.on('request', track);
  if (!mobile) await checkEvidenceResize(page);
  for (const [example, extra] of [['Cinema camera rig', /PYXIS 12K/i], ['MacBook for AI', /A42/]]) {
    await button(example).click();
    assert.equal(await peer.isVisible(), mobile);
    if (mobile) await peer.selectOption({ index: 1 });

    // Open and close evidence without a mouse. Inline on mobile, modal on desktop.
    await fact.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Evidence', exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').isVisible(), !mobile);
    if (mobile) await button('Close evidence').click();
    else await page.keyboard.press('Escape');
    assert.ok(await fact.evaluate(node => document.activeElement === node));

    const facts = page.locator('td button[data-action="evidence"]');
    const count = await facts.count();
    const requirement = page.getByRole('region', { name: 'Your requirements' }).getByRole('checkbox').first();
    await requirement.uncheck();
    assert.ok(await facts.count() < count);
    await requirement.check();
    assert.equal(await facts.count(), count);
    const differences = page.getByLabel('Only differences');
    await differences.check();
    if (example === 'MacBook for AI') assert.ok(await facts.count() < count, 'shared SSD row should be hidden');
    await differences.uncheck();
    const pin = page.getByRole('button', { name: /^Pin .* as baseline$/ }).first();
    const chosen = await pin.getAttribute('data-id');
    await pin.click();
    const remove = baseline.getByRole('button', { name: /^Remove / });
    assert.equal(await remove.getAttribute('data-id'), chosen);
    await remove.click();
    assert.notEqual(await remove.getAttribute('data-id'), chosen);
    await button('Clear shortlist').click();
    await page.getByRole('heading', { name: 'Your shortlist is empty' }).waitFor();
    assert.ok(await button('Copy link').isDisabled(), 'an empty shortlist has nothing to share');
    await button('Add configurations').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: extra }).check();
    await button('Add selected').click();
    assert.match(await baseline.innerText(), extra);
    assert.equal(await peer.isVisible(), false);
    await audit(page);
  }
  if (!mobile) await checkWideComparison(page);
  // Share the last example with one requirement off, then open the link in place.
  // A phone shows one product beside the baseline, so the link has to carry which one.
  if (mobile) {
    await button('Add configurations').click();
    for (const box of (await page.getByRole('dialog').getByRole('checkbox').all()).slice(0, 2)) await box.check();
    await button('Add selected').click();
    await peer.selectOption({ index: 1 });
  }
  const columns = () => page.locator('thead [data-candidate-label]').evaluateAll(nodes => nodes.map(node => node.dataset.candidateLabel));
  const shown = await columns();
  await page.getByRole('region', { name: 'Your requirements' }).getByRole('checkbox').first().uncheck();
  const shared = await copyLink(page);
  const name = await baseline.innerText();
  // Without clipboard access the link is shown, ready to copy by hand.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await button('Copy link').click();
  const field = page.getByRole('dialog').getByLabel('Link to this comparison');
  assert.equal(await field.inputValue(), shared);
  assert.equal(await page.locator('#shortlist-link-note').textContent(), '', 'nothing claims the link was copied');
  assert.equal(await field.evaluate(input => input.selectionEnd - input.selectionStart), shared.length);
  await audit(page);
  await page.keyboard.press('Escape');
  assert.ok(await button('Copy link').evaluate(node => document.activeElement === node));
  page.off('request', track);
  assert.deepEqual(requests, [], 'shortlist actions stay in the tab');
  await page.goto(shared);
  await fact.waitFor();
  assert.equal(await baseline.innerText(), name);
  assert.deepEqual(await columns(), shown, 'the product beside the baseline is the one that was shared');
  assert.equal(await button('MacBook for AI').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('region', { name: 'Your requirements' }).getByRole('checkbox').first().isChecked(), false);
}

async function tabTo(page, selector) {
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    if (await page.locator(selector + ':focus-visible').count()) {
      const outline = await page.locator(selector).evaluate(el => getComputedStyle(el.closest('.card-entry') ?? el).outlineWidth);
      assert.ok(parseFloat(outline) > 0, 'visible focus on ' + selector);
      return;
    }
  }
  assert.fail('Tab could not reach ' + selector);
}

async function compareNordListings(page, rows, decision) {
  const add = page.locator('#retailer-results').getByRole('button', { name: /Compare this listing/i });
  assert.equal(await add.count(), 3);
  await add.first().press('Enter');
  await add.nth(1).click();
  const [eu, us] = [rows.first(), rows.nth(1)];
  assert.equal(await eu.getByLabel('Checkout total').inputValue(), '');
  assert.equal(await eu.getByLabel('Offer status').inputValue(), 'pending');
  assert.equal(await eu.locator('a').first().getAttribute('href'), 'https://example.org/product');

  await us.locator('[name="origin"]').selectOption('us');
  await us.getByLabel('Checkout total').fill('2875');
  await us.getByLabel('Offer status').selectOption('confirmed');
  await page.getByRole('button', { name: 'Compare quotes' }).click();
  assert.match(await decision.innerText(), /example\.com is the only confirmed total at \$2,875\.00/);
  await eu.getByLabel('Checkout total').fill('2450');
  await eu.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com is the only confirmed total at \$2,875\.00/);
  const shipping = eu.locator('[name="shipping"]');
  await shipping.fill('9.9.9');
  // Leaving a field may not add a message: it would move the control being clicked.
  const compareButton = page.getByRole('button', { name: 'Compare quotes' });
  const beforeBlur = await compareButton.boundingBox();
  await shipping.blur();
  assert.deepEqual(await compareButton.boundingBox(), beforeBlur);
  assert.equal(await shipping.getAttribute('aria-invalid'), null);
  await compareButton.click();
  assert.equal(await shipping.getAttribute('aria-invalid'), 'true');
  assert.match(await page.locator('#' + await shipping.getAttribute('aria-describedby')).innerText(), /Could not read this amount\..*12\.50/);
  for (const charge of ['shipping', 'tax', 'fees', 'duty']) {
    await eu.locator('[name="' + charge + '"]').fill('0');
  }
  assert.equal(await shipping.getAttribute('aria-invalid'), null);
  await eu.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  await eu.locator('[name="importConfirmed"]').check();
  assert.match(await decision.innerText(), /example\.org has the lowest confirmed total at \$2,450\.00/);
  // Undoing the edit can suppress the native change event. Approval still expired.
  await eu.getByLabel('Duty').press('End');
  await eu.getByLabel('Duty').press('1');
  await eu.getByLabel('Duty').press('Backspace');
  await eu.getByLabel('Duty').blur();
  assert.equal(await eu.locator('[name="importConfirmed"]').isChecked(), false);
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  // An edit keeps a status that excludes the offer, and the result still agrees with it.
  await eu.getByLabel('Offer status').selectOption('different');
  await eu.getByLabel('Shipping').press('End');
  await eu.getByLabel('Shipping').press('1');
  await eu.getByLabel('Shipping').press('Backspace');
  await eu.getByLabel('Shipping').blur();
  assert.equal(await eu.getByLabel('Offer status').inputValue(), 'different');
  assert.match(await decision.innerText(), /example\.org: different configuration/);
  await eu.getByLabel('Offer status').selectOption('pending');

  await us.locator('[name="match"]').check();
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);
  await us.locator('[name="approved"]').check();
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  await us.getByLabel('Checkout total').fill('2650');
  await us.getByLabel('Checkout total').blur();
  assert.equal(await us.locator('[name="approved"]').isChecked(), false);
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);
  // A Fulfillment slip keeps the proposed match, so its amount never ranks unapproved.
  await us.locator('[name="origin"]').selectOption('import');
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com: enter a US price match as a separate offer/);
  await us.locator('[name="origin"]').selectOption('us');
  assert.equal(await us.locator('[name="match"]').isChecked(), true);
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com: confirm the US seller approved/);

  await add.last().click();
  assert.equal(await rows.nth(2).getByLabel('Checkout total').isVisible(), false);
  assert.equal(await us.getByLabel('Checkout total').inputValue(), '2650');

  // A second check contradicts only the US listing. Preserve the quote, withdraw
  // its approval and keep it out of the ranking even when stock later recovers.
  await us.locator('[name="approved"]').check();
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  // Keep a search result from before the stock change available to copy.
  await page.getByRole('button', { name: 'Find buying options' }).click();
  const copySearch = page.locator('.research-results').getByRole('button', { name: /Compare this listing/i });
  await copySearch.waitFor();
  const shortlist = page.locator('.research-decision');
  assert.equal(await shortlist.count(), 1);
  const refresh = async () => {
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/retailers/check')),
      page.locator('#check-retailers').click(),
    ]);
    await page.locator('#check-retailers:enabled:not([aria-disabled])').waitFor();
  };
  // A stock update can arrive between keystrokes on an unrelated manual quote.
  await page.getByRole('button', { name: 'Add a retailer' }).click();
  const manual = rows.nth(3);
  await manual.getByLabel('Retailer or seller').fill('Manual');
  const amount = manual.getByLabel('Checkout total');
  await amount.fill('2900');
  await manual.getByLabel('Offer status').selectOption('confirmed');
  await page.route('**/api/retailers/check', async route => {
    await amount.selectText();
    await amount.press('2');
    await route.continue();
  }, { times: 1 });
  await refresh();
  assert.equal(await shortlist.count(), 0, 'a sold-out check withdraws an earlier recommendation');
  assert.equal(await amount.inputValue(), '2');
  assert.match(await decision.innerText(), /Manual is the only confirmed total at \$2,900\.00/);
  await amount.pressSequentially('900');
  await amount.blur();
  assert.match(await decision.innerText(), /Manual is the only confirmed total at \$2,900\.00/);
  await manual.getByLabel('Offer status').selectOption('pending');
  assert.match(await decision.innerText(), /example\.com: .*out of stock/i);
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);
  assert.equal(await us.locator('[name="approved"]').isChecked(), false);
  assert.equal(await us.getByLabel('Checkout total').inputValue(), '2650');
  assert.equal(await eu.getByLabel('Checkout total').inputValue(), '2450');
  // A research response with an older stock check can also arrive after the direct check.
  await page.getByRole('button', { name: 'Find buying options' }).click();
  await page.locator('#automatic-comparison button[type="submit"]:enabled:not([aria-disabled])').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Find buying options');
  assert.equal(await shortlist.count(), 0, 'a late response cannot recommend a sold-out listing');
  // The listing is already in the second option, so it is focused and not copied again.
  await copySearch.click();
  assert.equal(await rows.count(), 4);
  assert.equal(await us.locator('[name="item"]').evaluate(field => field === document.activeElement), true);
  assert.equal(await us.getByLabel('Offer status').isDisabled(), true);
  assert.match(await us.innerText(), /last known status is out of stock/i);
  // An inconclusive response cannot overturn the last known stock observation.
  await refresh();
  // A finished check leaves the keyboard where it was.
  assert.equal(await page.evaluate(() => document.activeElement.id), 'check-retailers');
  assert.equal(await us.getByLabel('Offer status').isDisabled(), true);
  assert.match(await decision.innerText(), /last known status is out of stock/i);
  // The next check also lists the euro offer at a new price.
  await eu.getByLabel('Offer status').selectOption('confirmed');
  await refresh();
  assert.equal(await eu.getByLabel('Offer status').inputValue(), 'pending');
  assert.match(await eu.innerText(), /Listed at EUR\s2,450\.00[\s\S]*Listed price changed from EUR\s2,400\.00 to EUR\s2,450\.00\. Confirm the quote again/);
  assert.equal(await us.getByLabel('Offer status').isDisabled(), false);
  assert.equal(await us.getByLabel('Offer status').inputValue(), 'pending');
  // A quote copied while sold out should recover in place too.
  const recovered = rows.nth(2);
  assert.equal(await recovered.getByLabel('Checkout total').isVisible(), true);
  assert.equal(await recovered.getByLabel('Offer status').isDisabled(), false);
  assert.equal(await recovered.getByLabel('Offer status').inputValue(), 'pending');
  assert.match(await recovered.innerText(), /Stock is available again/);
  // The export row is priced in dollars. Its known origin still requires
  // import charges and approval after recovery.
  assert.equal(await recovered.locator('[name="origin"]').inputValue(), 'import');
  assert.equal(await recovered.locator('[name="origin"]').isDisabled(), true);
  assert.equal(await recovered.getByLabel('Duty').isVisible(), true);
  await recovered.getByLabel('Checkout total').fill('2400');
  await recovered.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /check import costs including.*duty/);
  assert.match(await us.innerText(), /Stock is available again/);
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);
  await us.locator('[name="approved"]').check();
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  assert.doesNotMatch(await us.innerText(), /Stock is available again/);

  await manual.locator('[name="match"]').check();
  await manual.locator('[name="approved"]').check();
  await manual.getByLabel('Offer status').selectOption('confirmed');
  const seller = manual.getByLabel('Retailer or seller');
  await seller.fill('G');
  assert.match(await decision.innerText(), /Manual: confirm the item/);
  assert.doesNotMatch(await decision.innerText(), /G: confirm/);
  await seller.blur();
  assert.match(await decision.innerText(), /G: confirm/);

  // Research can include both a newly priced observation and a filtered stock-only update.
  const seen = { url: 'https://example.com/product', stock: 'in_stock', checkedAt: '2026-01-03T02:00:00Z' };
  await page.route('**/api/comparison', route => route.fulfill({ json: {
    mode: 'live', options: [], evidence: [], stockUpdates: [seen],
    retailerObservations: [{ ...seen, merchant: 'example.com', title: 'Nord', currency: 'USD', priceCents: 290000 }],
  } }), { times: 1 });
  await page.getByRole('button', { name: 'Find buying options' }).click();
  await page.locator('#automatic-comparison button[type="submit"]:enabled:not([aria-disabled])').waitFor();
  assert.equal(await us.getByLabel('Offer status').inputValue(), 'pending');
  assert.equal(await us.locator('[name="approved"]').isChecked(), false);
  assert.equal(await us.getByLabel('Checkout total').inputValue(), '2650');
  assert.match(await us.innerText(), /Listed price changed from USD\s2,800\.00 to USD\s2,900\.00/);
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);

  // Copying a listing that an option already holds brings it a newer search price. An amount
  // the shopper typed there stays, and the change is announced.
  await us.locator('[name="item"]').fill('2,750');
  await page.route('**/api/comparison', route => route.fulfill({ json: {
    mode: 'live', evidence: [], options: [['example.com', 'USD', 300000], ['example.org', 'EUR', 250000]]
      .map(([merchant, currency, priceCents]) => ({ id: merchant, title: 'Nord', relation: 'matching_title', condition: 'new',
        merchant, url: 'https://' + merchant + '/product', currency, priceCents, observedAt: '2026-01-04T10:00:00Z' })),
  } }), { times: 1 });
  await page.getByRole('button', { name: 'Find buying options' }).click();
  await page.locator('#automatic-comparison button[type="submit"]:enabled:not([aria-disabled])').waitFor();
  for (const merchant of ['example.com', 'example.org']) {
    await page.locator('.research-results').getByRole('button', { name: 'Compare this listing from ' + merchant }).click();
  }
  assert.equal(await rows.count(), 4);
  assert.equal(await us.locator('[name="item"]').inputValue(), '2,750');
  assert.equal(await eu.locator('[name="item"]').inputValue(), '2500.00');
  for (const [row, change] of [[us, /USD\s2,900\.00 to USD\s3,000\.00/], [eu, /EUR\s2,450\.00 to EUR\s2,500\.00/]]) {
    assert.match(await row.getByRole('status').filter({ hasText: 'Listed price changed' }).innerText(), change);
    assert.match(await row.innerText(), /Searched Jan 4, 2026/);
    assert.equal(await row.getByLabel('Offer status').inputValue(), 'pending');
  }

  // The same page can come back described as used. A quote confirmed for a new item no longer holds.
  await us.locator('[name="approved"]').check();
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  await page.route('**/api/comparison', route => route.fulfill({ json: {
    mode: 'live', evidence: [], options: [{ id: 'used', title: 'Nord', relation: 'matching_title', condition: 'used', merchant: 'example.com',
      url: 'https://example.com/product', currency: 'USD', priceCents: 300000, observedAt: '2026-01-05T10:00:00Z' }],
  } }), { times: 1 });
  await page.getByRole('button', { name: 'Find buying options' }).click();
  await page.locator('#automatic-comparison button[type="submit"]:enabled:not([aria-disabled])').waitFor();
  await page.locator('.research-results').getByRole('button', { name: 'Compare this listing from example.com' }).click();
  assert.equal(await rows.count(), 4);
  assert.match(await us.getByRole('status').filter({ hasText: 'Listed condition' }).innerText(),
    /Listed condition changed from New to Used\. Confirm the quote again before comparing\./i);
  assert.equal(await us.getByLabel('Offer status').inputValue(), 'pending');
  assert.equal(await us.locator('[name="item"]').inputValue(), '2,750');
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);

  // Added options can be removed, and the rest are renumbered. The first two stay.
  const remove = page.getByRole('button', { name: /^Remove option/ });
  assert.deepEqual(await remove.allInnerTexts(), ['Remove option 3', 'Remove option 4']);
  await remove.first().click();
  assert.equal(await rows.count(), 3);
  assert.deepEqual(await remove.allInnerTexts(), ['Remove option 3']);
  assert.equal(await rows.nth(2).locator('legend').innerText(), 'Option 3');
  assert.equal(await rows.nth(2).getByLabel('Retailer or seller').inputValue(), 'G');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Add a retailer');
  assert.doesNotMatch(await decision.innerText(), /example\.net/);
  // Listings already researched stay on paper with their sources; their buttons do not.
  await page.emulateMedia({ media: 'print' });
  const source = page.locator('.research-listing:visible a.source').first();
  assert.ok((await source.evaluate(link => getComputedStyle(link, '::after').content)).includes(await source.getAttribute('href')),
    'paper shows where each source points');
  assert.equal(await page.locator('main button:visible').count(), 0);
  await page.emulateMedia({ media: 'screen' });
}

async function compareAcrossMarkets(page) {
  // Search snippets cannot become in-stock quotes. Manual prices stay in this tab.
  assert.equal(await page.locator('#home-offer option').count(), 2);
  for (const [side, market, price] of [['home', 'US', '2500'], ['foreign', 'JP', '300000']]) {
    await page.selectOption('#' + side + '-offer', 'manual');
    await page.selectOption('#' + side + '-market', market);
    await page.fill('#' + side + '-price', price);
  }
  const gap = page.locator('#price-difference');
  assert.equal(await gap.innerText(), '');
  assert.equal(await page.locator('#rate-direction').innerText(), 'JPY per 1 USD');
  await page.fill('#exchange-rate', '150');
  assert.match(await gap.innerText(), /USD\s500.00 lower/);
  const landed = page.locator('#landed-costs');
  const result = landed.locator('.landed-result');
  assert.match(await result.innerText(), /9 charges still unknown/);
  await landed.locator('[name=import-fx]').fill('3');
  await landed.locator('[name=import-shipping]').fill('20');
  await landed.getByRole('button', { name: 'Set blank charges to zero' }).click();
  assert.match(await result.innerText(), /USD\s420.00 lower/);
  const request = page.waitForRequest('**/api/discovery/rates');
  await page.click('#get-rate');
  assert.deepEqual((await request).postDataJSON(), {});
  const source = page.locator('#rate-source');
  await source.getByText(/unavailable/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'get-rate');
  assert.equal(await page.inputValue('#exchange-rate'), '150');
  assert.match(await source.innerText(), /Manual rate/);
  assert.match(await gap.innerText(), /USD\s500\.00 lower/);
  assert.match(await result.innerText(), /USD\s420\.00 lower/);

  // A valid but incomplete table names the omitted currency.
  const rates = '**/api/discovery/rates';
  const asOf = new Date().toISOString().slice(0, 10);
  await page.route(rates, route => route.fulfill({ json: { asOf, rates: { EUR: 1, USD: 1.2 } } }), { times: 1 });
  await page.click('#get-rate');
  await source.getByText(/JPY/).waitFor();
  assert.equal(await page.inputValue('#exchange-rate'), '150');

  // Late responses must respect both a manual edit and a change of currencies.
  for (const edit of ['rate', 'pair']) {
    const pending = Promise.withResolvers();
    let asked = 0;
    await page.route(rates, route => { asked++; pending.resolve(route); });
    await page.click('#get-rate');
    const route = await pending.promise;
    await page.press('#get-rate', 'Enter');
    if (edit === 'rate') await page.fill('#exchange-rate', '160');
    else await page.selectOption('#foreign-market', 'GB');
    const finished = page.waitForEvent('requestfinished', r => r === route.request());
    await route.fulfill(edit === 'rate' ? { json: { asOf, rates: { EUR: 1, USD: 1.2, JPY: 180 } } }
      : { status: 502, json: { error: 'unavailable' } });
    await finished;
    assert.equal(asked, 1, 'a button waiting for its answer asks once');
    await page.unroute(rates);
    assert.equal(await page.inputValue('#exchange-rate'), edit === 'rate' ? '160' : '');
    assert.equal(await source.innerText(), edit === 'rate' ? 'Manual rate' : '');
  }
  await page.selectOption('#foreign-market', 'JP');
  await page.fill('#foreign-price', '300000');
  await page.fill('#exchange-rate', '160');
  await landed.locator('[name=import-fx]').fill('3');
  await landed.locator('[name=import-shipping]').fill('20');
  await landed.getByRole('button', { name: 'Set blank charges to zero' }).click();
  await page.route(rates, route => route.fulfill({ json: { asOf, rates: { EUR: 1, USD: 1.2, JPY: 180 } } }), { times: 1 });
  await page.click('#get-rate');
  await source.getByText(/ECB reference/).waitFor();
  assert.ok((await source.innerText()).includes(asOf));
  assert.equal(await page.inputValue('#exchange-rate'), '150');
  assert.match(await gap.innerText(), /USD\s500\.00 lower/);
  assert.match(await gap.innerText(), /cannot establish checkout cost or savings/);
  assert.match(await landed.innerText(), /Recheck tax, duty and fees/);
  assert.match(await gap.innerText(), /Regional editions/);
  assert.match(await result.innerText(), /USD\s420.00 lower/);
  await page.clock.fastForward(6 * 86_400_000);
  assert.match(await source.innerText(), /Reference rate expired/);
  assert.equal(await page.inputValue('#exchange-rate'), '');
  assert.equal(await gap.innerText(), '');
  await page.clock.setSystemTime(new Date());
  await page.click('#get-rate');
  await source.getByText(/unavailable/).waitFor();
  assert.equal(await page.inputValue('#exchange-rate'), '');
  assert.doesNotMatch(await source.innerText(), /Manual rate/);
  assert.equal(await landed.isVisible(), false);
  assert.equal(await landed.innerText(), '');
  await page.fill('#exchange-rate', '150');
  assert.match(await result.innerText(), /USD\s420.00 lower/);
  const duty = landed.locator('[name=import-duty]');
  await page.fill('#exchange-rate', '');
  assert.equal(await landed.isVisible(), false);
  await page.fill('#exchange-rate', '150');
  assert.match(await result.innerText(), /USD\s420\.00 lower/);
  await duty.fill('-3');
  assert.equal(await duty.getAttribute('aria-invalid'), 'true');
  assert.match(await result.innerText(), /highlighted charges/);
  assert.doesNotMatch(await result.innerText(), /lower|break even/);
  await duty.fill('');
  assert.equal(await duty.getAttribute('aria-invalid'), 'false');
  assert.match(await result.innerText(), /1 charge still unknown/);
  await duty.fill('0');
  assert.match(await result.innerText(), /USD\s420\.00 lower/);
  await page.fill('#foreign-seller', 'Another seller');
  await page.fill('#foreign-seller', '');
  assert.equal(await landed.locator('[name=import-shipping]').inputValue(), '');
  await page.fill('#foreign-price', '310000');
  assert.match(await result.innerText(), /9 charges still unknown/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.selectOption('#foreign-market', 'GB');
  assert.equal(await page.inputValue('#foreign-price'), '');
  assert.equal(await gap.innerText(), '');
  assert.equal(await page.inputValue('#exchange-rate'), '');
  await page.selectOption('#foreign-market', 'US');
  await page.fill('#foreign-price', '2500');
  assert.match(await gap.innerText(), /Same item price/);
  assert.doesNotMatch(await gap.innerText(), /after conversion/);
  assert.match(await result.innerText(), /6 charges still unknown/);
  assert.equal(await landed.locator('[name=import-fx],[name=import-duty],[name=import-vat]').count(), 0);
  assert.equal(await page.locator('#rate-controls').isVisible(), false);
  for (const [side, market] of [['home', 'FR'], ['foreign', 'DE']]) {
    await page.selectOption('#' + side + '-market', market);
    await page.fill('#' + side + '-price', '2500');
  }
  const confirmation = landed.getByRole('checkbox', { name: /free circulation/ });
  assert.ok(await duty.isEditable());
  await confirmation.check();
  assert.equal(await duty.isEnabled(), false);
  await landed.getByRole('button', { name: 'Clear charges' }).click();
  assert.equal(await confirmation.isChecked(), false);
  assert.ok(await duty.isEditable());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function compareProductSearches(page, local, searches) {
  await page.goto(local);
  await page.getByRole('link', { name: 'Research any product or model' }).click();
  const name = page.getByLabel('Product or model');
  await name.fill('Orbit headphones');
  await page.getByLabel('Part number').fill('OM-42');
  const preview = page.getByRole('button', { name: 'Preview search' });
  const send = page.getByRole('button', { name: 'Approve and search' });
  await preview.click();
  await send.waitFor();
  assert.equal(searches.length, 0);
  await page.getByRole('textbox', { name: 'Configuration' }).fill('Black');
  assert.equal(await send.isVisible(), false);
  await preview.click();
  await send.click();
  await page.locator('article').waitFor();
  assert.equal(searches.length, 1);
  assert.match(await page.locator('article').innerText(), /USD\s215\.00/);
  await page.getByRole('button', { name: 'Use as starting point' }).click();
  await name.fill('Sony A7 V');
  await page.getByLabel('Part number').fill('ILCE-7M5');
  await page.getByRole('textbox', { name: 'Configuration' }).fill('');
  await page.locator('#research select[name=market]').selectOption('JP');
  await page.locator('select[name=condition]').selectOption('new');
  await preview.click();
  await page.locator('#seller-plan').getByText(/GET https:\/\/www.giga-web.com/).waitFor();
  await page.locator('#check-sellers').uncheck();
  assert.equal(await send.isVisible(), false);
  await page.locator('select[name=condition]').selectOption('any');
  await preview.click();
  await send.click();
  await page.locator('article').nth(1).waitFor();
  assert.match(await page.locator('article').nth(1).innerText(), /JPY\s389,000/);
  assert.equal(searches.length, 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  // Removing a result moves focus to the next one, and a failed search to its message.
  await page.getByRole('button', { name: 'Remove' }).first().click();
  assert.equal(await page.locator('article').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Sony A7 V');
  await name.fill('Orbit speaker');
  await page.route('**/api/discovery/search', route => route.fulfill({ status: 500, json: { error: 'unavailable' } }), { times: 1 });
  await preview.click();
  await send.click();
  await page.getByText('Search unavailable. Check earlier results again.').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'status');
  // A search that ends while the shopper is in a price field leaves them there.
  await page.selectOption('#home-offer', 'manual');
  for (const [status, message] of [[500, 'Search unavailable'], [200, 'Search complete']]) {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/discovery/search', async route => {
      await held;
      await (status === 200 ? route.continue() : route.fulfill({ status, json: { error: 'unavailable' } }));
    }, { times: 1 });
    await preview.click();
    await send.click();
    await page.locator('#home-price').focus();
    release();
    await page.locator('#status').getByText(message).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'home-price', message);
  }
  await page.selectOption('#home-offer', '');
  // An expiry under the shopper's focus moves it to the message.
  await page.route('**/api/discovery/preview', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), expiresAt: new Date(Date.now() + 1500).toISOString() } });
  }, { times: 1 });
  await name.fill('Orbit dock');
  await preview.click();
  await page.getByText(/This preview has expired/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'status');
  await compareAcrossMarkets(page);
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test('Chromium keyboard and accessibility at ' + viewport.width, async t => {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
    // Use the live profile with entirely local doubles. No API keys, external requests or carts.
    let reads = 0;
    const dispatched = [];
    const searches = [];
    const demo = createApp({
      shortlistResearch: {
        apiKey: 'example-only',
        fetch: async url => {
          const host = new URL(url).hostname;
          dispatched.push(host);
          if (host === 'api.perplexity.ai') return Response.json({ results: [{ url: 'https://procam.com/pickup' }] });
          const reads = dispatched.filter(item => item === host).length;
          if (host === 'procam.com' && (reads <= 4 || reads === 6 || reads === 7)) {
            const product = {
              '@type': 'Product', sku: 'ILCE7M5/B',
              offers: { '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: reads === 1 || reads === 6 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' },
            };
            return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
              { headers: { 'Content-Type': 'text/html' } });
          }
          return new Response('', { status: 503 });
        },
      },
      mode: 'live', deals: fixtureDeals, comparison: {
        mode: 'live', provider: 'perplexity',
        rateFetch: async () => new Response(null, { status: 503 }),
        offers: createPerplexityOfferSource('example-only', { fetch: async (_, init) => {
          const body = JSON.parse(init.body);
          searches.push(body);
          // Invented .jp address tests country detection in the local double. No seller request is made.
          return Response.json({ results: [body.country === 'JP'
            ? { url: 'https://example-camera-store.jp/p', title: 'Sony A7 V ILCE-7M5', snippet: '389,000円' }
            : { url: 'https://shop.example/p', title: 'Orbit headphones OM-42 Black', snippet: 'Price: $215' }] });
        } }),
        lookup: async card => card.id === 'nord-electro-7-hp' ? {
          mode: 'live', options: [{
            id: 'nord', title: card.productName, relation: 'matching_title', condition: 'new',
            merchant: 'example.com', url: 'https://example.com/product', currency: 'USD',
            priceCents: 280000, observedAt: '2026-01-02T10:00:00Z',
          }], evidence: [],
          stockUpdates: [{ url: 'https://example.com/product', stock: 'in_stock', checkedAt: '2026-01-01T02:00:00Z' }],
          decision: { summary: 'Suggested listing', picks: [{ id: 'nord', reason: 'Check the listed price.' }] },
        } : ({
          mode: 'live', options: [], evidence: [{
            merchant: 'example.org', field: 'product_page', relation: 'alternative', status: 'published', url: 'https://example.org/body',
            text: 'Canon EOS R6 Mark III. Check the price at the seller.', observedAt: '2026-01-02T10:00:00Z',
          }, {
            merchant: 'example.org', field: 'pickup', relation: 'needs_confirmation', status: 'needs_confirmation',
            text: 'Ask the seller about pickup before ordering.', observedAt: '2026-01-02T10:00:00Z',
          }],
        }),
        snapshots: async () => {
          reads++;
          const checkedAt = new Date(Date.UTC(2026, 0, 1, reads)).toISOString();
          return [
            { merchant: 'example.org', url: 'https://example.org/product', currency: 'EUR',
              priceCents: reads >= 5 ? 245000 : 240000, stock: 'in_stock', checkedAt },
            { merchant: 'example.com', url: 'https://example.com/product', currency: 'USD',
              priceCents: 280000, stock: reads === 3 ? 'out_of_stock' : reads === 4 ? 'unknown' : 'in_stock', checkedAt },
            { merchant: 'example.net', url: 'https://example.net/product', currency: 'USD', exportFrom: 'DE',
              priceCents: 210000, stock: reads >= 5 ? 'in_stock' : 'out_of_stock', checkedAt },
          ];
        },
      },
    });
    demo.listen(0, loopback);
    await once(demo, 'listening');
    t.after(() => demo.close());
    const local = 'http://' + loopback + ':' + demo.address().port;
    const errors = [];
    await context.route('**/*', route => {
      if ([preview, local].includes(new URL(route.request().url()).origin)) return route.continue();
      errors.push('unexpected outbound request');
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install();
    await page.goto(local);
    const photos = page.locator('.studio img, .product-photo img');
    assert.ok(await photos.count() >= 3);
    for (const photo of await photos.all()) {
      assert.ok(await photo.evaluate(img => img.naturalWidth > 0 && getComputedStyle(img).mixBlendMode === 'normal'),
        'catalog photos keep their original color');
    }
    await compareProductSearches(page, local, searches);
    await followGuideToSellers(page, local, dispatched);
    await shareLiveComparison(page, local, dispatched);
    await checkSellerPreview(page, local, dispatched);
    await page.goto(preview + '/shortlist');
    await compareWrittenQuotes(page);
    await page.goto(preview);
    await compareConfigurations(page, viewport.width === 390);
    await page.goto(preview);
    await audit(page);
    await tabTo(page, 'a[href="' + card + '"]');
    await page.keyboard.press('Enter');
    await page.waitForURL(preview + card);
    await page.locator('[data-mode="fixture"] #check-offers:enabled').waitFor();
    await tabTo(page, '#check-offers');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Example offer A' }).waitFor();
    assert.equal(await page.locator('#check-offers:focus').count(), 1);
    assert.match(await page.locator('#offer-results').innerText(), /SimplyCodes demonstration with example data/);
    await audit(page);
    await tabTo(page, 'a[href="' + card + '/compare"]');
    await page.keyboard.press('Enter');
    await page.waitForURL(preview + card + '/compare');
    const rows = page.locator('.quote');
    for (const [i, name] of ['Seller A', 'Seller B'].entries()) {
      await rows.nth(i).getByLabel('Retailer or seller').fill(name);
      await rows.nth(i).getByLabel('Checkout total').fill(i ? '229' : '219');
      await rows.nth(i).getByLabel('Offer status').selectOption('confirmed');
    }
    await tabTo(page, '#quote-comparison button[type="submit"]');
    await page.keyboard.press('Enter');
    const decision = page.locator('.quote-result');
    assert.match(await decision.innerText(), /Seller A has the lowest confirmed total at \$219\.00.*\$10\.00 more/);
    // The printed page is a record: the entries and result with their date, without controls.
    const comparedAt = page.locator('.compared-at');
    assert.equal(await comparedAt.isVisible(), false);
    // A blank option is left off paper. One the result names stays, though nothing was typed in it.
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Add a retailer' }).click();
    await rows.nth(3).getByLabel('Offer status').selectOption('unavailable');
    assert.match(await decision.innerText(), /Option 4: unavailable by your deadline/);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await comparedAt.isVisible(), true);
    assert.match(await comparedAt.innerText(), /^Compared .*\d{4}/);
    assert.equal(await rows.nth(2).isVisible(), false);
    assert.equal(await rows.nth(3).isVisible(), true);
    assert.equal(await page.locator('main button:visible, main textarea:visible, main nav:visible').count(), 0);
    assert.equal(await page.locator('.print-only').isVisible(), true, 'example entries are labelled on paper');
    assert.equal(await rows.first().getByLabel('Checkout total').isVisible(), true);
    assert.equal(await decision.isVisible(), true);
    await page.emulateMedia({ media: 'screen' });
    for (const n of [4, 3]) await page.getByRole('button', { name: 'Remove option ' + n }).click();
    // An amount the page cannot read is marked on its field, and no other seller wins without saying so.
    const typed = rows.first().getByRole('textbox', { name: 'Checkout total (USD)', exact: true });
    await typed.fill('219,50');
    await typed.press('Enter');
    assert.match(await decision.innerText(), /^One entry could not be read and is left out\. Seller B is the only confirmed total/);
    assert.equal(await typed.getAttribute('aria-invalid'), 'true');
    const why = await typed.getAttribute('aria-describedby');
    assert.match(await page.locator('#' + why).innerText(), /Could not read this amount\..*219\.00/);
    await audit(page);
    const protection = page.getByLabel('Include extra protection');
    await protection.check();
    const plan = rows.first().getByRole('textbox', { name: /^Extra protection/ });
    await plan.fill('29,90');
    await plan.press('Enter');
    assert.equal(await plan.getAttribute('aria-invalid'), 'true');
    await plan.fill('');
    await protection.uncheck();
    await typed.fill('US$219');
    assert.equal(await typed.getAttribute('aria-invalid'), null);
    // Leaving the field shortens the result at the end of the page. The click in progress still
    // lands, and no blank space stays behind it.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.getByLabel('Include extra protection').click();
    assert.equal(await page.getByLabel('Include extra protection').isChecked(), true);
    assert.equal(await decision.evaluate(element => element.style.minHeight), '');
    await page.getByLabel('Include extra protection').uncheck();
    await typed.press('Enter');
    assert.match(await decision.innerText(), /^Seller A has the lowest confirmed total at \$219\.00/);
    await rows.first().getByLabel('Offer status').selectOption('unavailable');
    assert.match(await decision.innerText(), /Seller B is the only confirmed total at \$229\.00/);
    await audit(page);
    for (const id of ['sony-a7-v', 'nord-electro-7-hp']) {
      await page.goto(preview + '/cards/' + id);
      await audit(page);
      await page.goto(local + '/cards/' + id + '/compare');
      await page.locator('#automatic-comparison:visible').waitFor();
      assert.match(await page.locator('#research-privacy').innerText(), /Perplexity Search.*ZIP/);
      const previous = id === 'sony-a7-v' ? 0 : 1;
      assert.equal(reads, previous);
      await page.locator('#check-retailers:enabled').click();
      await page.getByText(/Listed out of stock/).waitFor();
      assert.match(await page.locator('#retailer-results').innerText(), /EUR\s2,400/);
      assert.equal(await rows.first().getByLabel('Checkout total').inputValue(), '');
      if (id === 'nord-electro-7-hp') {
        await compareNordListings(page, rows, decision);
      } else {
        await page.getByRole('button', { name: 'Find buying options' }).click();
        // The advice folded under each seller is part of the printed record.
        const advice = page.locator('.research-results details li').first();
        await advice.waitFor({ state: 'attached' });
        assert.equal(await advice.isVisible(), false);
        await page.emulateMedia({ media: 'print' });
        assert.equal(await advice.isVisible(), true);
        assert.equal(await page.locator('main button:visible').count(), 0);
        await page.emulateMedia({ media: 'screen' });
        await page.locator('.research-results').getByRole('button', { name: /Compare this listing/i }).click();
        assert.match(await rows.first().innerText(), /Canon EOS R6 Mark III/);
        assert.match(await rows.first().innerText(), /Searched .*2026/);
        assert.match(await rows.first().innerText(), /Estimate only · unverified product page/);
        assert.equal(await rows.first().getByLabel('Checkout total').isVisible(), false);
        // Checkout fields a row hides on screen stay off paper too.
        await page.emulateMedia({ media: 'print' });
        assert.equal(await rows.first().getByLabel('Checkout total').isVisible(), false);
        assert.equal(await rows.first().getByLabel('Offer status').isVisible(), false);
        await page.emulateMedia({ media: 'screen' });
      }
      assert.equal(reads, id === 'nord-electro-7-hp' ? 5 : 1);
      await audit(page, false);
    }
    assert.deepEqual(errors, []);
  });
}
