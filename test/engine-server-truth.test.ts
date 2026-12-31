import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TruthError } from '../src/engine/truth.ts';
import type { TruthSource } from '../src/engine/truth.ts';
import {
  checkId, context, exampleLaw, gradedClaim, item, offer, opened, shelfAnswer, truthStub, withTruth,
} from './fixtures/case-server.ts';

const question = 'MacBook Pro 16-inch (new). Weighing: battery life, sustained compute.';

test('a consult first shows the exact text it would send, and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const { data, isError } = await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'] });
  assert.equal(isError, false);
  assert.deepEqual([data.status, data.shelf, data.question], ['preview', 'laptops', question]);
  assert.deepEqual(stub.sent, []);
});

test('an approved consult sends the shelf and that text only, and keeps each law as dated evidence', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'] });
  const { data, isError } = await call('case_consult', { caseId, terms: ['battery life', 'sustained compute'], approved: question });
  assert.equal(isError, false);
  assert.deepEqual(stub.sent, [{ tool: 'consult', category: 'laptops', question }]);
  assert.deepEqual(data, {
    caseId, status: 'ok', shelf: { slug: 'laptops', status: 'matched' }, source: 'Axioms.ai Truth Graph',
    pack: { id: 'pack_v1_laptops_0001', corpusEpoch: '2026-12-03', verification: 'baseline_unverified' },
    laws: [{ evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', ...exampleLaw }], gates: [],
    unaddressedTerms: ['open-box'], liveKinds: ['prices and deals'],
    note: 'Laws are category background for weighing trade-offs. They are not facts about this product, its price or its stock. This shelf has not been through the provider\'s verification, so treat its laws as unverified.',
  });
  // A recorded rule can cite the law.
  await call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  const cited = await call('case_check_eligibility', { caseId, pathId: 'best-buy', evidence: [],
    eligibility: { state: 'eligible', rule: 'Public price', evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', effectiveOn: '2026-12-01' } });
  assert.equal(cited.isError, false);
});

test('a consult whose approved text is not the exact preview is refused and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const { data } = await call('case_consult', { caseId, terms: ['battery life'], approved: question });
  assert.equal(data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});

test('a consult term with a link glued to a word, or written with one or a backward slash, is refused as a link', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const term of ['seexhttps://example.com/x', 'link_https:/example.com/x', 'at http:\\\\example.com\\x']) {
    const { data } = await call('case_consult', { caseId, terms: [term] });
    assert.equal(data.error, 'invalid_input', term);
    assert.match(data.message, /a link/, term);
  }
  assert.deepEqual(stub.sent, []);
});

test('a postal code stored in Arabic-Indic digits is refused in that spelling and in plain digits before any call', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { context: { ...context, destination: { country: 'EG', postalCode: '\u0661\u0662\u0663\u0664\u0665' } } });
  for (const term of ['ship to \u0661\u0662\u0663\u0664\u0665', 'ship to 12345', 'ship to \u06f1\u06f2\u06f3\u06f4\u06f5']) {
    const { data } = await call('case_consult', { caseId, terms: [term] });
    assert.equal(data.error, 'invalid_input', term);
  }
  assert.deepEqual(stub.sent, []);
});

test('a consult term or item name with personal details is refused without repeating it', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { context: { ...context, destination: { country: 'GB', postalCode: 'SW1A 1AA' } } });
  for (const term of ['for Jane Doe, 12 Main Street', 'mail jane@example.com', 'call 714 555 0100', 'order 4471002233', 'see https://example.com/x', 'ship to sw1a1aa', 'ship to SW1A_1AA', 'ship to SW1A%201AA', 'ship to SW1A%252D1AA', 'my name is Jane']) {
    const { data } = await call('case_consult', { caseId, terms: [term] });
    assert.equal(data.error, 'invalid_input', term);
    assert.ok(!data.message.includes(term), term);
  }
  const named = await withTruth(stub, { item: { ...item, name: 'MacBook for Dr. Jane Doe' } });
  assert.equal((await named.call('case_consult', { caseId: named.caseId, terms: ['battery'] })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
  // Ordinary product terms pass.
  const ok = await call('case_consult', { caseId, terms: ['24GB memory', '1 TB drive', 'M5 Pro 18-core', 'best way to run local AI models'] });
  assert.equal(ok.data.status, 'preview');
});

