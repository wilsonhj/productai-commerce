import assert from 'node:assert/strict';
import test from 'node:test';

import { addCandidate, clearCandidates, compareShortlist, createShortlist, pinBaseline, removeCandidate } from '../src/shortlist/model.js';

const laptop = {
  id: 'macbook-24',
  name: 'MacBook Pro',
  partNumber: 'EX-M5P-24-1TB',
  configuration: 'M5 Pro · 24 GB · 1 TB',
  includedItems: ['Notebook', 'Power adapter'],
};
const expandedLaptop = {
  ...laptop,
  id: 'macbook-48',
  partNumber: 'EX-M5P-48-1TB',
  configuration: 'M5 Pro · 48 GB · 1 TB',
};

/** A store's example unit number is scoped to that store. */
function option(
  id: string,
  hardwareGroupId = laptop.id,
  condition: 'new' | 'open-box' = 'new',
  seller?: { name: string; storeId: string; unitId?: string },
) {
  return { id, caseId: 'case-' + id, hardwareGroupId, condition, seller, requiredAccessories: [], observations: [] };
}

test('separates memory capacity, condition, and two open-box units of one SKU and store', () => {
  const seller = { name: 'Notebook Outlet', storeId: 'outlet-tustin' };
  const first = option('open-a', laptop.id, 'open-box', { ...seller, unitId: 'A42' });
  const second = option('open-b', laptop.id, 'open-box', { ...seller, unitId: 'B12' });
  const sameNumberElsewhere = option('open-c', laptop.id, 'open-box', { ...seller, storeId: 'outlet-pasadena', unitId: 'A42' });
  let shortlist = createShortlist({
    id: 'ai-development',
    title: 'AI development',
    hardwareGroups: [laptop],
    candidates: [option('new-24'), first],
  });
  shortlist = addCandidate(shortlist, option('new-48', expandedLaptop.id), expandedLaptop);
  shortlist = addCandidate(shortlist, second);
  shortlist = addCandidate(shortlist, sameNumberElsewhere);

  assert.deepEqual(
    shortlist.candidates.map(({ hardwareGroupId, condition, seller }) => [hardwareGroupId, condition, seller?.storeId, seller?.unitId]),
    [
      ['macbook-24', 'new', undefined, undefined],
      ['macbook-24', 'open-box', 'outlet-tustin', 'A42'],
      ['macbook-48', 'new', undefined, undefined],
      ['macbook-24', 'open-box', 'outlet-tustin', 'B12'],
      ['macbook-24', 'open-box', 'outlet-pasadena', 'A42'],
    ],
  );
  assert.equal(shortlist.version, 1);
  assert.equal(shortlist.baselineCandidateId, 'new-24');
  assert.throws(() => addCandidate(shortlist, option('unknown-hardware', 'missing')), /hardware group/i);
  assert.throws(() => addCandidate(shortlist, option('copy-new-24')), /duplicate/i);
  assert.throws(() => addCandidate(shortlist, { ...first, id: 'copy-a', caseId: 'case-copy-a' }), /duplicate/i);
  assert.throws(() => addCandidate(
    shortlist,
    option('same-unit-other-spec', expandedLaptop.id, 'open-box', first.seller),
  ), /duplicate/i);
  assert.throws(() => addCandidate(shortlist, { ...option('another-new', expandedLaptop.id), caseId: 'case-new-24' }), /duplicate case/i);
  assert.throws(() => addCandidate(
    shortlist,
    option('copy-group', 'duplicate-config'),
    { ...laptop, id: 'duplicate-config', partNumber: 'ex-m5p-24-1tb' },
  ), /duplicate.*part number/i);
});

test('pins and replaces the baseline in decision order and restores it on the first add', () => {
  const candidates = [option('first'), option('second', expandedLaptop.id)];
  const shortlist = createShortlist({
    id: 'ai-development', title: 'AI development', hardwareGroups: [laptop, expandedLaptop], candidates,
  });
  const pinned = pinBaseline(shortlist, 'second');
  const removed = removeCandidate(pinned, 'second');
  const cleared = clearCandidates(removed);
  const readded = addCandidate(cleared, candidates[1]!);

  assert.equal(shortlist.baselineCandidateId, 'first');
  assert.equal(pinned.baselineCandidateId, 'second');
  assert.deepEqual(pinned.candidates.map(candidate => candidate.id), ['first', 'second']);
  assert.equal(removed.baselineCandidateId, 'first');
  assert.deepEqual(cleared.candidates, []);
  assert.equal(cleared.baselineCandidateId, null);
  assert.equal(readded.baselineCandidateId, 'second');
  assert.throws(() => pinBaseline(cleared, 'second'), /unknown candidate/i);
  assert.throws(() => removeCandidate(cleared, 'second'), /unknown candidate/i);
  assert.throws(() => createShortlist({
    id: 'invalid', title: 'Invalid', baselineCandidateId: 'missing', hardwareGroups: [laptop], candidates: [candidates[0]!],
  }), /unknown baseline candidate/i);
});

