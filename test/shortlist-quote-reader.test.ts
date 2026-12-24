import assert from 'node:assert/strict';
import test from 'node:test';
import { shortlistExamples } from '../src/shortlist/examples.js';
import { amountError, initQuotes, readQuote, renderQuoteEditor, renderQuoteResults, saveQuote } from '../src/reader/shortlist-quotes.js';

const camera = shortlistExamples[0].create();
const candidate = camera.candidates.find(item => item.id === 'fx5-body')!;
const hardware = camera.hardwareGroups.find(item => item.id === candidate.hardwareGroupId)!;
const entry = { candidate, hardware };
const now = '2026-12-19T14:00:00.000Z';
const fields = new Map(Object.entries({
  storeId: 'store-a', method: 'delivery', partNumber: hardware.partNumber, stock: 'ready',
  item: '1299.99', tax: '80.1', shipping: '0', duty: '', fee: '1', discount: '0',
  accessory0: '19.50', accessory1: '', appraisal: '125', bonus: '10',
  redeem: 'same_transaction', bonusRedeem: 'later', quoteCurrency: 'USD',
  observedAt: '2026-12-19T12:00', stockAt: '', expiresAt: '', notes: 'never include',
}));

test('only quote fields leave the editor, preserving cents, unknowns and separate credit timing', () => {
  const quote = readQuote(fields, entry, 'q1', now);
  assert.deepEqual(quote, {
    id: 'q1', candidateId: candidate.id, storeId: 'store-a', partNumber: hardware.partNumber,
    condition: 'new', method: 'delivery', stock: 'ready', currency: 'USD',
    item: 129999, tax: 8010, shipping: 0, duty: null, fee: 100, discount: 0,
    accessories: [1950, null], appraisal: 12500, bonus: 1000,
    redeem: 'same_transaction', bonusRedeem: 'later', stackingConfirmed: false,
    observedAt: new Date('2026-12-19T12:00').toISOString(), stockAt: null, expiresAt: null, confirmedAt: null,
  });
  for (const value of ['-1', '1.005', '1e5', '10000000']) {
    assert.throws(() => readQuote(new Map(fields).set('tax', value), entry, 'q1', now));
  }
});

test('editing a quote preserves costs, FX evidence and timestamps but needs fresh approvals', () => {
  const input = new Map(fields).set('confirmed', 'on').set('stackingConfirmed', 'on')
    .set('quoteCurrency', 'EUR').set('rate', '1.23456789').set('source', 'card').set('rateAt', '2026-12-18T13:30');
  const quote = readQuote(input, entry, 'q1', now);
  assert.equal(quote.confirmedAt, now);
  assert.equal(quote.stackingConfirmed, true);
  assert.deepEqual(quote.fx, { source: 'card', rate: '1.23456789', observedAt: new Date('2026-12-18T13:30').toISOString() });
  const html = renderQuoteEditor(entry, 'USD', [], quote);
  assert.match(html, /Compatible XLR-H2 handle/);
  for (const text of ['1299.99', '19.50', '1.23456789', '2026-12-18T13:30', '2026-12-19T12:00']) {
    assert.ok(html.includes(`value="${text}"`));
  }
  assert.doesNotMatch(html, /\bchecked\b/);
});

test('a held quote shows its next checks but no checkout brief or implied saving', () => {
  const quote = readQuote(fields, entry, 'q1', now);
  const html = renderQuoteResults([entry], [quote], {
    currency: 'USD', asOf: now, cases: [{
      candidateId: candidate.id, caseId: candidate.caseId, first: null, fallback: null, savingCents: null,
      quotes: [{ id: 'q1', ranked: false, holds: ['Review <stock>'], lines: [], sources: [] }],
    }],
  });
  assert.match(html, /Review &lt;stock&gt;/);
  assert.doesNotMatch(html, /<stock>|Checkout brief|Saving|Due today|\bnull\b/);
});

