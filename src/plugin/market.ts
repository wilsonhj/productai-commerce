import { isDeepStrictEqual } from 'node:util';
import { plan as discoveryPlan, displayLead } from '../discovery.ts';
import { readSellers } from '../discovery-sellers.ts';
import { countrySuffix, createPerplexityOfferSource, type OfferLead } from '../engine/offers.ts';
import { sellerDomain, sellerHost } from '../engine/policy.ts';
import { referenceRates } from '../reference-rates.ts';
import { parseInput, PluginError, publicOperation, publicSource, type PreviewInput } from './contract.ts';
import { displayable, displayablePath } from './display.ts';
import type { AuthorizedIO, Clock, Evidence, Market, OperationSpec, Plan, SourceResult } from './ports.ts';

const daily = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
type Status = SourceResult['status'];
type Listing = Awaited<ReturnType<typeof readSellers>>['listings'][number];

function selection(raw: PreviewInput) {
  const { item, sources } = parseInput('preview', raw);
  const selected = discoveryPlan('perplexity', { ...item, checkSellers: !!sources.sellers }, {});
  if (!selected) throw new PluginError('invalid_input');
  const { request, sellers } = selected;
  const operations: OperationSpec[] = [];
  function add(key: string, provider: OperationSpec['provider'], action: OperationSpec['action'], url: string | null) {
    const op = publicOperation({
      key, provider, action, url, method: provider === 'perplexity' ? 'POST' : 'GET',
      fields: provider === 'perplexity' ? request.fields : {},
      cap: url ? 1 : 0, available: !!url, remaining: null,
      reason: url ? null : 'No approved seller page for this product, condition and market.',
    });
    if (op.fields.search_domain_filter) Object.freeze(op.fields.search_domain_filter);
    Object.freeze(op.fields);
    operations.push(Object.freeze({ key, ...op }));
  }
  if (sources.search) add('search', 'perplexity', 'search', request.url);
  if (sellers) {
    if (!sellers.pages.length) add('seller:unsupported', 'seller', 'seller', null);
    sellers.pages.forEach((page, index) => add('seller:' + (index + 1), 'seller', 'seller', page.url));
  }
  if (sources.rates) add('rates', 'ecb', 'rates', daily);
  return { ...selected, operations };
}
type Selection = ReturnType<typeof selection>;

// Stored JSON can reorder object keys. Compare the approved request structurally
// and rederive destinations from the catalog before allowing even the first call.
function approved(plan: Plan, expected: Selection) {
  if (!isDeepStrictEqual(plan.item, expected.item)) throw new PluginError('conflict');
  const seen = new Set<string>();
  return plan.operations.filter(op => ['seller', 'perplexity', 'ecb'].includes(op.provider)).map(op => {
    const match = expected.operations.find(candidate => candidate.key === op.key);
    if (!match || seen.has(op.key) || match.provider !== op.provider || match.action !== op.action
      || match.method !== op.method || match.url !== op.url || !isDeepStrictEqual(match.fields, op.fields)
      || op.cap !== Number(op.available) || op.cap > match.cap) throw new PluginError('conflict');
    seen.add(op.key);
    return { ...match, available: op.available, cap: op.cap, remaining: op.remaining, reason: op.reason };
  });
}

function failure(status: number): Status {
  if (status === 403 || status === 401) return 'refused';
  if (status === 402) return 'limit_reached';
  if (status === 429) return 'rate_limited';
  if (status === 408 || status === 504) return 'timeout';
  return 'unavailable';
}

// The shared readers collapse transport errors. Retain a bounded status per
// page before handing the response to the parser, never the provider payload.
function transport(operations: OperationSpec[], io: AuthorizedIO) {
  const pending = new Map(operations.filter(op => op.available && op.remaining !== 0).map(op => [op.url, op]));
  const failures = new Map<string, Status>();
  const signals = new Map<string, AbortSignal>();
  const send: typeof fetch = async (target, init) => {
    const op = typeof target === 'string' && pending.get(target);
    if (!op || op.method !== init?.method || !init.signal) throw new PluginError('conflict');
    pending.delete(op.url);
    signals.set(op.key, init.signal);
    try {
      if (op.method === 'POST' ? typeof init.body !== 'string' || !isDeepStrictEqual(JSON.parse(init.body), op.fields)
        : init.body != null) throw new PluginError('conflict');
      const headers = op.method === 'GET'
        ? { Accept: op.provider === 'ecb' ? 'application/xml, text/xml' : 'text/html' } : init.headers;
      const response = await io.fetch(target, { method: op.method, signal: init.signal,
        body: init.body, headers, redirect: 'error', credentials: 'omit' });
      const redirected = response.redirected || response.url && response.url !== op.url;
      if (redirected || response.status !== 200) {
        failures.set(op.key, redirected ? 'unavailable' : failure(response.status));
        void response.body?.cancel().catch(() => {});
        throw new PluginError('unavailable');
      }
      return response;
    } catch (error) {
      if (!failures.has(op.key)) {
        const status = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout'
          : error instanceof PluginError && error.code === 'rate_limited' ? 'limit_reached' : 'unavailable';
        failures.set(op.key, status);
      }
      throw error;
    }
  };
  return { send, error(key: string) {
    return failures.get(key) ?? (signals.get(key)?.aborted ? 'timeout' : undefined);
  } };
}

