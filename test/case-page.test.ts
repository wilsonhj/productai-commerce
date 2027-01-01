import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { caseSettings } from '../src/case-settings.ts';
import type { Deals } from '../src/contract.ts';
import { startApp } from './fixtures/http.ts';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/cases/${name}`, import.meta.url), 'utf8'));
// A deals adapter that fails the test if a page makes a provider call.
const noProvider: Deals = {
  async lookup() { throw new Error('a case page must make no provider call'); },
  async report() { throw new Error('a case page must make no provider call'); },
};

function caseDir(t: TestContext, files: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  return dir;
}
async function casesApp(t: TestContext, files: Record<string, unknown>) {
  return startApp(t, { mode: 'fixture', deals: noProvider, cases: { dir: caseDir(t, files) } });
}
const page = async (app: Awaited<ReturnType<typeof casesApp>>, path: string) => {
  const response = await app.request(path);
  return { status: response.status, type: response.headers.get('content-type') ?? '', html: await response.text() };
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

test('the case list names each case and its purchase date, and lists an unreadable file without its contents', async t => {
  const app = await casesApp(t, { 'espresso.json': fixture('espresso-example.json'), 'macbook.json': fixture('macbook-2026-12-12.json'), 'broken.json': '{"id":', 'notes.txt': 'ignored' });
  const { status, type, html } = await page(app, '/cases');
  assert.equal(status, 200);
  assert.match(type, /^text\/html/);
  const shown = text(html);
  assert.match(shown, /Dual-boiler espresso machine .*Dec 15, 2026/);
  assert.match(shown, /MacBook Pro 16-inch, M5 Pro, 24GB memory, 1TB storage .*Dec 12, 2026/);
  assert.match(html, /href="\/cases\/espresso"/);
  assert.match(shown, /broken\.json .*cannot be read/);
  assert.doesNotMatch(shown, /notes/);
});

test('the case list keeps every file and sorts by purchase date across batches', async t => {
  const c = fixture('espresso-example.json');
  const files = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`a-${i}.json`, c]));
  files['z-last.json'] = { ...c, context: { ...c.context, purchaseOn: '2026-12-31' } };
  const app = await casesApp(t, files);
  const { html, status } = await page(app, '/cases');
  assert.equal(status, 200);
  const links = [...html.matchAll(/href="(\/cases\/[^"]+)"/g)].map(match => match[1]);
  assert.equal(links.length, 201);
  assert.equal(links[0], '/cases/z-last');
});

test('with confirmed totals the page leads with the first choice, the fallback and the difference', async t => {
  const app = await casesApp(t, { 'espresso.json': fixture('espresso-example.json') });
  const shown = text((await page(app, '/cases/espresso')).html);
  const decision = shown.slice(shown.indexOf('Decision'), shown.indexOf('Every way to buy'));
  assert.match(decision, /Buy from Kitchen A for \$1,616\.95\./);
  assert.match(decision, /Fallback: Maker direct at \$1,890\.27, \$273\.32 more\./);
  assert.ok(shown.indexOf('Decision') < shown.indexOf('Every way to buy'), 'the decision comes before the rows');
});

test('without a fallback the decision names what a lower confirmed total is waiting for', async t => {
  const stale = fixture('espresso-example.json');
  stale.evidence.old = { ...stale.evidence['e-quotes'], id: 'old', observedAt: '2026-12-13T17:00:00Z' };
  stale.paths[0].fulfilment.evidence = 'old';
  const credit = fixture('espresso-example.json');
  credit.evidence.weak = { ...credit.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  credit.paths[0].lines.push({ kind: 'credit', cents: 49900, status: 'confirmed', redeem: 'same_transaction', evidence: 'weak' });
  const alone = fixture('espresso-example.json');
  alone.paths = alone.paths.filter((p: { id: string }) => p.id === 'maker-direct' || p.id === 'shop-c');
  const app = await casesApp(t, { 'stale.json': stale, 'credit.json': credit, 'alone.json': alone });
  const decision = async (id: string) => {
    const shown = text((await page(app, `/cases/${id}`)).html);
    return shown.slice(shown.indexOf('Decision'), shown.indexOf('Every way to buy'));
  };
  for (const [id, waits] of [['stale', /Recheck stock with the seller\. The observation is over 24 hours old\./], ['credit', /Confirm the credit and redemption terms with the seller\./]] as const) {
    const shown = await decision(id);
    assert.match(shown, /Buy from Maker direct for \$1,890\.27\. No other way to buy can be ranked yet, so there is no fallback\. \$200\.00 credit, paid later\. Kitchen A/, id);
    assert.match(shown, /Kitchen A has a lower confirmed total, \$1,616\.95, but is not ranked yet\./, id);
    assert.match(shown, waits, id);
    assert.doesNotMatch(shown, /No other total is confirmed|Outlet|Club/, id);
  }
  // With no other confirmed total, the page still says so.
  assert.match(await decision('alone'), /Buy from Maker direct for \$1,890\.27\. No other total is confirmed, so there is no fallback yet\./);
});

test('each path has one row with its total or the reason it is held back', async t => {
  const app = await casesApp(t, { 'espresso.json': fixture('espresso-example.json') });
  const shown = text((await page(app, '/cases/espresso')).html);
  for (const expected of [
    /Kitchen A .*\$1,616\.95 .*First choice/,
    /Maker direct .*\$1,890\.27 \$200\.00 credit, paid later Fallback/,
    /Big Box .*Price match to Kitchen A .*Excluded on Dec 15, 2026 by its rule/,
    /Outlet .*Open box .*A different item or condition/,
    /Club .*Sold out/,
    /Shop C Direct — Missing: plan/,
  ]) assert.match(shown, expected);
});

test('with only estimated totals the page names a provisional leader and the lines to confirm, and states no saving', async t => {
  const app = await casesApp(t, { 'macbook.json': fixture('macbook-2026-12-12.json') });
  const shown = text((await page(app, '/cases/macbook')).html);
  const decision = shown.slice(shown.indexOf('Decision'), shown.indexOf('Every way to buy'));
  assert.match(decision, /No total is confirmed yet\./);
  assert.match(decision, /Best Buy leads at \$3,291\.36 until checkout confirms the fee\./);
  assert.match(decision, /\$2,191\.36 at checkout after a \$1,100\.00 credit taken in the same transaction\./);
  assert.doesNotMatch(decision, /\bmore\b|\bless\b|sav/i);
  assert.match(shown, /Micro Center .*\$3,291\.36 .*Until checkout confirms the fee and tax/);
});

test('rows follow the ranking: confirmed in order, then provisional in order, then the rest in file order', async t => {
  const app = await casesApp(t, { 'macbook.json': fixture('macbook-2026-12-12.json'), 'espresso.json': fixture('espresso-example.json') });
  const order = async (path: string, sellers: string[]) => {
    const shown = text((await page(app, path)).html);
    const rows = shown.slice(shown.indexOf('Store codes'));
    return sellers.map(s => rows.indexOf(s));
  };
  // The MacBook file lists Micro Center first, but the Best Buy price match leads provisionally.
  const [match, micro, direct] = await order('/cases/macbook', ['Price match to Micro Center', 'Micro Center Direct', 'Best Buy Direct']);
  assert.ok(match < micro && micro < direct, `${match} ${micro} ${direct}`);
  const [kitchen, maker, bigBox] = await order('/cases/espresso', ['Kitchen A', 'Maker direct', 'Big Box']);
  assert.ok(kitchen < maker && maker < bigBox);
});

test('a row for a different item names that listing\'s part number', async t => {
  const app = await casesApp(t, { 'macbook.json': fixture('macbook-2026-12-12.json') });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /Price match, part number MJ2G4LL\/A .*A different item or condition/);
  assert.match(shown, /Direct, Open box, part number MMFA4LL\/A/);
  // The item's own part number is not repeated on every matching row.
  assert.doesNotMatch(shown, /Direct, part number MJ2W4LL\/A/);
});

test('a store check kept in the case is shown with its date and the store-level scope', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.platform = { stores: {
    'bestbuy.example': { check: { verdict: 'VERIFIED_OK', workingCount: 1, lastTestedAt: '2026-12-05T03:48:04Z', stale: false }, checkedAt: '2026-12-15T08:00:00Z' },
    'microcenter.example': { check: null, checkedAt: '2026-12-15T08:00:00Z' },
  } };
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /SimplyCodes: 1 working code, last tested Dec 5, 2026/);
  assert.match(shown, /Savings checks cover the store\. Confirm whether this product qualifies at checkout\./);
  // A failed check is never shown as zero codes.
  assert.doesNotMatch(shown, /0 working codes/);
});

test('an estimated credit paid later is labelled as an estimate, and the confirmed total is kept', async t => {
  const espresso = fixture('espresso-example.json');
  espresso.paths.find((p: { id: string }) => p.id === 'maker-direct').lines.find((l: { kind: string }) => l.kind === 'credit').status = 'estimated';
  const app = await casesApp(t, { 'espresso.json': espresso });
  const shown = text((await page(app, '/cases/espresso')).html);
  assert.match(shown, /Maker direct Direct \$1,890\.27 \$200\.00 credit, paid later, an estimate Fallback/);
  // With the credit confirmed, it carries no such label.
  const confirmed = await casesApp(t, { 'espresso.json': fixture('espresso-example.json') });
  assert.match(text((await page(confirmed, '/cases/espresso')).html), /\$200\.00 credit, paid later Fallback/);
});

test('a credit redeemable elsewhere is separate from later payments and checkout cash', async t => {
  const c = fixture('espresso-example.json');
  c.paths[0].lines.push({ kind: 'credit', redeem: 'same_transaction', at: 'other.example', cents: 5000, status: 'confirmed', evidence: 'e-quotes' });
  const app = await casesApp(t, { 'credit.json': c });
  const shown = text((await page(app, '/cases/credit')).html);
  assert.match(shown, /\$50.00 credit, redeemable at another seller/);
  assert.doesNotMatch(shown, /\$50.00 credit, paid later|\$1,566.95/);
});

test('an unknown rebate leaves the known checkout credit visible', async t => {
  const c = fixture('espresso-example.json');
  c.paths[0].lines.push(
    { kind: 'credit', redeem: 'same_transaction', cents: 5000, status: 'confirmed', evidence: 'e-quotes' },
    { kind: 'credit', redeem: 'later', cents: null, status: 'unknown', evidence: 'e-quotes' },
  );
  const app = await casesApp(t, { 'credit.json': c });
  const shown = text((await page(app, '/cases/credit')).html);
  assert.match(shown, /Buy from Kitchen A for \$1,616.95/);
  assert.match(shown, /\$1,566.95 at checkout after a \$50.00 credit/);
  assert.match(shown, /Credit amount not yet known, paid later/);
});

test('a same-transaction credit larger than the total is not shown as a credit paid later', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.paths.find((p: { id: string }) => p.id === 'bb-match').lines.find((l: { kind: string }) => l.kind === 'credit').cents = 400000;
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  const row = shown.slice(shown.indexOf('Best Buy Price match to Micro Center'), shown.indexOf('Micro Center Direct'));
  assert.doesNotMatch(row, /paid later/);
  assert.match(row, /\$0\.00 at checkout after a \$3,291\.36 credit taken in the same transaction; the credit is \$708\.64 more than this total/);
});

test('a credit of unknown amount is named, and a confirmed credit beside it is still shown', async t => {
  const espresso = fixture('espresso-example.json');
  const maker = espresso.paths.find((p: { id: string }) => p.id === 'maker-direct');
  const credit = maker.lines.find((l: { kind: string }) => l.kind === 'credit');
  Object.assign(credit, { cents: null, status: 'unknown' });
  const app = await casesApp(t, { 'espresso.json': espresso });
  assert.match(text((await page(app, '/cases/espresso')).html), /Maker direct Direct \$1,890\.27 Credit amount not yet known Fallback/);
  maker.lines.push({ ...credit, cents: 5000, status: 'confirmed' });
  const mixed = await casesApp(t, { 'espresso.json': espresso });
  assert.match(text((await page(mixed, '/cases/espresso')).html), /Maker direct Direct \$1,890\.27 \$50\.00 credit, and another credit whose amount is not yet known Fallback/);
});

test('a saved checkout lookup brings the store-level scope sentence even without a store check', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  const scope = /Savings checks cover the store\. Confirm whether this product qualifies at checkout\./;
  const without = await casesApp(t, { 'macbook.json': macbook });
  assert.doesNotMatch(text((await page(without, '/cases/macbook')).html), scope);
  macbook.evidence['codes:bestbuy'] = { id: 'codes:bestbuy', source: 'simplycodes', url: null, observedAt: '2026-12-12T18:00:00Z', text: 'SimplyCodes checkout lookup for bestbuy.example: 1 code offer.' };
  const withLookup = await casesApp(t, { 'macbook.json': macbook });
  assert.match(text((await page(withLookup, '/cases/macbook')).html), scope);
});

test('a withheld checkout note keeps its structured provider date and never reveals the note', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.destination = { country: 'AU', postalCode: '2026' };
  const checkedAt = '2026-12-12T18:00:00Z';
  const evidence = 'codes:bestbuy';
  c.evidence[evidence] = { id: evidence, source: 'simplycodes', url: null, observedAt: checkedAt,
    text: 'SimplyCodes checkout lookup for bestbuy.example. Private note. SimplyCodes evidence dated Dec 2, 2026.' };
  c.platform = { lookups: { 'bestbuy.example': {
    state: 'offers', offers: 1, channels: ['web'], checkedAt, evidence, evidenceAt: '2026-12-02',
  } } };
  const missing = structuredClone(c);
  delete missing.platform.lookups['bestbuy.example'].evidenceAt;
  const app = await casesApp(t, { 'book.json': c, 'missing.json': missing });
  const shown = text((await page(app, '/cases/book')).html);
  assert.match(shown, /SimplyCodes , Dec 12, 2026: Withheld: this may contain your postal code.*SimplyCodes evidence dated Dec 2, 2026/);
  assert.doesNotMatch(shown, /Private note|checkout lookup for/);
  const noDate = text((await page(app, '/cases/missing')).html);
  assert.match(noDate, /SimplyCodes , Dec 12, 2026: Withheld/);
  assert.doesNotMatch(noDate, /Dec 2, 2026|Private note|checkout lookup for/);
});

test('a positive store check with no count is shown as positive', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.platform = { stores: {
    'bestbuy.example': { check: { verdict: 'VERIFIED_OK', workingCount: null, lastTestedAt: '2026-12-05T03:48:04Z', stale: false }, checkedAt: '2026-12-15T08:00:00Z' },
    'microcenter.example': { check: { verdict: 'CONFIDENT_NO', workingCount: 0, lastTestedAt: '2026-11-17T00:00:00Z', stale: false }, checkedAt: '2026-12-15T08:00:00Z' },
  } };
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /SimplyCodes: codes listed as working, last tested Dec 5, 2026/);
  assert.match(shown, /SimplyCodes: no working codes in its last checks, last tested Nov 17, 2026/);
  assert.equal(shown.match(/no working codes/g)?.length, 1);
});

test('an untested store record keeps its test date and out-of-date warning', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.platform = { stores: {
    'bestbuy.example': { check: { verdict: 'UNTESTED', workingCount: null, lastTestedAt: '2026-11-20T00:00:00Z', stale: true }, checkedAt: '2026-12-15T08:00:00Z' },
  } };
  const app = await casesApp(t, { 'macbook.json': macbook });
  assert.match(text((await page(app, '/cases/macbook')).html), /SimplyCodes has no claim either way for this store, last tested Nov 20, 2026 \(may be out of date\)/);
});

test('an out-of-date negative store check makes no claim either way and keeps its test date', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.platform = { stores: {
    'bestbuy.example': { check: { verdict: 'CONFIDENT_NO', workingCount: 0, lastTestedAt: '2026-10-25T00:00:00Z', stale: true }, checkedAt: '2026-12-15T08:00:00Z' },
  } };
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /SimplyCodes has no claim either way for this store, last tested Oct 25, 2026 \(may be out of date\)/);
  assert.doesNotMatch(shown, /no working codes/);
});

test('a positive store check that counts zero codes keeps the positive wording', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.platform = { stores: {
    'bestbuy.example': { check: { verdict: 'VERIFIED_OK', workingCount: 0, lastTestedAt: '2026-12-05T03:48:04Z', stale: false }, checkedAt: '2026-12-15T08:00:00Z' },
  } };
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /SimplyCodes: 0 working codes, last tested Dec 5, 2026/);
  assert.doesNotMatch(shown, /no working codes/);
});

test('a price-match path links to a counter page with the competitor, part number, price and dated stock', async t => {
  const app = await casesApp(t, { 'macbook.json': fixture('macbook-2026-12-12.json') });
  const { html } = await page(app, '/cases/macbook');
  assert.match(html, /href="\/cases\/macbook\/counter\/bb-match"/);
  const counter = await page(app, '/cases/macbook/counter/bb-match');
  assert.equal(counter.status, 200);
  const shown = text(counter.html);
  assert.match(shown, /Price match request/);
  assert.match(shown, /Stock assessed at the end of Dec 12, 2026 \(UTC\)/);
  assert.match(shown, /Match Micro Center at \$3,049\.99/);
  assert.match(shown, /Part number MJ2W4LL\/A/);
  assert.match(shown, /Ready for pickup at Tustin, observed Dec 12, 2026/);
  assert.match(shown, /no competitor matching from the Thursday before Thanksgiving through Cyber Monday/);
  assert.match(shown, /Not matched Nov 19, 2026 to Nov 30, 2026/);
  for (const path of ['/cases/macbook/counter/mc-tustin', '/cases/macbook/counter/nowhere']) assert.equal((await page(app, path)).status, 404, path);
});

test('price-match links and direct visits require matching items, dated stock and two eligible paths', async t => {
  const changes: Record<string, (c: ReturnType<typeof fixture>) => void> = {
    'wrong-model': c => { c.paths[0].offered.mpn = 'OTHER'; },
    'different-configuration': c => {
      c.item.variant.configuration = c.paths[1].offered.variant.configuration = '24GB';
      c.paths[0].offered.variant.configuration = '16GB';
    },
    'conflicting-listings': c => {
      c.paths[1].offered.variant.configuration = '24GB';
      c.paths[0].offered.variant.configuration = '16GB';
    },
    'unresolved': c => { delete c.paths[1].offered.mpn; },
    'self': c => { c.paths[1].matches = 'bb-match'; },
    'no-competitor': c => { delete c.paths[1].matches; },
    'circular': c => { c.paths[0].channel = 'price_match'; c.paths[0].matches = 'bb-match'; },
    'sold-out': c => { c.paths[0].fulfilment.stock = 'sold_out'; },
    'order-only': c => { c.paths[0].fulfilment.stock = 'orderable'; },
    'unchecked': c => { c.paths[1].fulfilment.stock = 'unknown'; },
    'same-seller': c => { c.paths[0].domain = 'www.' + c.paths[1].domain; },
    'spaced-name': c => { c.paths[1].seller = 'Micro  Center'; },
    'one-region': c => { c.paths[0].offered.variant.region = 'Japan'; },
    'one-page': c => {
      // The private suffix makes each S3 tenant its own registrable domain.
      c.paths[0].domain = 'spec-example.s3.amazonaws.com';
      c.paths[1].domain = 'amazonaws.com';
      Object.assign(c.evidence['e-notes'], { source: 'page', url: 'https://spec-example.s3.amazonaws.com/offer' });
    },
    'later-stock': c => {
      c.context.asOf = '2026-12-12T12:00:00Z';
      c.evidence['e-notes'].observedAt = '2026-12-12T12:00:00.000500Z';
    },
    'sibling-stores': c => {
      c.paths[0].domain = 'pickup.seller.example';
      c.paths[1].domain = 'shop.seller.example';
    },
    'blackout-start': c => { c.context.purchaseOn = '2026-11-19'; },
    'blackout-end': c => { c.context.purchaseOn = '2026-11-30'; },
    'future-rule': c => { c.paths[0].eligibility.effectiveOn = '2026-12-13'; },
    'pending': c => { c.paths[1].eligibility.state = 'pending'; },
    'import': c => { c.paths[0].channel = 'import'; },
  };
  const files = Object.entries(changes).map(([name, change]) => {
    const c = fixture('macbook-2026-12-12.json');
    change(c);
    return [name + '.json', c];
  });
  const app = await casesApp(t, Object.fromEntries(files));
  for (const name of Object.keys(changes)) {
    const path = '/cases/' + name;
    const summary = await page(app, path);
    assert.equal(summary.status, 200, name);
    assert.ok(!summary.html.includes('/counter/bb-match'), name);
    assert.doesNotMatch(text(summary.html), /Best Buy leads at \$3,291\.36/, name);
    if (name === 'sold-out') assert.match(text(summary.html), /Price match unavailable/);
    assert.equal((await page(app, path + '/counter/bb-match')).status, 404, name);
  }
});

test('a malformed observation date invalidates the case and its counter sheet', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.evidence['e-notes'].observedAt = 'undated';
  const app = await casesApp(t, { 'book.json': c });
  for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
    const { status, html } = await page(app, path);
    assert.equal(status, 422, path);
    assert.ok(!html.includes('/counter/bb-match'));
  }
});

test('the price-match sheet marks the competitor price as an estimate until it is confirmed', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  const line = macbook.paths.find((p: { id: string }) => p.id === 'mc-tustin').lines.find((l: { kind: string }) => l.kind === 'item');
  line.status = 'estimated';
  const app = await casesApp(t, { 'macbook.json': macbook });
  const decision = text((await page(app, '/cases/macbook')).html);
  assert.match(decision, /Confirm the competitor’s item price and discounts/);
  const shown = text((await page(app, '/cases/macbook/counter/bb-match')).html);
  assert.match(shown, /Match Micro Center at \$3,049\.99, an estimate: confirm the competitor's price before asking/);
  assert.doesNotMatch(shown, /Match Micro Center at \$3,049\.99 /);
});

test('postal matches withhold the field on every case page without rewriting the decision or other fields', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.destination.postalCode = '92780';
  c.item.name = 'Private name X92780Y';
  c.evidence['e-notes'].text = 'Private note. Paid $9.27, 80 items.';
  c.evidence['e-notes'].url = 'https://shop.example/private/zip-92%25252525780';
  c.paths.find((p: { id: string }) => p.id === 'mc-tustin').fulfilment.place = 'Private pickup ٩٢_٧٨٠';
  c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.rule = 'Private rule 92, 780';
  const app = await casesApp(t, { 'book.json': c });
  for (const path of ['/cases', '/cases/book', '/cases/book/counter/bb-match']) {
    const { html, status } = await page(app, path);
    assert.equal(status, 200);
    assert.doesNotMatch(html, /Private (name|note|pickup|rule)|shop\.example\/private|92780|٩٢_٧٨٠|9\.27, 80/);
    assert.match(text(html), /Withheld: this may contain your postal code/);
    if (path !== '/cases') assert.match(text(html), /MJ2W4LL\/A/);
    if (path.includes('counter')) assert.match(text(html), /Match Micro Center at \$3,049\.99/);
  }
});

test('identifiers keep embedded digits but withhold standalone postal tokens on the case and sheet', async t => {
  for (const [mpn, gtin, hide] of [
    ['MX2026LL/A', '1202601', false], ['Ω2026', '20260', false],
    ['MX-20_26/A', '2026', true], ['MX-%32%30%32%36/A', '２０２６', true],
  ] as const) {
    const c = fixture('macbook-2026-12-12.json');
    c.context.destination = { country: 'AU', postalCode: '2026' };
    for (const path of c.paths) if (path.offered.mpn === c.item.mpn) path.offered.mpn = mpn;
    c.item.mpn = mpn;
    c.item.gtin = gtin;
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      const expected = 'Withheld: this may contain your postal code';
      assert.ok(text(html).includes('Part number ' + (hide ? expected : mpn)), mpn);
      if (path === '/cases/book') assert.ok(text(html).includes('GTIN ' + (hide ? expected : gtin)), gtin);
    }
  }
});

test('the postal code never appears on a page', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination.postalCode = '92780';
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases', '/cases/macbook', '/cases/macbook/counter/bb-match']) assert.doesNotMatch((await page(app, path)).html, /92780/, path);
});

test('the postal code is withheld where free text or the competitor domain repeats it', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination.postalCode = '92780';
  macbook.item.name += ' near %39%32%37%38%30';
  macbook.evidence['e-notes'].text = 'Checkout tax quote for ZIP 92780.';
  const bb = macbook.paths.find((p: { id: string }) => p.id === 'bb-match');
  macbook.paths.find((p: { id: string }) => p.id === bb.matches).domain = '92780.shop.example';
  bb.eligibility.rule = `${bb.eligibility.rule} Local stores near 92780 only.`;
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases', '/cases/macbook', '/cases/macbook/counter/bb-match']) {
    const { html } = await page(app, path);
    assert.doesNotMatch(html, /92780|%39%32%37%38%30/, path);
  }
  assert.doesNotMatch(text((await page(app, '/cases/macbook')).html), /Checkout tax quote for ZIP/);
  assert.match(text((await page(app, '/cases/macbook/counter/bb-match')).html), /Micro Center \(Withheld: this may contain your postal code\)/);
  // A digit sequence in a note is free text even if it resembles an order number.
  macbook.evidence['e-notes'].text = 'Order 1927805 placed.';
  const other = await casesApp(t, { 'macbook.json': macbook });
  assert.doesNotMatch(text((await page(other, '/cases/macbook')).html), /Order 1927805/);
});

test('a postal code with a space is withheld in a link address too, however the space is written', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'GB', postalCode: 'SW1A 1AA' };
  macbook.evidence['e-notes'].url = 'https://shop.example/stores/SW1A%201AA';
  macbook.evidence['e-store'] = { id: 'e-store', source: 'page', url: 'https://shop.example/near/sw1a+1aa', observedAt: '2026-12-12T18:00:00Z', text: 'Store page for SW1A 1AA.' };
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases/macbook', '/cases/macbook/counter/bb-match']) {
    const { html } = await page(app, path);
    assert.doesNotMatch(html, /sw1a(?:\s|%20|\+|-)*1aa/i, path);
  }
});

test('a postal code after an encoded separator in a link address is withheld on the page and the sheet', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'US', region: 'CA', postalCode: '92780' };
  macbook.evidence['e-notes'].url = 'https://www.bestbuy.com/site/stores/Tustin%20CA%2092780';
  macbook.evidence['e-store'] = { id: 'e-store', source: 'page', url: 'https://shop.example/near/zip%3D92780/list', observedAt: '2026-12-12T18:00:00Z', text: 'Store page.' };
  const bb = macbook.paths.find((p: { id: string }) => p.id === 'bb-match');
  bb.eligibility.evidence = 'e-notes';
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases/macbook', '/cases/macbook/counter/bb-match']) assert.doesNotMatch((await page(app, path)).html, /92780/, path);
  // URLs receive the same whole-field check even inside a longer number.
  macbook.evidence['e-notes'].url = 'https://shop.example/orders/%201927805';
  const other = await casesApp(t, { 'macbook.json': macbook });
  assert.doesNotMatch((await page(other, '/cases/macbook')).html, /%201927805/);
});

test('a postal code stored without its space is withheld where it is written with one', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'GB', postalCode: 'SW1A1AA' };
  const bb = macbook.paths.find((p: { id: string }) => p.id === 'bb-match');
  bb.eligibility.rule = `${bb.eligibility.rule} Collect at the SW1A 1AA store.`;
  macbook.evidence['e-notes'].text = 'Store near sw1a-1aa.';
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases/macbook', '/cases/macbook/counter/bb-match']) assert.doesNotMatch((await page(app, path)).html, /sw1a[\s-]*1aa/i, path);
});

test('a postal code joined to letters is withheld on the page and the sheet, in text and in a link address', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'US', region: 'CA', postalCode: '92780' };
  macbook.evidence['e-notes'].text = 'Store CA92780 page; ZIP92780 tax quote.';
  macbook.evidence['e-notes'].url = 'https://shop.example/stores/CA92780';
  const bb = macbook.paths.find((p: { id: string }) => p.id === 'bb-match');
  bb.eligibility.evidence = 'e-notes';
  const app = await casesApp(t, { 'macbook.json': macbook });
  for (const path of ['/cases/macbook', '/cases/macbook/counter/bb-match']) assert.doesNotMatch((await page(app, path)).html, /92780/, path);
  // Only dedicated identifier fields get the standalone exception.
  macbook.evidence['e-notes'].text = 'Order 1927805 and SKU 927801 placed.';
  macbook.evidence['e-notes'].url = null;
  const other = await casesApp(t, { 'macbook.json': macbook });
  assert.doesNotMatch(text((await page(other, '/cases/macbook')).html), /1927805|927801/);
});

test('a part number containing a short postal code stays intact while a matching note is withheld', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'AU', postalCode: '2026' };
  macbook.item.mpn = 'MX2026LL/A';
  for (const p of macbook.paths) if (p.offered.mpn === 'MJ2W4LL/A') p.offered.mpn = 'MX2026LL/A';
  macbook.evidence['e-notes'].text = 'FY2026 model, sold as Sony A2026 too. Delivery quote for 2026.';
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.match(shown, /MX2026LL\/A/);
  assert.doesNotMatch(shown, /FY2026|Sony A2026|Delivery quote for/);
  assert.match(text((await page(app, '/cases/macbook/counter/bb-match')).html), /Part number MX2026LL\/A/);
});

test('a long postal code is withheld wherever letters touch it, but a part number keeps its own characters', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'GB', postalCode: 'SW1A.1AA' };
  macbook.evidence['e-notes'].text = 'Store GBSW1A1AA and SW1A 1AA.';
  const app = await casesApp(t, { 'macbook.json': macbook });
  assert.doesNotMatch((await page(app, '/cases/macbook')).html, /sw1a[\s.]*1aa/i);
  const us = fixture('macbook-2026-12-12.json');
  us.context.destination = { country: 'US', postalCode: '92780' };
  us.item.mpn = 'XB92780LL/A';
  us.evidence['e-notes'].text = 'Store CA92780.';
  const other = await casesApp(t, { 'macbook.json': us });
  const shown = text((await page(other, '/cases/macbook')).html);
  assert.match(shown, /XB92780LL\/A/);
  assert.doesNotMatch(shown, /Store CA/);
});

test('model names and notes are free text even when a postal code touches letters', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'US', region: 'NY', postalCode: '10001' };
  macbook.item.name = 'Model A10001 speaker, also sold as XB10001';
  macbook.evidence['e-notes'].text = 'Store NY10001, ZIP10001 and zip 10001; model 10001A. Store ＮＹ１０００１.';
  macbook.evidence['e-notes'].url = 'https://shop.example/stores/NY10001';
  const app = await casesApp(t, { 'macbook.json': macbook });
  const shown = text((await page(app, '/cases/macbook')).html);
  assert.doesNotMatch(shown, /A10001|XB10001|10001A|ＮＹ１０００１/);
  assert.match(shown, /Withheld: this may contain your postal code/);
  assert.doesNotMatch((await page(app, '/cases/macbook')).html, /stores\/NY10001/);
});

test('a complete matching note stays hidden across scripts and postal separators', async t => {
  for (const [country, postalCode, note, control] of [
    ['JP', '９２７８０', 'Store ９２７８０ and 92780.'],
    ['EG', '١٢٣٤٥', 'Delivery to ١٢٣٤٥, also written 12345 or ۱۲۳۴۵.'],
    ['US', '92780–1234', 'Delivery to 92780–1234, or 92780-1234, or 927801234. Paid $9.27, 80 items.'],
    ['GB', 'SW1A 1AA', 'Quote for SW1A%20%E2%80%93%201AA', 'SW1A%20%41%201AA and SW1A%20%61%201AA'],
    ['US', '92780-1234', 'Quote for 92780%20%E2%80%93%201234', '92780%20%31%201234 and 92780%EF%BC%91%EF%BC%921234'],
  ]) {
    const c = fixture('macbook-2026-12-12.json');
    c.context.destination = { country, postalCode };
    c.item.name = note;
    c.evidence['e-notes'].text = note;
    if (control) c.evidence['e-reference'] = { ...c.evidence['e-notes'], id: 'e-reference', text: `Reference ${control}.` };
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases', '/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      const privateFields = control ? html.replace(control, '') : html;
      assert.doesNotMatch(privateFields, /９２７８０|92780|١٢٣٤٥|12345|۱۲۳۴۵|Delivery to|Paid \$9\.27|Quote for|SW1A|%E2%80%93/);
      assert.match(text(html), /Withheld: this may contain your postal code/);
      if (path === '/cases/book') {
        assert.match(html, /<h1>Withheld: this may contain your postal code<\/h1>/);
        assert.match(text(html), /Shopper , Dec 12, 2026: Withheld: this may contain your postal code/);
        if (control) assert.ok(text(html).includes(`Reference ${control}.`));
      }
    }
  }
});

test('withholding a postal code leaves page links, dates and amounts alone', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'AU', postalCode: '2026' };
  macbook.evidence['e-notes'].text = 'Delivery quote for 2026.';
  const app = await casesApp(t, { 'macbook-2026-12-12.json': macbook });
  const list = await page(app, '/cases');
  assert.match(list.html, /href="\/cases\/macbook-2026-12-12"/);
  const { html } = await page(app, '/cases/macbook-2026-12-12');
  assert.match(html, /href="\/cases\/macbook-2026-12-12\/counter\/bb-match"/);
  assert.match(text(html), /Buying on Dec 12, 2026/);
  assert.doesNotMatch(text(html), /Delivery quote for/);
  assert.equal((await page(app, '/cases/macbook-2026-12-12/counter/bb-match')).status, 200);
  assert.match(text((await page(app, '/cases/macbook-2026-12-12/counter/bb-match')).html), /Purchase date Dec 12, 2026/);
});

test('a source link whose address holds the postal code is shown as text, not as a link', async t => {
  const macbook = fixture('macbook-2026-12-12.json');
  macbook.context.destination = { country: 'US', region: 'CA', postalCode: '92780' };
  macbook.evidence['e-notes'].url = 'https://shop.example/stores/92780';
  const app = await casesApp(t, { 'macbook.json': macbook });
  const { html } = await page(app, '/cases/macbook');
  assert.doesNotMatch(html, /92780/);
  assert.doesNotMatch(html, /href="[^"]*postal code/);
  assert.match(text(html), /Shopper , Dec 12, 2026: Shopper notes.*Withheld: this may contain your postal code/);

  // Resolving dot segments exposes a match absent from the raw URL and note.
  macbook.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
  for (const [source, repeated] of [
    ['https://shop.example/u/92/x/../780', 'https://shop.example/u/92/x/../780'],
    ['https://shop.example/u/92/x/../780', 'HTTPS://SHOP.EXAMPLE:443/u/92/y/../780'],
    ['https://shop.example/u/92/x/../780', 'https://shop.example/u/%39%32/y/%2e%2e/%37%38%30'],
    ['https://shop.example/u/92/x/%252e%252e/780', 'https://SHOP.EXAMPLE/u/92/x/%252e%252e/780'],
    // Decoding a path character must not hide the remaining segments as a query or fragment.
    ['https://shop.example/a%3F/92/x/%252e%252e/780', 'https://SHOP.EXAMPLE/a%3f/92/x/%252e%252e/780'],
    ['https://shop.example/a%23/92/x/%252e%252e/780', 'https://SHOP.EXAMPLE/a%23/92/x/%252e%252e/780'],
  ]) {
    macbook.evidence['e-notes'].url = source;
    macbook.evidence['e-notes'].text = 'Repeated address (' + repeated + ').';
    // Another field can quote the same private address without having its own URL.
    macbook.evidence['e-repeat'] = { ...macbook.evidence['e-notes'], id: 'e-repeat', url: null };
    macbook.evidence['e-safe'] = { ...macbook.evidence['e-notes'], id: 'e-safe', url: null, text: 'Manual pickup confirmed.' };
    const other = await casesApp(t, { 'macbook.json': macbook });
    for (const path of ['/cases/macbook', '/cases/macbook/counter/bb-match']) {
      const response = await page(other, path);
      assert.equal(response.status, 200);
      if (path === '/cases/macbook') assert.match(response.html, /Manual pickup confirmed/);
      assert.doesNotMatch(response.html, /Repeated address|shop\.example/i);
      assert.match(text(response.html), /Withheld: this may contain your postal code/);
    }
  }
});

test('a matching note leaves well-formed encoded source addresses usable on the page and sheet', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.destination.postalCode = '92780';
  c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
  c.evidence['e-notes'].text = 'Quote for 92780.';
  for (const slug of ['ABC%252F123', 'a%2520b', '100%25', 'caf%25C3%25A9', 'a%3F/stock', 'a%23/model']) {
    const url = 'https://shop.example/' + slug;
    c.evidence['e-notes'].url = url;
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      assert.ok(html.includes('href="' + url + '"'), path);
      assert.doesNotMatch(html, /Quote for|92780/);
      if (path === '/cases/book') assert.match(text(html), /Withheld: this may contain your postal code/);
    }
  }
});

test('a note is checked again after its quoted address is rewritten, and a private source never prints a copy of its address', async t => {
  for (const [postalCode, url, note] of [
    ['92780', 'https://shop.example/a/92/', 'Listing https://shop.example/a/92/x/.. 780 in stock'],
    ['60123', 'https://shop.example/a%60', 'Listing https://shop.example/a` 123 units'],
    ['92780', 'https://shop.example/u/92/x/../780', 'Listing (shop.example/u/92/x/../780).'],
    ['92780', 'https://shop.example/u/92/x/../780', 'Listing (HTTPS:SHOP.EXAMPLE/u/92/x/../780).'],
    ['92780', 'https://shop.example/u/92/x/../780', "Listing (HTTPS://SHOP.EXAMPLE/u/92/x'/../780)."],
  ]) {
    const c = fixture('macbook-2026-12-12.json');
    c.context.destination.postalCode = postalCode;
    c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
    c.evidence['e-notes'].url = url;
    c.evidence['e-notes'].text = note;
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      assert.doesNotMatch(text(html), /Listing/, note);
      if (path === '/cases/book') assert.match(text(html), /Withheld: this may contain your postal code/);
    }
  }
});

