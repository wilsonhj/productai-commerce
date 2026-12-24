import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../.agents/skills/research-products/scripts/assess-fit.mjs', import.meta.url));

// Example data. The names and source citations are synthetic.
const asOf = '2026-12-23T12:00:00Z';
const candidates = [
  { id: 'z', variant: 'Example Z 73', resolved: true },
  { id: 'a', variant: 'Example A 88', resolved: true },
];
const weight = { id: 'carry', attribute: 'weight', op: 'lt', target: 30, unit: 'lb' };
const fact = {
  id: 'sheet', candidateId: 'z', attribute: 'weight', source: 'manufacturer', scope: 'exact',
  locator: 'https://specs.example/models/z', observedAt: asOf, value: 29, unit: 'lb', original: '29 lb',
};
const decision = { asOf, candidates, requirements: [weight], observations: [fact] };

function run(input: string | Buffer) {
  return spawnSync(process.execPath, [helper], { input, encoding: 'utf8' });
}

type Check = { status: string; reason: string; citations: string[]; disagreement: boolean };

function assess(input: object): { results: { status: string; checks: Check[] }[] } {
  const result = run(JSON.stringify(input));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

test('preserves candidate and requirement order and reports every check, even after a failure', () => {
  const action = { id: 'action', attribute: 'action', op: 'eq', target: 'hammer' };
  const manual = {
    id: 'manual', candidateId: 'z', attribute: 'action', source: 'manual', scope: 'exact',
    locator: 'User manual, rev. A, p. 3', observedAt: asOf, value: 'hammer',
  };
  const observations = [manual, { ...fact, id: 'heavy', candidateId: 'a', value: 30, original: '30 lb' }, fact];
  assert.deepEqual(assess({ ...decision, requirements: [weight, action], observations }), {
    results: [
      { candidateId: 'z', status: 'fits', checks: [
        { requirementId: 'carry', status: 'pass', reason: 'met', citations: ['sheet'], disagreement: false },
        { requirementId: 'action', status: 'pass', reason: 'met', citations: ['manual'], disagreement: false },
      ] },
      { candidateId: 'a', status: 'excluded', checks: [
        { requirementId: 'carry', status: 'fail', reason: 'not_met', citations: ['heavy'], disagreement: false },
        { requirementId: 'action', status: 'unknown', reason: 'missing_evidence', citations: [], disagreement: false },
      ] },
    ],
  });
});

test('a dated yes or no decides only the shopper’s own test', () => {
  const requirements = [
    { id: 'feel', attribute: 'playable', kind: 'personal', op: 'eq', target: true },
    { id: 'hardware', attribute: 'aftertouch', op: 'eq', target: false },
  ];
  const audition = {
    id: 'yes', candidateId: 'z', attribute: 'playable', source: 'audition', scope: 'exact',
    locator: 'Your audition', observedAt: asOf, value: true,
  };
  const observations = [
    audition, { ...audition, id: 'no', candidateId: 'a', value: false },
    { ...audition, id: 'impression', attribute: 'aftertouch' },
    { ...audition, id: 'spec', attribute: 'aftertouch', source: 'manual', locator: 'Example manual', value: false },
    { ...audition, id: 'claim', source: 'manufacturer', locator: fact.locator, value: false },
  ];
  const [z, a] = assess({ ...decision, requirements, observations }).results;
  assert.equal(z.status, 'fits');
  assert.deepEqual(z.checks.map(check => check.citations), [['yes'], ['spec']]);
  assert.equal(a.status, 'excluded');
  assert.deepEqual(a.checks[0].citations, ['no']);
});

test('checks both inclusive endpoints, interior equality and unrounded values against zero', () => {
  const requirements = ['lt', 'lte', 'eq', 'gte', 'gt'].map(op =>
    ({ id: op, op, attribute: 'offset', target: 0, unit: 'mm' }));
  const rows = [
    [-0.0001, ['pass', 'pass', 'fail', 'fail', 'fail']],
    [[-1, 0], ['unknown', 'pass', 'unknown', 'unknown', 'fail']],
    [[-1, 1], ['unknown', 'unknown', 'unknown', 'unknown', 'unknown']],
    [[0, 1], ['fail', 'unknown', 'unknown', 'pass', 'unknown']],
    [[0, 0], ['fail', 'pass', 'pass', 'pass', 'fail']],
    [0, ['fail', 'pass', 'pass', 'pass', 'fail']],
    [1, ['fail', 'fail', 'fail', 'pass', 'pass']],
  ] as const;
  for (const [value, expected] of rows) {
    const observations = [{ ...fact, attribute: 'offset', value, unit: 'mm', original: value + ' mm' }];
    const [z] = assess({ ...decision, requirements, observations }).results;
    assert.deepEqual(z.checks.map(check => check.status), expected, String(value));
  }
});

test('without requirements only resolved models are ready to compare', () => {
  const models = [candidates[0], { ...candidates[1], resolved: false }];
  assert.deepEqual(assess({ asOf, candidates: models, requirements: [], observations: [] }).results, [
    { candidateId: 'z', status: 'compare_only', checks: [] },
    { candidateId: 'a', status: 'needs_evidence', checks: [] },
  ]);
});

function reject(input: object | string, path: string) {
  const result = run(typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input));
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.ok(result.stderr.includes(path), result.stderr);
  assert.doesNotMatch(result.stderr, /EXAMPLE_CANARY|SyntaxError|ZodError|\n\s+at /);
}

