import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { parseInput, parseOutput, PluginError, publicOperation, publicSource } from './contract.ts';
import type { Actor, Clock, Plan, RunResult, Store, Workspace } from './ports.ts';

const grant = 'tenant = $1 AND subject = $2 AND client_id = $3 AND grant_version = $4';
const purgeable = `expires_at <= $1 OR (tenant, subject, client_id, grant_version) IN
  (SELECT tenant, subject, client_id, grant_version FROM plugin_revocations)`;
const owned = grant + " AND plan->'actor' = $5::jsonb";
const validId = (id: string) => typeof id === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(id);
const key = (a: Actor) => [a.tenant, a.subject, a.clientId, a.grantVersion];
const owner = (a: Actor) => [...key(a), a];

type Row = {
  plan: Plan; expires_at: string; cancelled: boolean;
  run_id: string | null; run_deadline: string | null; result: RunResult | null;
};

// A crashed worker may have sent a request. Close the run without inferring
// provider outcomes or allowing a successor to resume the remaining operations.
function resolved(row: Row, at: number): RunResult | null {
  if (row.result || !row.run_deadline || Number(row.run_deadline) > at) return row.result;
  return {
    state: 'unavailable', summary: 'Research did not finish in time. Start a new preview to try again.',
    sources: row.plan.operations.map(op => ({
      key: op.key, status: op.available ? 'unavailable' : 'disabled', observedAt: null, evidence: [],
      limitations: [op.available ? 'The run ended without a recorded result.' : op.reason ?? 'Source disabled.'],
    })),
  };
}

function checkId(id: string) {
  if (!validId(id)) throw new PluginError('not_found');
}

function permitted(plan: Plan, key: string) {
  const enabled = plan.operations.filter(op => op.available && op.cap === 1);
  if (enabled.some(op => op.key === key)) return true;
  for (const setup of plan.limits.setup) {
    if (!enabled.some(op => op.provider === setup.provider)) continue;
    for (const action of ['initialize', 'initialized', 'stream', 'discovery', 'cleanup'] as const) {
      for (let i = 1; i <= setup[action]; i++) {
        if (key === `setup:${setup.provider}:${action}:${i}`) return true;
      }
    }
  }
  return false;
}

// Only validated wire fields and the private pending-claim reference survive provider I/O.
function normalized(plan: Plan, runId: string, result: RunResult): RunResult {
  const { state, summary } = result;
  const remaining = new Set(plan.operations.map(op => op.key));
  const sources = result.sources.map(source => {
    if (!remaining.delete(source.key)) throw new PluginError('invalid_output');
    const safe = publicSource(source);
    if (!source.pending) return safe;
    const { optionId, checkId, readyAt } = source.pending;
    return { ...safe, pending: { optionId, checkId, readyAt } };
  });
  if (remaining.size) throw new PluginError('invalid_output');
  parseOutput('research', { version: 1, state, previewId: plan.previewId, runId, summary, sources: sources.map(publicSource) });
  if (!['complete', 'partial', 'unavailable'].includes(state)) throw new PluginError('invalid_output');
  return { state, summary, sources };
}

async function transaction<T>(pool: Pool, body: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query('BEGIN');
    const value = await body(tx);
    // COMMIT on an aborted transaction resolves successfully with command ROLLBACK.
    if ((await tx.query('COMMIT')).command !== 'COMMIT') throw new PluginError('unavailable');
    return value;
  } catch (error) {
    try { await tx.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    tx.release(discard);
  }
}

