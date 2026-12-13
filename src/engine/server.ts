// The local MCP server over the purchase case. Part one: the five case tools. It makes no
// upstream call; store checks, truth tools and policy search arrive in later parts.
// See docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md.
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { checkCase, compareCase, relationOf } from './case.ts';
import type { Eligibility, Evidence, Path, PurchaseCase } from './case.ts';

class ToolError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const invalid = (message: string) => new ToolError('invalid_input', message);

type Shape = Record<string, (value: unknown) => boolean>;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.length <= 500;
const optionalText = (v: unknown) => v === undefined || text(v);
const oneOf = (...values: string[]) => (v: unknown) => typeof v === 'string' && values.includes(v);
const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const listOf = (shape: Shape, max: number) => (v: unknown) => Array.isArray(v) && v.length <= max && v.every(entry => fits(entry, shape));
const optional = (check: (v: unknown) => boolean) => (v: unknown) => v === undefined || check(v);
const object = (shape: Shape) => (v: unknown) => fits(v, shape);

/** True when the value is a plain object with only the shape's keys, each passing its check. */
function fits(value: unknown, shape: Shape): boolean {
  return isObject(value) && Object.keys(value).every(key => Object.hasOwn(shape, key))
    && Object.entries(shape).every(([key, check]) => check(value[key]));
}

const variant: Shape = {
  region: optionalText, voltage: optionalText, configuration: optionalText,
  condition: oneOf('new', 'open_box', 'refurbished', 'used', 'unspecified'),
};
const itemShape: Shape = {
  name: text, mpn: optionalText, gtin: optionalText, variant: object(variant),
  shelf: object({ slug: text, status: oneOf('matched', 'unresolved') }),
};
const contextShape: Shape = {
  currency: v => typeof v === 'string' && /^[A-Z]{3}$/.test(v), purchaseOn: date,
  destination: object({ country: text, region: optionalText, postalCode: optionalText }),
  withProtection: v => typeof v === 'boolean',
};
const eligibilityShape: Shape = {
  state: oneOf('eligible', 'excluded', 'pending', 'unknown'), rule: text, evidence: text, effectiveOn: date,
  excludedDates: optional(listOf({ from: date, to: date }, 20)),
};
const lineShape: Shape = {
  kind: oneOf('item', 'discount', 'shipping', 'fee', 'duty', 'tax', 'plan', 'adaptation', 'credit'),
  cents: v => v === null || typeof v === 'number',
  status: oneOf('confirmed', 'estimated', 'unknown'), evidence: text,
  observed: optional(object({ cents: v => typeof v === 'number', currency: text, rate: v => typeof v === 'number', rateEvidence: text })),
};
const pathShape: Shape = {
  id: text, seller: text, domain: text,
  offered: object({ mpn: optionalText, gtin: optionalText, variant: object(variant), evidence: text }),
  channel: oneOf('direct', 'education', 'price_match', 'import'), matches: optionalText,
  eligibility: object(eligibilityShape),
  fulfilment: object({
    method: oneOf('pickup', 'delivery'), place: optionalText, window: optionalText,
    stock: oneOf('ready', 'orderable', 'sold_out', 'unknown'), evidence: optionalText,
  }),
  lines: listOf(lineShape, 40),
};
const evidenceShape: Shape = {
  id: text, source: oneOf('shopper', 'page', 'search', 'truth_graph', 'simplycodes', 'policy'),
  url: v => v === null || (typeof v === 'string' && v.length <= 2000),
  observedAt: v => typeof v === 'string' && !Number.isNaN(Date.parse(v)), text,
};

/** A stored link keeps its origin and path only: no query, no fragment, no credentials. */
function storedUrl(url: string | null): string | null {
  if (url === null) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw invalid('evidence url is not a URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('evidence url must be http or https');
  return parsed.origin + parsed.pathname;
}

const schema = (properties: Record<string, object>) =>
  ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });
const anyObject = { type: 'object' }, anyString = { type: 'string' };
const evidenceList = { type: 'array', items: anyObject, maxItems: 40 };
const tools = [
  { name: 'case_open', description: 'Open a purchase case for one item and one buying context. Returns the case id. Makes no outside call.',
    inputSchema: schema({ item: anyObject, context: anyObject }) },
  { name: 'case_record_offer', description: 'Record or replace one way to buy the item (a path) with its cost lines, and the evidence those lines cite. Amounts are nonnegative integer cents; an unknown amount is null, never zero.',
    inputSchema: schema({ caseId: anyString, path: anyObject, evidence: evidenceList }) },
  { name: 'case_check_eligibility', description: 'Set the eligibility rule for one path, such as a price-match policy with its excluded dates, and say whether the path is now ranked.',
    inputSchema: schema({ caseId: anyString, pathId: anyString, eligibility: anyObject, evidence: evidenceList }) },
  { name: 'case_compare', description: 'Rank the paths the shopper can act on by confirmed cash total, and give the reason each other path is not ranked.',
    inputSchema: schema({ caseId: anyString }) },
  { name: 'case_checkout_brief', description: 'For the path the shopper chose: the total to expect, the sources behind it, and for a price match the facts to show at the counter. Places no order.',
    inputSchema: schema({ caseId: anyString, pathId: anyString }) },
];