test('a sellout revokes approval for the affected store and method even if the shopper later removes it', () => {
  const ready = { ...readQuote(fields, entry, 'q1', now), stockAt: now, confirmedAt: now, stackingConfirmed: true };
  const pickup = { ...ready, method: 'pickup', id: 'q2' };
  const other = { ...ready, storeId: 'store-b', id: 'q3' };
  const sold = { ...ready, id: 'q4', stock: 'sold_out' };
  const remaining = saveQuote([ready, pickup, other], sold, Date.parse(now)).filter(quote => quote.id !== sold.id);
  assert.equal(remaining[0].confirmedAt, null);
  assert.equal(remaining[0].stackingConfirmed, false);
  assert.equal(remaining[1].confirmedAt, now);
  assert.equal(remaining[2].confirmedAt, now);
});

test('the brief shows server totals, evidence and original currency without a source URL', () => {
  const quote = { ...readQuote(fields, entry, 'q1', now), currency: 'EUR', confirmedAt: now };
  const html = renderQuoteResults([entry], [quote], {
    currency: 'USD', asOf: now, cases: [{
      candidateId: candidate.id, caseId: candidate.caseId, first: quote.id, fallback: null, savingCents: null,
      quotes: [{
        id: quote.id, ranked: true, holds: [], totalCents: 150025, outOfPocketCents: 137525,
        deferredCents: 1000, stockAgeMs: 1800000, validUntil: '2026-12-20T13:30:00.001Z',
        lines: [{ label: 'Item', cents: 150025, originalCents: 129999 }],
        sources: [{ source: 'shopper', observedAt: now, url: 'https://example.com/private' }],
      }],
    }],
  });
  for (const text of ['Checkout brief', 'Print checklist', 'USD 1,500.25', 'USD 1,375.25', 'USD 10.00',
    'EUR 1,299.99', '30 min old', 'shopper', now, candidate.caseId]) assert.ok(html.includes(text));
  assert.doesNotMatch(html, /example.com|<a\b|Saving/);
});

test('a newer ready report revokes earlier approval even after the report is deleted', () => {
  const old = {
    ...readQuote(fields, entry, 'q1', now), stockAt: '2026-12-19T12:00:00Z',
    confirmedAt: '2026-12-19T12:30:00Z', stackingConfirmed: true,
  };
  const latest = { ...old, id: 'q2', stockAt: '2026-12-19T13:00:00Z', confirmedAt: now };
  for (const other of [
    { ...latest, stock: 'unknown' }, { ...latest, stock: 'online' },
    { ...latest, stockAt: '2026-12-19T14:05:00Z' },
    { ...latest, stockAt: '2026-12-19T14:05:00Z', stock: 'sold_out' },
    { ...latest, storeId: 'store-b' }, { ...latest, method: 'pickup' },
    { ...latest, candidateId: 'other' }, { ...latest, unitId: 'unitB' },
  ]) {
    assert.equal(saveQuote([{ ...old }], other, Date.parse(now))[0].confirmedAt, old.confirmedAt);
  }
  assert.equal(saveQuote([{ ...old, confirmedAt: now }], latest, Date.parse(now))[0].confirmedAt, now);
  const remaining = saveQuote([old], latest, Date.parse(now)).filter(q => q.id !== latest.id);
  assert.equal(remaining[0].confirmedAt, null);
  assert.equal(remaining[0].stackingConfirmed, false);
});

test('replacing written terms invalidates the earlier quote independently of the stock time', () => {
  const old = {
    ...readQuote(fields, entry, 'q1', now), observedAt: '2026-12-19T12:00:00Z',
    stockAt: '2026-12-19T12:00:00Z', confirmedAt: now,
  };
  const revision = { ...old, id: 'q2', observedAt: '2026-12-19T13:00:00Z', item: 120000 };
  assert.equal(saveQuote([old], revision, Date.parse(now))[0].confirmedAt, null);
});

