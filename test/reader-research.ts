import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { FakeButton, ResearchNode, researchForm } from './fixtures/research-form.ts';
import { bindRetailers } from '../src/reader/compare.js';
import { renderComparison } from '../src/reader/page.ts';

test('only safe shopping sources offer a local estimate, including manual price checks', async () => {
  const listing = { merchant: 'Seller', title: 'Interface', relation: 'matching_title', currency: 'USD', priceCents: 14900 };
  const harness = researchForm(async () => Response.json({
    mode: 'live',
    options: [{ ...listing, url: 'https://shop.example.com/product' }, { ...listing, url: 'javascript:void(0)' }],
    evidence: [
      { field: 'product_page', merchant: 'Shop', text: 'Check price', url: 'https://shop.example.com/item' },
      { field: 'returns', merchant: 'Shop', text: 'Review terms', url: 'https://shop.example.com/returns' },
    ],
  }), 'live');
  await harness.submit();
  const buttons = harness.results.descendants.filter(node => node.tag === 'button' && node.textContent === 'Compare this listing');
  assert.equal(buttons.length, 2);
  for (const action of buttons) assert.equal(action.attrs.type, 'button');
  const seller = retailerCheck(async () => Response.json({ mode: 'live', retailers: [retailerRow] }));
  await seller.click();
  assert.ok(seller.list.descendants.some(node => node.tag === 'button' && node.textContent === 'Compare this listing'));
});

test('a worksheet keeps the exact model, import checks and match approval separate from the USD quote', () => {
  const html = renderComparison({ ...cards.find(card => card.id === 'nord-electro-7-hp')!, productName: 'Recording <Interface>' }, 'live', { automatic: true });
  assert.match(html, /class="estimate"[^]*Recording &lt;Interface&gt;/);
  assert.match(html, /US shipping eligibility.*destination tax.*warranty.*regional compatibility/);
  assert.match(html, /exchange rate and timestamp/);
  assert.match(html, /name="approved">.*US seller/);
  assert.doesNotMatch(html, /name="(?:importConfirmed|approved|match)" checked/);
});

const worksheetNote = 'You can still compare your checkout quotes below.';
const researchStatus = {
  invalid: 'Enter a research request and, if helpful, a five-digit US ZIP.',
  loading: 'Looking up listings and retailer information…',
  fixture: 'Example research results ready.',
  live: 'Research results ready.',
  busy: `Another research request is running or the page is sending too many. Try again in a moment. ${worksheetNote}`,
  allowance: `This server has used its research runs until it restarts. ${worksheetNote}`,
  unavailable: `Research is unavailable. ${worksheetNote}`,
  unreadable: `The research response could not be read. ${worksheetNote}`,
  unreached: `Research could not be reached. ${worksheetNote}`,
};
const researchAnswer = (mode: string) => ({ mode, options: [], evidence: [] });

test('research sends no request for an empty or oversized prompt or a malformed ZIP', async () => {
  let sent = 0;
  const harness = researchForm(async () => { sent++; return Response.json(researchAnswer('fixture')); });
  const attempts: Array<[string, string]> = [['', ''], ['   ', ''], ['x'.repeat(601), ''], ['Compare sound cards', '9021'], ['Compare sound cards', '9021a'], ['Compare sound cards', '902101']];
  for (const [prompt, zip] of attempts) {
    harness.form.elements.prompt.value = prompt;
    harness.form.elements.zip.value = zip;
    harness.status.textContent = '';
    await harness.submit();
    assert.equal(harness.status.textContent, researchStatus.invalid, `prompt ${prompt.length} chars, zip "${zip}"`);
    assert.equal(harness.button.busy, false);
  }
  assert.equal(sent, 0);
  harness.form.elements.prompt.value = 'x'.repeat(600);
  harness.form.elements.zip.value = '90210';
  await harness.submit();
  assert.equal(sent, 1, 'a 600 character prompt is the longest accepted');
});

