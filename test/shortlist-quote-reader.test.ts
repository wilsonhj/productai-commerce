import assert from 'node:assert/strict';
import test from 'node:test';
import { shortlistExamples } from '../src/shortlist/examples.js';
import { readQuote, renderQuoteEditor, renderQuoteResults, saveQuote } from '../src/reader/shortlist-quotes.js';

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