test('the deadline and promised day stay calendar dates in the editor and printable brief', () => {
  const promisedBy = '2026-12-23';
  const neededBy = '2026-12-24';
  const quote = readQuote(new Map(fields).set('promisedBy', promisedBy), entry, 'q1', now);
  assert.equal(quote.promisedBy, promisedBy);
  assert.equal('promisedBy' in readQuote(new Map(fields).set('promisedBy', ''), entry, 'q2', now), false);
  const editor = renderQuoteEditor(entry, 'USD', [], quote, neededBy);
  assert.match(editor, /name="promisedBy"[^>]+value="2026-12-23"/);
  assert.match(editor, /2026-12-24/);
  const html = renderQuoteResults([entry], [quote], {
    currency: 'USD', asOf: now, neededBy, cases: [{
      candidateId: candidate.id, caseId: candidate.caseId, first: quote.id,
      quotes: [{ id: quote.id, ranked: true, totalCents: 150000, lines: [], sources: [] }],
    }],
  });
  assert.match(html, /Checkout brief.*Promised by.*2026-12-23.*Needed by.*2026-12-24/s);
});

test('only a confirmed higher open-box cash total flags a premium against identical new hardware', () => {
  const laptop = shortlistExamples[1].create();
  function render(newId: string, ranked = true, boxCents = 120001) {
    const entries = [newId, 'm5-24-box-b'].map(id => {
      const candidate = laptop.candidates.find(c => c.id === id)!;
      return { candidate, hardware: laptop.hardwareGroups.find(h => h.id === candidate.hardwareGroupId)! };
    });
    const quotes = entries.map((entry, i) => readQuote(
      new Map(fields).set('storeId', entry.candidate.seller?.storeId ?? 'store-a'), entry, 'q' + i, now));
    return renderQuoteResults(entries, quotes, {
      currency: 'USD', asOf: now, cases: quotes.map((quote, i) => ({
        candidateId: quote.candidateId, first: quote.id,
        quotes: [{ id: quote.id, ranked: !!i || ranked, totalCents: i ? boxCents : 120000, holds: [], sources: [], lines: [] }],
      })),
    });
  }
  const html = render('m5-24');
  assert.match(html, /Open-box premium.*USD 1,200\.00/);
  assert.equal(html.match(/First choice/g)?.length, 2);
  assert.doesNotMatch(html, /Saving|Fallback/);
  for (const other of [render('m5-48'), render('m5-24', false), render('m5-24', true, 120000)]) {
    assert.doesNotMatch(other, /Open-box premium/);
  }
});

// Just enough of the quote panel to drive initQuotes: its four regions, their listeners and FormData.
function panel(t: { after(fn: () => void): void }) {
  const controls = new Map<string, Record<string, unknown>>();
  let focused = '';
  const control = (selector: string) => {
    if (!controls.has(selector)) controls.set(selector, {
      value: '', disabled: false, focus() { focused = selector; }, remove() {}, reportValidity: () => true,
    });
    return controls.get(selector)!;
  };
  function region() {
    const listeners: Record<string, (event: unknown) => unknown> = {};
    return {
      innerHTML: '', textContent: '', hidden: false, listeners, querySelector: control, focus() {},
      addEventListener(type: string, listener: (event: unknown) => unknown) { listeners[type] = listener; },
      replaceChildren() { this.innerHTML = ''; },
    };
  }
  const parts = { controls: region(), editor: region(), results: region(), status: { ...region(), focus() { focused = 'status'; } } };
  const root = { ...region(), querySelector: (id: string) => parts[id.slice('#quote-'.length) as keyof typeof parts] };
  const { FormData, fetch } = globalThis;
  const sent: { quotes: { id: string; candidateId: string }[] }[] = [];
  globalThis.FormData = function (form: { fields: unknown }) { return form.fields; } as never;
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return { ok: false };
  }) as never;
  t.after(() => Object.assign(globalThis, { FormData, fetch }));
  const quotes = initQuotes(root as never, {});
  const click = (quote: string, key?: string) => root.listeners.click({ target: { closest: () => ({ dataset: { quote, key } }) } });
  // Adds a quote, or saves the one with this key again. A field with a custom error stops the form.
  const save = (candidateId: string, values: Record<string, string> = {}, key?: string) => {
    control('[name=candidateId]').value = candidateId;
    click(key ? 'edit' : 'add', key);
    const invalid = new Set<string>();
    const field = (name: string) => ({
      setCustomValidity(message: string) { if (message) invalid.add(name); else invalid.delete(name); },
    });
    parts.editor.listeners.submit({ preventDefault() {}, target: {
      fields: new Map([...fields, ...Object.entries(values)]), reportValidity: () => !invalid.size,
      elements: { rate: field('rate'), discount: field('discount'), namedItem: field },
    } });
  };
  return { quotes, parts, root, sent, save, click, control, focused: () => focused };
}

