import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  bindResultUpdates, holdHeightDuringPress, bindRetailerClicks, compareQuotes, listedText, listingObservation, renderRetailers, statusAfterEdit, summarizeEstimate,
  sameListing, unreadableCosts, updateEstimate,
} from '../src/reader/compare.js';
import { renderComparison } from '../src/reader/page.ts';
import { cards } from '../src/cards.ts';
import { researchForm, ResearchNode } from './fixtures/research-form.ts';

const pickup = { seller: 'Pickup', base: '3052.00', plan: '216.91', eligibility: 'confirmed' };
const delivery = { seller: 'Delivery', base: '3105.00', plan: '', eligibility: 'confirmed' };

test('rank comparable checkout totals, report gaps, and handle ties to the cent', () => {
  assert.match(compareQuotes([delivery, pickup], false), /Pickup.*\$3,052\.00.*Delivery.*\$53\.00 more/);
  assert.match(compareQuotes([pickup, { ...delivery, base: pickup.base }], false), /tie at \$3,052\.00/);
  assert.match(compareQuotes([pickup, { ...delivery, plan: '163.90' }], true), /Delivery.*\$3,268\.90.*\$0\.01 more/);
});

test('ranks repeat-seller quotes by their original option numbers', () => {
  const empty = { seller: '', base: '', plan: '', eligibility: 'pending' };
  const result = compareQuotes([{ ...delivery, seller: 'Pickup' }, empty, { ...pickup, seller: 'pickup' }], false);
  assert.match(result, /pickup \(Option 3\) has the lowest confirmed total at \$3,052\.00/);
  assert.match(result, /Pickup \(Option 1\) is \$3,105\.00 \(\$53\.00 more\)/);
});

test('identifies each option in a repeat-seller tie', () => {
  const result = compareQuotes([pickup, { ...pickup }], false);
  assert.match(result, /Pickup \(Option 1\) and Pickup \(Option 2\) tie at \$3,052\.00/);
});

test('identifies repeat-seller options in exclusion notes', () => {
  const result = compareQuotes([pickup, { ...pickup, eligibility: 'unavailable' }], false);
  assert.match(result, /^Pickup \(Option 1\) is the only confirmed total/);
  assert.match(result, /Pickup \(Option 2\): unavailable by your deadline\./);
});

test('unknown amounts and ineligible quotes cannot become the cheapest confirmed option', () => {
  for (const eligibility of ['pending', 'unavailable', 'different', 'excluded']) {
    assert.match(compareQuotes([{ ...pickup, eligibility }, delivery], false), /Delivery is the only confirmed/);
  }
  assert.match(compareQuotes([pickup, delivery], true), /Pickup is the only confirmed.*\$3,268\.91\.[\s\S]*Delivery: enter the protection quote/);
  assert.match(compareQuotes([{ ...pickup, base: '' }], false), /enter the checkout total/);
  // A zero checkout total is a slip, not a quote, and may not win. A zero plan is a real answer.
  assert.match(compareQuotes([{ ...pickup, base: '0', plan: '0' }, delivery], false), /^Delivery is the only confirmed total[\s\S]*Pickup: enter the checkout total/);
  assert.match(compareQuotes([{ ...pickup, base: '0.00' }], false), /Pickup: enter the checkout total/);
  assert.match(compareQuotes([{ ...pickup, plan: '0' }], true), /at \$3,052\.00/);
});

test('totals written the way checkouts print them are ranked, and malformed ones are unknown, never zero', () => {
  for (const base of ['$3,052.00', '3,052.00', '$ 3052', ' 3052.00 ']) {
    assert.match(compareQuotes([{ ...pickup, base }, delivery], false), /Pickup has the lowest confirmed total at \$3,052\.00/, base);
  }
  // Currency codes that agree with the form say nothing new, so they are read too.
  for (const base of ['US$3,052.00', 'US$ 3052', '$3,052 USD', '3052 USD', '3052.00usd']) {
    assert.match(compareQuotes([{ ...pickup, base }, delivery], false), /^Pickup has the lowest confirmed total at \$3,052\.00/, base);
  }
});