// The identity adapter takes the same transaction lock before revoking this generation.
// Serialize first activation too, even if two different previews race on an empty workspace.
async function lock(tx: PoolClient, actor: Actor) {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array($1::text, $2::text, $3::text, $4::bigint)::text, 0))`, key(actor));
}

const workspaceLifetime = 1_800_000;
// Three minutes for research, plus one to read it, before the shared deadline.
export const minimumRunWindow = 240_000;
export function createStore(pool: Pool, now: Clock = Date.now,
  onComparison?: (first: boolean, elapsedMs: number) => void): Store {
  // Date.now selects database time. An injected clock advances deterministic offline tests.
  async function time(tx: PoolClient | Pool) {
    if (now !== Date.now) return now();
    const { rows } = await tx.query('SELECT floor(extract(epoch FROM clock_timestamp()) * 1000) AS ms');
    return Number(rows[0].ms);
  }

  function active<T>(actor: Actor, body: (tx: PoolClient) => Promise<T>) {
    return transaction(pool, async tx => {
      await lock(tx, actor);
      const revoked = await tx.query('SELECT 1 FROM plugin_revocations WHERE ' + grant, key(actor));
      if (revoked.rowCount) throw new PluginError('not_found');
      return body(tx);
    });
  }

  async function find(tx: PoolClient, actor: Actor, id: string, by: 'preview_id' | 'run_id') {
    const { rows } = await tx.query<Row>(
      `SELECT * FROM plugin_previews WHERE ${owned} AND ${by} = $6 FOR UPDATE`, [...owner(actor), id]);
    if (!rows.length) throw new PluginError('not_found');
    const at = await time(tx);
    rows[0].result = resolved(rows[0], at);
    return { row: rows[0], at, expired: Number(rows[0].expires_at) <= at };
  }

  function preview<T>(actor: Actor, id: string, read: (row: Row, tx: PoolClient, at: number) => Promise<T>) {
    checkId(id);
    return active(actor, async tx => {
      const found = await find(tx, actor, id, 'preview_id');
      if (found.expired) throw new PluginError('expired');
      return read(found.row, tx, found.at);
    });
  }

  async function workspace(tx: PoolClient, actor: Actor, at: number): Promise<Workspace> {
    const values = [...owner(actor), at];
    const { rows } = await tx.query<Row>(`SELECT * FROM plugin_previews WHERE ${owned}
      AND run_id IS NOT NULL AND expires_at > $6 ORDER BY preview_id`, values);
    const comparisons = await tx.query(`SELECT comparison_id AS "comparisonId", input FROM plugin_comparisons
      WHERE ${grant} AND actor = $5::jsonb AND expires_at > $6 ORDER BY comparison_id`, values);
    return {
      expiresAt: rows.length ? Number(rows[0].expires_at) : at,
      runs: rows.flatMap(row => {
        const { run_id, plan } = row;
        const result = resolved(row, at);
        return result && run_id
          ? [{ ...result, runId: run_id, previewId: plan.previewId, input: plan.input, item: plan.item }] : [];
      }),
      comparisons: comparisons.rows,
    };
  }

  return {
    time: () => time(pool),
    async owner(tenant, subject, id) {
      checkId(id);
      // Only the signed-in account and opaque reference are known until this lookup.
      const { rows } = await pool.query(`SELECT plan->'actor' AS actor FROM plugin_previews
        WHERE tenant = $1 AND subject = $2 AND preview_id = $3`, [tenant, subject, id]);
      if (!rows.length) throw new PluginError('not_found');
      return preview(rows[0].actor, id, async row => row.plan.actor);
    },

    async put(actor, plan) {
      if (!isDeepStrictEqual(actor, plan.actor)) throw new PluginError('not_found');
      const { previewId, reviewUrl, item, operations, limits, expiresAt } = plan;
      const keys = operations.map(op => op.key);
      if (new Set(keys).size !== keys.length || keys.some(k => !k || k.startsWith('setup:'))) {
        throw new PluginError('conflict');
      }
      const view = parseOutput('preview', {
        version: 1, summary: 'Review the requested checks before approving.', previewId, reviewUrl,
        item, criteria: plan.input.criteria, expiresAt: new Date(expiresAt).toISOString(),
        operations: operations.map(publicOperation), setup: limits.setup,
      });
      return active(actor, async tx => {
        const at = await time(tx);
        if (expiresAt <= at || expiresAt > at + 120_000) throw new PluginError('expired');
        // The private claim handle is part of the original workspace. Never copy
        // it into a pending review that could survive the original deadline.
        if (plan.followUp) {
          const truth = plan.input.sources.truth;
          const current = await workspace(tx, actor, at);
          if (expiresAt > current.expiresAt) throw new PluginError('expired');
          const prior = truth?.kind === 'follow_up' && current.runs.find(r => r.runId === truth.ref.runId);
          if (!prior || truth.ref.optionId !== plan.followUp.optionId || plan.followUp.readyAt > at ||
              !prior.sources.some(s => isDeepStrictEqual(s.pending, plan.followUp))) throw new PluginError('not_found');
        }
        const inserted = await tx.query(`INSERT INTO plugin_previews
          (tenant, subject, client_id, grant_version, preview_id, plan, expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, [...key(actor), previewId, plan, expiresAt]);
        if (!inserted.rowCount) throw new PluginError('conflict');
        return view;
      });
    },

    async inspect(actor, id) {
      return preview(actor, id, async row => row.plan);
    },

    async activate(actor, id, version) {
      return preview(actor, id, async (row, tx, at) => {
        if (row.cancelled || row.plan.version !== version) throw new PluginError('conflict');
        if (row.run_id) return { winner: false, runId: row.run_id };
        // A run near the shared deadline would spend its calls and then expire.
        const current = await workspace(tx, actor, at);
        if (current.expiresAt > at && current.expiresAt - at < minimumRunWindow) throw new PluginError('conflict');
        const runId = randomUUID();
        // Reuse the first run's deadline. A later preview never extends its predecessors.
        await tx.query(`UPDATE plugin_previews SET run_id = $7, run_deadline = $8::bigint + 300000,
          expires_at = COALESCE(
          (SELECT min(expires_at) FROM plugin_previews WHERE ${grant} AND run_id IS NOT NULL AND expires_at > $8),
          $8::bigint + ${workspaceLifetime}) WHERE ${owned} AND preview_id = $6`, [...owner(actor), id, runId, at]);
        return { winner: true, runId };
      });
    },

    async cancel(actor, id) {
      return preview(actor, id, async (row, tx) => {
        if (row.run_id) throw new PluginError('conflict');
        await tx.query(`UPDATE plugin_previews SET cancelled = true WHERE ${owned} AND preview_id = $6`,
          [...owner(actor), id]);
      });
    },

    async reserve(actor, runId, operationKey, debit) {
      if (!validId(runId)) return false;
      const denied = new Error('denied');
      try {
        return await active(actor, async tx => {
          const { row, expired } = await find(tx, actor, runId, 'run_id');
          if (row.result || expired || !permitted(row.plan, operationKey)) return false;
          const inserted = await tx.query(`INSERT INTO plugin_reservations (run_id, operation_key)
            VALUES ($1,$2) ON CONFLICT DO NOTHING`, [runId, operationKey]);
          if (!inserted.rowCount) return false;
          const deadline = Math.min(Number(row.expires_at), Number(row.run_deadline));
          if (await debit(tx) !== true || deadline <= await time(tx)) throw denied;
          return true;
        });
      } catch (error) {
        if (error === denied || error instanceof PluginError && error.code === 'not_found') return false;
        throw error;
      }
    },

    async finish(actor, runId, result) {
      checkId(runId);
      return active(actor, async tx => {
        const { row, expired } = await find(tx, actor, runId, 'run_id');
        if (expired) throw new PluginError('expired');
        if (row.result) throw new PluginError('conflict');
        const data = normalized(row.plan, runId, result);
        await tx.query(`UPDATE plugin_previews SET result = $7 WHERE ${owned} AND run_id = $6`,
          [...owner(actor), runId, data]);
      });
    },

    async status(actor, previewId) {
      checkId(previewId);
      return active(actor, async tx => {
        const { row, expired } = await find(tx, actor, previewId, 'preview_id');
        const base = { version: 1, previewId, sources: [] };
        if (expired) return parseOutput('research', { ...base, state: 'expired', summary: 'This request expired.' });
        if (row.cancelled) return parseOutput('research', { ...base, state: 'cancelled', summary: 'Request cancelled.' });
        if (!row.run_id) return parseOutput('research', { ...base, state: 'awaiting_approval', summary: 'Awaiting your approval.' });
        const { result } = row;
        return parseOutput('research', {
          ...base, runId: row.run_id, item: row.plan.item, state: result?.state ?? 'running',
          summary: result?.summary ?? 'Research in progress.', sources: result?.sources.map(publicSource) ?? [],
        });
      });
    },

    async workspace(actor) {
      return active(actor, async tx => workspace(tx, actor, await time(tx)));
    },

    async save(actor, comparison) {
      const { comparisonId } = parseInput('brief', { comparisonId: comparison.comparisonId });
      const input = parseInput('compare', comparison.input);
      // Determine order under the grant lock. Count only after the insert commits.
      const saved = await active(actor, async tx => {
        const at = await time(tx);
        const current = await workspace(tx, actor, at);
        const refs = [...input.selections];
        const rate = input.estimate?.rate;
        if (rate?.source === 'ecb') refs.push(rate.ref);
        for (const ref of refs) {
          const run = current.runs.find(r => r.runId === ref.runId);
          if (!run || run.state === 'unavailable' || !run.sources.some(s => s.evidence.some(e => e.optionId === ref.optionId))) {
            throw new PluginError('not_found');
          }
        }
        const inserted = await tx.query(`INSERT INTO plugin_comparisons
          (tenant, subject, client_id, grant_version, actor, comparison_id, input, expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`, [...owner(actor), comparisonId, input, current.expiresAt]);
        if (!inserted.rowCount) throw new PluginError('conflict');
        return { first: current.comparisons.length === 0, elapsedMs: at - (current.expiresAt - workspaceLifetime) };
      });
      onComparison?.(saved.first, saved.elapsedMs);
    },

    async disconnect(actor) {
      return transaction(pool, async tx => {
        await lock(tx, actor);
        await tx.query('INSERT INTO plugin_revocations VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', key(actor));
        await tx.query('DELETE FROM plugin_previews WHERE ' + grant, key(actor));
        await tx.query('DELETE FROM plugin_comparisons WHERE ' + grant, key(actor));
      });
    },

    async sweep() {
      return transaction(pool, async tx => {
        const at = await time(tx);
        // Replacement grants and interrupted disconnects may leave only a revocation record.
        await tx.query('DELETE FROM plugin_previews WHERE ' + purgeable, [at]);
        await tx.query('DELETE FROM plugin_comparisons WHERE ' + purgeable, [at]);
        const overdue = await tx.query<Row>(`SELECT * FROM plugin_previews
          WHERE run_id IS NOT NULL AND result IS NULL AND run_deadline <= $1 FOR UPDATE SKIP LOCKED`, [at]);
        for (const row of overdue.rows) {
          await tx.query(`UPDATE plugin_previews SET result = $7 WHERE ${owned} AND run_id = $6`,
            [...owner(row.plan.actor), row.run_id, resolved(row, at)]);
        }
      });
    },
  };
}
