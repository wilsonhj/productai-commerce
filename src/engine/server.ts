// The local MCP server over the purchase case. The five core case tools make no outside call.
// Two explicit-action tools do, only when called: store checks and policy search.
// See docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md.
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { StoreCheck } from '../contract.ts';
import { checkCase, compareCase, relationOf } from './case.ts';
import type { Eligibility, Evidence, Path, PurchaseCase } from './case.ts';
import { PolicyError, sellerHost } from './policy.ts';
import type { PolicySource } from './policy.ts';

class ToolError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const invalid = (message: string) => new ToolError('invalid_input', message);

// One definition per argument: it is published to clients as the tool's JSON Schema and it is
// what the server validates against, so the two cannot drift apart.
type Schema = {
  type?: 'object' | 'string' | 'number' | 'boolean' | 'array' | 'null'; anyOf?: Schema[];
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false;
  items?: Schema; minItems?: number; maxItems?: number; enum?: string[]; pattern?: string; minLength?: number; maxLength?: number;
  description?: string;
};
const str = (description?: string): Schema => ({ type: 'string', minLength: 1, maxLength: 500, ...(description ? { description } : {}) });
const choice = (...values: string[]): Schema => ({ type: 'string', enum: values });
const day = (description: string): Schema => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description });
const list = (items: Schema, maxItems: number): Schema => ({ type: 'array', items, maxItems });
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
/** An object with exactly these keys; a key ending in "?" is optional. */
function obj(fields: Record<string, Schema>, description?: string): Schema {
  const entries = Object.entries(fields);
  return {
    type: 'object', ...(description ? { description } : {}),
    properties: Object.fromEntries(entries.map(([key, value]) => [key.replace(/\?$/, ''), value])),
    required: entries.filter(([key]) => !key.endsWith('?')).map(([key]) => key),
    additionalProperties: false,
  };
}

/** The first place the value departs from the schema, or null when it fits. */
function mismatch(value: unknown, schema: Schema, at: string): string | null {
  if (schema.anyOf) return schema.anyOf.some(option => mismatch(value, option, at) === null) ? null : at;
  switch (schema.type) {
    case 'null': return value === null ? null : at;
    case 'boolean': return typeof value === 'boolean' ? null : at;
    case 'number': return typeof value === 'number' ? null : at;
    case 'string':
      if (typeof value !== 'string' || (schema.enum && !schema.enum.includes(value))) return at;
      if (schema.minLength != null && value.trim().length < schema.minLength) return at;
      if (schema.maxLength != null && value.length > schema.maxLength) return at;
      return schema.pattern && !new RegExp(schema.pattern).test(value) ? at : null;
    case 'array': {
      if (!Array.isArray(value) || (schema.maxItems != null && value.length > schema.maxItems)) return at;
      if (schema.minItems != null && value.length < schema.minItems) return at;
      for (const [index, entry] of value.entries()) {
        const found = mismatch(entry, schema.items ?? {}, `${at}[${index}]`);
        if (found) return found;
      }
      return null;
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return at;
      const record = value as Record<string, unknown>, properties = schema.properties ?? {};
      const extra = Object.keys(record).find(key => !Object.hasOwn(properties, key));
      if (extra) return `${at}.${extra}`;
      for (const [key, child] of Object.entries(properties)) {
        if (record[key] === undefined) { if (schema.required?.includes(key)) return `${at}.${key}`; continue; }
        const found = mismatch(record[key], child, `${at}.${key}`);
        if (found) return found;
      }
      return null;
    }
    default: return null;
  }
}

