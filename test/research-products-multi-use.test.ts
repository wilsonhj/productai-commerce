import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import headphones from '../docs/superpowers/specs/examples/multi-use-headphones.json' with { type: 'json' };

const helper = fileURLToPath(new URL('../.agents/skills/research-products/scripts/assess-fit.mjs', import.meta.url));

type Check = { requirementId: string; status: string; reason: string; citations: string[]; disagreement: boolean };
type Outcome = { outcome: string; leaderId: string | null; tiedIds: string[] };
type Row = {
  candidateId: string;
  uses: { useId: string; mustStatus: string; preferences: Check[] }[];
  range: { minimum: number; maximum: number; outOf: number } | null;
};

function run(input: object | string) {
  return spawnSync(process.execPath, [helper], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
}

function assess(input: object): {
  results: { candidateId: string; status: string; checks: Check[] }[];
  multiUse: Outcome & {
    version: number; rows: Row[]; nextCheck: { candidateId: string; requirementId: string } | null;
    sensitivity: Outcome & { useId: string; from: number; to: number } | null;
  };
} {
  const result = run(input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function reject(input: object | string, path: string) {
  const result = run(input);
  assert.equal(result.status, 1, path);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, `Invalid input at ${path}\n`);
}

// Example data. Keep the documented input as the single source for the headphone evidence.
const { asOf, multiUse } = headphones;
const { uses, weights, preferences } = multiUse;
const empty = { asOf, candidates: headphones.candidates.slice(0, 2), requirements: [], observations: [] };

function rejectChange(changes: object, path: string) {
  reject({ ...headphones, multiUse: { ...multiUse, ...changes } }, '$.multiUse' + path);
}

test('accepts the documented comparison and explains the preferences of excluded models too', () => {
  const { results, multiUse: answer } = assess(headphones);
  assert.deepEqual(results.map(row => [row.candidateId, row.status, row.checks.length]), [
    ['A', 'fits', 1], ['B', 'fits', 1], ['C', 'excluded', 1], ['D', 'excluded', 1], ['E', 'excluded', 1],
  ]);
  assert.deepEqual(answer.rows.map(row => row.uses.map(use => use.preferences[0].status)), [
    ['pass', 'fail', 'pass', 'fail'],
    ['unknown', 'pass', 'fail', 'pass'],
    ['unknown', 'fail', 'pass', 'unknown'],
    ['unknown', 'pass', 'pass', 'unknown'],
    ['unknown', 'pass', 'pass', 'unknown'],
  ]);
  for (const row of answer.rows) {
    assert.deepEqual(row.uses.map(use => use.useId), uses.map(use => use.id));
    for (const [i, use] of row.uses.entries()) {
      const { id, attribute } = preferences[i];
      const { status } = use.preferences[0];
      assert.deepEqual(use.preferences, [{
        requirementId: id, status, reason: status === 'pass' ? 'met' : status === 'fail' ? 'not_met' : 'missing_evidence',
        citations: status === 'unknown' ? [] : [`${row.candidateId}-${attribute}`], disagreement: false,
      }]);
    }
  }
});

test('rejects nulls, unsupported versions and unknown fields without echoing them', () => {
  const extra = { EXAMPLE_CANARY: 'EXAMPLE_CANARY' };
  reject({ ...headphones, multiUse: null }, '$.multiUse');
  for (const [changes, path] of [
    [extra, ''], [{ version: 2 }, '.version'], [{ version: '1' }, '.version'],
    [{ weights: null }, '.weights'], [{ preferences: null }, '.preferences'],
    [{ uses: [{ ...uses[0], ...extra }, ...uses.slice(1)] }, '.uses[0]'],
    [{ preferences: [{ ...preferences[0], ...extra }] }, '.preferences[0]'],
    [{ weights: [{ ...weights[0], ...extra }, ...weights.slice(1)] }, '.weights[0]'],
  ] as const) rejectChange(changes, path);
});

test('allows six uses and 24 preferences but enforces each bound and the byte limit', () => {
  const six = Array.from('abcdef', id => ({ id, must: [], prefer: [1, 2, 3, 4].map(i => id + i) }));
  const tests = six.flatMap(use => use.prefer.map(id => ({ id, attribute: id, op: 'eq', target: true })));
  const full = { version: 1, uses: six, preferences: tests, weights: six.map(use => ({ useId: use.id, points: 100 })) };
  const input = { ...empty, multiUse: full };
  const { rows } = assess(input).multiUse;
  assert.deepEqual(rows[0].range, { minimum: 0, maximum: 7200, outOf: 7200 });
  assert.deepEqual(rows[0].uses.map(use => use.preferences.length), [4, 4, 4, 4, 4, 4]);
  reject({ ...input, multiUse: { ...full, uses: [...six, { id: 'g', must: [], prefer: [] }] } }, '$.multiUse.uses');
  reject({ ...input, multiUse: { ...full, preferences: [...tests, preferences[0]] } }, '$.multiUse.preferences');
  rejectChange({ uses: [uses[0]] }, '.uses');
  rejectChange({ uses: [{ ...uses[0], prefer: [...six[0].prefer, 'extra'] }, ...uses.slice(1)] }, '.uses[0].prefer');
  reject(JSON.stringify(input).padEnd(256 * 1024 + 1), '$');
});

test('rejects duplicate IDs, dangling or repeated references and unassigned preferences', () => {
  for (const [change, path] of [
    [{ id: 'EXAMPLE_CANARY!' }, 'id'], [{ id: 'coding' }, 'id'],
    [{ must: ['EXAMPLE_CANARY'] }, 'must[0]'], [{ must: ['carry', 'carry'] }, 'must[1]'],
    [{ prefer: ['carry'] }, 'prefer[0]'], [{ prefer: ['comfort'] }, 'prefer[0]'],
    [{ prefer: ['endurance', 'endurance'] }, 'prefer[1]'],
  ] as const) rejectChange({ uses: [uses[0], { ...uses[1], ...change }, ...uses.slice(2)] }, '.uses[1].' + path);
  rejectChange({ preferences: [...preferences, preferences[0]] }, '.preferences[4].id');
  rejectChange({
    preferences: [{ ...preferences[0], id: 'carry' }, ...preferences.slice(1)],
    uses: [{ ...uses[0], prefer: ['carry'] }, ...uses.slice(1)],
  }, '.preferences[0].id');
  rejectChange({ uses: [{ ...uses[0], prefer: [] }, ...uses.slice(1)], weights: undefined }, '.preferences[0].id');
  rejectChange({ preferences: [...preferences.slice(0, 3), { ...preferences[0], id: 'voice' }] }, '.preferences[3].attribute');
});

test('requires confirmed integer points for every use with an agreed test', () => {
  for (const points of [0, 101, 1.5, '1', null]) {
    rejectChange({ weights: [{ ...weights[0], points }, ...weights.slice(1)] }, '.weights[0].points');
  }
  for (const useId of ['EXAMPLE_CANARY', 'coding']) {
    rejectChange({ weights: [weights[0], { useId, points: 1 }, ...weights.slice(2)] }, '.weights[1].useId');
  }
  rejectChange({ weights: weights.slice(1) }, '.weights');
  const extra = { id: 'practice', must: ['carry'], prefer: [] };
  rejectChange({ uses: [...uses, extra], weights: [...weights, { useId: extra.id, points: 1 }] }, '.uses[4].prefer');
});

test('validates preference observations like hard evidence after checking references', () => {
  const lab = headphones.observations[1];
  for (const [change, field] of [
    [{ unit: 'min' }, 'unit'], [{ original: undefined }, 'original'], [{ value: '27' }, 'value'],
    [{ attribute: 'EXAMPLE_CANARY' }, 'attribute'], [{ source: 'dispute' }, 'expiresAt'],
    [{ locator: 'Manual #EXAMPLE_CANARY' }, 'locator (punctuation a label cannot contain)'],
  ] as const) reject({ ...headphones, observations: [{ ...lab, ...change }] }, '$.observations[0].' + field);
  reject({ ...headphones, observations: [{ ...lab, unit: 'min' }], multiUse: {
    ...multiUse, uses: [{ ...uses[0], must: ['EXAMPLE_CANARY'] }, ...uses.slice(1)],
  } }, '$.multiUse.uses[0].must[0]');
});

test('a preference on the same attribute must strictly narrow every mandatory bound', () => {
  const runtime = { ...preferences[1], id: 'required', target: 20 };
  const input = { ...headphones, requirements: [...headphones.requirements, runtime] };
  const { results, multiUse: answer } = assess(input);
  assert.equal(results[0].checks[1].status, 'pass');
  assert.equal(answer.rows[0].uses[1].preferences[0].status, 'fail');
  assert.deepEqual(results[0].checks[1].citations, answer.rows[0].uses[1].preferences[0].citations);

  for (const [must, prefer] of [['gte', 'gt'], ['lte', 'lt']]) {
    const strict = { ...preferences[1], op: prefer };
    assess({ ...headphones, requirements: [...headphones.requirements, { ...strict, id: 'required', op: must }],
      multiUse: { ...multiUse, preferences: [preferences[0], strict, ...preferences.slice(2)] } });
  }
  // Mass uses an upper bound, so the stricter preference is the smaller number, against every requirement.
  const [mass] = headphones.requirements;
  const lighter = (target: number) => ({ ...headphones, requirements: [{ ...mass, id: 'loose', target: 400 }, mass],
    multiUse: { ...multiUse, preferences: [preferences[0], { ...mass, id: 'endurance', target }, ...preferences.slice(2)] },
    observations: headphones.observations.filter(o => o.attribute !== 'labAncPlayback') });
  assert.deepEqual(assess(lighter(260)).multiUse.rows.slice(0, 2).map(r => r.uses[1].preferences[0].status), ['fail', 'pass']);
  reject(lighter(350), '$.multiUse.preferences[1].attribute');
  for (const [change, field] of [
    [{ target: 30 }, 'attribute'], [{ target: 31 }, 'attribute'], [{ op: 'lt' }, 'attribute'],
    [{ op: 'eq' }, 'attribute'], [{ unit: 'min' }, 'unit'],
    [{ target: true, op: 'eq', unit: undefined }, 'target'],
  ] as const) {
    const requirements = [...headphones.requirements, { ...runtime, ...change }];
    reject({ ...headphones, requirements }, '$.multiUse.preferences[1].' + field);
  }
  reject({ ...input, requirements: [{ ...runtime, id: 'higher', target: 32 }, ...input.requirements] },
    '$.multiUse.preferences[1].attribute');
  for (const [kind, field] of [['personal', 'attribute'], ['objective', 'kind']]) {
    const requirements = [...headphones.requirements, { ...preferences[0], id: 'trial', kind }];
    reject({ ...headphones, requirements }, '$.multiUse.preferences[0].' + field);
  }
});

test('a preference can sit inside a required range but must tighten its own side and leave room', () => {
  const mass = (id: string, op: string, target: number) => ({ id, attribute: 'mass', op, target, unit: 'g' });
  const weigh = (candidateId: string, value: number) => ({ id: candidateId + '-mass', candidateId, attribute: 'mass',
    source: 'manual', scope: 'exact', locator: 'Example manual', observedAt: asOf, value, unit: 'g', original: `${value} g` });
  const within = (bounds: [string, number][], op: string, target: number) => ({
    ...empty, requirements: bounds.map(([o, t], i) => mass(`must${i}`, o, t)), observations: [weigh('A', 240), weigh('B', 280)],
    multiUse: { version: 1, uses: [{ id: 'carry', must: [], prefer: ['liked'] }, { id: 'desk', must: [], prefer: [] }],
      preferences: [mass('liked', op, target)] },
  });
  const range: [string, number][] = [['gte', 100], ['lte', 300]];
  for (const [op, target, statuses] of [['lte', 250, ['pass', 'fail']], ['gte', 260, ['fail', 'pass']]] as const) {
    const { results, multiUse: answer } = assess(within(range, op, target));
    assert.deepEqual(results.map(r => r.status), ['fits', 'fits']);
    assert.deepEqual(answer.rows.map(r => r.uses[0].preferences[0].status), statuses);
  }
  assess(within(range, 'lte', 100)); // Exactly 100 g still satisfies both.
  // A reading can round to both limits within the unit-conversion tolerance.
  // At 100.000000000075 g it would fail >100 g but pass >=100.00000000015 g.
  assess(within([['gt', 100]], 'gte', 100.0000000002));
  assess(within([['gt', 100], ['lte', 300]], 'lt', 100.0000000002));
  for (const [bounds, op, target] of [
    // Adjacent readings 10.00000000001 and 10.000000000010001 each round to a different limit.
    [[['gt', 10]], 'gte', 10.00000000002],
    [[['gt', 10], ['lte', 300]], 'lt', 10.00000000002],
    [[['gt', 100]], 'gte', 100.00000000015], [[['lt', 100]], 'lte', 99.99999999985],
    [[['gt', 100], ['lte', 300]], 'lt', 100.00000000015], // No reading clears both strict limits.
    [[['gte', 50], ['lt', 100]], 'gt', 99.99999999985],
    [range, 'lte', 300], [range, 'lte', 350], [range, 'gte', 100], // No tighter than the range.
    [range, 'lte', 90], [range, 'lt', 100], [range, 'gt', 300], [[['gt', 100], ['lte', 300]], 'lte', 100], // Nothing can meet both.
    [range, 'gte', 350], [[['gte', 13]], 'gte', 33.02 / 2.54], // Above the range, and 13 in converted from cm.
    [[['gte', 100]], 'lte', 250], [[...range, ['eq', 200]], 'lte', 250],
  ] as [[string, number][], string, number][])
    reject(within(bounds, op, target), '$.multiUse.preferences[0].attribute');
});

test('raising a must-have past a preference is answered once the redundant preference and points are dropped', () => {
  const [comfort, endurance, ...rest] = preferences;
  const raised = { ...headphones, requirements: [...headphones.requirements, { ...endurance, id: 'minimum', target: 32 }] };
  reject(raised, '$.multiUse.preferences[1].attribute');
  const { results, multiUse: answer } = assess({ ...raised, multiUse: {
    version: 1, preferences: [comfort, ...rest],
    uses: uses.map(use => use.prefer.includes(endurance.id) ? { ...use, must: ['minimum'], prefer: [] } : use),
  } });
  // The 27 h and 37 h measurements already on file answer the new limit.
  assert.deepEqual(results.slice(0, 2).map(r => r.status), ['excluded', 'fits']);
  assert.equal(answer.outcome, 'only_fit');
  assert.equal(answer.leaderId, 'B');
});

test('shared and global requirements apply once, with failures before gaps and identity before evidence', () => {
  const input = {
    ...headphones, candidates: headphones.candidates.toReversed(),
    requirements: [...headphones.requirements, preferences[0]], // Comfort is global.
    multiUse: {
      version: 1, preferences: preferences.slice(1), weights: weights.slice(1),
      uses: [uses[1], { ...uses[2], must: ['carry'] }, uses[3]],
    },
  };
  const { results, multiUse: answer } = assess(input);
  for (const row of results) assert.deepEqual(row.checks.map(c => c.requirementId), ['carry', 'comfort']);
  assert.deepEqual(answer.rows.map(row => [row.candidateId, ...row.uses.map(use => use.mustStatus)]), [
    ['E', 'fail', 'fail', 'unknown'], ['D', 'fail', 'fail', 'unknown'], ['C', 'fail', 'fail', 'unknown'],
    ['B', 'unknown', 'unknown', 'unknown'], ['A', 'pass', 'pass', 'pass'],
  ]);
  assert.deepEqual(answer.rows.map(row => row.range), [null, null, null, null, { minimum: 12, maximum: 12, outOf: 36 }]);
  assert.equal(answer.outcome, 'needs_evidence');
  assert.equal(answer.leaderId, null);
  assert.equal(answer.sensitivity, null);
  assert.deepEqual(answer.nextCheck, { candidateId: 'B', requirementId: 'comfort' });

  const unresolved = input.candidates.map(c => ({ ...c, resolved: c.id !== 'A' }));
  assert.equal(assess({ ...input, candidates: unresolved }).multiUse.nextCheck, null);
  const requirements = [{ ...headphones.requirements[0], target: 250 }, preferences[0]];
  const { rows, ...none } = assess({ ...input, requirements }).multiUse;
  assert.ok(rows.every(row => row.range === null));
  assert.deepEqual(none, { version: 1, outcome: 'no_fit', leaderId: null, tiedIds: [], nextCheck: null, sensitivity: null });
});

test('even a 100-point advantage cannot rescue a model that fails one use’s hard limit', () => {
  const input = structuredClone(headphones);
  input.requirements[0].target = 260;
  input.multiUse.weights[2].points = 100; // A passes digital and fails carry. B is the only fit.
  const { rows, ...answer } = assess(input).multiUse;
  assert.deepEqual(answer, { version: 1, outcome: 'only_fit', leaderId: 'B', tiedIds: [], nextCheck: null, sensitivity: null });
  assert.equal(rows[0].uses[2].preferences[0].status, 'pass');
  assert.deepEqual(rows.map(r => r.range), [null, { minimum: 24, maximum: 36, outOf: 1236 }, null, null, null]);
});

test('a rating, a lab reading and a crossing interval answer distinct questions after a dispute expires', () => {
  const [sheet, lab] = headphones.observations;
  const labB = headphones.observations.find(o => o.id === 'B-labAncPlayback')!;
  const rated = { ...preferences[1], id: 'rating', attribute: 'ratedAncPlayback' };
  const observations = [
    { ...sheet, id: 'ratingA', attribute: rated.attribute, value: 30, unit: 'h', original: '30 h rated' },
    lab, { ...lab, id: 'challenge', source: 'dispute', locator: 'Example challenge to A playback test', expiresAt: asOf },
    { ...labB, id: 'interval', value: [29, 31], original: '29 to 31 h measured' },
  ];
  const input = { ...empty, observations, multiUse: {
    version: 1, preferences: [preferences[1], rated],
    uses: [{ id: 'desk', must: [], prefer: ['rating'] }, { id: 'flight', must: [], prefer: ['endurance'] }],
  } };
  const prior = assess({ ...input, asOf: '2026-12-25T17:59:59Z' }).multiUse;
  assert.deepEqual(prior.rows[0].uses[1].preferences[0], {
    requirementId: 'endurance', status: 'unknown', reason: 'disputed', citations: [lab.id, 'challenge'], disagreement: false,
  });
  const { rows, outcome, nextCheck } = assess(input).multiUse;
  assert.equal(outcome, 'unweighted');
  assert.deepEqual(nextCheck, { candidateId: 'B', requirementId: 'rating' });
  assert.deepEqual(rows.map(row => row.uses.map(({ preferences: [c] }) => [c.status, c.reason, c.citations])), [
    [['pass', 'met', ['ratingA']], ['fail', 'not_met', [lab.id]]],
    [['unknown', 'missing_evidence', []], ['unknown', 'uncertain_range', ['interval']]],
  ]);
});

// One row per model, one string per use. Each character is a separate manual test
// with a positive (+), negative (-) or missing (?) observation.
function comparison(points: number[], ...answers: string[][]) {
  const candidates = headphones.candidates.slice(0, answers.length);
  const uses = points.map((_, i) => ({
    id: 'use' + i, must: [], prefer: Array.from(answers[0][i], (_, j) => `test${i}.${j}`),
  }));
  const weights = uses.map(({ id }, i) => ({ useId: id, points: points[i] }));
  const preferences = uses.flatMap(use => use.prefer.map(id => ({ id, attribute: id, op: 'eq', target: true })));
  const observations = candidates.flatMap(({ id }, model) => uses.flatMap((use, i) =>
    use.prefer.flatMap((attribute, j) => {
      const answer = answers[model][i][j];
      return answer === '?' ? [] : [{
        id: id + attribute, candidateId: id, attribute, source: 'manual', scope: 'exact',
        locator: 'Example manual', observedAt: asOf, value: answer === '+',
      }];
    })));
  return { ...empty, candidates, observations, multiUse: { version: 1, uses, weights, preferences } };
}

test('without hard limits a use gets its agreed share even with four tests, duplicate evidence or missing answers', () => {
  const input = comparison([1, 1], ['+++-', '?'], ['----', '+']);
  input.observations.push({ ...input.observations[0], id: 'repeat' });
  input.multiUse.preferences.reverse();
  const { results, multiUse: { rows } } = assess(input);
  assert.deepEqual(results.map(r => r.status), ['compare_only', 'compare_only']);
  assert.deepEqual(rows.map(row => row.range), [
    { minimum: 9, maximum: 21, outOf: 24 }, { minimum: 12, maximum: 12, outOf: 24 },
  ]);
  const [first] = rows[0].uses;
  assert.equal(first.mustStatus, 'none');
  assert.deepEqual(first.preferences.map(c => c.requirementId), input.multiUse.uses[0].prefer);
  assert.deepEqual(first.preferences[0].citations, ['Atest0.0', 'repeat']);
});

test('empty unweighted uses stay visible without a combined result or invented evidence question', () => {
  const uses = ['desk', 'travel'].map(id => ({ id, must: [], prefer: [] }));
  const { rows, ...summary } = assess({ ...empty, multiUse: { version: 1, uses, preferences: [] } }).multiUse;
  assert.deepEqual(summary, { version: 1, outcome: 'unweighted', leaderId: null, tiedIds: [], nextCheck: null, sensitivity: null });
  assert.deepEqual(rows, empty.candidates.map(({ id }) => ({
    candidateId: id, range: null, uses: uses.map(u => ({ useId: u.id, mustStatus: 'none', preferences: [] })),
  })));
});

test('reordering candidates and scaling shuffled weights preserve the lead even when both round to 50%', () => {
  const input = comparison([1, 50, 50], ['+---', '+', '-'], ['----', '+', '-']);
  const first = assess(input).multiUse;
  assert.deepEqual(first.rows.map(row => row.range), [
    { minimum: 603, maximum: 603, outOf: 1212 }, { minimum: 600, maximum: 600, outOf: 1212 },
  ]);
  input.candidates.reverse();
  input.multiUse.weights.reverse();
  for (const w of input.multiUse.weights) w.points *= 2;
  const second = assess(input).multiUse;
  assert.deepEqual(second.rows.map(row => [row.candidateId, row.range]), [
    ['B', { minimum: 1200, maximum: 1200, outOf: 2424 }], ['A', { minimum: 1206, maximum: 1206, outOf: 2424 }],
  ]);
  for (const answer of [first, second]) {
    assert.equal(answer.leaderId, 'A');
    assert.equal(answer.sensitivity, null);
  }
});

test('nextCheck prioritizes a decisive answer, then points per test, then input order', () => {
  // A reaches at most 5, B covers 5–7, C covers 5–8. Only a pass for C can settle it.
  const input = comparison([5, 2, 3], ['?', '-', '-'], ['+', '?', '-'], ['+', '-', '?']);
  assert.deepEqual(assess(input).multiUse.nextCheck, { candidateId: 'C', requirementId: 'test2.0' });
  for (const [points, expected] of [[3, 'test1.0'], [1, 'test0.0']] as const) {
    const split = comparison([4, points], ['????', '?'], ['????', '?']);
    assert.deepEqual(assess(split).multiUse.nextCheck, { candidateId: 'A', requirementId: expected });
  }
});

test('a top tie follows input order only when the next upper bound is strictly lower', () => {
  const input = comparison([3, 2], ['+', '-'], ['+', '-'], ['-', '?']);
  input.candidates.reverse();
  const { rows, ...tied } = assess(input).multiUse;
  assert.deepEqual(tied, { version: 1, outcome: 'tied', leaderId: null, tiedIds: ['B', 'A'], nextCheck: null, sensitivity: null });
  input.multiUse.weights[0].points = 2;
  const touching = assess(input).multiUse;
  assert.equal(touching.outcome, 'overlap');
  assert.deepEqual(touching.tiedIds, []);
  assert.deepEqual(touching.nextCheck, { candidateId: 'C', requirementId: 'test1.0' });
});

test('the nearest point change breaks ties by use order and then lower proposed points', () => {
  const input = comparison([3, 2, 2], ['+-', '+', '--'], ['--', '+', '+-'], ['++', '-', '--']);
  input.multiUse.weights.reverse();
  const answer = assess(input).multiUse;
  assert.equal(answer.leaderId, 'A');
  assert.deepEqual(answer.sensitivity, {
    useId: 'use0', from: 3, to: 2, outcome: 'tied', leaderId: null, tiedIds: ['A', 'B'],
  });
  // Equally close alternatives, evaluated from the full evidence.
  for (const [useId, to, tiedIds] of [
    ['use0', 2, ['A', 'B']], ['use0', 4, ['A', 'C']], ['use2', 3, ['A', 'B']],
  ] as const) {
    const changed = structuredClone(input);
    changed.multiUse.weights.find(w => w.useId === useId)!.points = to;
    assert.deepEqual(assess(changed).multiUse.tiedIds, tiedIds);
  }
});

test('the points sweep reaches the far endpoint and can change leaders without an integer tie', () => {
  for (const [input, to, outcome, leaderId] of [
    [comparison([100, 1], ['+', '-'], ['-', '+']), 1, 'tied', null],
    [comparison([1, 1], ['+--', '+'], ['+++', '-']), 2, 'ahead', 'B'],
    [comparison([100, 99], ['+', '-'], ['-', '?']), 99, 'overlap', null],
  ] as const) {
    const initial = assess(input).multiUse;
    const weight = input.multiUse.weights[0];
    const from = weight.points;
    weight.points = to;
    const changed = assess(input).multiUse;
    assert.equal(changed.outcome, outcome);
    assert.equal(changed.leaderId, leaderId);
    assert.deepEqual(initial.sensitivity, { useId: weight.useId, from, to, outcome, leaderId, tiedIds: changed.tiedIds });
  }
});

test('a personal trial that is expired, later than the decision or for another setup never counts', () => {
  const trial = { id: 'B-comfort90', candidateId: 'B', attribute: 'comfort90', source: 'audition', scope: 'exact',
    locator: 'Your audition', observedAt: '2026-12-01T12:00:00Z', value: true };
  const withTrial = (change: object) => assess({ ...headphones, observations: [...headphones.observations, { ...trial, ...change }] }).multiUse;
  assert.equal(withTrial({}).leaderId, 'B');
  for (const change of [{ expiresAt: '2026-12-10T12:00:00Z' }, { observedAt: '2026-12-25T18:00:01Z' }, { scope: 'other' }]) {
    const answer = withTrial(change);
    assert.equal(answer.outcome, 'overlap');
    assert.deepEqual(answer.nextCheck, { candidateId: 'B', requirementId: 'comfort' });
    assert.deepEqual(answer.rows[1].uses[0].preferences[0].citations, []);
  }
});

test('nextCheck skips products that are ruled out or cannot win, and stays empty once a leader is decided', () => {
  const reversed = { ...headphones, candidates: headphones.candidates.toReversed(), multiUse: { ...multiUse, weights: undefined } };
  assert.deepEqual(assess(reversed).multiUse.nextCheck, { candidateId: 'B', requirementId: 'comfort' });
  // A reaches at most 12. B and C each cover 24 to 36.
  const behind = comparison([1, 1, 1], ['?', '-', '-'], ['+', '+', '?'], ['+', '+', '?']);
  assert.deepEqual(assess(behind).multiUse.nextCheck, { candidateId: 'B', requirementId: 'test2.0' });
  const { outcome, leaderId, nextCheck } = assess(comparison([3, 1], ['+', '?'], ['-', '+'])).multiUse;
  assert.deepEqual([outcome, leaderId, nextCheck], ['ahead', 'A', null]);
});

test('nextCheck asks about a test that only a miss would settle', () => {
  // A covers 4 to 6 and B covers 1 to 4. A pass for B leaves them level, but a miss puts A ahead.
  const input = comparison([1, 2, 3], ['+', '?', '+'], ['+', '-', '?']);
  assert.deepEqual(assess(input).multiUse.nextCheck, { candidateId: 'B', requirementId: 'test2.0' });
});

test('with several products pending, the first unknown mandatory test of the first one comes next', () => {
  const requirements = [...headphones.requirements, preferences[0], preferences[3]];
  const candidates = headphones.candidates.slice(0, 2);
  const observations = headphones.observations.filter(o => 'AB'.includes(o.candidateId) && !['comfort90', 'callSample'].includes(o.attribute));
  const uses = [{ id: 'desk', must: ['comfort', 'voice'], prefer: ['digital'] }, { id: 'flights', must: ['carry'], prefer: ['endurance'] }];
  const answer = assess({ asOf, candidates, requirements, observations, multiUse: { version: 1, uses, preferences: preferences.slice(1, 3) } }).multiUse;
  assert.equal(answer.outcome, 'needs_evidence');
  assert.deepEqual(answer.nextCheck, { candidateId: 'A', requirementId: 'comfort' });
});

test('a comparison without multiUse can still ask an objective and a personal question about one attribute', () => {
  const requirements = [{ ...preferences[2], id: 'spec' }, { ...preferences[2], id: 'tried', kind: 'personal' }];
  const observations = headphones.observations.filter(o => o.attribute === 'usbPlayback' && 'AB'.includes(o.candidateId));
  const { results, multiUse: absent } = assess({ ...empty, requirements, observations });
  assert.equal(absent, undefined);
  assert.deepEqual(results.map(r => r.checks.map(c => c.status)), [['pass', 'unknown'], ['fail', 'unknown']]);
});

test('at the same distance, the first use to change the result wins over a later tie', () => {
  // One more point for the first use reverses the lead. One more for the second, or one fewer for the third, only ties it.
  const input = comparison([2, 2, 6], ['+-', '+-+', '-++'], ['--', '+--', '+++']);
  const answer = assess(input).multiUse;
  assert.equal(answer.leaderId, 'B');
  const { useId, ...change } = answer.sensitivity!;
  assert.equal(useId, input.multiUse.uses[0].id);
  assert.deepEqual(change, { from: 2, to: 3, outcome: 'ahead', leaderId: 'A', tiedIds: [] });
  for (const points of [[2, 3, 6], [2, 2, 5]])
    assert.equal(assess(comparison(points, ['+-', '+-+', '-++'], ['--', '+--', '+++'])).multiUse.outcome, 'tied');
});

test('no lead is announced while another product still lacks evidence for a must-have', () => {
  const input = comparison([1, 1], ['+', '+'], ['-', '+'], ['+', '+']);
  const observations = [...input.observations, ...['A', 'B'].map(id =>
    ({ ...input.observations[0], id: `${id}-gate`, candidateId: id, attribute: 'gate', value: true }))];
  const { outcome, leaderId, nextCheck } = assess({ ...input, observations, requirements: [{ id: 'gate', attribute: 'gate', op: 'eq', target: true }] }).multiUse;
  assert.deepEqual([outcome, leaderId, nextCheck], ['needs_evidence', null, { candidateId: 'C', requirementId: 'gate' }]);
});

test('a suggested point change never exceeds 100', () => {
  // Raising use1 from 55 to 101 would be nearer, but points stop at 100.
  const { useId, from, to } = assess(comparison([18, 55, 83], ['+', '?', '+'], ['-', '?', '-'])).multiUse.sensitivity!;
  assert.deepEqual([useId, from, to], ['use2', 83, 37]);
});

test('nextCheck keeps a decisive question over a later one worth more points', () => {
  assert.deepEqual(assess(comparison([1, 2], ['?', '+'], ['-', '?'], ['-', '+'])).multiUse.nextCheck, { candidateId: 'A', requirementId: 'test0.0' });
});

test('evidence never counts for a product whose identity is unconfirmed', () => {
  const input = comparison([1, 1], ['+', '+'], ['+', '-']);
  const candidates = input.candidates.map((candidate, i) => ({ ...candidate, resolved: i > 0 }));
  const [{ status, reason, citations }] = assess({ ...input, candidates }).multiUse.rows[0].uses[0].preferences;
  assert.deepEqual([status, reason, citations], ['unknown', 'unresolved_identity', []]);
});

test('a use reports a miss on any of its must-haves, not only the first', () => {
  const input = comparison([1, 1], ['+', '+'], ['-', '-']);
  const requirements = ['first', 'second'].map(id => ({ id, attribute: id, op: 'eq', target: true }));
  const observations = [...input.observations, ...['A', 'B'].flatMap(id => requirements.map(r =>
    ({ ...input.observations[0], id: `${id}-${r.id}`, candidateId: id, attribute: r.id, value: id === 'A' || r.id === 'first' })))];
  const [first, ...rest] = input.multiUse.uses;
  const { rows } = assess({ ...input, requirements, observations, multiUse: { ...input.multiUse, uses: [{ ...first, must: ['first', 'second'] }, { ...rest[0], must: ['first'] }] } }).multiUse;
  assert.deepEqual(rows.map(row => row.uses.map(use => use.mustStatus)), [['pass', 'pass'], ['fail', 'pass']]);
});
