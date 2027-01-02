import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonQuery, readComparison, readHandoff } from '../src/shortlist/link.js';
import { liveCatalog } from '../src/shortlist/catalog.ts';
import { shortlistExamples } from '../src/shortlist/examples.js';
import { compareShortlist, createShortlist } from '../src/shortlist/model.js';

const live = liveCatalog.map(({ id, create }) => ({ id, decision: create() }));
const examples = shortlistExamples.map(({ id, create }) => ({ id, decision: create() }));
const seller = (candidateId: string, market = 'US', intent = 'shipping') => ({ candidateId, market, intent });

test('a comparison link restores the same products, baseline, requirements and seller choices', () => {
  const { decision } = live[0];
  const ids = ['canon-r6-iii', 'sony-a7-v-open-box', 'nikon-z6-iii'];
  const query = comparisonQuery({
    candidateIds: ['sony-a7-v-open-box', 'canon-r6-iii', 'nikon-z6-iii'], baselineCandidateId: 'canon-r6-iii',
    hiddenRequirementIds: ['claim'], onlyDifferences: true, peerId: 'nikon-z6-iii',
  }, seller('nikon-z6-iii', 'GB', 'pickup'));
  assert.equal(query, 'compare=canon-r6-iii,sony-a7-v-open-box,nikon-z6-iii&without=claim&differences=only&beside=nikon-z6-iii&check=nikon-z6-iii&market=GB&fulfillment=pickup');
  assert.deepEqual(readComparison('?' + query, live), {
    groupId: 'camera-bodies', candidateIds: ids, hiddenRequirementIds: ['claim'], onlyDifferences: true, peerId: 'nikon-z6-iii',
    seller: seller('nikon-z6-iii', 'GB', 'pickup'), partial: false,
  });
  // Choices left at their defaults stay out, and read back as the same defaults.
  const short = comparisonQuery({ candidateIds: ['sony-a7-v'], baselineCandidateId: 'sony-a7-v', hiddenRequirementIds: [], onlyDifferences: false }, seller('sony-a7-v'));
  assert.equal(short, 'compare=sony-a7-v');
  assert.deepEqual(readComparison(short, live), {
    groupId: 'camera-bodies', candidateIds: ['sony-a7-v'], hiddenRequirementIds: [], onlyDifferences: false, peerId: null, seller: seller('sony-a7-v'), partial: false,
  });
  assert.ok(decision.candidates.length);
});

test('a shared example gives the same verdicts as the comparison it came from', () => {
  for (const { id, decision } of examples) {
    const every = decision.requirements.map(r => r.id);
    const candidateIds = decision.candidates.map(c => c.id).reverse();
    const hiddenRequirementIds = every.slice(0, 1);
    const baselineCandidateId = candidateIds[1];
    const shared = readComparison(comparisonQuery({ candidateIds, baselineCandidateId, hiddenRequirementIds, onlyDifferences: false }), examples)!;
    assert.ok('candidateIds' in shared);
    assert.equal(shared.groupId, id);
    const verdicts = (ids: string[], baseline: string, hidden: string[]) => compareShortlist(
      createShortlist({ ...decision, candidates: ids.map(one => decision.candidates.find(c => c.id === one)!), baselineCandidateId: baseline }),
      { requirementIds: every.filter(r => !hidden.includes(r)) }).candidates.map(({ candidate, fit }) => [candidate.id, fit]);
    assert.deepEqual(verdicts(shared.candidateIds, shared.candidateIds[0], shared.hiddenRequirementIds),
      verdicts(candidateIds, baselineCandidateId, hiddenRequirementIds));
  }
});