const entries = camera.candidates.slice(0, 2).map(item => ({
  candidate: item, hardware: camera.hardwareGroups.find(group => group.id === item.hardwareGroupId)!,
}));
const [first, second] = entries;

test('quotes of a removed configuration wait in the tab, outside comparisons, and return with it', async t => {
  const { quotes, parts, root, sent, save, click } = panel(t);
  quotes.sync(camera.id, entries);
  save(first.candidate.id);
  save(second.candidate.id);
  assert.deepEqual(quotes.sync(camera.id, [second]), { shelved: 1, restored: 0 });
  assert.equal(parts.results.innerHTML.match(/Delete quote/g)?.length, 1);
  assert.match(parts.controls.innerHTML, /1 saved quote is kept in this tab/);
  await click('compare');
  assert.deepEqual(sent.at(-1)!.quotes.map(quote => quote.candidateId), [second.candidate.id]);

  // Clearing everything keeps them too, and says where they went.
  assert.deepEqual(quotes.sync(camera.id, []), { shelved: 1, restored: 0 });
  assert.equal(root.hidden, false);
  assert.match(parts.controls.innerHTML, /2 saved quotes are kept in this tab/);
  assert.deepEqual(quotes.sync(camera.id, entries), { shelved: 0, restored: 2 });
  assert.equal(parts.results.innerHTML.match(/Delete quote/g)?.length, 2);
  assert.doesNotMatch(parts.controls.innerHTML, /kept in this tab/);
});

test('a kept quote loses its confirmation to the same changes as a visible one', t => {
  // The field holds local time, so noon can be after the sellout. Two days earlier is before it in every zone.
  const confirmed = { confirmed: 'on', stockAt: '2026-12-17T12:00' };
  for (const change of ['deadline', 'currency', 'sellout'] as const) {
    const { quotes, parts, save } = panel(t);
    quotes.sync(camera.id, entries);
    save(first.candidate.id, confirmed);
    assert.match(parts.results.innerHTML, /Terms confirmed/);
    const finish = quotes.beginStockCheck(first.candidate.id, ['store-a']);
    quotes.sync(camera.id, [second]);
    if (change === 'deadline') parts.controls.listeners.input({ target: { name: 'neededBy', value: '2027-01-05' } });
    if (change === 'currency') parts.controls.listeners.change({ target: { name: 'currency', value: 'EUR' } });
    finish(new Map(change === 'sellout' ? [['store-a', Date.parse(now)]] : []));
    quotes.sync(camera.id, entries);
    assert.match(parts.results.innerHTML, /Needs confirmation/, change);
  }
});

test('restored quotes past the limit hold the comparison and say how many to delete', t => {
  const { quotes, parts, save, control, focused } = panel(t);
  quotes.sync(camera.id, entries);
  save(first.candidate.id);
  quotes.sync(camera.id, [second]);
  for (let count = 0; count < 20; count++) save(second.candidate.id);
  quotes.sync(camera.id, entries);
  assert.match(parts.controls.innerHTML, /data-quote="compare"[^>]* disabled/);
  assert.match(parts.controls.innerHTML, /Compare takes up to 20 quotes\. Delete 1 to compare\./);
  assert.equal(control('[data-quote=compare]').disabled, false);

  // Saving an edit here cannot send the shopper to the disabled Compare button.
  save(first.candidate.id, {}, 'q1');
  assert.equal(parts.status.textContent, 'Quote saved in this tab. Delete 1 to compare.');
  assert.equal(focused(), '[data-quote="edit"][data-key="q1"]');
});

test('an amount that cannot be read stops the save', t => {
  const { quotes, parts, save } = panel(t);
  quotes.sync(camera.id, entries);
  save(first.candidate.id, { item: '19,50' });
  assert.match(parts.controls.innerHTML, /Add a quote to compare\./);
  save(first.candidate.id, { item: '19.50' });
  assert.match(parts.results.innerHTML, /Item price USD 19\.50/);
});

