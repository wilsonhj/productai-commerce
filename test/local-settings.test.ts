import assert from 'node:assert/strict';
import test from 'node:test';
import { localSettings } from '../src/local-settings.ts';

const configured = { AXIOMS_API_KEY: 'example-only', PERPLEXITY_API_KEY: 'example-only' };
const empty = () => ({});

test('local npm commands prefer the shell, then .local.env, then .env and enable configured live features', () => {
  const env: NodeJS.ProcessEnv = { PORT: '3090' };
  const notice = localSettings(env, false, file => file === '.local.env'
    ? { PORT: '3010', AXIOMS_API_KEY: 'example-only', COMPARISON_PROVIDER: 'perplexity' }
    : { PORT: '3000', PERPLEXITY_API_KEY: 'example-only', COMPARISON_PROVIDER: 'serper' });
  assert.equal(notice, undefined);
  assert.equal(env.PORT, '3090');
  assert.equal(env.COMPARISON_PROVIDER, 'perplexity');
  assert.deepEqual([env.DEALS_MODE, env.COMPARISON_MODE], ['live', 'live']);
  assert.equal(env.COMPARISON_AI, undefined);
});

test('no keys give setup guidance and file errors never fall back to examples', () => {
  for (const env of [{}, { AXIOMS_API_KEY: ' ', PERPLEXITY_API_KEY: '' }]) {
    assert.throws(() => localSettings(env, false, empty), /AXIOMS_API_KEY.*PERPLEXITY_API_KEY.*npm run demo/);
  }
  assert.throws(() => localSettings({}, false, () => { throw new Error('unreadable'); }), /unreadable/);
});

test('a single configured service stays live and names only the missing setting', () => {
  const deals: NodeJS.ProcessEnv = { AXIOMS_API_KEY: 'example-only' };
  assert.match(localSettings(deals, false, empty)!, /PERPLEXITY_API_KEY/);
  assert.deepEqual([deals.DEALS_MODE, deals.COMPARISON_MODE], ['live', undefined]);
  const search: NodeJS.ProcessEnv = { PERPLEXITY_API_KEY: 'example-only' };
  const notice = localSettings(search, false, empty)!;
  assert.match(notice, /AXIOMS_API_KEY/);
  assert.doesNotMatch(notice, /example-only/);
  assert.deepEqual([search.DEALS_MODE, search.COMPARISON_MODE], ['live', 'live']);
});

test('explicit modes and the selected provider win, including settings the server must reject', () => {
  for (const [deals, comparison] of [['fixture', undefined], ['live', 'off'], ['fixture', 'live'], ['invalid', 'fixture']]) {
    const env = { DEALS_MODE: deals, COMPARISON_MODE: comparison };
    localSettings(env, false, () => configured);
    assert.deepEqual([env.DEALS_MODE, env.COMPARISON_MODE], [deals, comparison]);
  }
  const env: NodeJS.ProcessEnv = { ...configured, COMPARISON_PROVIDER: 'serper' };
  assert.match(localSettings(env, false, empty)!, /SERPER_API_KEY/);
  assert.equal(env.COMPARISON_MODE, undefined);
  env.SERPER_API_KEY = 'example-only';
  assert.equal(localSettings(env, false, empty), undefined);
  assert.equal(env.COMPARISON_MODE, 'live');
});

test('deployment settings keep their profile and never read .local.env', () => {
  for (const settings of [{ PUBLIC_HOST: 'cards.example' }, { FIXTURE_LISTEN_ALL: '1' }, { PILOT_MODE: '1' }, { VERCEL: '1' }]) {
    const env: NodeJS.ProcessEnv = { ...configured };
    localSettings(env, false, file => {
      assert.equal(file, '.env');
      return settings;
    });
    assert.equal(env.DEALS_MODE, undefined);
    assert.equal(env.COMPARISON_MODE, undefined);
  }
});

test('demo never reads credential files or enables live, hosted or model services', () => {
  const env: NodeJS.ProcessEnv = { ...configured, DEALS_MODE: 'live', COMPARISON_MODE: 'live', COMPARISON_AI: 'claude',
    PUBLIC_HOST: 'cards.example', PILOT_MODE: '1', FIXTURE_LISTEN_ALL: '1', PORT: '3090' };
  localSettings(env, true, () => assert.fail('demo read a file'));
  assert.deepEqual([env.DEALS_MODE, env.COMPARISON_MODE, env.COMPARISON_AI], ['fixture', 'fixture', 'off']);
  assert.deepEqual([env.PUBLIC_HOST, env.PILOT_MODE, env.FIXTURE_LISTEN_ALL, env.PORT], ['', '0', '0', '3090']);
});

test('a developer credential file cannot move the listener off loopback or select a deployment', () => {
  for (const profile of [
    { PUBLIC_HOST: 'cards.example', ACCESS_TOKEN: 'example-only', DEALS_MODE: 'live' },
    { ACCESS_TOKEN: 'example-only' }, { FIXTURE_LISTEN_ALL: '1' }, { PILOT_MODE: '1' }, { VERCEL: '1' },
  ]) {
    const env: NodeJS.ProcessEnv = {};
    assert.throws(() => localSettings(env, false, file => file === '.env' ? {} : { ...configured, ...profile }),
      /deployment settings.*\.local\.env/);
    assert.deepEqual(env, {});
  }
});