test('rejects malformed, non-finite and oversized input without echoing the document', () => {
  reject('{"EXAMPLE_CANARY":', '$');
  reject(JSON.stringify(decision).replace('"value":29', '"value":1e999'), '$.observations[0].value');
  reject(Buffer.from([0xff]), '$');
  const valid = JSON.stringify(decision).padEnd(256 * 1024);
  assert.equal(run(valid).status, 0);
  reject(valid + ' ', '$');
});

test('requires 2–5 identified candidates, distinct IDs, known references and only declared fields', () => {
  reject({ ...decision, candidates: [candidates[0]] }, '$.candidates');
  reject({ ...decision, candidates: Array.from('abcdef', id => ({ ...candidates[0], id })) }, '$.candidates');
  reject({ ...decision, candidates: [...candidates, candidates[0]] }, '$.candidates[2].id');
  reject({ ...decision, requirements: [weight, weight] }, '$.requirements[1].id');
  reject({ ...decision, observations: [fact, fact] }, '$.observations[1].id');
  reject({ ...decision, candidates: [candidates[0], { ...candidates[1], variant: ' ' }] }, '$.candidates[1].variant');
  reject({ ...decision, EXAMPLE_CANARY: true }, '$');
  for (const [field, value] of Object.entries({
    id: 'EXAMPLE_CANARY@example.org', candidateId: 'EXAMPLE_CANARY', attribute: 'missing',
    source: 'retailer', scope: 'related', observedAt: '2026-01-01', expiresAt: '2026-04-31T12:00:00Z',
  })) {
    reject({ ...decision, observations: [{ ...fact, [field]: value }] }, '$.observations[0].' + field);
  }
  reject({ ...decision, observations: [{ ...fact, EXAMPLE_CANARY: 'raw' }] }, '$.observations[0]');
  for (const asOf of ['2026-02-29T00:00:00Z', '2026-02-28T24:00:00Z', '2026-02-28T00:00:00+00:00']) {
    reject({ ...decision, asOf }, '$.asOf');
  }
});