function searchLeads({ item }: Selection, leads: OfferLead[], observedAt: string): Evidence[] {
  return leads.flatMap(raw => {
    const lead = displayLead(item, raw);
    const merchant = sellerDomain(lead.domain);
    if (!merchant || !sellerHost(merchant) || item.market === 'JP' && !merchant.endsWith('.jp')) return [];
    const country = countrySuffix(merchant);
    if (country && country !== item.market) return [];
    if (!country && item.market !== 'US') lead.review.push('Verify the storefront market.');
    const url = new URL(lead.url);
    // A search URL never becomes a fetch target. Keep only the public page.
    const destination = url.origin + url.pathname;
    if (!displayablePath(url.pathname)) return [];
    // Keep the listing's link but never pass on a title that addresses the assistant.
    const title = displayable(lead.title) ? lead.title : undefined;
    if (!title) lead.review.push('The listing title was withheld. Check the listing.');
    if (destination.length > 2048 || /[?#]|https?:\/\//i.test(lead.title)) return [];
    // Query and fragment selectors can identify another offer on the same page.
    if (url.search || url.hash) lead.review.push('Recheck the offer on the linked page.');
    const fractionalYen = item.currency === 'JPY' && (lead.priceCents ?? 0) % 100 !== 0;
    const priceCents = lead.review.length || fractionalYen ? null : lead.priceCents;
    return [{
      kind: 'lead', source: 'Perplexity Search', observedAt, merchant, destination,
      ...(title && { title }), market: item.market, match: 'unresolved', condition: lead.condition,
      stock: 'unknown', priceCents, currency: item.currency, basis: priceCents === null ? 'unknown' : 'listed',
      limitations: ['Search results cannot establish identity, stock or eligibility.', ...lead.review],
      nextCheck: 'Verify the exact configuration, condition, price and stock with the seller.',
    }];
  });
}

function observation({ item }: Selection, row: Listing): Evidence | undefined {
  if (!('stock' in row) || row.reason || row.currency !== item.currency) return;
  const merchant = sellerDomain(row.merchant);
  if (!merchant) return;
  const limitations = ['Check shipping, tax and warranty with the seller.'];
  if (!row.condition) limitations.push('The seller did not establish condition.');
  const identifiers = 'identifiers' in row ? row.identifiers : undefined;
  const conflict = identifiers && 'conflict' in identifiers;
  const priceCents = conflict ? null : row.priceCents;
  if (conflict) limitations.push('The seller listed conflicting part numbers. Confirm the exact model and price.');
  else if (priceCents === null) limitations.push('No current in-stock price.');
  const domestic = item.market === 'JP';
  if (domestic) limitations.push('Japan domestic model with Japanese-only menus. Confirm regional compatibility.');
  return {
    kind: 'seller', source: row.merchant, merchant, sku: row.sku, destination: row.url, title: row.productName,
    market: item.market, observedAt: row.checkedAt, ...('expiresAt' in row && { expiresAt: row.expiresAt }),
    ...(item.variant && { variant: item.variant }),
    // The Japan reader validates these exact identifiers in the domestic storefront table.
    ...(domestic && { region: 'JP', mpn: 'ILCE-7M5', gtin: '4548736173774' }),
    ...(!conflict && identifiers),
    condition: row.condition ?? 'unspecified', match: row.condition && !conflict ? 'match' : 'unresolved',
    stock: row.stock, priceCents, currency: row.currency,
    basis: priceCents === null ? 'unknown' : 'listed', limitations,
    nextCheck: 'Confirm the exact unit, condition and delivered price with the seller.',
  };
}

export function createMarket(now: Clock): Market {
  const stamp = () => new Date(now()).toISOString();
  return {
    plan: input => selection(input).operations,
    async read(plan, io) {
      const selected = selection(plan.input);
      const operations = approved(plan, selected);
      const { send, error } = transport(operations, io);
      const pages = selected.sellers?.pages.filter(page =>
        operations.some(op => op.available && op.remaining !== 0 && op.url === page.url)) ?? [];
      const sellers = pages.length
        ? readSellers(selected.item, { pages, feed: undefined }, { fetch: send, includeIdentifiers: true }, now)
        : undefined;
      return Promise.all(operations.map(async op => {
        const { key } = op;
        function result(status: Status, evidence: Evidence[] = [], reason?: string): SourceResult {
          const skipped = status === 'disabled' || status === 'unsupported' || op.remaining === 0;
          const observedAt = evidence[0]?.observedAt ?? (skipped ? null : stamp());
          return publicSource({ key, observedAt, status, evidence, limitations: reason ? [reason] : [] });
        }
        if (!op.available) return result(op.url ? 'disabled' : 'unsupported', [], op.reason ?? undefined);
        if (op.remaining === 0) return result('limit_reached');
        try {
          if (op.provider === 'perplexity') {
            const credential = io.credential('perplexity');
            if (!credential?.trim()) return result('disabled', [], 'Connect Perplexity to search.');
            const source = createPerplexityOfferSource(credential, { fetch: send });
            const leads = searchLeads(selected, await source.find(selected.query), stamp());
            return result(leads.length ? 'ok' : 'no_match', leads);
          }
          if (op.provider === 'ecb') {
            const table = await referenceRates(now, send)();
            if (typeof table === 'string') return result(error(key) ?? 'invalid_response');
            return result('ok', [{
              kind: 'rate', source: 'European Central Bank', destination: daily, observedAt: stamp(), rateTable: table,
              match: 'unresolved', condition: 'unspecified', stock: 'unknown', currency: null, priceCents: null,
              basis: 'unknown', limitations: ['Reference rates exclude payment provider fees.'],
              nextCheck: 'Confirm the conversion rate and fees with the payment provider.',
            }]);
          }
          const row = (await sellers)?.listings.find(listing => listing.url === op.url);
          const evidence = row && observation(selected, row);
          if (evidence) return result('ok', [evidence]);
          return result(error(key) ?? (row?.reason === 'ambiguous' ? 'no_match' : 'unavailable'));
        } catch {
          return result(error(key) ?? 'invalid_response');
        }
      }));
    },
  };
}