test('an escaped percent before a word and an origin-only source keep a usable link', async t => {
  for (const [url, note, href, shown] of [
    ['https://shop.example/deals/50%25off', 'Listing', 'https://shop.example/deals/50%25off', 'Listing'],
    ['https://shop.example/deals/20%25sale', 'Listing', 'https://shop.example/deals/20%25sale', 'Listing'],
    ['https://shop.example', 'Listing at https://shop.example today.', 'https://shop.example/', 'Listing at https://shop.example/ today.'],
  ]) {
    const c = fixture('macbook-2026-12-12.json');
    c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
    c.evidence['e-notes'].url = url;
    c.evidence['e-notes'].text = note;
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      assert.ok(html.includes('href="' + href + '"'), url + ' ' + path);
      if (path === '/cases/book') assert.ok(text(html).includes(shown), url);
      assert.ok(!html.includes('shop.example//'));
    }
  }
});

test('a listing whose part number differs from the item still says so when both are withheld', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.destination = { country: 'AU', postalCode: '2026' };
  for (const p of c.paths) if (p.offered.mpn === c.item.mpn) p.offered.mpn = 'MX-2026/A';
  c.item.mpn = 'MX-2026/A';
  c.paths.find((p: { id: string }) => p.id === 'bb-match-14').offered.mpn = 'MY-2026/B';
  const app = await casesApp(t, { 'book.json': c });
  const shown = text((await page(app, '/cases/book')).html);
  assert.match(shown, /Price match, part number Withheld: this may contain your postal code/);
  assert.doesNotMatch(shown, /Direct, part number/);
  assert.doesNotMatch(shown, /MX-2026|MY-2026/);
});

