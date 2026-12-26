import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Example data. Each fixture is a complete stdin document.
import cameras from './fixtures/research-products/cameras.json' with { type: 'json' };
import keyboards from './fixtures/research-products/keyboards.json' with { type: 'json' };
import laptops from './fixtures/research-products/laptops.json' with { type: 'json' };
import mobileWork from './fixtures/research-products/laptops-multi-use.json' with { type: 'json' };
import headphones from '../docs/superpowers/specs/examples/multi-use-headphones.json' with { type: 'json' };

const helper = fileURLToPath(new URL('../.agents/skills/research-products/scripts/assess-fit.mjs', import.meta.url));

type Result = {
  candidateId: string;
  status: string;
  checks: { requirementId: string; status: string; citations: string[]; disagreement: boolean }[];
};

function run(decision: object) {
  const result = spawnSync(process.execPath, [helper], { input: JSON.stringify(decision), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

function assess(decision: object): Result[] {
  return JSON.parse(run(decision)).results;
}

test('raising the carry limit admits the Stage 4 73 and then exposes a weight conflict', () => {
  const decision = structuredClone(keyboards);
  assert.deepEqual(decision.requirements[1], { id: 'carry', attribute: 'weight', op: 'lt', target: 30, unit: 'lb' });
  const [kg, ounces] = decision.observations.filter(row => row.candidateId === 'roland' && row.attribute === 'weight');
  assert.equal(kg.value, 21.8 / 0.45359237);
  assert.equal(ounces.value, 48 + 13 / 16);
  assert.equal(kg.locator, ounces.locator);

  for (const [limit, stage, roland] of [
    [30, 'excluded', 'excluded'],
    [37, 'fits', 'excluded'],
    [48.5, 'fits', 'needs_evidence'],
  ] as const) {
    decision.requirements[1].target = limit;
    const results = assess(decision);
    assert.deepEqual(results.map(row => [row.candidateId, row.status]), [
      ['hp', 'fits'], ['stage', stage], ['compact', 'excluded'], ['roland', roland],
    ]);
    assert.deepEqual(results.map(row => row.checks.map(check => [check.requirementId, check.status, check.citations])), [
      [['action', 'pass', ['hp-action']], ['carry', 'pass', ['hp-lb']]],
      [['action', 'pass', ['stage-action']], ['carry', limit === 30 ? 'fail' : 'pass', ['stage-lb']]],
      [['action', 'fail', ['compact-action']], ['carry', 'pass', ['compact-lb']]],
      [['action', 'pass', ['roland-action']], ['carry', limit === 48.5 ? 'unknown' : 'fail', ['roland-kg', 'roland-oz']]],
    ]);
    assert.equal(results[3].checks[1].disagreement, true);
  }
});

test('a review of the Electro 7 61 cannot replace the HP specification', () => {
  const decision = structuredClone(keyboards);
  decision.observations = decision.observations.filter(row => row.id !== 'hp-action');
  const remaining = decision.observations.filter(row => row.candidateId === 'hp' && row.attribute === 'action');
  assert.deepEqual(remaining.map(row => [row.id, row.source, row.scope]), [['review-61', 'review', 'other']]);
  const [hp] = assess(decision);
  assert.equal(hp.status, 'needs_evidence');
  assert.equal(hp.checks[0].status, 'unknown');
  assert.deepEqual(hp.checks[0].citations, []);
});

test('a body-only requirement excludes the kit and a related model cannot establish the native mount', () => {
  const results = assess(cameras);
  assert.deepEqual(results.map(row => [row.candidateId, row.status, ...row.checks.map(check => [check.status, check.citations])]), [
    ['body', 'fits', ['pass', ['body-box']], ['pass', ['body-mount']]],
    ['kit', 'excluded', ['fail', ['kit-box']], ['pass', ['kit-mount']]],
    ['other', 'excluded', ['pass', ['other-box']], ['fail', ['other-mount']]],
    ['unknown', 'needs_evidence', ['pass', ['unknown-box']], ['unknown', []]],
  ]);
});

test('24 GB settles only memory, leaving student pricing and eligibility outside fit', () => {
  const first = run(laptops);
  assert.equal(run(laptops), first);
  assert.deepEqual(JSON.parse(first), {
    results: [
      { candidateId: 'base', status: 'excluded', checks: [
        { requirementId: 'memory', status: 'fail', reason: 'not_met', citations: ['base-ram'], disagreement: false },
      ] },
      { candidateId: 'plus', status: 'fits', checks: [
        { requirementId: 'memory', status: 'pass', reason: 'met', citations: ['plus-ram'], disagreement: false },
      ] },
    ],
  });
});

test('the supplied range leaves actual weight open while the guaranteed maximum fails', () => {
  const asOf = '2026-12-23T12:00:00Z';
  const candidates = [
    { id: 'a', variant: 'Example A 73 HP', resolved: true },
    { id: 'b', variant: 'Example B 76 HP', resolved: true },
  ];
  const manual = {
    candidateId: 'a', source: 'manual', scope: 'exact', locator: 'A manual, rev. B, p. 7',
    observedAt: asOf, unit: 'lb', original: '29 to 31 lb',
  };
  const trial = {
    id: 'trial', candidateId: 'a', attribute: 'organ', source: 'audition', scope: 'exact',
    observedAt: asOf, locator: 'Your audition', value: true,
  };
  const play = { id: 'play', attribute: 'organ', op: 'eq', kind: 'personal', target: true };
  const carry = { id: 'carry', attribute: 'weight', op: 'lt', target: 30, unit: 'lb' };
  const actual = { ...manual, id: 'range', attribute: 'weight', value: [29, 31] };
  const [a, b] = assess({ asOf, candidates, requirements: [carry, play], observations: [actual, trial] });
  assert.equal(a.status, 'needs_evidence');
  assert.deepEqual(a.checks.map(check => [check.status, check.citations]), [['unknown', ['range']], ['pass', ['trial']]]);
  assert.equal(b.status, 'needs_evidence');
  assert.deepEqual(b.checks.map(check => [check.status, check.citations]), [['unknown', []], ['unknown', []]]);

  const maximum = { ...carry, attribute: 'maximum', op: 'lte' };
  const upper = { ...manual, id: 'upper', attribute: 'maximum', value: 31, original: '31 lb maximum' };
  const [guaranteed] = assess({ asOf, candidates, requirements: [maximum, play], observations: [upper, trial] });
  assert.equal(guaranteed.status, 'excluded');
  assert.deepEqual(guaranteed.checks.map(check => [check.status, check.citations]), [['fail', ['upper']], ['pass', ['trial']]]);
});

function compare(decision: object) {
  return JSON.parse(run(decision)).multiUse;
}

const audition = {
  id: 'B-comfort90', candidateId: 'B', attribute: 'comfort90', source: 'audition', scope: 'exact',
  locator: 'Your audition', observedAt: '2026-12-25T16:00:00Z', value: true,
};

test('the headphone comparison keeps all uses and asks for the one missing trial that can change the decision', () => {
  const { rows, ...summary } = compare(headphones);
  assert.deepEqual(summary, {
    version: 1, outcome: 'overlap', leaderId: null, tiedIds: [], sensitivity: null,
    nextCheck: { candidateId: 'B', requirementId: 'comfort' },
  });
  assert.deepEqual(rows.map((row: {range: unknown}) => row.range), [
    { minimum: 24, maximum: 24, outOf: 48 }, { minimum: 24, maximum: 36, outOf: 48 }, null, null, null,
  ]);
  assert.deepEqual(rows[1].uses[0].preferences[0], {
    requirementId: 'comfort', status: 'unknown', reason: 'missing_evidence', citations: [], disagreement: false,
  });
  assert.deepEqual(rows[1].uses[1].preferences[0].citations, ['B-labAncPlayback']);
  const unweighted = compare({ ...headphones, multiUse: { ...headphones.multiUse, weights: undefined } });
  assert.equal(unweighted.outcome, 'unweighted');
  assert.deepEqual(unweighted.rows, rows.map((row: object) => ({ ...row, range: null })));
});

test('a dated trial leads to a tie or a leader, and the nearest priority change is reproducible', () => {
  const decision = structuredClone(headphones);
  decision.observations.push({ ...audition, value: false });
  const failed = compare(decision);
  assert.equal(failed.outcome, 'tied');
  assert.deepEqual(failed.tiedIds, ['A', 'B']);
  decision.observations[decision.observations.length - 1].value = true;
  const passed = compare(decision);
  assert.equal(passed.leaderId, 'B');
  assert.equal(passed.outcome, 'ahead');
  assert.deepEqual(passed.rows[1].range, { minimum: 36, maximum: 36, outOf: 48 });
  assert.deepEqual(passed.sensitivity, {
    useId: 'music', from: 1, to: 2, outcome: 'tied', leaderId: null, tiedIds: ['A', 'B'],
  });
  const music = decision.multiUse.weights.find(w => w.useId === 'music')!;
  music.points = passed.sensitivity.to;
  const boundary = compare(decision);
  assert.equal(boundary.outcome, 'tied');
  for (const row of boundary.rows.slice(0, 2)) assert.deepEqual(row.range, { minimum: 36, maximum: 36, outOf: 60 });
  music.points = 3;
  const reversed = compare(decision);
  assert.equal(reversed.leaderId, 'A');
  assert.deepEqual(reversed.rows[0].range, { minimum: 48, maximum: 48, outOf: 72 });
  assert.deepEqual(reversed.rows[1].range, { minimum: 36, maximum: 36, outOf: 72 });
  assert.deepEqual(compare(headphones).nextCheck, { candidateId: 'B', requirementId: 'comfort' });
});

// A promotion edits the shopper's brief, preserving the original evidence.
function requirePreference(id: string) {
  const { uses, preferences } = headphones.multiUse;
  const predicate = preferences.find(p => p.id === id)!;
  return {
    ...headphones,
    requirements: [...headphones.requirements, predicate],
    multiUse: {
      version: 1, preferences: preferences.filter(p => p.id !== id),
      uses: uses.map(u => u.prefer.includes(id)
        ? { ...u, must: [...u.must, id], prefer: u.prefer.filter(p => p !== id) } : u),
    },
  };
}

test('mandatory comfort holds the choice open until the exact pair has been tried', () => {
  const decision = requirePreference('comfort');
  const { results, multiUse } = JSON.parse(run(decision));
  assert.deepEqual(results.map((r: Result) => r.status), ['fits', 'needs_evidence', 'excluded', 'excluded', 'excluded']);
  assert.equal(multiUse.outcome, 'needs_evidence');
  const trial = { ...audition, value: false };
  const after = compare({ ...decision, observations: [...decision.observations, trial] });
  assert.equal(after.outcome, 'only_fit');
  assert.equal(after.leaderId, 'A');
  const conflict = compare({ ...decision, observations: [...decision.observations, trial, { ...audition, id: 'retake' }] });
  assert.equal(conflict.outcome, 'needs_evidence');
});

test('changing hard playback and carry limits reuses the same evidence and respects strict boundaries', () => {
  const decision = requirePreference('endurance');
  for (const [hours, grams, fits] of [[24, 300, ['A', 'B']], [30, 300, ['B']], [30, 325, ['B', 'D', 'E']]] as const) {
    const requirements = decision.requirements.map(r => ({ ...r, target: r.id === 'carry' ? grams : hours }));
    assert.deepEqual(assess({ ...decision, requirements }).filter(r => r.status === 'fits').map(r => r.candidateId), fits);
  }
  const strict = structuredClone(headphones);
  strict.requirements[0].target = 254;
  assert.equal(compare(strict).outcome, 'no_fit');
  strict.requirements[0].op = 'lte';
  assert.equal(compare(strict).leaderId, 'B');
});

test('the laptop decision keeps a fast 16 GB machine out and holds a lead on mismatched battery workloads', () => {
  const decision = structuredClone(mobileWork);
  const { results, multiUse } = JSON.parse(run(decision));
  assert.equal(results[0].status, 'excluded');
  assert.deepEqual(multiUse.tiedIds, ['plus', 'work']);
  decision.multiUse.weights[1].points = 2;
  assert.equal(compare(decision).leaderId, 'work');
  decision.observations.find(o => o.id === 'work-labRuntime')!.scope = 'other';
  const uncertain = compare(decision);
  assert.equal(uncertain.outcome, 'overlap');
  assert.deepEqual(uncertain.rows[2].range, { minimum: 0, maximum: 24, outOf: 36 });
  assert.deepEqual(uncertain.nextCheck, { candidateId: 'work', requirementId: 'battery' });
});