test('research shows a loading state and ignores a second submit while a request is in flight', async () => {
  let sent = 0;
  let finish!: (response: Response) => void;
  const harness = researchForm(() => { sent++; return new Promise<Response>(resolve => { finish = resolve; }); });
  const first = harness.submit();
  assert.equal(harness.status.textContent, researchStatus.loading);
  assert.equal(harness.button.busy, true);
  assert.equal(harness.results.attrs['aria-busy'], 'true');
  // Not awaited: without the guard this second request would never settle, and the test must fail, not hang.
  void harness.submit();
  assert.equal(sent, 1);
  assert.equal(harness.status.textContent, researchStatus.loading);
  // Enter can still submit while the button keeps focus. The running search keeps its status.
  harness.invalidField();
  assert.equal(harness.status.textContent, researchStatus.loading);
  finish(Response.json(researchAnswer('fixture')));
  await first;
  assert.equal(harness.status.textContent, researchStatus.fixture);
  assert.equal(harness.button.busy, false);
  assert.equal(harness.results.attrs['aria-busy'], 'false');
});

test('research says whether results are example data or live', async () => {
  const fixture = researchForm(async () => Response.json(researchAnswer('fixture')), 'fixture');
  await fixture.submit();
  assert.equal(fixture.status.textContent, researchStatus.fixture);
  const live = researchForm(async () => Response.json(researchAnswer('live')), 'live');
  await live.submit();
  assert.equal(live.status.textContent, researchStatus.live);
  for (const harness of [fixture, live]) {
    assert.equal(harness.button.busy, false);
    assert.equal(harness.results.attrs['aria-busy'], 'false');
  }
});

test('research failures show their own wording, keep the worksheet usable and re-enable the form', async () => {
  const text = (body: string, status: number) => new Response(body, { status });
  const cases: Array<[string, () => Promise<Response>, string]> = [
    ['busy', async () => Response.json({ error: 'busy' }, { status: 429 }), researchStatus.busy],
    ['too many requests', async () => Response.json({ error: 'too_many_requests' }, { status: 429 }), researchStatus.busy],
    ['429 without JSON', async () => text('slow down', 429), researchStatus.busy],
    ['allowance used', async () => Response.json({ error: 'allowance_used' }, { status: 429 }), researchStatus.allowance],
    ['502', async () => Response.json({ error: 'unavailable' }, { status: 502 }), researchStatus.unavailable],
    ['404', async () => text('missing', 404), researchStatus.unavailable],
    ['200 without JSON', async () => text('<html>', 200), researchStatus.unreadable],
    ['wrong mode', async () => Response.json(researchAnswer('live')), researchStatus.unreadable],
    ['no options', async () => Response.json({ mode: 'fixture', evidence: [] }), researchStatus.unreadable],
    ['no evidence', async () => Response.json({ mode: 'fixture', options: [] }), researchStatus.unreadable],
    ['malformed observation', async () => Response.json({ ...researchAnswer('fixture'), retailerObservations: [null] }), researchStatus.unreadable],
    ['malformed stock updates', async () => Response.json({ ...researchAnswer('fixture'), stockUpdates: { length: 1 } }), researchStatus.unreadable],
    ['request throws', async () => { throw new TypeError('offline'); }, researchStatus.unreached],
  ];
  for (const [name, answer, expected] of cases) {
    const harness = researchForm(answer);
    await harness.submit();
    assert.equal(harness.status.textContent, expected, name);
    assert.equal(harness.button.busy, false, `${name}: button enabled again`);
    assert.equal(harness.results.attrs['aria-busy'], 'false', `${name}: not busy`);
    assert.equal(harness.results.children.length, 0, `${name}: no results shown`);
  }
});

