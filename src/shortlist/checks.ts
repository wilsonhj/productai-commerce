import { createApprovals, fingerprint as requestFingerprint } from '../approvals.ts';
import { cards } from '../cards.ts';
import { claimStatement, type createClaimCheck } from '../claims.ts';
import { boundedJson } from '../comparison.ts';
import { perplexitySearch } from '../perplexity.ts';
import type { StockMiss } from '../retailer-snapshots.ts';
import { onlineStock, targets } from './check-targets.ts';
import { createStockHistory } from './stock.ts';

type ClaimCheck = ReturnType<typeof createClaimCheck>;
type Options = {
  apiKey?: string;
  checkClaim?: ClaimCheck;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
};
type Request =
  | { provider: 'search'; scope: 'product' | 'policy'; method: 'POST'; url: string;
      fields: { query: string; country: string; max_results: number } }
  | { provider: 'retailers'; scope: 'online'; method: 'GET'; url: string; sku: string; fields: Record<string, never> }
  | { provider: 'claim'; scope: 'claim'; method: 'axioms_check'; url: string; fields: { claim: string } | { check_id: string };
      reused?: string };
type Failure = { error: 'invalid' | 'expired' | 'busy' | 'allowance_used' };
type Preview = { approval: string | null; expiresAt: string | null; requests: Request[]; manual: string[] };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function plan(body: unknown, executing: boolean, searchEnabled: boolean, checkClaim?: ClaimCheck) {
  const keys = ['cardId', 'version', 'market', 'condition', 'intent', 'zip', 'providers'];
  if (executing) keys.push('approval');
  if (!object(body) || Object.keys(body).some(key => !keys.includes(key))) return;
  const { cardId, version, market, condition, intent, zip, providers, approval } = body;
  const card = cards.find(c => c.id === cardId);
  if (!card || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1
      || typeof market !== 'string' || !/^[A-Z]{2}$/.test(market)
      || (condition !== 'new' && condition !== 'open-box') || (intent !== 'shipping' && intent !== 'pickup')
      || !Array.isArray(providers) || !providers.length || new Set(providers).size !== providers.length
      || !providers.every(name => ['claim', 'search', 'retailers'].includes(name))
      || (zip !== undefined && (market !== 'US' || intent !== 'pickup' || !providers.includes('search')
        || typeof zip !== 'string' || !/^\d{5}$/.test(zip)))
      || (executing && (typeof approval !== 'string' || !/^[0-9a-f]{64}$/.test(approval)))) return;

  const pages = targets(card, market);
  const hosts = pages.map(page => new URL(page.url).hostname);
  const requests: Request[] = [];
  const manual: string[] = [];
  // The card page sends the same statement, so both share one pending check and one allowance.
  const pending = providers.includes('claim') ? checkClaim?.pendingId(card) : undefined;
  if (!pages.length) {
    manual.push('No reviewed seller in this market. Check a local quote manually.');
  } else {
    if (condition === 'open-box') manual.push('Confirm the exact open-box unit, condition and remaining warranty with the store.');
    if (intent === 'pickup') manual.push('Call the selected store to confirm pickup for this unit.');
    if (providers.includes('search')) {
      if (!searchEnabled) manual.push('Perplexity Search is unavailable. Check the seller directly.');
      else {
        const sites = '(' + hosts.map(host => 'site:' + host).join(' OR ') + ')';
        const search = (scope: 'product' | 'policy', terms: string) => requests.push({
          provider: 'search', scope, method: 'POST', url: perplexitySearch,
          fields: { query: terms + ' ' + sites, country: market, max_results: 8 },
        });
        search('product', card.productName + ' ' + condition + ' ' + intent);
        if (intent === 'pickup') search('policy', 'Store pickup policy' + (zip ? ' near ' + zip : ''));
      }
    }
    if (providers.includes('retailers') && condition === 'new' && intent === 'shipping') {
      for (const page of pages) requests.push({ provider: 'retailers', scope: 'online', method: 'GET', ...page, fields: {} });
    }
    if (providers.includes('claim')) {
      if (!checkClaim) manual.push('Axioms is unavailable. Read the manufacturer’s statement directly.');
      else {
        // The time of a saved answer. Part of the approval, so a lapsed one is previewed again.
        const reused = checkClaim.reusable(card);
        requests.push({
          provider: 'claim', scope: 'claim', method: 'axioms_check', url: 'https://mcp.axioms.ai/mcp',
          fields: pending ? { check_id: '[server-held reference]' } : { claim: claimStatement(card) },
          ...(reused && { reused }),
        });
      }
    }
  }
  // No raw ZIP, statement, or provider reference in the approval store.
  const fingerprint = requestFingerprint({
    cardId, version, market, condition, intent, zip, providers, requests, pending,
  });
  return { card, cardId: card.id, version, hosts, pages, requests, manual, fingerprint };
}

type Plan = NonNullable<ReturnType<typeof plan>>;