test('a malformed or unsafe source is withheld even when a note repeats an equivalent address', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
  for (const slug of ['bad%2G', 'bad%252G', 'bad%25C3%2528', 'bad%250A', 'bad%255C', 'bad%25250A']) {
    c.evidence['e-notes'].url = 'https://shop.example/' + slug;
    const repeated = slug.replace(/[A-F]/g, letter => letter.toLowerCase());
    c.evidence['e-notes'].text = 'Listing (https://SHOP.EXAMPLE:443/' + repeated + ').';
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200);
      assert.doesNotMatch(html, /shop\.example|bad%/i);
      if (path === '/cases/book') assert.match(text(html), /Listing \(\[link withheld\]\)\./);
    }
  }
});

test('compact postal input hides spaced or punctuated text and encoded store links on all case pages', async t => {
  const c = fixture('macbook-2026-12-12.json');
  for (const [country, postalCode, shown, link] of [
    ['GB', 'SW1A 1AA', 'SW1A%25201AA', 'SW1A%25201AA'],
    ['GB', 'SW1A 1AA', 'SW1A    1AA', 'SW1A%20%20%20%201AA'],
    ['GB', 'SW1A 1AA', 'SW1A   –  1AA', 'SW1A%20%20%20%E2%80%93%20%201AA'],
    ...['−', '|', '~', '⁄', '%'].map(separator => {
      const code = '92780' + separator + '1234';
      return ['US', code, code, encodeURIComponent(code)];
    }),
    ['US', '92780', '92:780', '92%3A780'],
    ['US', '92780', '92/780', '92%2F780'],
    ['US', '92780', '92%09780', '92%09780'],
    ['US', '92780', '９２７８０', encodeURIComponent('９２７８０')],
    ['GB', 'SW1A1AA', 'SW1A 1AA', '%53W1A%201AA'],
    ['GB', 'SW1A1AA', 'SW1A_1AA', 'SW1A_1AA'],
    ['US', '92780', 'CA92_780', '92_780'],
    ['US', '92780', '92780', 'Tustin%20CA92780'],
    ['US', '92780', '92780', 'Tustin%20ZIP92780'],
    ['US', '92780', '92\u200b780', '92\u200b780'],
    ['US', '92780', '92\u00ad780', '92\u00ad780'],
    ['US', '92780', '92%E2%80%8B780', '92%E2%80%8B780'],
    ['US', '123456789', '12345%E2%80%916789', '12345%E2%80%916789'],
    ['US', '92780-1234', '92780‑1234', '92780%E2%80%911234'],
    ['GB', 'SW1A 1AA', 'SW1A%20%E2%80%93%201AA', 'SW1A%20%E2%80%93%201AA'],
    ['US', '92780-1234', '92780%20%E2%80%93%201234', '92780%20%E2%80%93%201234'],
  ]) {
    c.context.destination = { country, postalCode };
    c.item.name = `Laptop near ${shown}`;
    c.paths[1].eligibility.rule = `Only in ${shown}.`;
    c.evidence['e-notes'].text = `Quote for ${shown} and ${link}.`;
    c.evidence['e-notes'].url = `https://shop.example/collect/${link}`;
    const app = await casesApp(t, { 'book.json': c });
    for (const path of ['/cases', '/cases/book', '/cases/book/counter/bb-match']) {
      const { html, status } = await page(app, path);
      assert.equal(status, 200, path);
      assert.doesNotMatch(html, /sw1a|shop\.example|%53W1A|92_780|92780|92%|92[:/]780|%EF%BC%99|92%E2|12345%E2/i, path);
      assert.match(text(html), /Withheld: this may contain your postal code/, path);
    }
  }
});