const variant = obj({
  'region?': str(), 'voltage?': str(), 'configuration?': str(),
  condition: choice('new', 'open_box', 'refurbished', 'used', 'unspecified'),
}, 'Use "unspecified" when a listing does not state its condition; never guess "new".');
const itemSchema = obj({
  name: str(), 'mpn?': str('Manufacturer part number'), 'gtin?': str(), variant,
  shelf: obj({ slug: str('Truth Graph category slug, such as "laptops"'), status: choice('matched', 'unresolved') }),
}, 'The item the shopper wants.');
const contextSchema = obj({
  currency: { type: 'string', pattern: '^[A-Z]{3}$', description: 'ISO currency code for every amount in the case' },
  purchaseOn: day('The date the shopper would buy, YYYY-MM-DD; eligibility rules are judged for this date'),
  destination: obj({ country: str(), 'region?': str(), 'postalCode?': str() }),
  withProtection: { type: 'boolean', description: 'Whether an optional protection plan counts in the ranking' },
});
const eligibilitySchema = obj({
  state: choice('eligible', 'excluded', 'pending', 'unknown'), rule: str(), evidence: str('Id of an evidence entry'),
  effectiveOn: day('The date the rule takes effect, YYYY-MM-DD'),
  'excludedDates?': list(obj({ from: day('First excluded day'), to: day('Last excluded day') }), 20),
});
const lineSchema = obj({
  kind: choice('item', 'discount', 'shipping', 'fee', 'duty', 'tax', 'plan', 'adaptation', 'credit'),
  cents: nullable({ type: 'number', description: 'Nonnegative integer cents; null when unknown, never zero for unknown' }),
  status: choice('confirmed', 'estimated', 'unknown'), evidence: str('Id of an evidence entry'),
  'observed?': obj({ cents: { type: 'number' }, currency: str(), rate: { type: 'number' }, rateEvidence: str() }),
  'redeem?': choice('same_transaction', 'later'),
  'at?': str('Credit lines only: the domain of the seller that takes the credit'),
});
const pathSchema = obj({
  id: str(), seller: str(), domain: str(),
  offered: obj({ 'mpn?': str(), 'gtin?': str(), variant, evidence: str('Id of an evidence entry') }, 'What this seller actually lists.'),
  channel: choice('direct', 'education', 'price_match', 'import'), 'matches?': str('For a price match: the id of the path being matched'),
  eligibility: eligibilitySchema,
  fulfilment: obj({
    method: choice('pickup', 'delivery'), 'place?': str(), 'window?': str(),
    stock: choice('ready', 'orderable', 'sold_out', 'unknown'), 'evidence?': str('Required unless stock is "unknown"'),
  }),
  lines: list(lineSchema, 40),
}, 'One way to buy the item. item, shipping, fee and tax lines are needed for a total; give an explicit 0 for a known zero.');
const evidenceSchema = obj({
  id: str(), source: choice('shopper', 'page', 'search', 'truth_graph', 'simplycodes', 'policy'),
  url: nullable({ type: 'string', maxLength: 2000, description: 'http or https; stored without its query string' }),
  observedAt: str('ISO date and time the fact was observed'), text: str(),
});
const evidenceList = list(evidenceSchema, 40);