test('takes independent snapshots of caller-owned input on create and add', () => {
  const first = option('new-24');
  const input = {
    id: 'ai-development',
    title: 'AI development',
    hardwareGroups: [{ ...laptop, includedItems: [...laptop.includedItems] }],
    candidates: [first],
  };
  const created = createShortlist(input);
  const group = { ...expandedLaptop, includedItems: [...expandedLaptop.includedItems] };
  const seller = { name: 'Notebook Outlet', storeId: 'outlet-tustin', unitId: 'A42' };
  const added = addCandidate(created, option('open-48', group.id, 'open-box', seller), group);

  input.hardwareGroups[0]!.includedItems.push('Different adapter');
  input.candidates[0]!.id = 'changed-id';
  group.includedItems.length = 0;
  seller.unitId = 'edit';

  assert.deepEqual(added.hardwareGroups.map(hardware => hardware.includedItems), [
    ['Notebook', 'Power adapter'], ['Notebook', 'Power adapter'],
  ]);
  assert.equal(added.candidates[0]!.id, 'new-24');
  assert.equal(added.candidates[1]!.seller?.unitId, 'A42');
  assert.equal(created.candidates.length, 1);
});

const requirements = [
  { id: 'display', label: 'Standard display', priority: 'optional' as const, question: 'Which display is included?' },
  { id: 'memory', label: 'At least 24 GB memory', priority: 'required' as const, question: 'How much memory is installed?' },
  { id: 'storage', label: '1 TB SSD', priority: 'required' as const, question: 'How large is the internal SSD?' },
];
const evidence = {
  label: 'Example configuration sheet',
  observedAt: '2026-12-19T16:00:00Z',
  note: 'The example configuration lists the memory and internal SSD.',
};
const memory = { requirementId: 'memory', status: 'met' as const, value: '24 GB', reason: 'Example sheet lists 24 GB.', evidence };
const storage = { requirementId: 'storage', status: 'met' as const, value: '1 TB', reason: 'Example sheet lists a 1 TB SSD.', evidence };

test('compares active features against the visible baseline while keeping fit independent of the difference filter', () => {
  const shortlist = createShortlist({
    id: 'ai-development',
    title: 'AI development',
    hardwareGroups: [laptop, expandedLaptop],
    requirements,
    candidates: [
      {
        ...option('first'),
        observations: [
          memory,
          storage,
          { requirementId: 'display', status: 'unmet', value: 'Nano-texture', reason: 'The example names nano-texture glass.', evidence },
        ],
      },
      {
        ...option('second', expandedLaptop.id),
        observations: [{ ...memory, value: '48 GB', reason: 'The larger example lists 48 GB.' }, storage],
      },
      { ...option('third', laptop.id, 'open-box'), observations: [memory, storage] },
    ],
  });

  const comparison = compareShortlist(shortlist);
  assert.deepEqual(comparison.rows.map(row => row.requirement.id), ['memory', 'storage', 'display']);
  assert.equal(comparison.candidates[0]!.fit, 'met');
  assert.equal(comparison.rows[2]!.cells[1]!.status, 'unverified');
  assert.equal(comparison.rows[2]!.cells[1]!.question, 'Which display is included?');
  assert.equal(comparison.rows[2]!.cells[1]!.evidence, null);
  assert.deepEqual(comparison.rows[0]!.cells[0]!.evidence, evidence);

  const narrowed = compareShortlist(shortlist, { onlyDifferences: true, candidateIds: ['third'], requirementIds: ['storage', 'memory'] });
  assert.equal(narrowed.state, 'comparison');
  assert.equal(narrowed.baselineCandidateId, 'first');
  assert.deepEqual(narrowed.candidates.map(({ candidate, fit }) => [candidate.id, fit]), [['first', 'met'], ['third', 'met']]);
  assert.deepEqual(narrowed.rows, []);
  assert.deepEqual(compareShortlist(shortlist, { onlyDifferences: true }).rows.map(row => row.requirement.id), ['memory', 'display']);

  const pinned = compareShortlist(pinBaseline(shortlist, 'second'), { candidateIds: ['third', 'first'] });
  assert.deepEqual(pinned.candidates.map(({ candidate }) => candidate.id), ['second', 'first', 'third']);
  assert.deepEqual(pinned.rows[0]!.cells.map(cell => cell.value), ['48 GB', '24 GB', '24 GB']);

  const reduced = compareShortlist(shortlist, { onlyDifferences: true, candidateIds: [], requirementIds: ['memory'] });
  assert.equal(reduced.state, 'single');
  assert.equal(reduced.rows[0]!.requirement.id, 'memory');
  assert.equal(compareShortlist(shortlist, { requirementIds: [] }).candidates[0]!.fit, 'unverified');
  const empty = compareShortlist(clearCandidates(shortlist));
  assert.deepEqual(empty, { state: 'empty', baselineCandidateId: null, candidates: [], rows: [] });
  assert.throws(() => compareShortlist(shortlist, { candidateIds: ['missing'] }), /unknown candidate/i);
  assert.throws(() => compareShortlist(shortlist, { requirementIds: ['missing'] }), /unknown requirement/i);
});