test('a spaced postal code with an encoded space-dash-space separator is withheld while encoded letters and digits stay', async t => {
  for (const [country, postalCode, hidden, kept] of [
    ['GB', 'SW1A 1AA', 'SW1A%20%E2%80%93%201AA', 'SW1A%20%41%201AA and SW1A%20%61%201AA'],
    ['US', '92780-1234', '92780%20%E2%80%93%201234', '92780%20%31%201234 and 92780%EF%BC%91%EF%BC%921234'],
  ]) {
    const c = fixture('macbook-2026-12-12.json');
    c.context.destination = { country, postalCode };
    c.item.name = `Quote for ${hidden}`;
    c.evidence['e-notes'].text = `Reference ${kept}.`;
    const app = await casesApp(t, { 'book.json': c });
    const { html, status } = await page(app, '/cases/book');
    assert.equal(status, 200);
    assert.doesNotMatch(html, /%E2%80%93/i);
    assert.ok(text(html).includes(`Reference ${kept}.`));
    for (const spelling of [hidden, decodeURIComponent(hidden), postalCode, postalCode.replace(/[ -]/g, '')]) {
      assert.ok(!html.includes(spelling), 'The destination must stay out of the page');
    }
    assert.match(html, /<h1>(?:Quote for \[postal code\]|Withheld: this may contain your postal code)<\/h1>/);
  }
});