/** A stored link keeps its origin and path only: no query, no fragment, no credentials. */
function storedUrl(url: string | null): string | null {
  if (url === null) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw invalid('evidence url is not a URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('evidence url must be http or https');
  return parsed.origin + parsed.pathname;
}

const caseId = str('The id case_open returned'), pathId = str('The id of a recorded path');
const tools = [
  { name: 'case_open', description: 'Open a purchase case for one item and one buying context. Returns the case id. Makes no outside call.',
    inputSchema: obj({ item: itemSchema, context: contextSchema }) },
  { name: 'case_record_offer', description: 'Record or replace one way to buy the item (a path) with its cost lines, and the evidence those lines cite. Amounts are nonnegative integer cents; an unknown amount is null, never zero.',
    inputSchema: obj({ caseId, path: pathSchema, evidence: evidenceList }) },
  { name: 'case_check_eligibility', description: 'Set the eligibility rule for one path, such as a price-match policy with its excluded dates, and say whether the path is now ranked.',
    inputSchema: obj({ caseId, pathId, eligibility: eligibilitySchema, evidence: evidenceList }) },
  { name: 'case_compare', description: 'Rank the paths the shopper can act on by confirmed cash total, and give the reason each other path is not ranked.',
    inputSchema: obj({ caseId }) },
  { name: 'case_checkout_brief', description: 'For the path the shopper chose: the total to expect, the sources behind it, and for a price match the facts and sources to show at the counter. Places no order.',
    inputSchema: obj({ caseId, pathId }) },
  { name: 'case_check_stores', description: 'Outside call, only on the shopper\'s explicit request: ask SimplyCodes for its store check on the sellers of up to six named paths, one seller at a time. Sends no checkout lookup and returns no codes. Stops at the first rate limit and names the sellers left unchecked. A store check covers the store, not this product.',
    inputSchema: obj({ caseId, pathIds: { type: 'array', items: pathId, minItems: 1, maxItems: 6 } }) },
  { name: 'case_find_policy', description: 'Outside call, only on the shopper\'s explicit request: one web search for one seller\'s own policy page on one topic. Keeps up to three pages from the seller\'s own site as dated evidence that an eligibility rule can cite. It finds pages; it does not decide whether a rule applies.',
    inputSchema: obj({ caseId, pathId, topic: choice('price_match', 'returns', 'warranty') }) },
];
const inputs = Object.fromEntries(tools.map(tool => [tool.name, tool.inputSchema]));

/** The one outside source this part uses: the SimplyCodes store check, with no checkout lookup. */
export type StoreSource = { checkStore(domain: string): Promise<StoreCheck | null> };
type StoreRecord = { check: StoreCheck | null; checkedAt: string };

export function createCaseServer(options: {
  newId?: () => string; stores?: StoreSource; now?: () => Date;
  policy?: PolicySource; policyLimit?: number;
} = {}): Server {
  // Each policy search costs a search credit, so one process sends a bounded number.
  let policySearchesLeft = options.policyLimit ?? 10;
  let policySearches = 0;
  const now = options.now ?? (() => new Date());
  // Store checks are kept beside the case, by case id then seller domain.
  const storeChecks = new Map<string, Map<string, StoreRecord>>();
  const newId = options.newId ?? (() => `case-${randomUUID()}`);
  const cases = new Map<string, PurchaseCase>();

  function need(args: unknown, tool: string): Record<string, any> {
    const at = mismatch(args, inputs[tool], 'arguments');
    if (at) throw invalid(`${tool}: ${at.replace(/^arguments\.?/, '') || 'arguments'} is missing, not allowed or of the wrong kind`);
    const evidence = (args as { evidence?: { observedAt: string }[] }).evidence ?? [];
    if (evidence.some(e => Number.isNaN(Date.parse(e.observedAt)))) throw invalid(`${tool}: evidence.observedAt is not a date`);
    return args as Record<string, any>;
  }
  function caseOf(id: string): PurchaseCase {
    const found = cases.get(id);
    if (!found) throw new ToolError('not_found', `no case "${id}"`);
    return found;
  }
  function pathOf(c: PurchaseCase, id: string): Path {
    const found = c.paths.find(p => p.id === id);
    if (!found) throw new ToolError('not_found', `no path "${id}" in case "${c.id}"`);
    return found;
  }
  /** Store the changed case only if the whole record is still valid. */
  function commit(next: PurchaseCase): void {
    const errors = checkCase(next);
    if (errors.length) throw new ToolError('invalid_case', errors.join('; '));
    cases.set(next.id, next);
  }
  function withEvidence(c: PurchaseCase, added: Evidence[]): PurchaseCase['evidence'] {
    const merged = { ...c.evidence };
    for (const e of added) merged[e.id] = { ...e, url: storedUrl(e.url) };
    return merged;
  }

  const handlers: Record<string, (args: unknown) => object | Promise<object>> = {
    case_open(args) {
      const { item, context } = need(args, 'case_open');
      const id = newId();
      commit({ id, item, context, paths: [], evidence: {} });
      return { caseId: id };
    },
    case_record_offer(args) {
      const { caseId, path, evidence } = need(args, 'case_record_offer');
      const c = caseOf(caseId);
      commit({ ...c, paths: [...c.paths.filter(p => p.id !== path.id), path], evidence: withEvidence(c, evidence) });
      return { caseId, pathId: path.id, relation: relationOf(c.item, path.offered) };
    },
    case_check_eligibility(args) {
      const { caseId, pathId, eligibility, evidence } = need(args, 'case_check_eligibility');
      const c = caseOf(caseId);
      pathOf(c, pathId);
      const next = { ...c, paths: c.paths.map(p => (p.id === pathId ? { ...p, eligibility: eligibility as Eligibility } : p)), evidence: withEvidence(c, evidence) };
      commit(next);
      const result = compareCase(next);
      const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
      return { caseId, pathId, ranked: assessed.ranked, reason: assessed.reason };
    },
    case_compare(args) {
      const { caseId } = need(args, 'case_compare');
      return compareCase(caseOf(caseId));
    },
    case_checkout_brief(args) {
      const { caseId, pathId } = need(args, 'case_checkout_brief');
      const c = caseOf(caseId);
      const p = pathOf(c, pathId);
      const result = compareCase(c);
      const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
      if (assessed.reason === 'sold_out' || assessed.reason === 'excluded' || assessed.reason === 'unsupported') {
        throw new ToolError('not_available', `path "${pathId}" cannot be bought as recorded: ${assessed.reason}`);
      }
      const cited = new Set([p.offered.evidence, p.eligibility.evidence, p.fulfilment.evidence, ...p.lines.map(l => l.evidence)]);
      const matched = p.channel === 'price_match' && p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
      const sourcesFor = (ids: (string | undefined)[]) => Object.values(c.evidence).filter(e => ids.includes(e.id))
        .map(e => ({ id: e.id, source: e.source, url: e.url, observedAt: e.observedAt }));
      // The competitor's price is unknown unless every item line is known and there is at least one.
      const itemCents = (path: Path) => {
        const items = path.lines.filter(l => l.kind === 'item');
        return items.length && items.every(l => l.cents != null) ? items.reduce((sum, l) => sum + (l.cents as number), 0) : null;
      };
      return {
        caseId, pathId, seller: p.seller, domain: p.domain, relation: assessed.relation,
        totalCents: assessed.totalCents, missing: assessed.missing, creditCents: assessed.creditCents,
        // What is left to pay after credits taken in the same transaction, and the lines that are still estimates.
        outOfPocketCents: assessed.outOfPocketCents, estimated: assessed.estimated,
        ranked: assessed.ranked, reason: assessed.reason,
        // The seller's last successful store check on this case, or 'not_checked'. A failed check is never a zero.
        storeCheck: storeChecks.get(caseId)?.get(p.domain)?.check ?? 'not_checked',
        storeCheckedAt: storeChecks.get(caseId)?.get(p.domain)?.checkedAt ?? null,
        sources: sourcesFor([...cited]),
        priceMatch: matched ? {
          competitor: matched.seller, competitorDomain: matched.domain, mpn: matched.offered.mpn ?? null, itemCents: itemCents(matched),
          stock: matched.fulfilment.stock,
          // Which store or delivery the competitor's stock observation is for.
          method: matched.fulfilment.method, place: matched.fulfilment.place ?? null,
          observedAt: matched.fulfilment.evidence ? c.evidence[matched.fulfilment.evidence]?.observedAt ?? null : null,
          // The competitor's own listing, price and stock sources, to show at the counter.
          sources: sourcesFor([matched.offered.evidence, matched.fulfilment.evidence, ...matched.lines.filter(l => l.kind === 'item').map(l => l.evidence)]),
        } : null,
      };
    },
  };

  handlers.case_check_stores = async args => {
    const { caseId, pathIds } = need(args, 'case_check_stores');
    const c = caseOf(caseId);
    const paths = (pathIds as string[]).map(id => pathOf(c, id));
    if (!options.stores) throw new ToolError('not_configured', 'this server has no SimplyCodes access; start it with a provider key');
    const kept = storeChecks.get(caseId) ?? new Map<string, StoreRecord>();
    storeChecks.set(caseId, kept);
    const asked = new Map<string, { status: 'checked' | 'no_record' | 'failed'; store: StoreCheck | null }>();
    let stopped: { reason: 'rate_limited'; retryAfterSeconds: number | null } | null = null;
    const results = [];
    for (const p of paths) {
      // One request per seller: a second path at the same seller reuses this action's answer.
      if (!stopped && !asked.has(p.domain)) {
        try {
          const store = await options.stores.checkStore(p.domain);
          asked.set(p.domain, { status: store ? 'checked' : 'no_record', store });
          kept.set(p.domain, { check: store, checkedAt: now().toISOString() });
        } catch (error) {
          if (error instanceof DealsError && error.code === 'rate_limited') {
            stopped = { reason: 'rate_limited', retryAfterSeconds: error.retryAfterSeconds ?? null };
          } else {
            asked.set(p.domain, { status: 'failed', store: null });
          }
        }
      }
      results.push({ pathId: p.id, domain: p.domain, ...(asked.get(p.domain) ?? { status: 'not_checked' as const, store: null }) });
    }
    return {
      caseId, source: 'SimplyCodes', results, stopped,
      scope: 'Savings checks cover the store. Confirm whether this product qualifies at checkout.',
    };
  };

  handlers.case_find_policy = async args => {
    const { caseId, pathId, topic } = need(args, 'case_find_policy');
    const c = caseOf(caseId);
    const p = pathOf(c, pathId);
    if (!options.policy) throw new ToolError('not_configured', 'this server has no policy search; start it with a search key');
    // Refuse a seller that is not a host name before anything is counted or sent.
    const host = sellerHost(p.domain);
    if (!host) throw invalid(`case_find_policy: path "${pathId}" has domain "${p.domain.slice(0, 80)}", which is not a seller's own host name such as "bestbuy.com"`);
    if (policySearchesLeft <= 0) throw new ToolError('allowance_used', 'this server has used its policy searches; restart it to search again');
    // A search that fails after it was sent still counts: the provider may have charged for it.
    policySearchesLeft--;
    const search = ++policySearches;
    let found;
    try {
      found = await options.policy.find(host, topic);
    } catch (error) {
      const code = error instanceof PolicyError ? error.code : 'unavailable';
      throw new ToolError(code, `the policy search for ${host} did not complete${error instanceof PolicyError && error.retryAfterSeconds ? `; retry after ${error.retryAfterSeconds} seconds` : ''}`);
    }
    const observedAt = now().toISOString();
    // Ids carry the search number, so a later search never rewrites evidence a rule already cites.
    const pages = found.map((page, index) => ({
      evidence: `policy:${host}:${topic}:${search}.${index + 1}`,
      url: storedUrl(page.url) as string, title: page.title.slice(0, 200), text: page.text.slice(0, 500), observedAt,
    }));
    if (pages.length) {
      const current = caseOf(caseId);
      commit({ ...current, evidence: withEvidence(current, pages.map(page => (
        { id: page.evidence, source: 'policy' as const, url: page.url, observedAt, text: page.text }))) });
    }
    return {
      caseId, pathId, domain: host, topic, status: pages.length ? 'found' : 'none_found', pages,
      note: 'These are the seller\'s own pages as found by search. Read the page for the rule that applies on the purchase date before relying on it.',
    };
  };

  const server = new Server({ name: 'productai-purchase-case', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const failed = (error: string, message: string) =>
      ({ content: [{ type: 'text' as const, text: `${error}: ${message}` }], structuredContent: { error, message }, isError: true });
    const handler = Object.hasOwn(handlers, request.params.name) ? handlers[request.params.name] : undefined;
    if (!handler) return failed('unknown_tool', `no tool "${request.params.name}"`);
    try {
      const data = await handler(request.params.arguments ?? {});
      return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
    } catch (error) {
      if (error instanceof ToolError) return failed(error.code, error.message);
      return failed('internal_error', 'the case could not be processed');
    }
  });
  return server;
}