test('a typed total that cannot be read is named as unreadable, never as missing, zero or a guess', () => {
  for (const base of ['3,05.00', '$', '30,52', '219,50', '1,234,567,890.00', '-3052', '3052.001', 'N/A',
    '219 EUR', '£219', 'C$219', 'USD', 'US$219,50', '219 USD USD',
    // A thousands group never starts with 0: "0,950" is not 950.
    '0,950', '$0,950.00', '00,500']) {
    const result = compareQuotes([{ ...pickup, base }, delivery], false);
    const [headline, ...notes] = result.split('\n');
    assert.equal(headline, 'One entry could not be read and is left out. Delivery is the only confirmed total at $3,105.00.', base);
    assert.deepEqual(notes, ['Pickup: the checkout total could not be read. Type it as a number in US dollars, such as 219.00.'], base);
  }
  const cheaper = { ...delivery, seller: 'Mail', base: '3000' };
  assert.match(compareQuotes([{ ...pickup, base: 'N/A' }, delivery, cheaper], false),
    /^One entry could not be read and is left out\. Mail has the lowest confirmed total/);
  assert.match(compareQuotes([{ ...pickup, base: 'N/A' }, { ...delivery, base: '3,1' }], false),
    /^2 entries could not be read and are left out\. Add a confirmed checkout quote to compare\./);
  // Not yet confirmed: the headline still cannot call another seller the only total without saying so.
  const pending = compareQuotes([{ ...pickup, base: '219,50', eligibility: 'pending' }, delivery], false);
  assert.match(pending, /^One entry could not be read.*Delivery is the only confirmed/);
  assert.match(pending, /Pickup: confirm the item, availability and price\./);
  // A missing seller name is still asked for.
  assert.match(compareQuotes([{ ...pickup, seller: '', base: 'N/A' }], false), /Option 1: enter the seller name\./);
});

test('a protection quote that cannot be read is named only while protection is compared', () => {
  const garbled = { ...pickup, plan: '29,90' };
  const result = compareQuotes([garbled, { ...delivery, plan: '30' }], true);
  assert.match(result, /^One entry could not be read and is left out\. Delivery is the only confirmed total with extra protection/);
  assert.match(result, /\nPickup: the protection quote could not be read\. Type it as a number in US dollars, such as 29\.00\.$/);
  assert.match(compareQuotes([garbled, delivery], false), /^Pickup has the lowest confirmed total at \$3,052\.00/);
  assert.match(compareQuotes([{ ...pickup, plan: '29 USD' }], true), /at \$3,081\.00/);
});

test('an estimate line that cannot be read is named, and it keeps an import out with a warning', () => {
  const estimate = { currency: 'EUR', origin: 'import', item: '2400 EUR', shipping: '78.0.0', tax: '0', fees: '5', duty: '0', importConfirmed: true };
  assert.deepEqual(summarizeEstimate(estimate).missing, ['shipping']);
  assert.deepEqual(unreadableCosts(estimate), ['shipping']);
  assert.deepEqual(unreadableCosts({ ...estimate, shipping: '' }), []);
  const importer = { ...delivery, seller: 'Importer', base: '2700', estimate };
  const result = compareQuotes([delivery, importer], false);
  assert.match(result, /^One entry could not be read and is left out\. Delivery is the only confirmed/);
  assert.match(result, /\nImporter: the shipping could not be read\. Type it as a number in euros, such as 12\.50 or 12,50\./);
  assert.match(result, /\nImporter: check import costs including shipping\./);
});

test('a quote that is not confirmed is reported by its status whatever its total says', () => {
  const result = compareQuotes([{ ...pickup, base: 'N/A', eligibility: 'unavailable' }, delivery], false);
  assert.match(result, /^Delivery is the only confirmed total/);
  assert.match(result, /Pickup: unavailable by your deadline\./);
});

test('a plan typed before protection was switched off does not turn an empty row into a note', () => {
  const leftover = { seller: '', base: '', plan: '100', eligibility: 'pending' };
  assert.doesNotMatch(compareQuotes([pickup, delivery, leftover], false), /Option 3/);
  assert.match(compareQuotes([pickup, delivery, leftover], true), /Option 3: confirm the item/);
});

test('the worksheet counts a retailer click for its card and sends no quote', async () => {
  const listeners = {};
  const root = { addEventListener: (type, listener) => { listeners[type] = listener; } };
  const beacons = [];
  const agent = { sendBeacon: (url, body) => { beacons.push([url, body]); return true; } };
  bindRetailerClicks(root, 'scarlett-2i2', agent);
  const link = { dataset: { event: 'retailer_click' } };
  listeners.click({ target: { closest: () => link } });
  listeners.auxclick({ button: 1, target: { closest: () => link } });
  listeners.click({ target: { closest: () => null } });
  assert.equal(beacons.length, 2);
  assert.equal(beacons[0][0], '/api/events');
  assert.deepEqual(JSON.parse(await beacons[0][1].text()), { cardId: 'scarlett-2i2', event: 'retailer_click' });

  const html = renderComparison({ ...cards[0], id: 'interface/test' }, 'live');
  assert.match(html, /<a class="source" href="[^"]+"[^>]*data-event="retailer_click">Check price at/);
  assert.match(html, /<form id="quote-comparison" data-card-id="interface\/test" hidden>/);
  assert.doesNotMatch(html, /pattern=/);
});