test('a required blocker wins over uncertainty and optional benefits, and definitive observations require dated evidence', () => {
  const shortlist = createShortlist({
    id: 'ai-development', title: 'AI development', hardwareGroups: [laptop, expandedLaptop], requirements,
    candidates: [
      { ...option('undocumented'), observations: [
        { ...memory, status: 'unverified', reason: 'The label is unreadable.', question: 'Can the seller show the configuration label?' },
      ] },
      { ...option('incompatible', expandedLaptop.id), observations: [
        { ...storage, status: 'unmet', value: '512 GB', reason: 'The example build has a smaller SSD.' },
        { requirementId: 'display', status: 'met', value: 'Standard', reason: 'The glass is standard.', evidence },
      ] },
    ],
  });
  const comparison = compareShortlist(shortlist);
  assert.deepEqual(comparison.candidates.map(({ fit }) => fit), ['unverified', 'unmet']);
  assert.equal(comparison.rows[0]!.cells[0]!.question, 'Can the seller show the configuration label?');
  assert.equal(comparison.rows[1]!.cells[1]!.reason, 'The example build has a smaller SSD.');

  const newVariant = option('no-evidence', laptop.id, 'open-box');
  assert.throws(() => addCandidate(shortlist, { ...newVariant, observations: [{ ...memory, evidence: undefined }] }), /evidence/i);
  assert.throws(() => addCandidate(shortlist, { ...newVariant, observations: [
    { ...memory, evidence: { ...evidence, observedAt: '2026-12-19' } },
  ] }), /dated evidence/i);
  assert.throws(() => addCandidate(shortlist, { ...newVariant, observations: [
    memory, { ...memory, status: 'unmet' },
  ] }), /duplicate requirement observation/i);
  assert.throws(() => addCandidate(shortlist, { ...newVariant, observations: [
    { ...memory, requirementId: 'unknown' },
  ] }), /unknown observation requirement/i);
});

test('rejects invalid display fields and impossible calendar observation dates', () => {
  const decision = { id: 'ai-development', title: 'AI development', hardwareGroups: [laptop], requirements };
  assert.throws(() => createShortlist({ ...decision, hardwareGroups: [{ ...laptop, name: ' ' }] }), /hardware name/i);
  assert.throws(() => createShortlist({ ...decision, hardwareGroups: [{ ...laptop, includedItems: [''] }] }), /included item/i);
  assert.throws(() => createShortlist({ ...decision, candidates: [{
    ...option('unnamed-accessory'), requiredAccessories: [{ name: '', note: 'A required power supply' }],
  }] }), /accessory name/i);
  assert.throws(() => createShortlist({
    ...decision, requirements: [{ ...requirements[0]!, priority: 'suggested' } as unknown as typeof requirements[0]],
  }), /unsupported requirement priority/i);
  assert.throws(() => createShortlist({
    ...decision,
    candidates: [{
      ...option('incorrect-date'),
      observations: [{ ...memory, evidence: { ...evidence, observedAt: '2026-02-30T16:00:00Z' } }],
    }],
  }), /dated evidence/i);
});

test('spaces cannot disguise a duplicate store unit or hide the follow-up for a missing fact', () => {
  const seller = { name: 'Notebook Outlet', storeId: 'tustin', unitId: 'A42' };
  const shortlist = createShortlist({
    id: 'build', title: 'Which build?', hardwareGroups: [laptop], requirements,
    candidates: [{
      ...option('first', laptop.id, 'open-box', seller),
      observations: [{ ...memory, status: 'unverified', question: '   ' }],
    }],
  });
  for (const padded of [{ ...seller, unitId: ' A42 ' }, { ...seller, storeId: ' tustin ' }]) {
    assert.throws(() => addCandidate(shortlist, option('copy', laptop.id, 'open-box', padded)), /duplicate.*seller unit/i);
  }
  assert.equal(compareShortlist(shortlist).rows[0]!.cells[0]!.question, 'How much memory is installed?');
});

test('a different seller cannot turn a new configuration into a second hardware choice', () => {
  const decision = createShortlist({
    id: 'build', title: 'Which build?', hardwareGroups: [laptop], candidates: [option('original')],
  });
  const seller = { name: 'Example Shop', storeId: 'pasadena' };
  for (const listing of [seller, { ...seller, unitId: 'inventory-1' }]) {
    assert.throws(() => addCandidate(decision, option('copy', laptop.id, 'new', listing)), /duplicate configuration/i);
  }
});