export function createCaseServer(options: { newId?: () => string } = {}): Server {
  const newId = options.newId ?? (() => `case-${randomUUID()}`);
  const cases = new Map<string, PurchaseCase>();

  function need(args: unknown, shape: Shape, what: string): Record<string, any> {
    if (!fits(args, shape)) throw invalid(`${what}: arguments are missing, misspelled or of the wrong kind`);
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

  const handlers: Record<string, (args: unknown) => object> = {
    case_open(args) {
      const { item, context } = need(args, { item: object(itemShape), context: object(contextShape) }, 'case_open');
      const id = newId();
      commit({ id, item, context, paths: [], evidence: {} });
      return { caseId: id };
    },
    case_record_offer(args) {
      const { caseId, path, evidence } = need(args,
        { caseId: text, path: object(pathShape), evidence: listOf(evidenceShape, 40) }, 'case_record_offer');
      const c = caseOf(caseId);
      commit({ ...c, paths: [...c.paths.filter(p => p.id !== path.id), path], evidence: withEvidence(c, evidence) });
      return { caseId, pathId: path.id, relation: relationOf(c.item, path.offered) };
    },
    case_check_eligibility(args) {
      const { caseId, pathId, eligibility, evidence } = need(args,
        { caseId: text, pathId: text, eligibility: object(eligibilityShape), evidence: listOf(evidenceShape, 40) }, 'case_check_eligibility');
      const c = caseOf(caseId);
      pathOf(c, pathId);
      const next = { ...c, paths: c.paths.map(p => (p.id === pathId ? { ...p, eligibility: eligibility as Eligibility } : p)), evidence: withEvidence(c, evidence) };
      commit(next);
      const result = compareCase(next);
      const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
      return { caseId, pathId, ranked: assessed.ranked, reason: assessed.reason };
    },
    case_compare(args) {
      const { caseId } = need(args, { caseId: text }, 'case_compare');
      return compareCase(caseOf(caseId));
    },
    case_checkout_brief(args) {
      const { caseId, pathId } = need(args, { caseId: text, pathId: text }, 'case_checkout_brief');
      const c = caseOf(caseId);
      const p = pathOf(c, pathId);
      const result = compareCase(c);
      const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
      if (assessed.reason === 'sold_out' || assessed.reason === 'excluded' || assessed.reason === 'unsupported') {
        throw new ToolError('not_available', `path "${pathId}" cannot be bought as recorded: ${assessed.reason}`);
      }
      const cited = new Set([p.offered.evidence, p.eligibility.evidence, p.fulfilment.evidence, ...p.lines.map(l => l.evidence)]);
      const matched = p.channel === 'price_match' && p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
      const itemCents = (path: Path) => path.lines.filter(l => l.kind === 'item').reduce<number | null>((sum, l) => (sum == null || l.cents == null ? null : sum + l.cents), 0);
      return {
        caseId, pathId, seller: p.seller, domain: p.domain, relation: assessed.relation,
        totalCents: assessed.totalCents, missing: assessed.missing, creditCents: assessed.creditCents,
        ranked: assessed.ranked, reason: assessed.reason,
        // No store check has run: this part of the server makes no provider call.
        storeCheck: 'not_checked',
        sources: Object.values(c.evidence).filter(e => cited.has(e.id)).map(e => ({ id: e.id, source: e.source, url: e.url, observedAt: e.observedAt })),
        priceMatch: matched ? {
          competitor: matched.seller, competitorDomain: matched.domain, mpn: matched.offered.mpn ?? null, itemCents: itemCents(matched),
          stock: matched.fulfilment.stock,
          observedAt: matched.fulfilment.evidence ? c.evidence[matched.fulfilment.evidence]?.observedAt ?? null : null,
        } : null,
      };
    },
  };

  const server = new Server({ name: 'productai-purchase-case', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const failed = (error: string, message: string) =>
      ({ content: [{ type: 'text' as const, text: `${error}: ${message}` }], structuredContent: { error, message }, isError: true });
    const handler = Object.hasOwn(handlers, request.params.name) ? handlers[request.params.name] : undefined;
    if (!handler) return failed('unknown_tool', `no tool "${request.params.name}"`);
    try {
      const data = handler(request.params.arguments ?? {});
      return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
    } catch (error) {
      if (error instanceof ToolError) return failed(error.code, error.message);
      return failed('internal_error', 'the case could not be processed');
    }
  });
  return server;
}