test('formatted phone numbers are blocked before preview or approval for both Truth Graph tools', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const number of ['(212) 555-0199', '+1 (212)555.0199', '(212) 555 0199', '(212) 555 - 0199',
    '212–555–0199', '+44 20 7946 0958', '+33 1 23 45 67 89']) {
    const text = `call ${number}`;
    for (const [tool, args, approval] of [
      ['case_consult', { terms: [text] }, `MacBook Pro 16-inch (new). Weighing: ${text}.`],
      ['case_check_claim', { claim: text }, text],
    ] as const) {
      for (const approved of [undefined, approval]) {
        const { data } = await call(tool, { caseId, ...args, approved });
        assert.equal(data.error, 'invalid_input', tool);
        assert.ok(!JSON.stringify(data).includes(number));
      }
    }
  }
  assert.deepEqual(stub.sent, []);
});

test('a shelf reached by alias gives no laws until the shopper confirms or corrects it', async () => {
  const stub = truthStub({ shelf: category => (category === 'keyboards'
    ? shelfAnswer({ category: 'computer-keyboards', resolvedBy: 'alias' }) : shelfAnswer({ category })) });
  const piano = { name: 'Nord Stage 4 88', mpn: 'NS4-88', shelf: { slug: 'keyboards', status: 'matched' }, variant: { condition: 'new' } };
  const { call, caseId } = await withTruth(stub, { item: piano });
  const first = (await call('case_ground_shelf', { caseId })).data;
  assert.deepEqual([first.status, first.shelf, first.resolvedShelf, first.resolvedBy, first.laws], ['confirm_shelf', { slug: 'keyboards', status: 'unresolved' }, 'computer-keyboards', 'alias', undefined]);
  // Nothing from the wrong shelf was kept.
  await call('case_record_offer', { caseId, ...offer('store', 300000, 24000, { offered: { mpn: 'NS4-88', variant: { condition: 'new' }, evidence: 'e1' } }) });
  const cited = await call('case_check_eligibility', { caseId, pathId: 'store', evidence: [],
    eligibility: { state: 'eligible', rule: 'x', evidence: 'law:pack_v1_laptops_0001:LAP.L1.1.2', effectiveOn: '2026-12-01' } });
  assert.equal(cited.data.error, 'invalid_case');
  const corrected = (await call('case_ground_shelf', { caseId, shelf: 'stage-pianos' })).data;
  assert.deepEqual([corrected.status, corrected.shelf, corrected.laws.length], ['ok', { slug: 'stage-pianos', status: 'matched' }, 1]);
  assert.deepEqual(stub.sent, [{ tool: 'ground', category: 'keyboards' }, { tool: 'ground', category: 'stage-pianos' }]);
});

test('an answer that does not say how the shelf was reached is treated as unconfirmed', async () => {
  const stub = truthStub({ shelf: () => shelfAnswer({ resolvedBy: null }) });
  const { call, caseId } = await withTruth(stub);
  assert.equal((await call('case_ground_shelf', { caseId })).data.status, 'confirm_shelf');
});

test('an uncovered shelf names nearby shelves and leaves the case shelf unresolved', async () => {
  const stub = truthStub({ shelf: () => ({ status: 'not_covered', reason: 'shelf_not_served', nearestShelves: ['laptops', 'tv-displays'] }) });
  const { call, caseId } = await withTruth(stub);
  const { data, isError } = await call('case_ground_shelf', { caseId });
  assert.equal(isError, false);
  assert.deepEqual(data, { caseId, status: 'not_covered', shelf: { slug: 'laptops', status: 'unresolved' }, reason: 'shelf_not_served', nearestShelves: ['laptops', 'tv-displays'],
    note: 'No category guidance is available for this shelf. A nearby shelf applies only if the shopper confirms it; pass it as "shelf".' });
});

