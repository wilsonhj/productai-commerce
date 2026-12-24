import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Example data. Each fixture is a complete stdin document.
import cameras from './fixtures/research-products/cameras.json' with { type: 'json' };
import keyboards from './fixtures/research-products/keyboards.json' with { type: 'json' };
import laptops from './fixtures/research-products/laptops.json' with { type: 'json' };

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
