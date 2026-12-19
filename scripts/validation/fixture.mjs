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
  for (const charge of ['shipping', 'tax', 'fees', 'duty']) {
    await eu.locator('[name="' + charge + '"]').fill('0');
  }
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

  await us.locator('[name="match"]').check();
  await us.getByLabel('Offer status').selectOption('confirmed');
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);
  await us.locator('[name="approved"]').check();
  assert.match(await decision.innerText(), /example\.com is the only confirmed total/);
  await us.getByLabel('Checkout total').fill('2650');
  await us.getByLabel('Checkout total').blur();
  assert.equal(await us.locator('[name="approved"]').isChecked(), false);
  assert.doesNotMatch(await decision.innerText(), /only confirmed total/);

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
    await page.locator('#check-retailers:enabled').waitFor();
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
  await page.locator('#automatic-comparison button[type="submit"]:enabled').waitFor();
  assert.equal(await shortlist.count(), 0, 'a late response cannot recommend a sold-out listing');
  await copySearch.click();
  const duplicate = rows.nth(4);
  assert.equal(await duplicate.getByLabel('Offer status').isDisabled(), true);
  assert.match(await duplicate.innerText(), /last known status is out of stock/i);
  // An inconclusive response cannot overturn the last known stock observation.
  await refresh();
  assert.equal(await duplicate.getByLabel('Offer status').isDisabled(), true);
  assert.match(await decision.innerText(), /last known status is out of stock/i);
  await refresh();
  assert.equal(await duplicate.getByLabel('Offer status').isDisabled(), false);
  assert.equal(await duplicate.getByLabel('Offer status').inputValue(), 'pending');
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
  assert.match(await decision.innerText(), /example\.com \(Option 2\) is the only confirmed total/);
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
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test('Chromium keyboard and accessibility at ' + viewport.width, async t => {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
    // Use the live profile with entirely local doubles. No API keys, external requests or carts.
    let reads = 0;
    const demo = createApp({
      mode: 'live', deals: fixtureDeals, comparison: {
        mode: 'live', provider: 'perplexity',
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
          }],
        }),
        snapshots: async () => {
          reads++;
          const checkedAt = new Date(Date.UTC(2026, 0, 1, reads)).toISOString();
          return [
            { merchant: 'example.org', url: 'https://example.org/product', currency: 'EUR',
              priceCents: 240000, stock: 'in_stock', checkedAt },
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
      if (id === 'nord-electro-7-hp') {
        await compareNordListings(page, rows, decision);
      } else {
        await page.getByRole('button', { name: 'Find buying options' }).click();
        await page.locator('.research-results').getByRole('button', { name: /Compare this listing/i }).click();
        assert.match(await rows.first().innerText(), /Canon EOS R6 Mark III/);
        assert.match(await rows.first().innerText(), /Searched .*2026/);
        assert.match(await rows.first().innerText(), /Estimate only · unverified product page/);
        assert.equal(await rows.first().getByLabel('Checkout total').isVisible(), false);
      }
      assert.equal(reads, id === 'nord-electro-7-hp' ? 5 : 1);
      await audit(page, false);
    }
    assert.deepEqual(errors, []);
  });
}