test('a case shelf that is not a slug is never sent', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { item: { ...item, shelf: { slug: 'Laptops for Jane', status: 'matched' } } });
  assert.equal((await call('case_ground_shelf', { caseId })).data.error, 'invalid_input');
  assert.equal((await call('case_ground_shelf', { caseId, shelf: 'Not A Slug' })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});

test('guidance that fails or is not configured is a tool error, never an empty answer', async () => {
  for (const [error, code] of [[new TruthError('rate_limited', '2026-12-16T00:00:00Z'), 'rate_limited'], [new TruthError('access'), 'access'], [new Error('boom'), 'unavailable']] as const) {
    const attempts: string[] = [];
    const fail = (tool: string) => async () => { attempts.push(tool); throw error; };
    const truth: TruthSource = { consult: fail('consult'), ground: fail('ground'), check: fail('check') };
    const { call, caseId } = await withTruth({ truth });
    const { question } = (await call('case_consult', { caseId, terms: ['battery'] })).data;
    const { claim } = (await call('case_check_claim', { caseId, claim: 'x is y' })).data;
    for (const [tool, args] of [
      ['case_ground_shelf', {}], ['case_consult', { terms: ['battery'], approved: question }],
      ['case_check_claim', { claim: 'x is y', approved: claim }],
    ] as const) {
      const result = await call(tool, { caseId, ...args });
      assert.deepEqual([result.isError, result.data.error], [true, code], tool);
    }
    // One approval pays for one attempt, even when it fails.
    for (const [tool, args] of [
      ['case_consult', { terms: ['battery'], approved: question }], ['case_check_claim', { claim: 'x is y', approved: claim }],
    ] as const) assert.equal((await call(tool, { caseId, ...args })).data.error, 'invalid_input', tool);
    assert.deepEqual(attempts, ['ground', 'consult', 'check']);
  }
  const { call, caseId } = await opened();
  for (const [tool, args] of [['case_ground_shelf', {}], ['case_consult', { terms: ['battery'] }], ['case_check_claim', { claim: 'x is y' }]] as const) {
    assert.equal((await call(tool, { caseId, ...args })).data.error, 'not_configured', tool);
  }
});

test('a claim check shows the text first, strips link queries, and starts only once approved', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  const claim = 'This model has an OLED panel: https://www.best-buy.example/site/macbook/6534615.p?skuId=6534615&ref=abc#specs';
  const sentText = 'This model has an OLED panel: https://www.best-buy.example/site/macbook/6534615.p';
  const preview = (await call('case_check_claim', { caseId, claim })).data;
  assert.deepEqual([preview.status, preview.claim], ['preview', sentText]);
  // Space around the claim is not part of the text to approve.
  assert.equal((await call('case_check_claim', { caseId, claim: ` ${claim}\n` })).data.claim, sentText);
  assert.deepEqual(stub.sent, []);
  assert.equal((await call('case_check_claim', { caseId, claim, approved: claim })).data.error, 'invalid_input');
  const started = (await call('case_check_claim', { caseId, claim, approved: sentText })).data;
  assert.deepEqual([started.status, started.checkId, started.retryAfterMs], ['pending', checkId, 3000]);
  assert.deepEqual(stub.sent, [{ tool: 'check', claim: sentText, category: 'laptops' }]);
});

test('a claim with personal details or a non-https link is refused and sends nothing', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  for (const claim of ['Jane at jane@example.com says it lasts 20 hours', 'Rep at 12 Main Street said it is unbinned', 'See http://example.com/specs', 'See https://user:secret@example.com/specs', 'Order 4471002233 includes AppleCare']) {
    assert.equal((await call('case_check_claim', { caseId, claim })).data.error, 'invalid_input', claim);
  }
  // A link that is not plain https, including one that does not parse, says so rather than
  // reading as some other personal detail, and is never previewed with its query.
  for (const claim of ['See http://example.com/specs', 'See https://exa%zz.example/p?session=example-only']) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.error, 'invalid_input', claim);
    assert.match(data.message, /plain https link/, claim);
  }
  assert.deepEqual(stub.sent, []);
});