test('requires compatible types, normalized units, original measurements and ordered ranges', () => {
  for (const [change, field] of [
    [{ unit: undefined }, 'unit'], [{ unit: ' ' }, 'unit'], [{ target: [1, 2] }, 'target'],
    [{ target: false, op: 'eq' }, 'unit'], [{ target: 'hammer', unit: undefined }, 'op'],
    [{ kind: 'personal', op: 'eq' }, 'target'],
  ] as const) {
    reject({ ...decision, requirements: [{ ...weight, ...change }] }, '$.requirements[0].' + field);
  }
  reject({ ...decision, requirements: [weight, { ...weight, id: 'min', unit: 'kg' }] }, '$.requirements[1].unit');
  for (const [change, field] of [
    [{ unit: undefined }, 'unit'], [{ unit: 'kg' }, 'unit'], [{ original: undefined }, 'original'],
    [{ original: '29' }, 'original'],
    [{ value: [30, 29] }, 'value'], [{ value: [30] }, 'value'], [{ value: '29', unit: undefined }, 'value'],
    [{ source: 'dispute' }, 'expiresAt'], [{ source: 'corroboration' }, 'expiresAt'],
  ] as const) {
    reject({ ...decision, observations: [{ ...fact, ...change }] }, '$.observations[0].' + field);
  }
});

test('rejects private identifiers in citation hostnames while allowing public user manuals', () => {
  const from = (locator: string) => ({ ...decision, observations: [{ ...fact, locator }] });
  assert.equal(assess(from('https://user-manual.example.org/spec')).results[0].status, 'fits');
  reject(from('https://user-id-1234.manual.example/spec'), '$.observations[0].locator');
  reject(from('https://manual.api-key.example.org/spec'), '$.observations[0].locator');
});

test('accepts standalone numeric product IDs only on public citation paths', () => {
  const from = (path: string) => ({ ...decision, observations: [{ ...fact, locator: 'https://manual.example/' + path }] });
  for (const path of ['products/6534615', 'products/6534615.p', 'documents/6534615']) {
    assert.equal(assess(from(path)).results[0].status, 'fits');
  }
  for (const path of [
    'accounts/6534615', 'orders/6534615', 'profiles/6534615', 'sessions/6534615',
    'customerId/6534615', 'phone/5550100', 'unknown/6534615',
    'orderId/6534615', 'accountId/6534615', 'profileId/6534615', 'products/EXAMPLE_CANARY6534615',
  ]) {
    reject(from(path), '$.observations[0].locator');
  }
});

test('rejects explicit session identifiers in plain and encoded paths without echoing them', () => {
  for (const path of [
    'specs;jsessionid=EXAMPLE_CANARY', 'sessionId/EXAMPLE_CANARY', 'PHPSESSID/EXAMPLE_CANARY',
    'specs%3Bjsessionid%3DEXAMPLE_CANARY', '%73essionId%2FEXAMPLE_CANARY',
  ]) {
    const locator = 'https://manual.example/' + path;
    reject({ ...decision, observations: [{ ...fact, locator }] }, '$.observations[0].locator');
  }
});

test('rejects unsafe public links and personal or path-like citation labels', () => {
  for (const locator of [
    'http://manual.example/', 'https://localhost/', 'https://files.local/', 'https://127.0.0.1/',
    'https://EXAMPLE_CANARY@manual.example/', 'https://manual.example:8443/', 'https://manual.example/?',
    'https://manual.example/#EXAMPLE_CANARY', 'https://manual.example/path/EXAMPLE_CANARY%2540example.org',
    'https://manual.example/token/EXAMPLE_CANARY', 'file:///EXAMPLE_CANARY', '../EXAMPLE_CANARY',
    'https://manual.example/profile/EXAMPLE_CANARY', 'https://.example.org/', 'https://manual.example./',
    'user_id EXAMPLE_CANARY', 'token_EXAMPLE_CANARY',
    'C:\\EXAMPLE_CANARY', 'EXAMPLE_CANARY@example.org', 'Your audition\nEXAMPLE_CANARY', 'Bearer EXAMPLE_CANARY',
  ]) {
    reject({ ...decision, observations: [{ ...fact, locator }] }, '$.observations[0].locator');
  }
});

