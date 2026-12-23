import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Pool } from 'pg';
import { createStore } from '../src/plugin/store.ts';
import type { Actor, Plan, RunResult, SavedComparison } from '../src/plugin/ports.ts';

// Example data. The integration suite uses a fresh schema on disposable loopback PostgreSQL only.
const actor: Actor = { tenant: 'example', subject: 'shopper', clientId: 'app', host: 'rest',
  scopes: ['commerce:preview', 'commerce:read', 'commerce:compare'], grantVersion: 1 };
const item = { name: 'Sony a7 V', market: 'US', condition: 'new' } as const;
const start = Date.parse('2026-12-21T12:00:00Z');
function plan(now = start, owner = actor): Plan {
  const previewId = randomUUID();
  return {
    actor: owner, previewId, reviewUrl: 'https://commerce.example/review/' + previewId,
    version: randomUUID(), linkRevision: 'one', policyRevision: 'two', expiresAt: now + 120_000,
    input: { item, sources: { search: true } }, item: { ...item, currency: 'USD' },
    operations: [{ key: 'search', provider: 'perplexity', action: 'search', fields: { query: item.name },
      method: 'POST', url: 'https://search.example/query', available: true, remaining: null, reason: null, cap: 1 }],
    limits: { setup: [], daily: { perplexity: 4, seller: 0, axioms: 0, simplycodes: 0, ecb: 0 } },
  };
}

const notFound = { code: 'not_found' };
const conflict = { code: 'conflict' };
const expired = { code: 'expired' };
const approve = async () => true;

test('reject foreign plans, duplicated operation keys and malformed IDs before database access', async () => {
  const store = createStore({} as Pool, () => start);
  const p = plan();
  await assert.rejects(store.put({ ...actor, clientId: 'other' }, p), notFound);
  await assert.rejects(store.put(actor, { ...p, operations: [...p.operations, ...p.operations] }), conflict);
  for (const id of ['bad', 'x'.repeat(129), 'abc\0'.repeat(4)]) {
    await assert.rejects(store.inspect(actor, id), notFound);
    await assert.rejects(store.status(actor, id), notFound);
    await assert.rejects(store.owner(actor.tenant, actor.subject, id), notFound);
    assert.equal(await store.reserve(actor, id, 'search', approve), false);
  }
});

function database(raw: string) {
  const url = URL.parse(raw);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
      || url.search || url.hash || !url.username || !/^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url.pathname)) {
    throw new Error('Use a disposable PostgreSQL test database on 127.0.0.1');
  }
  // Never pass a connection string to pg. Query parameters can override its host.
  return { host: '127.0.0.1', port: Number(url.port || 5432), database: url.pathname.slice(1),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), ssl: false };
}

test('refuse remote databases and host overrides', () => {
  for (const raw of ['postgres://a@db.example/test', 'postgres://a@127.0.0.1/test?host=db.example',
    'postgres://a@127.0.0.1/production', '']) assert.throws(() => database(raw));
});

function result(): RunResult {
  return { state: 'complete', summary: 'Example data', sources: [
    { key: 'search', status: 'ok', observedAt: new Date(start).toISOString(), limitations: [],
      evidence: ['one', 'two'].map(name => ({
        kind: 'lead', title: name, optionId: randomUUID(), source: 'Example data', destination: null,
        observedAt: new Date(start).toISOString(), match: 'match', condition: 'new', stock: 'unknown',
        priceCents: null, currency: null, basis: 'unknown', limitations: [], nextCheck: 'Check the seller.',
      })) },
  ] };
}

function comparison(runId: string, data: RunResult): SavedComparison {
  const selections = data.sources[0].evidence.map(e => ({ runId, optionId: e.optionId! }));
  return { comparisonId: randomUUID(), input: { selections } };
}