test('after the first comparison the result follows committed changes, never keystrokes', () => {
  const form = new EventTarget();
  const result = { textContent: '' };
  let updates = 0;
  bindResultUpdates(form, result, () => { updates += 1; result.textContent = 'Pickup is the only confirmed total at $3,052.00.'; });

  form.dispatchEvent(new Event('change'));
  assert.equal(updates, 0, 'nothing is compared before the shopper asks');

  const submit = new Event('submit', { cancelable: true });
  form.dispatchEvent(submit);
  assert.equal(submit.defaultPrevented, true);
  assert.equal(updates, 1);

  // Typing "2,799.99" passes through "2" and "2,": neither may be ranked or announced.
  form.dispatchEvent(new Event('input'));
  assert.equal(updates, 1);
  form.dispatchEvent(new Event('change'));
  assert.equal(updates, 2);
});

test('the result keeps its height only from press to click, so a shorter one cannot move the control under a pointer', () => {
  const page = new EventTarget();
  // A field commits on the press, before the click lands on the control below it. A shorter
  // result at the end of the page would scroll that control away mid-click.
  const result = { offsetHeight: 206, style: { minHeight: '' } };
  holdHeightDuringPress(page, result);
  for (const release of ['click', 'pointercancel']) {
    page.dispatchEvent(new Event('pointerdown'));
    assert.equal(result.style.minHeight, '206px');
    page.dispatchEvent(new Event(release));
    assert.equal(result.style.minHeight, '', release);
  }
});

test('a listing already in the worksheet is recognized, so it is not copied into a second option', () => {
  const listing = { url: 'https://Example.org/item?variant=2', currency: 'USD', estimateOnly: '' };
  const row = (held: Record<string, string>) => ({ dataset: held });
  const held = { listingUrl: 'https://example.org/item?variant=2', currency: 'USD', estimateOnly: '' };
  assert.equal(sameListing(row(held), listing), true);
  assert.equal(sameListing(row({ ...held, estimateOnly: 'unverified product page' }),
    { ...listing, estimateOnly: 'unverified product page' }), true);
  // A rankable option also stands for an estimate-only result of the same page.
  assert.equal(sameListing(row(held), { ...listing, estimateOnly: 'alternative model' }), true);
  // An estimate-only copy must not block the listing that can be ranked.
  assert.equal(sameListing(row({ ...held, estimateOnly: 'unverified product page' }), listing), false);
  assert.equal(sameListing(row(held), { ...listing, url: 'https://example.org/item?variant=3' }), false);
  assert.equal(sameListing(row(held), { ...listing, currency: 'EUR' }), false);
  assert.equal(sameListing(row({}), listing), false);
});

test('a ranking that includes extra protection says so', () => {
  const insured = { ...delivery, plan: '163.90' };
  assert.match(compareQuotes([pickup, insured], true), /^Delivery has the lowest confirmed total with extra protection at \$3,268\.90\./);
  assert.match(compareQuotes([pickup, delivery], true), /^Pickup is the only confirmed total with extra protection at \$3,268\.91\./);
  assert.match(compareQuotes([pickup, { ...pickup, seller: 'Other' }], true), /^Pickup and Other tie at \$3,268\.91 with extra protection\./);
  assert.doesNotMatch(compareQuotes([pickup, insured], false), /extra protection/);
});