test('the case and sheet reject an imported address with private URL parts', async t => {
  const c = fixture('macbook-2026-12-12.json');
  const clean = 'https://shop.example/product';
  const source = new URL(clean);
  source.username = 'mock-user';
  source.searchParams.set('sample', 'private-value');
  source.hash = 'internal-note';
  c.evidence['e-notes'].url = source.href;
  c.evidence['e-notes'].text = 'Listing at ' + source.href;
  const app = await casesApp(t, { 'book.json': c });
  for (const path of ['/cases/book', '/cases/book/counter/bb-match']) {
    const { html, status } = await page(app, path);
    assert.equal(status, 422, path);
    assert.doesNotMatch(html, /mock-user|private-value|internal-note/, path);
  }
});

test('an invalid case reports the problem without echoing private evidence identifiers', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.destination.postalCode = '00000';
  c.paths[0].offered.evidence = 'quote-00000';
  const app = await casesApp(t, { 'book.json': c });
  const { status, html } = await page(app, '/cases/book');
  assert.equal(status, 422);
  assert.doesNotMatch(html, /00000/);
});

test('a case marked as example data says so on the list, the case and the printable sheet, and a shopper case does not', async t => {
  const example = fixture('macbook-2026-12-12.json');
  assert.equal(example.example, true, 'the fixture is marked as example data');
  const shopper = structuredClone(example);
  delete shopper.example;
  const app = await casesApp(t, { 'example.json': example, 'shopper.json': shopper });
  const list = (await page(app, '/cases')).html;
  assert.match(list, /href="\/cases\/example">[^<]*<\/a>[^\n]*Example data/);
  assert.doesNotMatch(list.split('\n').find(line => line.includes('href="/cases/shopper"')) ?? '', /Example data/);
  for (const path of ['/cases/example', '/cases/example/counter/bb-match']) {
    // In the page body, not only the header, which print hides.
    const main = (await page(app, path)).html.split('<main')[1];
    assert.match(main, /Example data/, path);
  }
  for (const path of ['/cases/shopper', '/cases/shopper/counter/bb-match']) assert.doesNotMatch((await page(app, path)).html, /Example data/, path);
});