test('a failed research retry preserves and labels results only for the same request', async () => {
  let attempts = 0;
  const harness = researchForm(async () => {
    if (attempts++ > 0) return Response.json({ error: 'unavailable' }, { status: 502 });
    return Response.json({ ...researchAnswer('live'), notice: 'First search completed.' });
  }, 'live');
  await harness.submit();
  await harness.submit();
  assert.ok(harness.results.descendants.some(node => node.textContent === 'First search completed.'));
  assert.match(harness.status.textContent, /previous search/i);
  harness.form.elements.zip.value = '02139';
  await harness.submit();
  assert.equal(harness.results.childElementCount, 0);
  assert.doesNotMatch(harness.status.textContent, /previous search/i);
});

test('an invalid research attempt clears earlier results before either validation path returns', async () => {
  for (const field of ['prompt', 'zip'] as const) {
    let sent = 0;
    const harness = researchForm(async () => {
      sent++;
      return sent === 1 ? Response.json(researchAnswer('fixture')) : new Response(null, { status: 502 });
    });
    await harness.submit();
    assert.ok(harness.results.childElementCount > 0);
    const original = harness.form.elements[field].value;
    if (field === 'prompt') {
      harness.form.elements.prompt.value = '   ';
      await harness.submit();
    } else {
      harness.form.elements.zip.value = '021';
      harness.invalidField(); // Native pattern validation prevents the submit event.
    }
    assert.equal(harness.results.childElementCount, 0, field);
    assert.equal(harness.status.textContent, researchStatus.invalid, field);
    assert.equal(sent, 1, field);
    harness.form.elements[field].value = original;
    await harness.submit();
    assert.equal(harness.status.textContent, researchStatus.unavailable, 'cleared results cannot be described as visible');
  }
});

test('research headings call fixture policy text an example and keep live policy text as published by the retailer', async () => {
  const evidence = [
    { merchant: 'Example', field: 'pickup', status: 'published', text: 'Pickup in store.' },
    { merchant: 'Example', field: 'delivery', status: 'needs_confirmation', text: 'Ask the store.' },
  ];
  const headings = async (mode: string) => {
    const harness = researchForm(async () => Response.json({ mode, options: [], evidence }), mode);
    await harness.submit();
    return harness.results.descendants.map(node => node.textContent).filter(line => /^(Example policy text|Published by retailer|Needs confirmation)$/.test(line));
  };
  assert.deepEqual(await headings('fixture'), ['Example policy text', 'Needs confirmation']);
  assert.deepEqual(await headings('live'), ['Published by retailer', 'Needs confirmation']);
});

test('retailer evidence is one card per seller, keeping every source and naming what still needs confirming', async () => {
  const unconfirmed = (field: string, text: string) => ({ merchant: 'a.example', field, status: 'needs_confirmation', text, url: null });
  const evidence = [
    unconfirmed('online_availability', 'Confirm it can be ordered.'),
    { merchant: 'a.example', field: 'returns', status: 'published', text: 'Return terms.', url: 'https://example.org/returns' },
    unconfirmed('tax', 'Use a checkout quote.'),
    { merchant: 'b.example', field: 'warranty', status: 'published', text: 'Warranty terms.', url: 'https://example.org/warranty' },
    { ...unconfirmed('tax', 'Tax notes.'), merchant: 'c.example', url: 'https://example.org/tax' },
  ];
  const harness = researchForm(async () => Response.json({ mode: 'live', options: [], evidence }), 'live');
  await harness.submit();
  const cards = harness.results.descendants.filter(node => node.className === 'research-listing');
  const text = (card: ResearchNode) => card.descendants.map(node => node.textContent).filter(Boolean).join(' ');
  assert.deepEqual(cards.map(card => card.children[0].textContent), ['a.example', 'b.example', 'c.example']);
  assert.match(text(cards[0]), /Returns Published by retailer Return terms\. Retailer source Needs confirmation : online availability, tax\./);
  // The advice for each unconfirmed field stays available under that line.
  assert.match(text(cards[0]), /Confirm it can be ordered\..*Use a checkout quote\./);
  assert.doesNotMatch(text(cards[1]), /Needs confirmation/);
  assert.deepEqual(cards.map(card => card.descendants.filter(node => node.tag === 'a').map(node => node.attrs.href)),
    [['https://example.org/returns'], ['https://example.org/warranty'], ['https://example.org/tax']]);
  // An unconfirmed statement that links its page is shown with it, not folded under "What to check".
  assert.match(text(cards[2]), /Needs confirmation Tax notes\. Retailer source/);
  assert.doesNotMatch(text(cards[2]), /What to check/);
});

