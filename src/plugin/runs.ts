import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { exhausted } from './allowance.ts';
import { atomicClaim, discoveryItem, parseInput, parseOutput, PluginError, publicOperation, publicSource, scopes } from './contract.ts';
import { minimumRunWindow } from './store.ts';
import type { Operation, PluginApi, PreviewInput, Ref } from './contract.ts';
import type {
  Actor, AuthorizedIO, Capabilities, Credentials, OperationSpec, Plan, ReviewActions, RunDependencies,
  RunResult, SourceResult, Workspace,
} from './ports.ts';

type Status = SourceResult['status'];
const isClaim = (op: OperationSpec) => op.provider === 'axioms' || op.provider === 'simplycodes';

// JSONB may reorder object keys. Array order, including seller and source order, is significant.
function version(plan: Omit<Plan, 'version'>) {
  const bytes = JSON.stringify(plan, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(bytes).digest('base64url');
}

function requested({ sources }: PreviewInput, op: OperationSpec) {
  if (op.provider === 'seller') return sources.sellers && op.action === 'seller' && op.method === 'GET';
  if (op.action !== op.key) return false;
  if (op.provider === 'ecb') return sources.rates && op.action === 'rates' && op.method === 'GET';
  if (op.method !== 'POST') return false;
  if (op.provider === 'perplexity') return sources.search && op.action === 'search';
  if (op.provider === 'axioms') return sources.truth?.kind === op.action;
  return sources.merchant && sources.merchant.domain === op.fields.merchant
    && (op.action === 'merchant' || op.action === 'verification' && sources.merchant.verify);
}

const disabledStore = 'Store checks are not enabled for this host or merchant.';
function permitsStore({ policy }: RunDependencies, actor: Actor, domain?: string) {
  return actor.host !== 'gemini' && policy.promotions.includes(actor.host)
    && !!domain && policy.merchants.includes(domain);
}

function eligible(deps: RunDependencies, actor: Actor, caps: Capabilities, input: PreviewInput) {
  const proposed = [...deps.market.plan(input), ...deps.claims.plan(actor, input)];
  const keys = new Set<string>(), targets = new Set<string>();
  return proposed.map((spec): OperationSpec => {
    const { key, provider, action } = spec;
    const target = provider === 'seller' ? spec.url : action;
    if (!requested(input, spec) || !key || keys.has(key) || target && targets.has(target)) throw new PluginError('conflict');
    keys.add(key);
    if (target) targets.add(target);
    const op = { key, ...publicOperation(spec) };
    if (!op.available) return op;
    const disable = (reason: string): OperationSpec => ({ ...op, available: false, cap: 0, reason });
    if (provider === 'simplycodes' && !permitsStore(deps, actor, input.sources.merchant?.domain)) {
      return disable(disabledStore);
    }
    if (provider !== 'ecb' && provider !== 'seller' && caps[provider]?.available !== true) {
      return disable(caps[provider]?.reason || 'Connect this provider before requesting a check.');
    }
    const max = deps.limits.daily[provider];
    if (!Number.isSafeInteger(max) || max <= 0 || op.remaining === 0) return disable('No allowance for this source.');
    if (isClaim(op) && !deps.limits.setup.some(s => s.provider === provider)) {
      return disable('Session setup is not authorized.');
    }
    return op;
  });
}

// P05 receives only the private handle and the original statement it must grade.
// A second pending response links back through the earlier approved reference.
async function resolveClaim(workspace: Workspace, item: Plan['item'], ref: Ref, at: number,
  revision: string, inspect: (previewId: string) => Promise<Plan>) {
  const seen = new Set<string>();
  let followUp: Plan['followUp'], child: string | undefined;
  while (!seen.has(ref.runId)) {
    seen.add(ref.runId);
    const prior = workspace.runs.find(r => r.runId === ref.runId);
    const truth = prior?.input.sources.truth;
    const source = prior?.sources.find(s => s.status === 'pending' && s.key === truth?.kind
      && s.pending?.optionId === ref.optionId && s.evidence.some(e => e.kind === 'claim' && e.optionId === ref.optionId));
    const handle = source?.pending;
    if (!prior || !handle || !isDeepStrictEqual(prior.item, item)
        || !isDeepStrictEqual(discoveryItem(prior.input.item), item)
        || !handle.checkId || !Number.isSafeInteger(handle.readyAt)
        || followUp && followUp.checkId !== handle.checkId) throw new PluginError('not_found');
    // Follow only a single chain. An earlier reference cannot bypass a newer
    // wait or grade, even if the superseding result arrived after preview.
    const superseded = workspace.runs.some(run => {
      const next = run.input.sources.truth;
      return run.runId !== child && next?.kind === 'follow_up' && isDeepStrictEqual(next.ref, ref)
        && run.sources.some(s => s.key === 'follow_up' && ['pending', 'ok', 'unsupported'].includes(s.status));
    });
    if (superseded) throw new PluginError('not_found');
    const origin = await inspect(prior.previewId);
    if (origin.linkRevision !== revision) throw new PluginError('conflict');
    if (origin.previewId !== prior.previewId || !isDeepStrictEqual(origin.input, prior.input)) {
      throw new PluginError('not_found');
    }
    if (at < handle.readyAt) throw new PluginError('pending');
    followUp ??= handle;
    child = prior.runId;
    if (truth?.kind === 'claim') return { followUp, expectedClaim: atomicClaim(prior.input) };
    if (truth?.kind !== 'follow_up') break;
    ref = truth.ref;
  }
  throw new PluginError('not_found');
}

function select(workspace: Workspace, ref: Ref) {
  const run = workspace.runs.find(r => r.runId === ref.runId);
  const source = run?.sources.find(s => s.evidence.some(e => e.optionId === ref.optionId));
  if (source?.status === 'pending') throw new PluginError('pending');
  if (!run || !['complete', 'partial'].includes(run.state) || source?.status !== 'ok') {
    throw new PluginError('not_found');
  }
}

function failure(error: unknown): Status {
  if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return 'timeout';
  if (error instanceof PluginError) {
    if (error.code === 'rate_limited') return 'limit_reached';
    if (['unauthorized', 'forbidden', 'conflict'].includes(error.code)) return 'refused';
  }
  return 'unavailable';
}

function empty(op: OperationSpec, status: Status): SourceResult {
  return { key: op.key, status, evidence: [], observedAt: null, limitations: op.reason ? [op.reason] : [] };
}

function outcomes(deps: RunDependencies, plan: Plan, rows: SourceResult[]): RunResult {
  const sources = plan.operations.map(op => {
    if (op.remaining === 0) return empty(op, 'limit_reached');
    if (!op.available) return empty(op, op.url ? 'disabled' : 'unsupported');
    const matches = rows.filter(r => r.key === op.key);
    if (matches.length !== 1) return empty(op, 'unavailable');
    const [row] = matches;
    try {
      const source: SourceResult = publicSource(row);
      for (const e of source.evidence) e.optionId = deps.id();
      if (row.pending && row.status === 'pending' && source.evidence[0]?.optionId) {
        source.pending = { ...row.pending, optionId: source.evidence[0].optionId };
      }
      return source;
    } catch {
      return empty(op, 'invalid_response');
    }
  });
  return summarizeSources(sources);
}

function summarizeSources(sources: SourceResult[]): RunResult {
  const useful = sources.some(s => s.status === 'ok' && s.evidence.length);
  const state = !useful ? 'unavailable' : sources.every(s => s.status === 'ok') ? 'complete' : 'partial';
  const summary = state === 'complete' ? 'Research complete. Review the dated sources.'
    : state === 'partial' ? 'Some checks returned evidence. Review the limits for each source.'
    : sources.some(s => s.status === 'pending') ? 'A claim is pending. Wait before approving a fresh follow-up.'
    : 'No usable evidence was returned. Review each source status.';
  return { state, summary, sources };
}

// Access lapsed while a run was in flight. Its results are saved but not shown.
export class SavedRun extends PluginError {
  constructor() { super('unauthorized'); }
}

export function createRuns(deps: RunDependencies): PluginApi & ReviewActions {
  const { store, identity, links, now } = deps;
  const ledgerTime = store.time ?? now;

  // Display permissions can change while the workspace is still live. Remove the
  // entire provider row, including its limitations, before resolving any references.
  function visible<T extends { sources: SourceResult[] }>(actor: Actor, run: T, merchant?: string): T {
    let changed = false;
    const sources = run.sources.map((source): SourceResult => {
      const offers = source.evidence.filter(e => e.kind === 'store');
      if (!offers.length) {
        if (!['merchant', 'verification'].includes(source.key) || permitsStore(deps, actor, merchant)) return source;
      } else if (offers.every(e => permitsStore(deps, actor, e.store?.merchant)
        && (!merchant || merchant === e.store?.merchant) && (!e.merchant || e.merchant === e.store?.merchant))) return source;
      changed = true;
      return { key: source.key, status: 'disabled', observedAt: null, evidence: [], limitations: [disabledStore] };
    });
    return changed ? { ...run, ...summarizeSources(sources) } : run;
  }

  async function visibleWorkspace(actor: Actor) {
    const workspace = await store.workspace(actor);
    return { ...workspace, runs: workspace.runs.map(run => visible(actor, run, run.input.sources.merchant?.domain)) };
  }

  async function check(actor: Actor, operation: Operation) {
    if (!actor.scopes.includes(scopes[operation])) throw new PluginError('forbidden');
    if (!await identity.active(actor)) throw new PluginError('unauthorized');
  }

  async function build(actor: Actor, input: PreviewInput, previewId: string, expiresAt: number): Promise<Plan> {
    const item = discoveryItem(input.item);
    const truth = input.sources.truth;
    const caps = await links.capabilities(actor);
    let claim: Awaited<ReturnType<typeof resolveClaim>> | undefined;
    if (truth?.kind === 'follow_up') {
      const workspace = await store.workspace(actor);
      claim = await resolveClaim(workspace, item, truth.ref, await ledgerTime(), caps.revision, id => store.inspect(actor, id));
      expiresAt = Math.min(expiresAt, workspace.expiresAt);
    }
    const operations = eligible(deps, actor, caps, input);
    const setup = deps.limits.setup.filter(s => operations.some(op => op.provider === s.provider && op.available));
    const plan = {
      actor, input, item, previewId, expiresAt, reviewUrl: deps.origin + '/review/' + previewId,
      policyRevision: deps.policy.revision, linkRevision: caps.revision, operations,
      limits: { daily: deps.limits.daily, setup }, ...claim,
    };
    return structuredClone({ ...plan, version: version(plan) });
  }

  async function current(actor: Actor, plan: Plan) {
    await check(actor, 'preview');
    const rebuilt = await build(actor, plan.input, plan.previewId, plan.expiresAt);
    if (!isDeepStrictEqual(rebuilt, plan)) throw new PluginError('conflict');
  }

  async function execute(actor: Actor, runId: string, plan: Plan, credentials: Credentials): Promise<RunResult> {
    const io = deps.allowance.authorize(actor, runId, plan, credentials);
    // Leave time to persist partial evidence before the store closes an abandoned run.
    const deadline = AbortSignal.timeout(180_000);
    async function group(claims: boolean): Promise<SourceResult[]> {
      const operations = plan.operations.filter(op => isClaim(op) === claims);
      if (!operations.some(op => op.available)) return [];
      const failures = new Map<string, Status>();
      const restricted: AuthorizedIO = {
        credential: provider => operations.some(op => op.available && op.provider === provider)
          ? io.credential(provider) : undefined,
        async fetch(url, init) {
          const target = String(url);
          if (!operations.some(op => op.url === target && op.available)) throw new PluginError('forbidden');
          const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
          try {
            signal.throwIfAborted();
            await current(actor, plan);
            signal.throwIfAborted();
            const response = await io.fetch(url, { ...init, signal });
            if (response.status === 408 || response.status === 504) failures.set(target, 'timeout');
            if (response.status === 429) failures.set(target, 'rate_limited');
            return response;
          } catch (error) {
            failures.set(target, failure(error));
            throw error;
          }
        },
      };
      try {
        const adapter = claims ? deps.claims : deps.market;
        const rows = await Promise.race([adapter.read(structuredClone(plan), restricted),
          new Promise<never>((_, reject) => deadline.addEventListener('abort', () => reject(deadline.reason), { once: true }))]);
        return operations.map(op => {
          const row = rows.find(r => r.key === op.key);
          const status = op.url && failures.get(op.url);
          if (!row) return empty(op, status || 'unavailable');
          return row.status === 'unavailable' && status ? { ...row, status } : row;
        });
      } catch (error) {
        return operations.map(op => empty(op, (op.url && failures.get(op.url)) || failure(error)));
      }
    }
    const responses = await Promise.all([group(false), group(true)]);
    return outcomes(deps, plan, responses.flat());
  }

  async function ownedPlan(actor: Actor, previewId: string) {
    await check(actor, 'preview');
    const plan = await store.inspect(actor, previewId);
    if (!isDeepStrictEqual(actor, plan.actor) || previewId !== plan.previewId) throw new PluginError('not_found');
    return plan;
  }

  return {
    async preview(actor, raw) {
      const input = parseInput('preview', raw);
      // Authentication already verified this request. Link snapshots and the
      // store enforce the local grant without opening credentials or contacting an issuer.
      if (!actor.scopes.includes(scopes.preview)) throw new PluginError('forbidden');
      return store.put(actor, await build(actor, input, deps.id(), await ledgerTime() + 120_000));
    },
    async inspect(actor, previewId) {
      const plan = await ownedPlan(actor, previewId);
      const { state } = await store.status(actor, previewId);
      if (state === 'expired' || await ledgerTime() >= plan.expiresAt) throw new PluginError('expired');
      if (state !== 'awaiting_approval') throw new PluginError('conflict');
      return plan;
    },
    async workspace(actor) {
      await check(actor, 'preview');
      const { expiresAt } = await store.workspace(actor);
      const remaining = expiresAt - await ledgerTime();
      return remaining > 0 ? { expiresAt, open: remaining >= minimumRunWindow } : null;
    },
    async cancel(actor, previewId) {
      await check(actor, 'preview');
      return store.cancel(actor, previewId);
    },
    async spent(actor, plan) {
      return await deps.allowance.spent?.(actor, plan) ?? [];
    },
    async confirm(actor, previewId, version) {
      const plan = await ownedPlan(actor, previewId);
      if (plan.version !== version) throw new PluginError('conflict');
      const status = await store.status(actor, previewId);
      if (status.state !== 'awaiting_approval') return visible(actor, status, plan.input.sources.merchant?.domain);
      if (await ledgerTime() >= plan.expiresAt) throw new PluginError('expired');
      await current(actor, plan);
      const credentials = await links.open(actor, plan);
      for (const op of plan.operations) {
        if (!op.available || op.provider === 'seller' || op.provider === 'ecb') continue;
        if (!credentials[op.provider === 'perplexity' ? 'perplexity' : 'axioms']?.trim()) {
          throw new PluginError('conflict');
        }
      }
      await current(actor, plan);
      if (exhausted(plan.operations, await deps.allowance.spent?.(actor, plan) ?? [])) {
        // Another submit may have started the run and used the last requests since the read above.
        const latest = await store.status(actor, previewId);
        if (latest.state === 'awaiting_approval') throw new PluginError('rate_limited');
        return visible(actor, latest, plan.input.sources.merchant?.domain);
      }
      const { winner, runId } = await store.activate(actor, previewId, version);
      if (winner) {
        let output: RunResult;
        try { output = await execute(actor, runId, plan, credentials); }
        catch { output = outcomes(deps, plan, []); }
        // The calls are already spent. Save first, even if access lapsed meanwhile.
        // The ledger refuses revoked grants, and every read checks access again.
        await store.finish(actor, runId, visible(actor, output, plan.input.sources.merchant?.domain));
        await check(actor, 'preview').catch(async error => {
          if (!(error instanceof PluginError) || error.code !== 'unauthorized') throw error;
          // A disconnect may have deleted the results since. Say they were saved only if they still exist.
          await store.status(actor, previewId).catch(() => { throw error; });
          throw new SavedRun();
        });
      }
      return visible(actor, await store.status(actor, previewId), plan.input.sources.merchant?.domain);
    },
    async research(actor, raw) {
      const { previewId } = parseInput('research', raw);
      await check(actor, 'research');
      const status = await store.status(actor, previewId);
      const merchant = status.sources.some(s => ['merchant', 'verification'].includes(s.key))
        ? (await store.inspect(actor, previewId)).input.sources.merchant?.domain : undefined;
      return visible(actor, status, merchant);
    },
    async compare(actor, raw) {
      const input = parseInput('compare', raw);
      await check(actor, 'compare');
      const workspace = await visibleWorkspace(actor);
      for (const ref of input.selections) select(workspace, ref);
      if (input.estimate?.rate?.source === 'ecb') select(workspace, input.estimate.rate.ref);
      const comparisonId = deps.id();
      const result = parseOutput('compare', { ...deps.decide(workspace, input, now()), comparisonId });
      await store.save(actor, { comparisonId, input });
      return result;
    },
    async brief(actor, raw) {
      const { comparisonId } = parseInput('brief', raw);
      await check(actor, 'brief');
      const workspace = await visibleWorkspace(actor);
      const saved = workspace.comparisons.find(c => c.comparisonId === comparisonId);
      if (!saved) throw new PluginError('not_found');
      for (const ref of saved.input.selections) select(workspace, ref);
      return parseOutput('brief', deps.summarize(workspace, comparisonId, now()));
    },
  };
}