test('case text is escaped and only http and https sources become links', async t => {
  const espresso = fixture('espresso-example.json');
  espresso.paths[0].seller = '<script>alert(1)</script>';
  espresso.evidence['e-page'] = { id: 'e-page', source: 'page', url: 'https://kitchen-a.example/p/esp-900xl', observedAt: '2026-12-15T17:00:00Z', text: 'Listing.' };
  espresso.paths[0].offered.evidence = 'e-page';
  // A source that is not an http or https link is refused when the file is read, so it is never a link.
  const scripted = structuredClone(espresso);
  scripted.evidence['e-quotes'].url = 'javascript:alert(1)';
  const app = await casesApp(t, { 'espresso.json': espresso, 'scripted.json': scripted });
  const { html } = await page(app, '/cases/espresso');
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /href="https:\/\/kitchen-a\.example\/p\/esp-900xl" rel="noopener noreferrer"/);
  const refused = await page(app, '/cases/scripted');
  assert.equal(refused.status, 422);
  assert.doesNotMatch(refused.html, /href="javascript:/i);
});

test('an unreadable or invalid case file is reported without crashing, and an unknown or unsafe id is not found', async t => {
  const invalid = fixture('espresso-example.json');
  invalid.paths[0].lines[0].evidence = 'missing-evidence';
  const app = await casesApp(t, { 'invalid.json': invalid, 'broken.json': '{"id":' });
  for (const id of ['invalid', 'broken']) {
    const { status, html } = await page(app, `/cases/${id}`);
    assert.equal(status, 422, id);
    assert.match(text(html), /This case file cannot be read/, id);
  }
  for (const path of ['/cases/missing', '/cases/.hidden', '/cases/a%00b']) assert.equal((await page(app, path)).status, 404, path);
});

test('a badly encoded case or path id, or an extra path segment, is not found and does not crash', async t => {
  const app = await casesApp(t, { 'macbook.json': fixture('macbook-2026-12-12.json') });
  for (const path of ['/cases/%E0%A4%A', '/cases/macbook/counter/%E0%A4%A', '/cases/macbook/extra', '/cases/macbook/counter/bb-match/more', '/cases/macbook/counter/']) {
    assert.equal((await page(app, path)).status, 404, path);
  }
  assert.equal((await page(app, '/cases/macbook/counter/bb-match')).status, 200);
  // Ids are percent-decoded before they are looked up.
  assert.equal((await page(app, '/cases/mac%62ook/counter/bb%2Dmatch')).status, 200);
});