// A saved claim answer reaches no provider, so it needs no run from the allowance.
const sends = (requests: Request[]) => requests.some(request => !(request.provider === 'claim' && request.reused));

// Only the reviewed product links or a clean policy path at a reviewed host
// can leave this adapter. Never echo snippets, provider titles or redirects.
async function searchLinks(response: Response, request: Extract<Request, {provider: 'search'}>, selection: Plan) {
  if (response.redirected || response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    return { status: response.status === 429 ? 'rate_limited' : 'unavailable' };
  }
  const data = await boundedJson(response);
  if (!object(data) || data.error != null || !Array.isArray(data.results)) return { status: 'unavailable' };
  const leads = new Set<string>();
  for (const row of data.results.slice(0, request.fields.max_results)) {
    if (!object(row) || typeof row.url !== 'string' || row.url.length > 600) continue;
    if (request.scope === 'product') {
      if (selection.pages.some(page => page.url === row.url)) leads.add(row.url);
    } else {
      const page = URL.parse(row.url);
      if (page && selection.hosts.includes(page.hostname) && row.url === 'https://' + page.hostname + page.pathname
        && /^\/[a-zA-Z./_-]+$/.test(page.pathname) && !/redirect|\/out\//i.test(page.pathname)
        && /pick[-_]?up|click[-_]?and[-_]?collect/i.test(page.pathname)) leads.add(row.url);
    }
  }
  return { status: 'ok', leads: [...leads] };
}

export function createShortlistChecks({
  apiKey, checkClaim, fetch: send = globalThis.fetch, now = Date.now, timeoutMs = 16_000,
}: Options) {
  const key = apiKey?.trim();
  const { invalidate, issue, consume } = createApprovals(now);
  const stock = createStockHistory();
  let remaining = 20;
  let active = false;

  function preview(session: string, body: unknown): Preview | Failure {
    invalidate(session);
    const selection = plan(body, false, !!key, checkClaim);
    if (!session || !selection) return { error: 'invalid' };
    const { requests, manual, fingerprint } = selection;
    if (!requests.length) return { requests, manual, approval: null, expiresAt: null };
    if (!remaining && sends(requests)) return { error: 'allowance_used' };
    const approval = issue(session, fingerprint);
    return approval ? { requests, manual, ...approval } : { error: 'busy' };
  }

  async function dispatch(request: Request, selection: Plan, signal: AbortSignal) {
    switch (request.provider) {
      case 'claim': {
        const claim = await checkClaim!(selection.card, signal);
        return { status: claim.status ?? claim.error, claim };
      }
      case 'search': {
        const response = await send(request.url, {
          method: request.method, redirect: 'error', credentials: 'omit', signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify(request.fields),
        });
        return searchLinks(response, request, selection);
      }
      case 'retailers': {
        let page: StockMiss | undefined;
        const listing = await onlineStock(selection.cardId, request.url, send, signal, now, request.sku, why => { page = why; });
        return listing ? { status: 'ok', listing } : { status: 'unavailable', page };
      }
    }
  }

  async function run(request: Request, selection: Plan, session: string) {
    const { fields, ...source } = request;
    const controller = new AbortController();
    const deadline = Promise.withResolvers<{status: 'timeout'}>();
    const timer = setTimeout(() => {
      deadline.resolve({ status: 'timeout' });
      controller.abort();
    }, timeoutMs);
    // A disconnected reader can compare again before the seller replies.
    const finish = request.provider === 'retailers' ? stock.begin(session, selection.cardId, request.url) : undefined;
    try {
      const result = await Promise.race([dispatch(request, selection, controller.signal), deadline.promise])
        .catch(() => ({ status: 'unavailable' }));
      const checkedAt = 'claim' in result && result.claim && 'checkedAt' in result.claim ? result.claim.checkedAt : undefined;
      const answer = { ...source, ...result, retrievedAt: checkedAt ?? new Date(now()).toISOString() };
      if (finish) stock.record(session, selection.cardId, [answer]);
      return answer;
    } finally {
      finish?.();
      clearTimeout(timer);
    }
  }

  async function execute(session: string, body: unknown) {
    const scope = consume(session, object(body) && body.approval);
    const selection = plan(body, true, !!key, checkClaim);
    if (!selection) return { error: 'invalid' } as const;
    if (scope !== selection.fingerprint) return { error: 'expired' } as const;
    const spends = sends(selection.requests);
    if (!remaining && spends) return { error: 'allowance_used' } as const;
    if (active) return { error: 'busy' } as const;
    if (spends) remaining--;
    active = true;
    try {
      const results = await Promise.all(selection.requests.map(request => run(request, selection, session)));
      return { cardId: selection.cardId, version: selection.version, results };
    } finally {
      active = false;
    }
  }

  function cancel(session: string, token: unknown) {
    consume(session, token);
  }

  return { preview, execute, cancel, invalidate, stockForReader: stock.forReader };
}