test('a new comparison currency drops the exchange rate of a kept quote', async t => {
  const { quotes, parts, sent, save, click } = panel(t);
  quotes.sync(camera.id, entries);
  save(first.candidate.id, { quoteCurrency: 'EUR', rate: '1.2', source: 'Bank', rateAt: '2026-12-19T12:00' });
  await click('compare');
  assert.ok(sent.at(-1)!.quotes[0].fx);
  quotes.sync(camera.id, [second]);
  parts.controls.listeners.change({ target: { name: 'currency', value: 'GBP' } });
  quotes.sync(camera.id, entries);
  await click('compare');
  assert.equal(sent.at(-1)!.quotes[0].fx, undefined);
});

test('kept quotes can be deleted without adding their configurations back', t => {
  const { quotes, parts, save, click, focused } = panel(t);
  quotes.sync(camera.id, entries);
  save(first.candidate.id);
  save(second.candidate.id);
  quotes.sync(camera.id, [second]);
  assert.match(parts.controls.innerHTML, /data-quote="delete-kept"[^>]*>Delete kept quotes<\/button>/);
  click('delete-kept');
  assert.equal(parts.status.textContent, '1 kept quote deleted.');
  assert.equal(focused(), '[name=candidateId]');
  assert.deepEqual(quotes.sync(camera.id, entries), { shelved: 0, restored: 0 });

  // With the list cleared there are no controls left, so the message takes focus.
  quotes.sync(camera.id, []);
  click('delete-kept');
  assert.equal(parts.status.textContent, '1 kept quote deleted.');
  assert.equal(focused(), 'status');
  assert.deepEqual(quotes.sync(camera.id, [second]), { shelved: 0, restored: 0 });
});

test('amounts read the way checkouts print them, and a decimal comma only counts in euros', () => {
  const item = (value: string, quoteCurrency = 'USD') =>
    readQuote(new Map(fields).set('item', value).set('quoteCurrency', quoteCurrency), entry, 'q1', now).item;
  for (const value of ['1950', '1,950', '$1,950', '$1,950.00', '1,950 $', ' 1950.00 ']) assert.equal(item(value), 195000, value);
  assert.equal(item('$1,950', 'CAD'), 195000);
  assert.equal(item('£1,950', 'GBP'), 195000);
  for (const value of ['€1.950,50', '1.950,50 €', '1,950.50']) assert.equal(item(value, 'EUR'), 195050, value);
  assert.equal(item('19,50', 'EUR'), 1950);
  assert.equal(item('9,999,999.99'), 999999999);
  for (const value of ['19,50', '1,95', '1.950', '£1,950', '1,9500', '10,000,000', '-1', '$']) {
    assert.throws(() => item(value), /Invalid amount/, value);
    assert.notEqual(amountError(value, 'USD'), '', value);
  }
  // A thousands group never starts with 0: this is more likely cents written with three decimals.
  for (const [value, currency] of [['0,950', 'USD'], ['$0,950', 'USD'], ['00,500', 'GBP'], ['0.950', 'EUR'], ['0,950', 'EUR']]) {
    assert.throws(() => item(value, currency), /Invalid amount/, value);
    assert.match(amountError(value, currency), /cannot start with 0.*0\.95/, value);
  }
  assert.equal(item('10,950'), 1095000);
  assert.equal(item('1,000,500'), 100050000);
  assert.match(amountError('19,50', 'USD'), /point for cents.*19\.50/);
  assert.match(amountError('£1,950', 'USD'), /quote is in USD/);
  assert.equal(amountError('', 'USD'), '');
  assert.equal(amountError('$1,950', 'USD'), '');
});

test('a disabled Compare quotes button says why, and only while it is disabled', t => {
  const { quotes, parts, save } = panel(t);
  quotes.sync(camera.id, entries);
  assert.match(parts.controls.innerHTML, /data-quote="compare"[^>]* aria-describedby="quote-why" disabled/);
  assert.match(parts.controls.innerHTML, /id="quote-why">Add a quote to compare\.</);
  save(first.candidate.id);
  assert.doesNotMatch(parts.controls.innerHTML, /quote-why">|data-quote="compare"[^>]* disabled/);
});