test('uses current exact evidence only, with an inclusive start and exclusive expiry', () => {
  const later = '2026-12-23T12:00:00.001Z';
  const contrary = { ...fact, value: 31, original: '31 lb', observedAt: '2026-12-22T00:00:00Z' };
  const observations = [
    { ...contrary, id: 'old', expiresAt: '2026-12-22T12:00:00Z' },
    { ...contrary, id: 'boundary', expiresAt: '2026-12-23T12:00:00.000Z', source: 'dispute' },
    { ...contrary, id: 'later', observedAt: later },
    { ...contrary, id: 'different', version: 'Old firmware', scope: 'other' },
    { ...fact, observedAt: '2026-12-23T12:00:00.000Z', expiresAt: later, source: 'measurement' },
  ];
  const [z] = assess({ ...decision, observations }).results;
  assert.equal(z.status, 'fits');
  assert.deepEqual(z.checks[0].citations, ['sheet']);
  assert.equal(z.checks[0].disagreement, false);
});

test('context alone cannot decide fit and an unresolved identity cannot be ruled out', () => {
  const context = ['review', 'owner', 'guidance', 'corroboration'].map(source =>
    ({ ...fact, id: source, source, expiresAt: '2027-01-01T00:00:00Z' }));
  const observations = [...context, { ...fact, id: 'unresolved', candidateId: 'a', value: 31, original: '31 lb' }];
  const models = [candidates[0], { ...candidates[1], resolved: false }];
  const [z, a] = assess({ ...decision, candidates: models, observations }).results;
  assert.equal(z.status, 'needs_evidence');
  assert.deepEqual(z.checks[0].citations, []);
  assert.equal(a.status, 'needs_evidence');
  assert.equal(a.checks[0].reason, 'unresolved_identity');
  assert.deepEqual(a.checks[0].citations, []);
});

test('an applicable dispute holds the check for review and preserves citation order', () => {
  const dispute = { ...fact, id: 'challenge', source: 'dispute', value: 31, original: '31 lb',
    qualifier: 'Without accessories', expiresAt: '2027-01-01T00:00:00Z' };
  const [z] = assess({ ...decision, observations: [dispute, fact] }).results;
  assert.equal(z.status, 'needs_evidence');
  assert.deepEqual(z.checks[0], { requirementId: 'carry', status: 'unknown', reason: 'disputed',
    citations: ['challenge', 'sheet'], disagreement: true });
});

test('keeps earlier contradictions, even on one page, and shows ties and exclusions without picking a winner', () => {
  const earlier = { ...fact, id: 'earlier', value: 31, original: '31 lb', observedAt: '2026-12-20T12:00:00Z' };
  const observations = [earlier, fact, { ...fact, candidateId: 'a', id: 'second' }];
  for (const [target, expected] of [
    [30, ['needs_evidence', 'fits']], [32, ['fits', 'fits']], [29, ['excluded', 'excluded']],
  ] as const) {
    const answer = assess({ ...decision, requirements: [{ ...weight, target }], observations });
    assert.deepEqual(Object.keys(answer), ['results']);
    assert.deepEqual(answer.results.map(model => model.status), expected);
    const [check] = answer.results[0].checks;
    assert.equal(check.disagreement, true);
    assert.deepEqual(check.citations, ['earlier', 'sheet']);
    if (target === 30) assert.equal(check.reason, 'conflicting_evidence');
  }
});

test('a crossing interval stays open alongside a passing measurement and equal values agree', () => {
  const other = { ...fact, id: 'manual', source: 'manual' };
  const crossing = { ...other, value: [29, 31], original: '29–31 lb' };
  const [z] = assess({ ...decision, observations: [fact, crossing] }).results;
  assert.equal(z.status, 'needs_evidence');
  assert.equal(z.checks[0].reason, 'uncertain_range');
  assert.equal(z.checks[0].disagreement, true);
  const [same] = assess({ ...decision, observations: [fact, other] }).results;
  assert.equal(same.checks[0].disagreement, false);
  assert.deepEqual(same.checks[0].citations, ['sheet', 'manual']);
});