test('a shortlist pick identifies the selected listing when retailers use the same title', async () => {
  const common = { title: 'Scarlett 2i2', relation: 'matching_title', currency: 'USD' };
  const options = [
    { ...common, id: 'a', merchant: 'First seller', priceCents: 12000, url: 'https://example.com/first' },
    { ...common, id: 'b', merchant: 'Second seller', priceCents: 15000, url: 'https://example.org/second' },
  ];
  const decision = { summary: 'Selected listing', picks: [{ id: 'b', reason: 'Check the listed price.' }] };
  const harness = researchForm(async () => Response.json({ mode: 'live', options, evidence: [], decision }), 'live');
  await harness.submit();
  const shortlist = harness.results.descendants.find(node => node.className === 'research-picks');
  assert.ok(shortlist);
  const visible = shortlist.descendants.map(node => node.textContent).join(' ');
  assert.match(visible, /Second seller/);
  assert.match(visible, /\$150\.00 listed/);
  assert.doesNotMatch(visible, /First seller/);
  assert.deepEqual(shortlist.descendants.filter(node => node.tag === 'a').map(node => node.attrs.href),
    ['https://example.org/second']);
});

const retailerStatus = {
  loading: 'Checking retailer pages…',
  observed: 'Store listings can change. Verify the final price and delivery with each retailer.',
  unobserved: 'No price or stock could be read from these pages. Check the seller pages directly.',
  busy: 'Another retailer check is running or the page is sending too many. Try again in a moment.',
  allowance: 'The retailer check allowance has been used.',
  failed: 'Retailer checks are unavailable. You can still compare quotes below.',
};
const retailerRow = { url: 'https://example.org/p', merchant: 'example.org', priceCents: 249900, currency: 'USD',
  stock: 'in_stock', checkedAt: '2026-12-15T12:00:00Z' };

function retailerCheck(request: typeof fetch, refreshStock = (_rows: unknown[]) => {}) {
  let listener!: () => Promise<void>;
  const button = Object.assign(new FakeButton(), {
    disabled: true, dataset: { cardId: 'sony-a7-v' },
    addEventListener(type: string, handler: () => Promise<void>) { assert.equal(type, 'click'); listener = handler; },
  });
  const status = { textContent: '' };
  const list = new ResearchNode('ul');
  list.append(new ResearchNode('li'));
  bindRetailers(button, status, list, request, refreshStock);
  return { button, status, list, click: () => listener() };
}

test('a retailer check shows a loading state, ignores a second click and restores the button with the results', async () => {
  const sent: Array<[string, RequestInit]> = [];
  let finish!: (response: Response) => void;
  const refreshed: unknown[][] = [];
  const harness = retailerCheck((url, init) => {
    sent.push([String(url), init!]);
    return new Promise<Response>(resolve => { finish = resolve; });
  }, rows => { refreshed.push(rows); });
  assert.equal(harness.button.busy, false, 'the script enables the button');
  const first = harness.click();
  assert.equal(harness.status.textContent, retailerStatus.loading);
  assert.equal(harness.button.busy, true);
  assert.equal(harness.list.childElementCount, 0, 'old results are cleared');
  void harness.click();
  assert.equal(sent.length, 1);
  finish(Response.json({ mode: 'live', retailers: [retailerRow] }));
  await first;
  assert.deepEqual(refreshed, [[retailerRow]]);
  assert.equal(harness.status.textContent, retailerStatus.observed);
  assert.equal(harness.list.childElementCount, 1);
  assert.equal(harness.button.busy, false);
  assert.equal(sent[0][0], '/api/retailers/check');
  assert.equal(sent[0][1].method, 'POST');
  assert.deepEqual(JSON.parse(String(sent[0][1].body)), { cardId: 'sony-a7-v' });
});

