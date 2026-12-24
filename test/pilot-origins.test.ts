import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pilotOrigins } from '../scripts/pilot/origins.ts';

const a = 'https://managed.example';
const b = 'https://team.example';

test('only two distinct canonical HTTPS origins yield callbacks', () => {
  const pair = pilotOrigins(a, b);
  assert.equal(pair.managed.axiomsCallback, a + '/settings/providers/callback');
  assert.equal(pair['self-hosted'].axiomsCallback, b + '/settings/providers/callback');
  assert.equal(pair.managed.browserCallback, a + '/auth/callback');
  assert.equal(pair['self-hosted'].mcp, b + '/mcp');
  assert.equal(pair.managed.origin, a);
  assert.equal(pair['self-hosted'].origin, b);
  assert.equal(pair.managed.mcp, a + '/mcp');
  assert.equal(pair['self-hosted'].browserCallback, b + '/auth/callback');
  for (const bad of [a, b + '/', b + '/mcp', b + '?x=1', b + ':8443', 'http://team.example'])
    assert.throws(() => pilotOrigins(a, bad));
});

test('both profiles allow 63 characters in the final hostname label and reject 64', () => {
  // The reserved .example suffix is too short to exercise this boundary. Parse this synthetic suffix offline only.
  const limit = 'https://team.' + 'x'.repeat(63);
  assert.equal(pilotOrigins(limit, b).managed.origin, limit);
  assert.equal(pilotOrigins(a, limit)['self-hosted'].origin, limit);
  assert.throws(() => pilotOrigins(limit + 'x', b));
  assert.throws(() => pilotOrigins(a, limit + 'x'));
});

test('either origin must pass the startup rules without normalization or disclosure', () => {
  for (const bad of [
    '', b + '#', b + ':443', ' ' + b, b + '\n', 'https://te\tam.example', 'https://team.example.',
    'https://Team.example', 'https://user:pass@team.example', 'https://@team.example',
    'https://team.example\\', 'https://127.0.0.1', 'https://localhost', 'https://team.invalid',
  ]) {
    assert.throws(() => pilotOrigins(bad, a), { message: 'Expected a canonical public HTTPS origin.' });
    assert.throws(() => pilotOrigins(a, bad), { message: 'Expected a canonical public HTTPS origin.' });
  }
});

test('CLI prints both profiles together or rejects the arguments without echoing them', () => {
  const script = fileURLToPath(new URL('../scripts/pilot/origins.ts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: {} });
  const result = run(a, b);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), pilotOrigins(a, b));
  assert.equal(result.stderr, '');

  for (const args of [[a], [a, b, 'extra'], [a, a], [a, 'https://user:pass@team.example']]) {
    const failed = run(...args);
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, '');
    assert.match(failed.stderr, /managed.*self-hosted/);
    assert.doesNotMatch(failed.stderr, /example|extra|user|pass/);
  }
});