test('a comparison link uses only what this page lists and says when part of it is missing', () => {
  const read = (query: string) => readComparison(query, live) as any;
  assert.equal(read(''), null);
  assert.equal(read('?market=GB'), null);
  for (const query of ['?compare=', '?compare=fx5-kit', '?compare=__proto__,constructor', '?compare=<b>x</b>']) {
    assert.deepEqual(read(query), { unknown: true }, query);
  }
  for (const [query, ids] of [
    ['?compare=retired-model,sony-a7-v', ['sony-a7-v']],
    // One comparison holds one product group.
    ['?compare=sony-a7-v,scarlett-2i2', ['sony-a7-v']],
    ['?compare=sony-a7-v&compare=canon-r6-iii', ['sony-a7-v']],
    ['?compare=sony-a7-v&without=battery', ['sony-a7-v']],
    ['?compare=sony-a7-v&differences=yes', ['sony-a7-v']],
    ['?compare=sony-a7-v&check=canon-r6-iii', ['sony-a7-v']],
    // Only another product in the link can sit beside the baseline.
    ['?compare=sony-a7-v&beside=canon-r6-iii', ['sony-a7-v']],
    ['?compare=sony-a7-v&beside=sony-a7-v', ['sony-a7-v']],
    ['?compare=sony-a7-v&market=JP', ['sony-a7-v']],
    ['?compare=sony-a7-v&fulfillment=locker', ['sony-a7-v']],
  ] as const) {
    const { candidateIds, hiddenRequirementIds, onlyDifferences, peerId, seller: chosen, partial } = read(query);
    assert.deepEqual({ candidateIds, hiddenRequirementIds, onlyDifferences, peerId, chosen, partial },
      { candidateIds: ids, hiddenRequirementIds: [], onlyDifferences: false, peerId: null, chosen: seller('sony-a7-v'), partial: true }, query);
  }
  // A setting given twice uses the first and says so.
  for (const [repeat, field, value] of [['check=sony-a7-v&check=canon-r6-iii', 'seller', seller('sony-a7-v')],
    ['differences=only&differences=off', 'onlyDifferences', true], ['beside=canon-r6-iii&beside=nikon-z6-iii', 'peerId', 'canon-r6-iii']] as const) {
    const result = read('?compare=sony-a7-v,canon-r6-iii,nikon-z6-iii&' + repeat);
    assert.deepEqual([result[field], result.partial], [value, true], repeat);
  }
  // A repeated product is not an error, and nothing else in the address is read.
  const repeated = read('?compare=sony-a7-v,sony-a7-v&zip=92705&quote=1999');
  assert.deepEqual([repeated.candidateIds, repeated.partial], [['sony-a7-v'], false]);
  assert.doesNotMatch(JSON.stringify(repeated), /92705|1999/);
});

test('a guide link selects only reviewed models and the choices the seller check offers', () => {
  const read = (query: string) => readHandoff(query, live);
  assert.equal(read(''), null);
  assert.equal(read('?market=GB'), null);
  assert.deepEqual(read('?model=canon-r6-iii'),
    { groupId: 'camera-bodies', cardId: 'canon-r6-iii', condition: 'new', market: 'US', intent: 'shipping', adjusted: false });
  assert.deepEqual(read('?model=nord-electro-7-hp&condition=open-box&market=GB&fulfillment=pickup'),
    { groupId: 'keyboards', cardId: 'nord-electro-7-hp', condition: 'open-box', market: 'GB', intent: 'pickup', adjusted: false });
  // A choice this page cannot check is never passed off as the one the link asked for.
  for (const query of ['condition=used', 'market=JP', 'fulfillment=locker', 'market=', 'condition=new&condition=open-box']) {
    const result = read('?model=sony-a7-v&' + query)!;
    assert.deepEqual([result.condition, result.market, result.intent, result.adjusted], ['new', 'US', 'shipping', true], query);
  }
  for (const model of ['', 'sony-a7-v-open-box', 'SONY-A7-V', 'constructor', '__proto__', '<b>x</b>', 'sony-a7-v&model=canon-r6-iii']) {
    assert.deepEqual(read('?model=' + model), { unknown: true }, model);
  }
  // Nothing else in the address is read.
  assert.deepEqual(Object.keys(read('?model=sony-a7-v&zip=92705&q=private')!).sort(),
    ['adjusted', 'cardId', 'condition', 'groupId', 'intent', 'market']);
});