test('a case file outside the cases directory cannot be reached', async t => {
  const outer = mkdtempSync(join(tmpdir(), 'cases-outer-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const dir = join(outer, 'cases');
  mkdirSync(dir);
  writeFileSync(join(outer, 'outside.json'), JSON.stringify(fixture('espresso-example.json')));
  const app = await startApp(t, { mode: 'fixture', deals: noProvider, cases: { dir } });
  for (const path of ['/cases/..%2Foutside', '/cases/%2E%2E%2Foutside', '/cases/..%5Coutside']) assert.equal((await page(app, path)).status, 404, path);
});

test('without a cases directory the case pages do not exist', async t => {
  const app = await startApp(t, { mode: 'fixture', deals: noProvider });
  assert.equal((await app.request('/cases')).status, 404);
});

test('case pages run only on a local server with an existing directory', t => {
  const dir = caseDir(t, {});
  assert.equal(caseSettings({}, true), undefined);
  assert.equal(caseSettings({ CASES_DIR: '' }, true), undefined);
  assert.equal(caseSettings({ CASES_DIR: dir }, true)?.dir, dir);
  assert.throws(() => caseSettings({ CASES_DIR: dir }, false), /loopback/);
  assert.throws(() => caseSettings({ CASES_DIR: join(dir, 'missing') }, true), /CASES_DIR/);
});

test('case pages refuse to start in the hosted or pilot profile', t => {
  const dir = caseDir(t, {});
  assert.throws(() => createApp({ mode: 'fixture', deals: noProvider, cases: { dir }, hosted: { host: 'cards.example', token: 'x'.repeat(32) } }), /local server only/);
});

test('an unverified quote stays visible without a recommendation or a claim of ready stock', async t => {
  const c = fixture('espresso-example.json');
  c.context.asOf = '2026-12-15T10:00:00-08:00';
  c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  c.paths[0].fulfilment.evidence = 'weak';
  c.paths[1].lines[0].evidence = 'weak';
  const app = await casesApp(t, { 'quote.json': c });
  const { html } = await page(app, '/cases/quote');
  const shown = text(html);
  assert.match(shown, /Stock assessed as of Dec 15, 2026 at 18:00 UTC/);
  assert.match(html, /<time datetime="2026-12-15T10:00:00-08:00">/);
  assert.match(shown, /Kitchen A Direct \$1,616\.95 Confirm stock with the seller\. Stock unconfirmed/);
  assert.match(shown, /Verify the quoted amounts and discounts with the seller/);
  assert.doesNotMatch(shown, /Buy from |leads at |First choice|Fallback/);
});

test('a sellout or order-only update on another path replaces the old ready label and withdraws a bookmarked match sheet', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.context.asOf = '2026-12-12T12:00:00Z';
  c.evidence['e-notes'].observedAt = '2026-12-11T22:00:00Z';
  c.evidence.update = { ...c.evidence['e-notes'], id: 'update', observedAt: '2026-12-12T10:00:00Z' };
  const latest = structuredClone(c.paths[0]);
  latest.id = 'sold';
  latest.fulfilment = { ...latest.fulfilment, stock: 'sold_out', evidence: 'update' };
  c.paths.push(latest);
  const order = structuredClone(c);
  order.paths.at(-1).fulfilment.stock = 'orderable';
  const app = await casesApp(t, { 'update.json': c, 'order.json': order });
  const { html, status } = await page(app, '/cases/update');
  assert.equal(status, 200);
  assert.equal(text(html).match(/Sold out, observed Dec 12, 2026/g)?.length, 2);
  assert.doesNotMatch(html, /Ready for pickup at Tustin|\/counter\/bb-match/);
  assert.equal((await page(app, '/cases/update/counter/bb-match')).status, 404);
  const orderPage = await page(app, '/cases/order');
  assert.equal(orderPage.status, 200);
  assert.equal(text(orderPage.html).match(/Can be ordered for pickup at Tustin, observed Dec 12, 2026/g)?.length, 2);
  assert.doesNotMatch(orderPage.html, /Ready for pickup at Tustin|\/counter\/bb-match/);
  assert.equal((await page(app, '/cases/order/counter/bb-match')).status, 404);
});

test('a stale competitor with a valid quote needs a new stock check before a price match', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.evidence.older = { ...c.evidence['e-notes'], id: 'older', observedAt: '2024-01-01T12:00:00Z' };
  c.paths[0].fulfilment.evidence = 'older';
  const imported = structuredClone(c);
  imported.paths[0].channel = 'import';
  imported.evidence.older.source = 'simplycodes';
  const app = await casesApp(t, { 'hold.json': c, 'import.json': imported });
  const { html } = await page(app, '/cases/hold');
  const importPage = text((await page(app, '/cases/import')).html);
  assert.match(importPage, /Stock unconfirmed, observed Jan 1, 2024/);
  assert.doesNotMatch(importPage, /Ready for pickup at Tustin/);
  assert.match(text(html), /Stock assessed at the end of Dec 12, 2026 \(UTC\)/);
  assert.match(text(html), /Recheck stock with the seller/);
  assert.match(text(html), /Stock unconfirmed, observed Jan 1, 2024/);
  assert.doesNotMatch(html, /\/counter\/bb-match/);
  assert.equal((await page(app, '/cases/hold/counter/bb-match')).status, 404);
});

test('the page flags unsupported discounts and withholds unsupported credits even when stock is unknown', async t => {
  const c = fixture('espresso-example.json');
  c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  c.paths[0].fulfilment = { method: 'delivery', stock: 'unknown' };
  c.paths[0].lines.push({ kind: 'credit', cents: 49900, status: 'confirmed', redeem: 'same_transaction', evidence: 'weak' });
  c.paths[0].lines.find((l: { kind: string }) => l.kind === 'discount').evidence = 'weak';
  const app = await casesApp(t, { 'unconfirmed.json': c });
  const shown = text((await page(app, '/cases/unconfirmed')).html);
  assert.match(shown, /\$1,616\.95 \(unconfirmed\) Credit unconfirmed/);
  assert.match(shown, /Confirm stock with the seller/);
  assert.doesNotMatch(shown, /\$499\.00|\$1,117\.95/);
});

test('a pending seller decision still shows the stock recheck on the direct offer', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.paths = c.paths.slice(0, 1);
  c.paths[0].eligibility.state = 'pending';
  c.evidence['e-notes'].observedAt = '2024-01-01T12:00:00Z';
  const app = await casesApp(t, { 'pending.json': c });
  const shown = text((await page(app, '/cases/pending')).html);
  assert.match(shown, /Waiting for the seller to approve it/);
  assert.match(shown, /Recheck stock with the seller/);
});

test('a later credit estimate stays separate from the amounts to confirm at checkout', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.paths = c.paths.slice(0, 1);
  c.paths[0].lines.push({ kind: 'credit', status: 'estimated', cents: 1000, redeem: 'later', evidence: 'e-notes' });
  const app = await casesApp(t, { 'later.json': c });
  const shown = text((await page(app, '/cases/later')).html);
  assert.match(shown, /paid later, an estimate/);
  assert.doesNotMatch(shown, /checkout confirms the credit/);
});

test('a pending offer shows both missing charges and estimates in its status', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.paths = c.paths.slice(0, 1);
  c.paths[0].eligibility.state = 'pending';
  c.paths[0].lines = c.paths[0].lines.filter((line: { kind: string }) => line.kind !== 'fee');
  const app = await casesApp(t, { 'pending.json': c });
  const { html } = await page(app, '/cases/pending');
  const status = text(html.match(/<td data-label="Status">.*?<\/td>/)![0]);
  assert.match(status, /Waiting for the seller to approve it/);
  assert.match(status, /missing amounts for fee/);
  assert.match(status, /estimates for tax/);
});

test('the pending match row explains why the competitor needs a stock recheck', async t => {
  const c = fixture('macbook-2026-12-12.json');
  c.paths[1].eligibility.state = 'pending';
  c.evidence.old = { ...c.evidence['e-notes'], id: 'old', observedAt: '2024-01-02T00:00:00Z' };
  c.paths[0].fulfilment.evidence = 'old';
  const app = await casesApp(t, { 'pending.json': c });
  const { html } = await page(app, '/cases/pending');
  const status = text(html.match(/<td data-label="Status">Waiting.*?<\/td>/)![0]);
  assert.match(status, /competitor.*recheck stock.*24 hours/i);
  assert.doesNotMatch(html, /\/counter\/bb-match/);
  assert.equal((await page(app, '/cases/pending/counter/bb-match')).status, 404);
});