test('the worksheet and the skill calculator agree on the same quote', () => {
  const helper = fileURLToPath(new URL('../.agents/skills/compare-purchase-options/scripts/quote-totals.mjs', import.meta.url));
  const quote = { name: 'Pickup', itemCents: 280000, taxCents: 25200, shippingCents: 0, feesCents: 0, planIncrementCents: 21691 };
  const run = spawnSync(process.execPath, [helper], { input: JSON.stringify([quote]), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const [{ baseCents, protectedCents }] = JSON.parse(run.stdout);
  const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  const row = { seller: 'Pickup', base: '3052.00', plan: '216.91', eligibility: 'confirmed' };
  assert.ok(compareQuotes([row], false).includes(`at ${usd(baseCents)}.`));
  assert.ok(compareQuotes([row], true).includes(`at ${usd(protectedCents)}.`));
});

test('every seller tied for second place is named', () => {
  const mail = { ...delivery, seller: 'Mail' };
  assert.match(compareQuotes([delivery, pickup, mail], false), /Pickup has the lowest confirmed total at \$3,052\.00\. Delivery and Mail are \$3,105\.00 \(\$53\.00 more\)\./);
});

test('a row holding only spaces is still an empty row', () => {
  const spaces = { seller: '', base: '  ', plan: ' ', eligibility: 'pending' };
  assert.doesNotMatch(compareQuotes([pickup, delivery, spaces], false), /Option 3/);
  assert.doesNotMatch(compareQuotes([pickup, delivery, spaces], true), /Option 3/);
});

test('research appears only when switched on, says when it is an example and escapes catalog text', () => {
  assert.doesNotMatch(renderComparison(cards[0], 'fixture'), /Research buying options|automatic-comparison/);

  const card = { ...cards[0], id: 'a"b', productName: '<b>Interface</b> & "cable"' };
  const example = renderComparison(card, 'fixture', { automatic: true });
  const section = example.slice(example.indexOf('buying-research'), example.indexOf('research-results'));
  assert.match(section, /Example data/);
  assert.match(section, /<form\b[^>]*\bid="automatic-comparison"[^>]*\bdata-mode="fixture"[^>]*\bhidden\b/);
  assert.match(section, /<noscript\b/);
  assert.ok(section.includes('data-card-id="a&quot;b"'));
  assert.doesNotMatch(section, /<b>Interface/);
  const live = renderComparison(cards[0], 'live', { automatic: true });
  assert.match(live, /Perplexity Search receives the model, any budget and condition filters, and your ZIP/);
  assert.doesNotMatch(live, /Claude receives/);
  const advised = renderComparison(cards[0], 'live', { automatic: true, provider: 'serper', advisor: true });
  assert.match(advised, /Serper receives.*Claude receives the priorities you enter/);
});

test('research is sent only on submit, with only what the shopper entered, and shown as plain text', async () => {
  const permitted = 'https://shop.example.com/interface?ref=1';
  const markup = '<img src=x onerror=alert(1)>';
  const option = (id: string, url: string, title = `Listing ${id}`) => ({
    id, title, url, relation: 'matching_title', merchant: 'Example shop', priceCents: 12900, currency: 'USD',
    condition: 'unspecified', observedAt: '2026-12-06',
  });
  const answer = {
    mode: 'fixture', notice: 'Example data.',
    options: [
      option('safe', permitted, markup), option('script', 'javascript:alert(1)'), option('plain', 'http://shop.example.com/a'),
      option('address', 'https://127.0.0.1/'), option('port', 'https://shop.example.com:8443/'),
      option('login', 'https://user:secret@shop.example.com/a'), option('local', 'https://printer.local/a'),
    ],
    evidence: [{ merchant: 'shop.example.com', field: 'returns', status: 'published', text: markup, url: 'javascript:alert(2)' }],
    decision: { model: 'Example model', summary: 'Example summary.', picks: [
      { id: 'safe', reason: 'A reason to keep.' }, { id: 'unlisted', reason: 'A reason to drop.' },
    ] },
  };
  const sent: { url: string; method?: string; body: unknown }[] = [];
  const harness = researchForm(async (url, init) => {
    assert.equal(harness.button.busy, true);
    assert.equal(harness.results.attrs['aria-busy'], 'true');
    sent.push({ url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) });
    return Response.json(answer);
  });
  assert.equal(harness.form.hidden, false);
  assert.deepEqual(sent, []);

  await harness.submit();
  harness.form.elements.prompt.value = '  Prefer pickup  ';
  harness.form.elements.zip.value = ' 90401 ';
  await harness.submit();
  assert.deepEqual(sent, [
    { cardId: 'scarlett-2i2', prompt: 'Compare sound cards' }, { cardId: 'scarlett-2i2', prompt: 'Prefer pickup', zip: '90401' },
  ].map(body => ({ url: '/api/comparison', method: 'POST', body })));
  const rendered = harness.results.descendants;
  // The shortlist and the listing both link to the selected source.
  assert.deepEqual(rendered.filter(node => node.tag === 'a').map(node => node.attrs.href), [permitted, permitted]);
  assert.ok(rendered.some(node => node.textContent === markup));
  assert.ok(!rendered.some(node => node.tag === 'img'));
  assert.ok(rendered.some(node => node.textContent.includes('A reason to keep.')));
  assert.ok(!rendered.some(node => node.textContent.includes('A reason to drop.')));
  // An example listing was never observed anywhere, so it carries no date.
  assert.ok(rendered.some(node => node.textContent === 'Example listing'));
  assert.ok(!rendered.some(node => /Dec 6, 2026/.test(node.textContent)));
  assert.equal(harness.results.attrs['aria-busy'], 'false');
  assert.equal(harness.status.textContent, 'Example research results ready.');
});

test('a link to Google Shopping is not called a retailer listing', async () => {
  const option = (id: string, url: string) => ({
    id, title: id, url, relation: 'matching_title', merchant: 'Example shop', priceCents: 12900, currency: 'USD', observedAt: '2026-12-06',
  });
  const harness = researchForm(async () => Response.json({ mode: 'live', evidence: [], options: [
    option('google', 'https://www.google.com/shopping/product/123'), option('shop', 'https://google.example.com/interface'),
  ] }), 'live');
  await harness.submit();
  assert.deepEqual(harness.results.descendants.filter(node => node.tag === 'a').map(node => node.textContent),
    ['Open Google Shopping result', 'Open retailer listing']);
});

test('a refused, unreachable or wrong-mode answer explains itself and leaves research ready to try again', async () => {
  const replies = [
    async () => Response.json({ mode: 'fixture', error: 'busy' }, { status: 429 }),
    async (): Promise<Response> => { throw new TypeError('fetch failed'); },
    async () => Response.json({ mode: 'live', options: [], evidence: [] }),
  ];
  const harness = researchForm(async () => {
    assert.equal(harness.button.busy, true);
    return replies.shift()!();
  });
  await harness.submit();
  assert.match(harness.status.textContent, /Try again in a moment\. You can still compare your checkout quotes below\.$/);
  assert.equal(harness.button.busy, false);
  await harness.submit();
  assert.equal(harness.status.textContent, 'Research could not be reached. You can still compare your checkout quotes below.');
  assert.equal(harness.button.busy, false);
  await harness.submit();
  assert.equal(harness.status.textContent, 'The research response could not be read. You can still compare your checkout quotes below.');
  assert.equal(harness.button.busy, false);
  assert.equal(harness.results.attrs['aria-busy'], 'false');
  assert.deepEqual(harness.results.descendants, []);
  assert.deepEqual(replies, []);
});

test('a live listing is dated by when the search ran, and a second run replaces the first results', async () => {
  const listing = (id: string, title: string) => ({ id, title, relation: 'matching_title', merchant: 'Example',
    url: 'https://shop.example.com/' + id, priceCents: 12900, currency: 'USD', observedAt: '2026-12-06' });
  let run = 0;
  const harness = researchForm(async () => Response.json({
    mode: 'live', options: [listing('a' + ++run, 'Listing from run ' + run)], evidence: [],
  }), 'live');
  await harness.submit();
  const first = harness.results.descendants;
  // The date is the server's clock when it searched, not when the retailer last set the price.
  assert.ok(first.some(node => node.textContent === 'Searched Dec 6, 2026'));
  assert.ok(!first.some(node => /^Observed/.test(node.textContent)));
  await harness.submit();
  const titles = harness.results.descendants.filter(node => node.tag === 'h4').map(node => node.textContent);
  assert.deepEqual(titles, ['Listing from run 2']);
});

test('an answer whose listings or evidence are not objects is unreadable, not unreachable', async () => {
  for (const body of [{ options: [null], evidence: [] }, { options: [], evidence: [null] }, { options: ['x'], evidence: [] }]) {
    const harness = researchForm(async () => Response.json({ mode: 'fixture', ...body }));
    await harness.submit();
    assert.match(harness.status.textContent, /^The research response could not be read\./, JSON.stringify(body));
    assert.deepEqual(harness.results.descendants, []);
  }
});

test('product links lead the research results when there is no reliable listing price', async () => {
  const url = 'https://shop.example.com/products/interface';
  const view = researchForm(async () => Response.json({
    mode: 'live', options: [], evidence: [
      { merchant: 'shop.example.com', field: 'returns', status: 'needs_confirmation', text: 'Check return terms.' },
      { merchant: 'shop.example.com', field: 'product_page', status: 'published', text: 'Interface', url },
    ],
  }), 'live');
  await view.submit();
  const nodes = view.results.descendants;
  assert.deepEqual(nodes.filter(el => el.tag === 'h3').map(el => el.textContent), ['Check current prices', 'Retailer evidence']);
  assert.ok(nodes.some(el => el.tag === 'a' && el.attrs.href === url && el.textContent === 'Open product page'));
  assert.ok(!nodes.some(el => el.textContent === 'Published by retailer'));
});

test('retailer results keep currency and stock separate, replace stale rows and reject unsafe links', () => {
  const list = new ResearchNode('ul');
  const entry = { url: 'https://example.org/p', merchant: 'example.org', priceCents: 299900,
    currency: 'EUR', stock: 'out_of_stock', checkedAt: '2026-12-15T12:00:00Z' };
  const text = () => list.descendants.map(node => node.textContent).join(' ');
  renderRetailers(list, [entry, { ...entry, url: 'javascript:alert(1)' }, { ...entry, currency: 'invalid' }]);
  assert.equal(list.childElementCount, 1);
  assert.match(text(), /EUR\s2,999\.00 · Listed out of stock Checked/);
  renderRetailers(list, [{ ...entry, priceCents: null, stock: 'unknown' }]);
  assert.match(text(), /Check price at seller · Stock unconfirmed/);
  assert.doesNotMatch(text(), /EUR|Checked/);
});

test('a direct retailer check says a page lists its offer as used, and the worksheet copy keeps that', () => {
  const list = new ResearchNode('ul');
  renderRetailers(list, [{ url: 'https://example.org/p', merchant: 'example.org', priceCents: null, currency: 'USD', stock: 'unknown',
    checkedAt: '2026-12-15T12:00:00Z', reason: 'ambiguous', declaredCondition: 'used' }]);
  assert.match(list.descendants.map(node => node.textContent).join(' '), /Listed as used/);
  const button = list.descendants.find(node => node.tag === 'button') as ResearchNode & {
    onclick(): void; dispatchEvent?: (event: CustomEvent) => void };
  let copied = '';
  button.dispatchEvent = event => { copied = event.detail.evidence; };
  button.onclick();
  assert.match(copied, /Listed as used$/);
});

test('a lower import never wins on a sticker price or an incomplete estimate', () => {
  const estimate = { currency: 'EUR', origin: 'import', item: '2400', shipping: '78', tax: '0', fees: '5', duty: '' };
  const imported = { ...delivery, seller: 'Importer', base: '2700', estimate };
  const compare = (changes: object) => compareQuotes([delivery, { ...imported, estimate: { ...estimate, ...changes } }], false);
  assert.match(compare({}), /^Delivery is the only confirmed.*\nImporter: .*duty/);
  assert.match(compare({ importConfirmed: true }), /^Delivery is the only confirmed/);
  assert.match(compare({ duty: '0' }), /^Delivery is the only confirmed.*\nImporter: .*import/);
  assert.match(compare({ duty: '0', importConfirmed: true }), /^Importer has the lowest confirmed total at \$2,700.00/);
  assert.match(compare({ currency: 'GBP', origin: 'us' }), /^Delivery is the only confirmed/);
  assert.match(compare({ currency: 'USD', origin: '' }), /^Delivery is the only confirmed/);
  assert.match(compare({ currency: 'USD' }), /^Delivery is the only confirmed/);
  assert.match(compare({ currency: 'USD', origin: 'us' }), /^Importer has the lowest confirmed total at \$2,700.00/);
});

test('known subtotals keep one currency and distinguish explicit zero, unknown and malformed costs', () => {
  const entry = { currency: 'EUR', item: '2400.99', shipping: '70.02', tax: '0', fees: '$12.50', duty: '' };
  assert.deepEqual(summarizeEstimate(entry), { subtotal: 'EUR\u00a02,471.01', missing: ['fees', 'duty'] });
  assert.deepEqual(summarizeEstimate({ currency: 'GBP', item: '0' }), {
    subtotal: 'unknown', missing: ['item price', 'shipping', 'destination tax', 'fees', 'duty'],
  });
  assert.deepEqual(summarizeEstimate({ ...entry, currency: 'USD', origin: 'us' }), {
    subtotal: 'USD\u00a02,483.51', missing: [],
  });
});

test('a US match needs separate approval and cannot be assumed for a foreign offer', () => {
  const proposed = { ...pickup, match: true };
  assert.match(compareQuotes([delivery, proposed], false), /^Delivery is the only confirmed.*\nPickup: .*US seller/);
  const approved = { ...proposed, approved: true };
  assert.match(compareQuotes([delivery, approved], false), /^Pickup has the lowest confirmed/);
  const estimate = { currency: 'EUR', item: '2000', shipping: '31', tax: '0', fees: '20', duty: '10', importConfirmed: true };
  assert.match(compareQuotes([delivery, { ...approved, estimate }], false), /^Delivery is the only confirmed/);
});

test('examples and alternatives stay out of confirmed same-item quotes', () => {
  for (const reason of ['example listing', 'alternative model']) {
    const estimate = { currency: 'USD', origin: 'us', estimateOnly: reason };
    const result = compareQuotes([delivery, { ...pickup, estimate }], false);
    assert.match(result, /^Delivery is the only confirmed/);
    assert.ok(result.includes(reason));
  }
});

// A copied listing row as updateEstimate reads it: its fields, the hidden parts and the totals.
function listingRow({ currency = 'USD', origin = 'us', match = false, ...amounts }: Record<string, any>) {
  const part = () => ({ textContent: '', hidden: false });
  const parts: Record<string, { textContent: string, hidden: boolean }> = {
    '.subtotal': part(), '.missing': part(), '.duty': part(), '.import-checks': part(), '.match-fields': part(),
  };
  const fields: Record<string, any> = {
    origin: { value: origin }, importConfirmed: { checked: false }, match: { checked: match }, approved: { checked: false },
  };
  for (const name of ['item', 'shipping', 'tax', 'fees', 'duty']) {
    fields[name] = { value: amounts[name] ?? '', parentElement: { querySelector: () => null }, removeAttribute() {} };
  }
  fields.namedItem = (name: string) => fields[name];
  return { dataset: { currency }, elements: fields, querySelector: (selector: string) => parts[selector], parts };
}

test('a proposed match survives a Fulfillment change and an import shows why it cannot rank', () => {
  const row = listingRow({ match: true, item: '2599', shipping: '0', tax: '0', fees: '0', duty: '0' });
  const quote = (approved = false) => ({
    seller: 'shop.example', base: '1900', plan: '', eligibility: 'confirmed', match: row.elements.match.checked, approved,
    estimate: { currency: 'USD', origin: row.elements.origin.value, item: '2599', shipping: '0', tax: '0', fees: '0', duty: '0' },
  });
  row.elements.origin.value = 'import';
  updateEstimate(row);
  assert.equal(row.elements.match.checked, true, 'switching to import must not drop the proposed match');
  assert.equal(row.parts['.match-fields'].hidden, false, 'a checked match stays visible so the shopper can clear it');
  assert.match(compareQuotes([delivery, quote()], false), /^Delivery is the only confirmed.*\nshop\.example: enter a US price match as a separate offer\.$/);
  row.elements.origin.value = 'us';
  updateEstimate(row);
  assert.equal(row.elements.match.checked, true);
  assert.match(compareQuotes([delivery, quote()], false), /^Delivery is the only confirmed.*\nshop\.example: confirm the US seller approved/);
  // An import without a proposed match never offers one.
  const imported = listingRow({ origin: 'import' });
  updateEstimate(imported);
  assert.equal(imported.parts['.match-fields'].hidden, true);
});

test('leaving an unreadable estimate line adds no message, so no control below moves under a click', () => {
  const row = listingRow({ item: '2599', shipping: '12,50', tax: '0', fees: '0' });
  let added = 0;
  Object.assign(row.elements.shipping, { setAttribute() {}, ownerDocument: { createElement: () => ({ setAttribute() {} }) },
    parentElement: { querySelector: () => null, append: () => { added++; } } });
  updateEstimate(row);
  assert.equal(added, 0);
  assert.equal(row.parts['.missing'].textContent, 'Still needed: shipping.');
});

test('editing a copied listing or a match withdraws a confirmation but keeps the shopper exclusion', () => {
  for (const status of ['pending', 'unavailable', 'different', 'excluded']) {
    assert.equal(statusAfterEdit(status, true), status);
  }
  assert.equal(statusAfterEdit('confirmed', true), 'pending');
  // A manual quote without a match keeps its status, as it always has.
  assert.equal(statusAfterEdit('confirmed', false), 'confirmed');
});

test('an estimate accepts the listing currency as the seller writes it and refuses another currency', () => {
  assert.deepEqual(summarizeEstimate({ currency: 'GBP', item: '£1,999.00', shipping: '£25', tax: '0', fees: '£ 0.5', duty: '0' }), {
    subtotal: 'GBP\u00a02,024.50', missing: [],
  });
  // Thomann prints "1.999 €" and "9,90 €"; a page in this app prints "EUR 2,400.99".
  assert.deepEqual(summarizeEstimate({ currency: 'EUR', item: '1.999 €', shipping: '9,90', tax: '€0', fees: '€1.234,5', duty: '2,400.99' }), {
    subtotal: 'EUR\u00a05,644.39', missing: [],
  });
  assert.deepEqual(summarizeEstimate({ currency: 'EUR', item: '1.999.000', shipping: '1,99', tax: '12.5', fees: '1999', duty: '0' }), {
    subtotal: 'EUR\u00a02,001,013.49', missing: [],
  });
  const refused = (currency: string, amount: string) =>
    assert.deepEqual(summarizeEstimate({ currency, origin: 'us', item: '100', shipping: amount, tax: '0', fees: '0', duty: '0' }).missing, ['shipping'], currency + ' ' + amount);
  for (const amount of ['$25', '€25', '25 €', 'US$25', 'GBP 25', '9,90', '1.999', '£25£', '£', '£-5', '1,99.5']) refused('GBP', amount);
  for (const amount of ['$25', '£25', '25$', '1.999,00 $', '1,999,00', '1.999.00', '€ 1,99.0', '1.99.9', '12,345.6,7', '€€5']) refused('EUR', amount);
  for (const amount of ['£25', '€25', '25 €', '9,90', '1.999', '0,950']) refused('USD', amount);
  for (const amount of ['0.950', '0,950']) refused('EUR', amount);
});

test('a newer retailer observation of a copied listing replaces its evidence and listed price', () => {
  const listing = { observedAt: Date.parse('2026-12-20T10:00:00Z'), currency: 'USD', priceCents: 259900 };
  const seen = (changes: object) => ({ url: 'https://shop.example/item', stock: 'in_stock', currency: 'USD', priceCents: 289900,
    checkedAt: '2026-12-20T10:05:00Z', time: Date.parse('2026-12-20T10:05:00Z'), ...changes });
  const changed = listingObservation(listing, seen({}));
  assert.equal(changed?.priceCents, 289900);
  assert.equal(changed?.previousCents, 259900);
  assert.match(changed?.evidence ?? '', /^Checked .*2026.* · Listed in stock$/);
  assert.equal(listedText('USD', 259900), 'Listed at USD\u00a02,599.00');
  assert.equal(listedText('EUR', 0), 'Price unconfirmed');
  // The same price, a stock-only check or a check without a price follows the evidence but changes no price.
  for (const changes of [{ priceCents: 259900 }, { priceCents: undefined, currency: undefined, stock: 'out_of_stock' }]) {
    const update = listingObservation(listing, seen(changes));
    assert.equal(update?.priceCents, 259900);
    assert.equal(update?.previousCents, undefined);
  }
  assert.match(listingObservation(listing, seen({ stock: 'out_of_stock', exportFrom: 'DE' }))?.evidence ?? '', /Listed out of stock · Import from DE$/);
  // An older or same-time check, or one in another currency, leaves the copied listing alone.
  for (const changes of [{ time: listing.observedAt }, { time: listing.observedAt - 1 }, { currency: 'EUR' }]) {
    assert.equal(listingObservation(listing, seen(changes)), undefined);
  }
  assert.equal(listingObservation(listing, undefined), undefined);
  // A listing copied without a date follows any dated check, and a first known price is not a change.
  const undated = listingObservation({ ...listing, observedAt: NaN, priceCents: 0 }, seen({}));
  assert.equal(undated?.priceCents, 289900);
  assert.equal(undated?.previousCents, undefined);
});

test('research shows how the request was read above the results, even when nothing is left to list', async () => {
  const shown = async (interpretation: unknown) => {
    const harness = researchForm(async () => Response.json({ mode: 'fixture', options: [], evidence: [], interpretation }));
    await harness.submit();
    assert.equal(harness.status.textContent, 'Example research results ready.');
    return harness.status.descendants.map(node => node.textContent).join('');
  };
  const read = (requiredConditions: string[], excludedConditions: string[], budgetCents: number | null) =>
    shown({ requiredConditions, excludedConditions, budgetCents });
  assert.equal(await read(['new'], [], 200_000), 'Read from your request: new only, up to $2,000.00.');
  assert.equal(await read([], ['used', 'refurbished'], null), 'Read from your request: no used or refurbished.');
  assert.equal(await read(['new', 'open_box'], ['used'], null), 'Read from your request: new or open box only.');
  assert.equal(await read([], [], 9_950), 'Read from your request: up to $99.50.');
  assert.equal(await read([], [], null),
    'No condition or price limit was read from your request. Add words such as “new only” or “under $2,000” to filter.');
  const conflicting = (budgetCents: number | null) =>
    shown({ requiredConditions: [], excludedConditions: [], conflictingConditions: ['new'], budgetCents });
  assert.equal(await conflicting(null), 'Your request both asks for and rules out new, so listings are not filtered on it.');
  assert.equal(await conflicting(200_000),
    'Read from your request: up to $2,000.00. Your request both asks for and rules out new, so listings are not filtered on it.');
  // Only typed values are shown, and an answer without them shows no line.
  assert.equal(await read(['<b>mint</b>'], [], null), 'No condition or price limit was read from your request. Add words such as “new only” or “under $2,000” to filter.');
  assert.equal(await shown(undefined), '');
});

test('the reading line stays with the listings it describes through a pending and a failed retry', async () => {
  let attempts = 0;
  let fail!: () => void;
  const harness = researchForm(async () => {
    if (attempts++ === 0) {
      return Response.json({ mode: 'fixture', options: [], evidence: [],
        interpretation: { requiredConditions: ['new'], excludedConditions: [], conflictingConditions: [], budgetCents: null } });
    }
    await new Promise<void>(resolve => { fail = resolve; });
    return new Response(null, { status: 502 });
  });
  const line = () => harness.status.descendants.map(node => node.textContent).join('');
  await harness.submit();
  const retry = harness.submit();
  assert.equal(line(), 'Read from your request: new only.');
  fail();
  await retry;
  assert.match(harness.status.textContent, /previous search/);
  assert.equal(line(), 'Read from your request: new only.');
  // Another request clears the listings, and the line with them.
  harness.form.elements.prompt.value = 'Something else';
  const other = harness.submit();
  assert.equal(line(), '');
  fail();
  await other;
  assert.equal(line(), '');
});

test('invalid input clears the reading line with the listings', async () => {
  const harness = researchForm(async () => Response.json({ mode: 'fixture', options: [], evidence: [],
    interpretation: { requiredConditions: ['new'], excludedConditions: [], conflictingConditions: [], budgetCents: null } }));
  await harness.submit();
  assert.ok(harness.status.descendants.length);
  harness.form.elements.prompt.value = ' ';
  await harness.submit();
  assert.deepEqual(harness.status.descendants, []);
});