if (process.env.TEST_DATABASE_URL) {
  const config = database(process.env.TEST_DATABASE_URL);
  test('PostgreSQL 16 consent ledger', async t => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const admin = new Pool(config);
    let created = false;
    t.after(async () => {
      try {
        if (created) await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      } finally { await admin.end(); }
    });
    const version = await admin.query('SHOW server_version_num');
    assert.equal(Math.floor(Number(version.rows[0].server_version_num) / 10000), 16);
    await admin.query('CREATE SCHEMA ' + schema);
    created = true;
    const pool = () => new Pool({ ...config, max: 1, options: '-c search_path=' + schema });
    let first = pool(), second = pool();
    t.after(async () => {
      await Promise.all([first.end(), second.end()]);
    });
    await first.query(await readFile(new URL('../src/plugin/sql/001-workspace.sql', import.meta.url), 'utf8'));
    const pid = async (db: Pool) => (await db.query('select pg_backend_pid() pid')).rows[0].pid;
    assert.notEqual(await pid(first), await pid(second));
    let time = start;
    const now = () => time;
    let a = createStore(first, now), b = createStore(second, now);

    await t.test('concurrent saves record one first comparison across replicas and ignore failed writes', async () => {
      const owner = { ...actor, subject: 'metrics' };
      const events: [boolean, number][] = [];
      const record = (initial: boolean, ms: number) => { events.push([initial, ms]); };
      const left = createStore(first, now, record);
      const right = createStore(second, now, record);
      const p = { ...plan(), actor: owner };
      await left.put(owner, p);
      const { runId } = await left.activate(owner, p.previewId, p.version);
      const data = result();
      await left.finish(owner, runId, data);
      time += 100;
      const saved = comparison(runId, data);
      await Promise.all([left.save(owner, saved), right.save(owner, comparison(runId, data))]);
      await assert.rejects(right.save(owner, saved), conflict);
      assert.deepEqual(events.sort(([a], [b]) => Number(b) - Number(a)), [[true, 100], [false, 100]]);
      await left.disconnect(owner);
      time = start;
    });

    await t.test('two instances, one approval', async () => {
      const p = plan();
      const preview = await a.put(actor, p);
      assert.equal(preview.operations[0].remaining, null);
      assert.ok(!('key' in preview.operations[0]));
      assert.deepEqual(await b.owner(actor.tenant, actor.subject, p.previewId), actor);
      assert.deepEqual(await b.inspect(actor, p.previewId), p);
      assert.equal((await b.status(actor, p.previewId)).state, 'awaiting_approval');
      await assert.rejects(b.activate(actor, p.previewId, 'changed'), conflict);
      const activations = await Promise.all([a, b].map(s => s.activate(actor, p.previewId, p.version)));
      const winners = activations.filter(r => r.winner);
      assert.equal(winners.length, 1);
      const { runId } = winners[0];
      assert.equal(activations[1].runId, activations[0].runId);
      assert.equal((await a.status(actor, p.previewId)).state, 'running');
      await first.query('create table usage_test (n int)');
      assert.equal(await b.reserve(actor, runId, 'missing', approve), false);
      assert.equal(await a.reserve(actor, runId, 'search', async tx => {
        await tx.query('insert into usage_test values (1)');
        return false;
      }), false);
      // Even if a debit accidentally swallows a statement failure, PostgreSQL
      // reports ROLLBACK from COMMIT and no provider send may be authorized.
      await assert.rejects(a.reserve(actor, runId, 'search', async tx => {
        await tx.query('SELECT 1 / 0').catch(() => {});
        return true;
      }), { code: 'unavailable' });
      const reservations = await Promise.all([a, b].map(s => s.reserve(actor, runId, 'search', async tx => {
        await tx.query('insert into usage_test values (1)');
        return true;
      })));
      assert.equal(reservations.filter(Boolean).length, 1);
      assert.equal((await second.query('select * from usage_test')).rowCount, 1);

      // Simulate a process dying after the outbound request but before finish.
      await Promise.all([first.end(), second.end()]);
      first = pool();
      second = pool();
      a = createStore(first, now);
      b = createStore(second, now);
      assert.equal((await b.activate(actor, p.previewId, p.version)).winner, false);
      assert.equal(await a.reserve(actor, runId, 'search', approve), false);
      const data = result();
      await a.finish(actor, runId, data);
      await assert.rejects(b.finish(actor, runId, result()), conflict);
      assert.deepEqual((await b.status(actor, p.previewId)).sources, data.sources);
      const saved = comparison(runId, data);
      await b.save(actor, saved);
      await assert.rejects(a.save(actor, comparison(randomUUID(), data)), notFound);
      await assert.rejects(a.save(actor, comparison(runId, result())), notFound);
      assert.deepEqual((await a.workspace(actor)).comparisons, [saved]);
    });

    await t.test('reserve only listed setup ordinals and keep pending handles private', async () => {
      const p = plan();
      const claims: Plan = {
        ...p, input: { item, sources: { truth: { kind: 'claim', attribute: 'memory', value: '8GB' } } },
        operations: [{ ...p.operations[0], provider: 'axioms', action: 'claim', key: 'claim',
          url: 'https://claims.example/mcp', fields: { claim: 'Example data' } }],
        limits: { ...p.limits, daily: { ...p.limits.daily, axioms: 10 },
          setup: [{ provider: 'axioms', initialize: 1, initialized: 1, stream: 1, discovery: 2, cleanup: 1 }] },
      };
      await a.put(actor, claims);
      const { runId } = await a.activate(actor, p.previewId, p.version);
      for (const key of ['setup:axioms:initialize:1', 'setup:axioms:discovery:1', 'setup:axioms:discovery:2', 'claim']) {
        assert.equal(await b.reserve(actor, runId, key, approve), true);
        assert.equal(await a.reserve(actor, runId, key, approve), false);
      }
      for (const key of ['setup:simplycodes:initialize:1', 'setup:axioms:discovery:0', 'setup:axioms:discovery:3']) {
        assert.equal(await a.reserve(actor, runId, key, approve), false);
      }
      const data = result();
      await assert.rejects(a.finish(actor, runId, data), { code: 'invalid_output' });
      // A result cannot silently drop a planned check.
      await assert.rejects(a.finish(actor, runId, { ...data, sources: [] }), { code: 'invalid_output' });
      const pending = { optionId: randomUUID(), readyAt: start + 30_000, checkId: randomUUID() };
      await a.finish(actor, runId, { state: 'unavailable', summary: 'Example data',
        sources: [{ key: 'claim', status: 'pending', observedAt: null, limitations: [], evidence: [], pending }] });
      const run = (await b.workspace(actor)).runs.find(r => r.runId === runId);
      assert.deepEqual(run?.sources[0].pending, pending);
      const status = await b.status(actor, p.previewId);
      assert.equal(status.sources[0].status, 'pending');
      assert.ok(!('pending' in status.sources[0]));
      assert.equal(await b.reserve(actor, runId, 'setup:axioms:cleanup:1', approve), false);
    });

    await t.test('use database time by default and refuse overlong approval windows', async () => {
      const real = createStore(first);
      const dbTime = Number((await first.query('SELECT extract(epoch FROM clock_timestamp()) * 1000 AS ms')).rows[0].ms);
      const p = plan(Math.floor(dbTime));
      await assert.rejects(real.put(actor, { ...p, expiresAt: p.expiresAt + 60_000 }), expired);
      await real.put(actor, p);
      assert.equal((await real.status(actor, p.previewId)).state, 'awaiting_approval');
      await first.query('DELETE FROM plugin_previews WHERE preview_id = $1', [p.previewId]);
    });

    await t.test('bind reads and writes to the complete grant, isolate copied links', async () => {
      const p = plan();
      await a.put(actor, p);
      await assert.rejects(b.owner(actor.tenant, 'another', p.previewId), notFound);
      for (const change of [{ tenant: 'other' }, { subject: 'other' }, { clientId: 'other' },
        { grantVersion: 2 }, { host: 'gemini' as const }, { scopes: [] }]) {
        const other = { ...actor, ...change };
        await assert.rejects(b.inspect(other, p.previewId), notFound);
        await assert.rejects(b.cancel(other, p.previewId), notFound);
        await assert.rejects(b.activate(other, p.previewId, p.version), notFound);
        await assert.rejects(b.status(other, p.previewId), notFound);
        assert.equal((await b.workspace(other)).runs.length, 0);
      }
    });

    await t.test('cancel and confirmation are mutually exclusive', async () => {
      const p = plan();
      await a.put(actor, p);
      const outcomes = await Promise.allSettled([a.cancel(actor, p.previewId), b.activate(actor, p.previewId, p.version)]);
      assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
      assert.equal((await a.status(actor, p.previewId)).state, outcomes[0].status === 'fulfilled' ? 'cancelled' : 'running');
      const unused = plan();
      await a.put(actor, unused);
      await b.cancel(actor, unused.previewId);
      await assert.rejects(a.activate(actor, unused.previewId, unused.version), conflict);
    });

    await t.test('strict preview boundary and fixed workspace across activations, results and comparisons', async () => {
      const p = plan();
      await a.put(actor, p);
      time += 120_000;
      await assert.rejects(b.activate(actor, p.previewId, p.version), expired);
      assert.equal((await b.status(actor, p.previewId)).state, 'expired');
      await b.sweep();
      await assert.rejects(a.status(actor, p.previewId), notFound);
      // Four minutes must remain to finish and read a run. One millisecond less spends nothing.
      time = start + 1_560_001;
      const late = plan(time);
      await a.put(actor, late);
      await assert.rejects(b.activate(actor, late.previewId, late.version), conflict);
      assert.equal((await a.status(actor, late.previewId)).state, 'awaiting_approval');
      time = start + 1_560_000;
      const last = plan(time);
      await a.put(actor, last);
      const { runId } = await b.activate(actor, last.previewId, last.version);
      time = start + 1_799_999;
      const workspace = await b.workspace(actor);
      assert.equal(workspace.expiresAt, start + 1_800_000);
      assert.equal(workspace.comparisons.length, 1);
      const prior = workspace.runs.find(r => r.sources[0].pending)!;
      const followUp = prior.sources[0].pending!;
      const ref = { runId: prior.runId, optionId: followUp.optionId };
      const next: Plan = { ...plan(time), followUp,
        input: { item, sources: { truth: { kind: 'follow_up', ref } } },
        operations: [{ ...last.operations[0], provider: 'axioms', action: 'follow_up', key: 'follow', fields: { ref } }],
      };
      await assert.rejects(a.put(actor, next), expired);
      await a.put(actor, { ...next, expiresAt: workspace.expiresAt });
      time++;
      await assert.rejects(a.activate(actor, next.previewId, next.version), expired);
      assert.equal((await b.workspace(actor)).runs.length, 0);
      assert.equal((await b.workspace(actor)).comparisons.length, 0);
      assert.equal((await a.status(actor, last.previewId)).state, 'expired');
      await assert.rejects(b.finish(actor, runId, result()), expired);
      await assert.rejects(b.save(actor, { ...workspace.comparisons[0], comparisonId: randomUUID() }), notFound);
      assert.equal(await b.reserve(actor, runId, 'search', approve), false);
      await b.sweep();
      for (const table of ['plugin_previews', 'plugin_reservations', 'plugin_comparisons']) {
        assert.equal((await first.query('select * from ' + table)).rowCount, 0);
      }
    });

    await t.test('revocation races saves, purges data and fences late writes and stale grants', async () => {
      const p = plan(time), late = plan(time);
      await a.put(actor, p);
      await b.put(actor, late);
      const { runId } = await a.activate(actor, p.previewId, p.version);
      const other = await b.activate(actor, late.previewId, late.version);
      const data = result();
      await a.finish(actor, runId, data);
      const [save] = await Promise.all([a.save(actor, comparison(runId, data)).catch(e => e.code), b.disconnect(actor)]);
      assert.ok(save === undefined || save === 'not_found');
      await assert.rejects(a.finish(actor, other.runId, data), notFound);
      await assert.rejects(a.put(actor, plan(time)), notFound);
      assert.equal(await a.reserve(actor, other.runId, 'search', approve), false);
      await assert.rejects(a.status(actor, p.previewId), notFound);
      for (const table of ['plugin_previews', 'plugin_reservations', 'plugin_comparisons']) {
        assert.equal((await first.query('select * from ' + table)).rowCount, 0);
      }
      const next = { ...actor, grantVersion: 2 };
      const fresh = plan(time, next);
      await a.put(next, fresh);
      await b.disconnect(actor);
      assert.deepEqual(await a.inspect(next, fresh.previewId), fresh);
    });

    await t.test('sweep purges only the retired generation when replacement or disconnect stops at revocation', async () => {
      const populate = async (owner: Actor) => {
        const base = plan(time, owner);
        const p: Plan = {
          ...base,
          input: { item, sources: { search: true, truth: { kind: 'claim', attribute: 'memory', value: '8GB' } } },
          operations: [...base.operations, { ...base.operations[0], provider: 'axioms', action: 'claim', key: 'claim',
            url: 'https://claims.example/mcp', fields: { claim: 'Example data' } }],
        };
        await a.put(owner, p);
        const { runId } = await a.activate(owner, p.previewId, p.version);
        assert.ok(await a.reserve(owner, runId, 'search', approve));
        assert.ok(await a.reserve(owner, runId, 'claim', approve));
        const data = result();
        data.state = 'partial';
        data.sources.push({ key: 'claim', status: 'pending', observedAt: null, limitations: [], evidence: [],
          pending: { optionId: randomUUID(), readyAt: time + 30_000, checkId: randomUUID() } });
        await a.finish(owner, runId, data);
        const saved = comparison(runId, data);
        await a.save(owner, saved);
        const unapproved = plan(time, owner);
        await a.put(owner, unapproved);
        return { runId, saved, p, unapproved };
      };
      const retire = (owner: Actor) => first.query(
        'INSERT INTO plugin_revocations VALUES ($1,$2,$3,$4)',
        [owner.tenant, owner.subject, owner.clientId, owner.grantVersion]);
      const gone = async ({ runId, saved, unapproved }: Awaited<ReturnType<typeof populate>>) => {
        assert.equal((await second.query('SELECT 1 FROM plugin_previews WHERE run_id = $1 OR preview_id = $2',
          [runId, unapproved.previewId])).rowCount, 0);
        assert.equal((await second.query('SELECT 1 FROM plugin_reservations WHERE run_id = $1', [runId])).rowCount, 0);
        assert.equal((await second.query('SELECT 1 FROM plugin_comparisons WHERE comparison_id = $1',
          [saved.comparisonId])).rowCount, 0);
      };
      const old = { ...actor, subject: 'replacement' };
      const next = { ...old, grantVersion: 2 };
      const other = { ...old, clientId: 'another' };
      const retired = await populate(old);
      const unrelated = await populate(other);
      // P03 retires the old grant on rotation without a Store.disconnect callback.
      await retire(old);
      const replacement = await populate(next);
      await assert.rejects(a.status(old, retired.p.previewId), notFound);
      await b.sweep();
      await gone(retired);
      assert.deepEqual((await a.workspace(next)).comparisons, [replacement.saved]);
      assert.equal((await a.status(next, replacement.p.previewId)).state, 'partial');
      // An issuer revocation commits and the service crashes before explicit cleanup.
      await retire(next);
      await a.sweep();
      await gone(replacement);
      assert.deepEqual((await b.workspace(other)).comparisons, [unrelated.saved]);
      assert.equal((await b.status(other, unrelated.p.previewId)).state, 'partial');
    });

    await t.test('an interrupted run becomes unavailable without replay, even before sweep', async () => {
      const owner = { ...actor, subject: 'interrupted' };
      const base = plan(time, owner);
      const p = { ...base, operations: [...base.operations, {
        ...base.operations[0], key: 'rates', action: 'rates', provider: 'ecb', method: 'GET',
        fields: {}, url: 'https://rates.example/latest',
      } as const] };
      await a.put(owner, p);
      const { runId } = await a.activate(owner, p.previewId, p.version);
      assert.ok(await a.reserve(owner, runId, 'search', approve));
      time += 299_999;
      await b.sweep();
      assert.equal((await b.status(owner, p.previewId)).state, 'running');
      // A slow account debit crossing the deadline must roll back with its reservation.
      assert.equal(await b.reserve(owner, runId, 'rates', async () => {
        time++;
        return true;
      }), false);
      assert.equal((await first.query('SELECT 1 FROM plugin_reservations WHERE run_id = $1', [runId])).rowCount, 1);
      const status = await b.status(owner, p.previewId);
      assert.equal(status.state, 'unavailable');
      assert.deepEqual(status.sources.map(s => s.key), ['search', 'rates']);
      assert.ok(status.sources.every(s => s.evidence.length === 0));
      assert.equal((await b.workspace(owner)).runs[0].state, 'unavailable');
      assert.equal((await b.activate(owner, p.previewId, p.version)).winner, false);
      for (const key of ['search', 'rates']) assert.equal(await b.reserve(owner, runId, key, approve), false);
      await assert.rejects(a.finish(owner, runId, result()), conflict);
      await Promise.all([a.sweep(), b.sweep()]);
      const row = await first.query('SELECT result FROM plugin_previews WHERE run_id = $1', [runId]);
      assert.equal(row.rows[0].result.state, 'unavailable');
      assert.deepEqual(await a.status(owner, p.previewId), status);
    });
  });
}