test('after the purchase date the page asks for a recheck beside the decision, and nothing else changes', async t => {
  const dated = fixture('espresso-example.json');
  const zoned = (asOf: string) => ({ ...dated, context: { ...dated.context, asOf } });
  const dir = caseDir(t, {
    'espresso.json': dated, 'tokyo.json': zoned('2026-12-15T10:00:00+09:00'),
    'utc.json': zoned('2026-12-15T18:00:00Z'), 'offset-zero.json': zoned('2026-12-15T18:00:00+00:00'),
  });
  const at = async (instant: string, path: string) => {
    const app = await startApp(t, { mode: 'fixture', deals: noProvider, cases: { dir }, now: () => Date.parse(instant) });
    return (await app.request(path)).text();
  };
  const notice = /\n\s*<p><strong>The purchase date, Dec 15, 2026, has passed\.<\/strong> Recheck totals and stock with each seller before buying\.<\/p>/;

  // With no time zone on file the date is over only once it has ended everywhere (UTC-12).
  const before = await at('2026-12-16T11:59:59Z', '/cases/espresso');
  assert.doesNotMatch(before, /has passed/);
  const after = await at('2026-12-16T12:00:00Z', '/cases/espresso');
  assert.match(after, new RegExp('id="decision-heading">Decision</h2>' + notice.source));
  assert.equal(after.replace(notice, ''), before);

  // A decision time carries the shopper's offset, so the date ends at their midnight.
  assert.doesNotMatch(await at('2026-12-15T14:59:59Z', '/cases/tokyo'), /has passed/);
  assert.match(await at('2026-12-15T15:00:00Z', '/cases/tokyo'), /has passed/);

  // A UTC time says nothing about where the shopper is, so it waits like a file with none.
  for (const path of ['/cases/utc', '/cases/offset-zero']) {
    assert.doesNotMatch(await at('2026-12-16T11:59:59Z', path), /has passed/, path);
    assert.match(await at('2026-12-16T12:00:00Z', path), /has passed/, path);
  }
});

test('the case list links an unreadable file to its reason, and neither page shows the file', async t => {
  const app = await casesApp(t, { 'broken.json': '{"note": "private words"' });
  const list = await page(app, '/cases');
  assert.match(list.html, /<a href="\/cases\/broken">broken\.json<\/a> <span class="muted">cannot be read<\/span>/);
  const reason = await page(app, '/cases/broken');
  assert.equal(reason.status, 422);
  assert.match(text(reason.html), /broken\.json : Invalid JSON/);
  assert.doesNotMatch(list.html + reason.html, /private words/);
});

test('each way to buy lists its cost lines with their status, source and date', async t => {
  const c = fixture('espresso-example.json');
  const kitchen = c.paths[0];
  c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  kitchen.lines.find((l: { kind: string }) => l.kind === 'tax').status = 'estimated';
  kitchen.lines.push({ kind: 'credit', cents: 5000, status: 'confirmed', evidence: 'weak' });
  const app = await casesApp(t, { 'c.json': c, 'plain.json': { ...c, context: { ...c.context, withProtection: false } } });
  const { html } = await page(app, '/cases/c');
  const lists = [...html.matchAll(/<details class="cost-lines">.*?<\/details>/gs)].map(match => match[0]);
  assert.equal(lists.length, c.paths.length);
  const shown = lists.map(text).find(list => list.includes('Kitchen A'))!;
  assert.match(shown, /Item \$1,499\.00 Confirmed\. Shopper, Dec 15, 2026/);
  assert.match(shown, /Discount −\$150\.00/);
  assert.match(shown, /Shipping \$0\.00/);
  assert.match(shown, /Tax \$138\.95 Estimate/);
  assert.match(shown, /Credit — Needs confirmation\. Not taken off the total\. SimplyCodes/);
  assert.doesNotMatch(html, /\$50\.00/);
  // A missing plan is named, never shown as zero.
  assert.match(lists.map(text).find(list => list.includes('Shop C'))!, /Protection plan — Not recorded/);
  // Each source link lands on an entry in the list of sources.
  for (const [, id] of lists.join('').matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`<li id="${id}"`), id);
  assert.match(text((await page(app, '/cases/plain')).html), /Protection plan \$129\.00 Confirmed\. Not counted in this case\./);
});

test('a line seen in another currency shows that amount and its rate', async t => {
  const c = fixture('espresso-example.json');
  c.paths[0].lines[0].observed = { cents: 139900, currency: 'EUR', rate: 1.0715, rateEvidence: 'e-quotes' };
  const { html } = await page(await casesApp(t, { 'c.json': c }), '/cases/c');
  assert.match(text(html), /Item \$1,499\.00 Confirmed\. Seen as €1,399\.00 at 1\.0715\./);
});

test('the decision names a cheaper offer that could change it, beside a fallback and on an estimate', async t => {
  const c = fixture('espresso-example.json');
  const cheap = structuredClone(c.paths[0]);
  Object.assign(cheap, { id: 'cheap', seller: 'Cheap Shop', domain: 'cheap.example' });
  cheap.lines.find((l: { kind: string }) => l.kind === 'item').cents = 100000;
  cheap.lines.find((l: { kind: string }) => l.kind === 'tax').status = 'estimated';
  const withCheap = (change: (p: any) => void = () => {}) => { const p = structuredClone(cheap); change(p); return { ...c, paths: [...c.paths, p] }; };
  const app = await casesApp(t, {
    'estimate.json': withCheap(),
    'sold.json': withCheap(p => { p.fulfilment.stock = 'sold_out'; }),
    'other.json': withCheap(p => { p.offered.mpn = 'ESP-800'; }),
    'dearer.json': withCheap(p => { p.lines.find((l: { kind: string }) => l.kind === 'item').cents = 900000; }),
  });
  const decision = async (id: string) => { const shown = text((await page(app, `/cases/${id}`)).html); return shown.slice(shown.indexOf('Decision'), shown.indexOf('Every way to buy')); };
  const shown = await decision('estimate');
  assert.match(shown, /Fallback: Maker direct .* Cheap Shop could cost less: \$1,117\.95, but that is not confirmed yet\. Confirm the estimates for tax at checkout\./);
  // No difference is stated against an unconfirmed total.
  assert.doesNotMatch(shown, /499\.00/);
  for (const id of ['sold', 'other', 'dearer']) assert.doesNotMatch(await decision(id), /Cheap Shop/, id);
});

test('each cost line stands on its own source, and an import names the lines it lacks', async t => {
  const c = fixture('espresso-example.json');
  c.context.withProtection = false;
  c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  const [kitchen, maker] = c.paths;
  kitchen.lines.find((l: { kind: string }) => l.kind === 'plan').evidence = 'weak';
  kitchen.lines.push({ kind: 'discount', cents: 500, status: 'confirmed', evidence: 'weak' });
  maker.channel = 'import';
  maker.lines = [{ ...maker.lines[0], observed: { cents: 1, currency: '<b>', rate: 1, rateEvidence: 'e-quotes' } }];
  const { html } = await page(await casesApp(t, { 'c.json': c }), '/cases/c');
  const lists = [...html.matchAll(/<details class="cost-lines">.*?<\/details>/gs)].map(match => text(match[0]));
  const shown = lists.find(list => list.includes('Kitchen A'))!;
  assert.match(shown, /Discount −\$150\.00 Confirmed\./);
  assert.match(shown, /Discount −\$5\.00 Needs confirmation\./);
  assert.match(shown, /Protection plan \$129\.00 Needs confirmation\. Not counted/);
  const imported = lists.find(list => list.includes('Maker direct'))!;
  for (const name of ['Shipping', 'Fee', 'Duty', 'Tax']) assert.match(imported, new RegExp(`${name} — Not recorded`));
  assert.doesNotMatch(html, /<b>/);
});

test('a seller name that repeats the postal code is withheld from its cost lines too', async t => {
  const c = fixture('espresso-example.json');
  c.context.destination.postalCode = '98101';
  c.paths[0].seller = 'Kitchen 98101';
  const { html } = await page(await casesApp(t, { 'c.json': c }), '/cases/c');
  assert.doesNotMatch(html, /98101/);
  assert.match(text(html), /Cost lines for Withheld/);
});

test('an unsupported credit shows neither its amount nor the foreign amount it came from', async t => {
  const c = fixture('espresso-example.json');
  c.evidence.weak = { ...c.evidence['e-quotes'], id: 'weak', source: 'simplycodes' };
  c.paths[0].lines.push({ kind: 'credit', cents: 7700, status: 'confirmed', evidence: 'weak', redeem: 'later', observed: { cents: 6543, currency: 'EUR', rate: 1.177, rateEvidence: 'e-quotes' } });
  const { html } = await page(await casesApp(t, { 'c.json': c }), '/cases/c');
  assert.match(text(html), /Credit — Needs confirmation/);
  assert.doesNotMatch(text(html), /65\.43|77\.00|1\.177/);
});