// Observed live on December 23, 2026, for a claim that did name a product page.
test('a reason written for software reaches the assistant in plain words', async () => {
  const reason = 'record not fetched: pass product_url';
  for (const answer of [{ status: 'not_covered' as const, reason },
    { status: 'graded' as const, checkId, claims: [{ ...gradedClaim, state: 'not_covered' as const, reason }] }]) {
    const { call, caseId } = await withTruth(truthStub({ check: () => answer }));
    await call('case_check_claim', { caseId, claim: 'Example claim.' });
    const { data } = await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' });
    assert.match(JSON.stringify(data), /did not read a product page for this statement/);
    assert.doesNotMatch(JSON.stringify(data), /product_url|not fetched/);
  }
});

test('a check is polled by its own case only, not before the provider asked, and its grades become evidence', async () => {
  let clock = Date.parse('2026-12-14T02:00:00Z');
  const stub = truthStub({ check: input => ('checkId' in input ? { status: 'graded', checkId, claims: [gradedClaim] } : { status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub, {}, { now: () => new Date(clock) });
  assert.equal((await call('case_check_claim', { caseId, checkId })).data.error, 'not_found');
  await call('case_check_claim', { caseId, claim: 'Example claim.' });
  await call('case_check_claim', { caseId, claim: 'Example claim.', approved: 'Example claim.' });
  const early = (await call('case_check_claim', { caseId, checkId })).data;
  assert.deepEqual([early.status, early.retryAfterMs], ['pending', 3000]);
  assert.equal(stub.sent.length, 1);
  clock += 3000;
  const { data } = await call('case_check_claim', { caseId, checkId });
  assert.deepEqual(stub.sent[1], { tool: 'check', checkId });
  assert.deepEqual(data, {
    caseId, status: 'graded', checkId, source: 'Axioms.ai Truth Graph',
    claims: [{ evidence: 'claim:1.1', ...gradedClaim }],
    note: 'Only "verified" and "failed_check" are findings. Every other state means the claim was not settled, and says nothing for or against it.',
  });
  const other = await withTruth(stub);
  assert.equal((await other.call('case_check_claim', { caseId: other.caseId, checkId })).data.error, 'not_found');
  // A finished check answers from the case without another call.
  assert.equal((await call('case_check_claim', { caseId, checkId })).data.status, 'graded');
  assert.equal(stub.sent.length, 2);
});

test('new claim checks stop at the allowance; previews and polls do not count', async () => {
  const stub = truthStub({ check: () => ({ status: 'not_covered', reason: 'shelf not served' }) });
  const { call, caseId } = await withTruth(stub, {}, { claimLimit: 1 });
  await call('case_check_claim', { caseId, claim: 'Claim one.' });
  const first = (await call('case_check_claim', { caseId, claim: 'Claim one.', approved: 'Claim one.' })).data;
  assert.deepEqual([first.status, first.reason], ['not_covered', 'shelf not served']);
  await call('case_check_claim', { caseId, claim: 'Claim two.' });
  assert.equal((await call('case_check_claim', { caseId, claim: 'Claim two.', approved: 'Claim two.' })).data.error, 'allowance_used');
  assert.equal(stub.sent.length, 1);
});

test('a consult question does not repeat a configuration the item name already states', async () => {
  const stub = truthStub();
  const named = { ...item, name: 'MacBook Pro 16-inch, M5 Pro, 24GB memory', variant: { condition: 'new', configuration: 'M5 Pro, 24GB memory' } };
  const { call, caseId } = await withTruth(stub, { item: named });
  assert.equal((await call('case_consult', { caseId, terms: ['battery life'] })).data.question, 'MacBook Pro 16-inch, M5 Pro, 24GB memory (new). Weighing: battery life.');
  const other = await withTruth(stub, { item: { ...item, variant: { condition: 'new', configuration: '48GB memory' } } });
  assert.equal((await other.call('case_consult', { caseId: other.caseId, terms: ['battery life'] })).data.question, 'MacBook Pro 16-inch (new, 48GB memory). Weighing: battery life.');
});

test('a claim link loses its whole query even when its path has an apostrophe or a bracket', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  for (const [claim, expected] of [
    ["Rated 18 hours: https://retailer.example/manufacturer's-laptop?session=example-only", "Rated 18 hours: https://retailer.example/manufacturer's-laptop"],
    ['Rated 18 hours (see https://retailer.example/p?session=example-only).', 'Rated 18 hours (see https://retailer.example/p).'],
    ['Rated 18 hours: https://retailer.example/laptop_(2026)?ref=abc#specs', 'Rated 18 hours: https://retailer.example/laptop_(2026)'],
    ["Its label reads 'https://retailer.example/p?session=example-only'.", "Its label reads 'https://retailer.example/p'."],
  ]) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.claim, expected, claim);
    assert.doesNotMatch(data.claim, /session|ref=|#specs/);
  }
  assert.deepEqual(stub.sent, []);
});

test('a claim link glued to a word, or written with a stray or backward slash, still loses its whole query', async () => {
  const stub = truthStub({ check: () => ({ status: 'pending', checkId, retryAfterMs: 3000 }) });
  const { call, caseId } = await withTruth(stub);
  for (const [claim, expected] of [
    ['Rated 18 hours, listed athttps://retailer.example/p?session=example-only', 'Rated 18 hours, listed athttps://retailer.example/p'],
    ['Rated 18 hours: link_https://retailer.example/p?session=example-only', 'Rated 18 hours: link_https://retailer.example/p'],
    ['Rated 18 hours: https:/retailer.example/p?session=example-only', 'Rated 18 hours: https://retailer.example/p'],
    ['Rated 18 hours: https:\\\\retailer.example\\p?session=example-only', 'Rated 18 hours: https://retailer.example/p'],
  ]) {
    const { data } = await call('case_check_claim', { caseId, claim });
    assert.equal(data.claim, expected, claim);
    await call('case_check_claim', { caseId, claim, approved: data.claim });
  }
  assert.equal(stub.sent.length, 4);
  for (const sent of stub.sent) assert.doesNotMatch(JSON.stringify(sent), /session/);
});

test('approval requires the current case, tool, shelf and exact one-use preview', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub);
  const claim = 'Example claim.';
  const terms = ['battery life', 'sustained compute'];
  const send = () => call('case_check_claim', { caseId, claim, approved: claim });
  assert.equal((await send()).data.error, 'invalid_input');
  assert.equal((await call('case_consult', { caseId, terms, approved: question })).data.error, 'invalid_input');
  await call('case_consult', { caseId, terms });
  assert.equal((await call('case_consult', { caseId, terms, shelf: 'phones', approved: question })).data.error, 'invalid_input');
  await call('case_check_claim', { caseId, claim });
  const other = (await call('case_open', { item, context })).data.caseId;
  assert.equal((await call('case_check_claim', { caseId: other, claim, approved: claim })).data.error, 'invalid_input');
  assert.equal((await send()).isError, false);
  assert.equal((await send()).data.error, 'invalid_input');
  assert.equal(stub.sent.length, 1);
});

const postalContext = { ...context, destination: { country: 'US', postalCode: '00000' } };

test('reject personal details in retained product links and shelf slugs', async () => {
  const stub = truthStub();
  const { call, caseId } = await withTruth(stub, { context: postalContext });
  for (const path of ['00000', '%30%30%30%30%30', 'name%40shop.example', '12-Main-Street']) {
    const claim = 'Laptop https://shop.example/product/' + path;
    assert.equal((await call('case_check_claim', { caseId, claim })).data.error, 'invalid_input');
    assert.equal((await call('case_check_claim', { caseId, claim, approved: claim })).data.error, 'invalid_input');
  }
  assert.equal((await call('case_ground_shelf', { caseId, shelf: 'item-00000' })).data.error, 'invalid_input');
  assert.deepEqual(stub.sent, []);
});
