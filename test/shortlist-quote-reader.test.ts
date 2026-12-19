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
  const remaining = saveQuote([ready, pickup, other], sold).filter(quote => quote.id !== sold.id);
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