test('a dollar-denominated export carries its reviewed origin into the seller results', async () => {
  const check = retailerCheck(async () => Response.json({ mode: 'live', retailers: [{ ...retailerRow, exportFrom: 'DE' }] }));
  await check.click();
  assert.match(check.list.descendants.map(node => node.textContent).join(' '), /USD.*Import from DE/);
});

test('retailer checks without observations, busy, allowance and failure states each restore the button', async () => {
  const text = (body: string, status: number) => new Response(body, { status });
  const unobserved = { ...retailerRow, priceCents: null, stock: 'unknown' };
  const cases: Array<[string, () => Promise<Response>, string, number]> = [
    ['no usable metadata', async () => Response.json({ mode: 'live', retailers: [unobserved] }), retailerStatus.unobserved, 1],
    ['no retailers', async () => Response.json({ mode: 'live', retailers: [] }), retailerStatus.unobserved, 0],
    ['busy', async () => Response.json({ mode: 'live', error: 'busy' }, { status: 429 }), retailerStatus.busy, 0],
    ['allowance used', async () => Response.json({ mode: 'live', error: 'allowance_used' }, { status: 429 }), retailerStatus.allowance, 0],
    ['too many requests', async () => Response.json({ error: 'too_many_requests' }, { status: 429 }), retailerStatus.busy, 0],
    ['429 without JSON', async () => text('slow down', 429), retailerStatus.busy, 0],
    ['502', async () => Response.json({ mode: 'live', error: 'unavailable' }, { status: 502 }), retailerStatus.failed, 0],
    ['404', async () => text('Not found', 404), retailerStatus.failed, 0],
    ['200 without JSON', async () => text('<html>', 200), retailerStatus.failed, 0],
    ['fixture mode', async () => Response.json({ mode: 'fixture', retailers: [retailerRow] }), retailerStatus.failed, 0],
    ['no retailer list', async () => Response.json({ mode: 'live', retailers: {} }), retailerStatus.failed, 0],
    ['malformed stock', async () => Response.json({ mode: 'live', retailers: [null] }), retailerStatus.failed, 0],
    ['request rejected', async () => { throw new TypeError('offline'); }, retailerStatus.failed, 0],
  ];
  for (const [name, answer, expected, rows] of cases) {
    const harness = retailerCheck(answer);
    await harness.click();
    assert.equal(harness.status.textContent, expected, name);
    assert.equal(harness.list.childElementCount, rows, `${name}: results`);
    assert.equal(harness.button.busy, false, `${name}: button enabled again`);
    await harness.click();
    assert.equal(harness.status.textContent, expected, `${name}: a second click works`);
  }

  // Each unconfirmed seller keeps its link and explains only a known reason.
  const retailers = ['manual', 'unavailable', 'ambiguous', 'private error'].map((reason, index) => ({
    ...unobserved, url: 'https://example.org/p/' + index, reason,
  }));
  const { list, click } = retailerCheck(async () => Response.json({ mode: 'live', retailers }));
  await click();
  const copy = list.children.map(row => row.descendants.map(node => node.textContent).join(' '));
  assert.match(copy[0], /Check this listing manually/);
  assert.match(copy[1], /Could not reach the listing/);
  assert.match(copy[2], /Could not verify a single offer for this model/);
  assert.doesNotMatch(copy.join(' '), /private|Checked /);
  assert.deepEqual(list.descendants.filter(node => node.tag === 'a').map(node => node.attrs.href), retailers.map(row => row.url));
});
