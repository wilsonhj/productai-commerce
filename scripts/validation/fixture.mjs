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
      '/reader/shortlist-quotes.js', '/reader/shortlist-quotes.css', '/shortlist/model.js', '/shortlist/examples.js']) {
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
  // The masthead label covers the whole page. A worksheet with research enabled repeats it in that section.
  if (fixture) assert.equal(await page.locator('.masthead .fixture-label').innerText(), 'Example data');
  else assert.equal(await page.locator('.fixture-label').count(), 0);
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
  assert.match(await section.locator('[data-results]').innerText(), /Unverified/);
  await audit(page, false);

  // The check is approved for Sony. Switching to Canon while it is running
  // must still withdraw the matching Sony quote without filling Canon's panel.
  await page.getByRole('button', { name: 'Camera bodies' }).click();
  await market.selectOption('US');
  await compareWrittenQuotes(page, true);
  await preview.click();
  await approve.waitFor();
  const arrived = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await page.route('**/api/shortlist/check', async route => {
    const response = await route.fetch();
    arrived.resolve();
    await resume.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await approve.click();
  await arrived.promise;
  await section.locator('[name=candidate]').selectOption('canon-r6-iii');
  resume.resolve();
  await page.locator('.quote-brief').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.quote-rank').count(), 0);
  assert.equal(await section.locator('[data-results]').innerText(), '');
  assert.equal(dispatched.length, 3);

  const results = section.locator('[data-results]');
  const intent = section.locator('[name=intent]');
  const search = section.locator('[value=search]');
  const run = async () => {
    await preview.click();
    await approve.click();
    await section.getByText(/Check complete/).waitFor();
  };
  await section.locator('[name=candidate]').selectOption('sony-a7-v');
  await search.check();
  await run();
  assert.match(await results.innerText(), /Listed sold out online/);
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
    await button('Add configurations').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: extra }).check();
    await button('Add selected').click();
    assert.match(await baseline.innerText(), extra);
    assert.equal(await peer.isVisible(), false);
    await audit(page);
  }
  if (!mobile) await checkWideComparison(page);
  page.off('request', track);
  assert.deepEqual(requests, [], 'shortlist actions stay in the tab');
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

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test('Chromium keyboard and accessibility at ' + viewport.width, async t => {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
    // Use the live profile with entirely local doubles. No API keys, external requests or carts.
    let reads = 0;
    const dispatched = [];
    const demo = createApp({
      shortlistResearch: {
        apiKey: 'example-only',
        fetch: async url => {
          const host = new URL(url).hostname;
          dispatched.push(host);
          if (host === 'api.perplexity.ai') return Response.json({ results: [{ url: 'https://procam.com/pickup' }] });
          if (host === 'procam.com' && dispatched.filter(item => item === host).length <= 2) {
            const product = {
              '@type': 'Product', sku: 'ILCE7M5/B',
              offers: { '@type': 'Offer', priceCurrency: 'USD', price: 120, availability: 'https://schema.org/OutOfStock' },
            };
            return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>',
              { headers: { 'Content-Type': 'text/html' } });
          }
          return new Response('', { status: 503 });
        },
      },
      mode: 'live', deals: fixtureDeals, comparison: {
        mode: 'live', provider: 'perplexity',
        lookup: async () => { throw new Error('Unexpected search'); },
        snapshots: async () => {
          reads++;
          return [{ merchant: 'example.org', url: 'https://example.org/product', currency: 'EUR',
            priceCents: 240000, stock: 'out_of_stock', checkedAt: '2026-01-01T01:00:00Z' }];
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
      assert.equal(reads, previous + 1);
      await audit(page, false);
    }
    assert.deepEqual(errors, []);
  });
}
