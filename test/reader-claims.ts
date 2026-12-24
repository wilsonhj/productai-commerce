import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { cards } from '../src/cards.ts';
import { bindClaimCheck, renderClaimFindings } from '../src/reader/client.js';
import { FakeButton } from './fixtures/research-form.ts';
import { renderReader } from '../src/reader/page.ts';

const card = cards[0];

test('the local live claim button explains the exact statement sent to Axioms', () => {
  const page = renderReader(card, 'live', { claims: true });
  assert.match(page, /sends this statement and manufacturer link to Axioms for review/);
  assert.match(page, /id="check-claim"[^>]*aria-describedby="claim-notice claim-sent"[^>]*disabled>Check product claim/);
  assert.doesNotMatch(renderReader(card, 'live'), /Check product claim/);
  assert.doesNotMatch(renderReader(card, 'fixture', { claims: true }), /Check product claim/);
  assert.doesNotMatch(renderReader(card, 'live', { claims: true, pilot: true }), /Check product claim/);
});

const finding = {
  text: '<b>Example statement</b>', condition: 'Condition <one>', qualifier: 'Typical use & care.',
  plainTruth: 'Finding <two>', whatWouldChange: 'Check <three>', reuseUntil: '2030-01-01T00:00:00Z',
};

test('the reader attributes each finding separately and keeps its escaped qualifications', () => {
  const html = renderClaimFindings(['verified', 'failed_check', 'checked_not_settled', 'not_covered', 'not_checkable']
    .map(state => ({ ...finding, state })));
  assert.equal(html.match(/as verified/g)?.length, 1);
  assert.match(html, /failed the Axioms check/);
  assert.match(html, /no conclusive answer/);
  assert.match(html, /does not cover/);
  assert.match(html, /could not check/);
  assert.equal(html.match(/Condition &lt;one&gt;/g)?.length, 5);
  assert.equal(html.match(/Typical use &amp; care/g)?.length, 5);
  assert.match(html, /&lt;b&gt;Example statement/);
  assert.match(html, /Finding &lt;two&gt;/);
  assert.match(html, /Check &lt;three&gt;/);
  assert.match(html, /2030-01-01T00:00:00Z/);
  assert.match(renderClaimFindings([{ ...finding, state: 'verified', reuseUntil: '2001-01-01T00:00:00Z' }]), /out of date/);
  assert.throws(() => renderClaimFindings([{ ...finding, state: 'invented' }]));
});

test('claim follow-ups send only the card ID after a click and never poll automatically', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const button = Object.assign(new FakeButton(), { textContent: 'Check product claim', disabled: true });
  const elements = { '#check-claim': button, '#claim-status': { textContent: '' }, '#claim-results': { innerHTML: '' } };
  const answers = [
    Response.json({ mode: 'live', status: 'pending', retryAfterSeconds: 3 }, { status: 202 }),
    Response.json({ mode: 'live', status: 'graded', unresolved: 1, claims: [{ ...finding, state: 'verified' }] }),
    Response.json({ mode: 'live', status: 'refused', reason: 'private' }),
    Response.json({ mode: 'live', error: 'allowance_used' }, { status: 429 }),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => answers.shift());
  bindClaimCheck({ querySelector: (selector: keyof typeof elements) => elements[selector], dataset: { cardId: card.id } });
  assert.equal(request.mock.callCount(), 0);
  const click = () => button.dispatchEvent(new Event('click'));
  click();
  click();
  await nextTurn();
  assert.match(elements['#claim-status'].textContent, /3 seconds/);
  assert.equal(button.busy, true);
  t.mock.timers.tick(2999);
  click();
  t.mock.timers.tick(1);
  assert.equal(button.busy, false);
  assert.equal(request.mock.callCount(), 1);
  click();
  await nextTurn();
  assert.match(elements['#claim-results'].innerHTML, /Axioms marked this statement as verified/);
  assert.match(elements['#claim-results'].innerHTML, /could not grade 1 more statement/);
  click();
  await nextTurn();
  assert.equal(elements['#claim-results'].innerHTML, '');
  assert.match(elements['#claim-status'].textContent, /declined/);
  assert.doesNotMatch(elements['#claim-status'].textContent, /private/);
  click();
  await nextTurn();
  assert.match(elements['#claim-status'].textContent, /used its claim checks/);
  assert.equal(button.busy, true);
  for (const { arguments: [url, init] } of request.mock.calls) {
    assert.equal(url, '/api/claims/check');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { cardId: card.id });
  }
});

test('a statement skipped for want of the product record says what happened instead of naming coverage', async t => {
  const skipped = { ...finding, state: 'not_covered', needs: 'product_record' };
  const html = renderClaimFindings([skipped]);
  assert.match(html, /did not read a product record for this statement, so it gave no grade/);
  assert.doesNotMatch(html, /does not cover/);
  const { renderEvidence } = await import('../src/reader/shortlist-live.js');
  const evidence = renderEvidence({ provider: 'claim', scope: 'claim', url: 'https://mcp.axioms.ai/mcp',
    retrievedAt: '2026-12-01T00:00:00Z', claim: { status: 'graded', claims: [skipped] } });
  assert.match(evidence, /did not read a product record/);
  assert.doesNotMatch(evidence, /not_covered|product_record/);

  const button = Object.assign(new FakeButton(), { textContent: 'Check product claim', disabled: true });
  const elements = { '#check-claim': button, '#claim-status': { textContent: '' }, '#claim-results': { innerHTML: '' } };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ mode: 'live', status: 'not_covered', needs: 'product_record' }));
  bindClaimCheck({ querySelector: (selector: keyof typeof elements) => elements[selector], dataset: { cardId: card.id } });
  button.dispatchEvent(new Event('click'));
  await nextTurn();
  assert.match(elements['#claim-status'].textContent, /did not read a product record/);
});

test('a reused answer says so and keeps the time of the original check', async t => {
  const button = Object.assign(new FakeButton(), { textContent: 'Check product claim', disabled: true });
  const elements = { '#check-claim': button, '#claim-status': { textContent: '' }, '#claim-results': { innerHTML: '' } };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ mode: 'live', status: 'graded', reused: true,
    checkedAt: new Date(2026, 2, 4, 12).toISOString(), claims: [{ ...finding, state: 'verified' }] }));
  bindClaimCheck({ querySelector: (selector: keyof typeof elements) => elements[selector], dataset: { cardId: card.id } });
  button.dispatchEvent(new Event('click'));
  await nextTurn();
  assert.match(elements['#claim-status'].textContent, /^Previous answer reused.*Mar 4, 2026.*not asked again/);
  assert.match(elements['#claim-results'].innerHTML, /as verified/);
});
