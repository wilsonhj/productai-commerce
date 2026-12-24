// Remote v1 only. Tools, REST and the client share these strict wire schemas.
import { z } from 'zod';
import { parseDiscoveryItem } from '../discovery.ts';
import { memoryPair, modelYear, withoutProductNumbers } from '../product-numbers.ts';
import { offerMarkets, offerRequest } from '../engine/offers.ts';
import { sellerDomain, sellerHost } from '../engine/policy.ts';
import type { Actor, OperationSpec, SourceResult } from './ports.ts';

export const errorStatus = {
  invalid_input: 400, unauthorized: 401, forbidden: 403, not_found: 404,
  pending: 409, conflict: 409, expired: 410, rate_limited: 429,
  invalid_output: 502, unavailable: 503,
} as const;
export type ErrorCode = keyof typeof errorStatus;

export class PluginError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
    this.status = errorStatus[code];
  }
}

const id = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
const ref = z.strictObject({ runId: id, optionId: id });
const timestamp = z.iso.datetime({ offset: true });
const market = z.enum(offerMarkets.map(m => m.market));
const currency = z.enum([...new Set(offerMarkets.map(m => m.currency))]);
const domain = z.string().max(253).refine(s => sellerHost(s) === s && sellerDomain(s) === s);
const text = z.string().min(1).max(4000).regex(/\S/);
const notes = z.array(text).max(100);
const url = z.string().max(2048).regex(/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i).refine(value => {
  const parsed = URL.parse(value);
  return !!parsed && !!sellerHost(parsed.hostname) && !/[\s\\\u0000-\u001f\u007f]/u.test(value)
    && !/(?:^|\.)(?:internal|localhost|local|home|onion|invalid|arpa)$/i.test(parsed.hostname);
});

const term = (length: number) => z.string().max(length).normalize('NFKC').max(length).min(1);
const item = z.strictObject({
  name: term(90), variant: term(60).optional(), partNumber: term(40).optional(),
  condition: z.enum(['any', 'new', 'open-box', 'refurbished', 'used']), market,
});
type Item = z.infer<typeof item>;

function productTerms(value: string) {
  const words = value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[-_]/g, ' ')
    // Western Digital's drive names contain a pronoun. Keep the brand mandatory.
    .replace(/\b(WD|Western Digital) My (?=(?:Passport|Book|Cloud)\b)/gi, '$1 ')
    // These brands contain a pronoun, a question word or an abbreviating dot.
    .replace(/\b(?:My (?=Little Pony\b|Arcade\b)|Tickle Me (?=Elmo\b)|Guess Who\b)/gi, 'brand ')
    .replace(/\b(?:Dr\.(?= ?(?:Martens|Dre|Scholl['’]?s)\b)|Mr\.(?= ?(?:Coffee|Heater|Clean)\b))/gi, 'brand ')
    // The dot in model names such as MK.2 is not a domain.
    .replace(/\bMK\.(?=\d\b)/gi, 'MK ');
  const personal = /\b(?:me|my|you|we|please|find|buy|recommend|chat|assistant|user|ignore|instructions?|quote[ds]?|invoice|checkout|price|payment|pay|visa|mastercard|amex|cvv|cvc|iban|credit|debit|usd|eur|jpy|gbp)\b/i;
  const conversation = /\b(?:i (?:want|need|have|would|can)|how|where|why|what|when|which|who|can i|could|should|does|do i|show me|send to|ship to)\b/i;
  const predicate = /\b(?:has|have|supports?|includes?|contains?|offers?|features?|comes with|are|was|will|is(?! (?:i{2,3} )?(?:stm|usm)\b))\b/i;
  const link = /\b(?:h\s*t\s*t\s*p\s*s?|w\s*w\s*w|d\s*o\s*t(?=\s+[a-z]))\b/i;
  return !personal.test(words) && !conversation.test(words) && !predicate.test(words)
    && !link.test(words) && !/\.(?!\d)|(?<!\d)\./.test(words);
}

// Some model names share the shape of one postal check. Each exemption applies to
// that check alone, so every other check still reads the original text.
const graphics = /\b(?:GeForce|[GR]TX|RX)[ -]?\d{2}[5-9]0[ -]?(?:Ti|XT)\b/gi;
// Refuse a neighboring number across any punctuation, or the short code that would complete a postcode.
const alone = String.raw`(?![^a-z\d]*\d+(?![a-z\d]))(?![ -]?[a-z]{2,3}\b)`;
const laptop = new RegExp(String.raw`\b(?:XPS 1[3-7] 9[3-7]\d{2}|Inspiron 1[3-7] [357][3-7]\d{2})\b` + alone, 'gi');
const tool = new RegExp(String.raw`(?<!(?:^|[^a-z\d])\d+[^a-z\d]+)(?<![\d-])(?:2[3-9]|3[0-7])\d{2}-2\d\b` + alone, 'gi');
const drive = /\b\d{1,4} (?:GB|TB)(?= (?:[a-z]+[ -]){0,3}(?:hard|flash|thumb|usb|portable|external|internal|state)[ -]drive\b)/gi;

// Common wording after a model name. Each is read past by the one kind of check it would trip.
const region = /(?<=[^\d\s]|\d\d)\s+(?:EU|UK|US) (?:[Pp]lug|[Vv]ersion)\b/g;
const overclocked = /\b(?:[GR]TX|RX) ?\d{4} OC\b/g;
const stabilized = /\b\d{1,3}-\d{1,3}(?:mm)? (?:IS|STM)\b/g;

function postalDetail(value: string, numbered: string) {
  const prepare = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/ß/gi, 'ss')
    .replace(/\bm[a-z\d]{4}[a-z]{2}\/a\b/gi, ' model ');
  const original = prepare(value);
  // Align separators before checking fragments, including letters split across fields.
  // Preserve the Apple regional suffix and measurement exceptions used by discovery.
  const align = (text: string) => text
    // Keep spaced memory units only within an explicit chip, memory and storage sequence.
    .replace(/\b(M[1-9](?: (?:Pro|Max|Ultra))? \d{1,3}) GB(?= \d+ ?(?:GB|TB)\b)/gi, '$1GB')
    .replace(/\b(?:8|16|24|32|36|48|64|96|128|256|512)gb\b/gi, ' memory ')
    .replace(/[^a-z0-9]+/gi, ' ');
  const words = align(original);
  // A lens aperture such as "f/2.8 DG" or "f/4.5-5.6 GM" spells a postcode once its separators are gone.
  const unlensed = original.replace(/\bf\/(?:\d\.\d(?:-\d(?:\.\d)?)?|\d-\d\.\d)(?=$|[ ),])(?![^a-z\d]*\d[a-z]{2}\b)/gi, ' aperture ');
  // Milwaukee's M12 and M18 tools use numbers such as 2804-20. Only the digit check reads the
  // text without proven product numbers.
  const counted = prepare(numbered).replace(memoryPair, ' memory ').replace(modelYear, ' year ');
  const models = /\bM1[28]\b/i.test(original) ? counted.replace(tool, ' model ') : counted;
  const digits = /\b(?:\d ?){4,6}\d\b(?! (?:mm|gb|tb)\b)/i;
  const uk = /\b(?:g ?i ?r ?0 ?a ?a|[a-pr-uwyz] ?[a-hk-y]? ?\d ?[a-z\d]? ?\d ?[abd-hjlnp-uw-z] ?[abd-hjlnp-uw-z])\b/i;
  const canada = /\b[a-z] ?\d ?[a-z] ?\d ?[a-z] ?\d\b/i;
  const box = /\b(?:p ?o|post office) ?box\b/i;
  const street = /\b\d{1,6} (?:[a-z0-9]+ ){1,4}(?:way|place|pl|circle|cir|terrace|ter|parkway|pkwy|trail|trl|street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd)\b/i;
  const german = /\b[a-z]+ ?(?:strasse|str|weg|platz|gasse|allee) ?\d{1,5}[a-z]?\b/i;
  const australia = /\b(?:n ?s ?w|v ?i ?c|q ?l ?d|a ?c ?t|s ?a|w ?a|n ?t|t ?a ?s) ?(?:\d ?){3}\d\b/i;
  const netherlands = /\b[1-9] ?\d ?\d ?\d ?(?!(?:mm|gb|tb)\b)[a-z] ?[a-z]\b/i;
  const lettered = unlensed.replace(region, ' region ');
  return digits.test(align(models.replace(laptop, ' laptop '))) || street.test(align(original.replace(drive, ' memory ')))
    || netherlands.test(align(lettered.replace(graphics, ' graphics ').replace(overclocked, ' graphics ')
      .replace(stabilized, ' lens ')))
    || uk.test(align(lettered)) || [canada, box, german, australia].some(pattern => pattern.test(words));
}

function validatedProduct(fields: Item) {
  const product = parseDiscoveryItem(fields);
  if (!product) return;
  const { name, partNumber, variant, market, condition } = product;
  if (partNumber && variant && !parseDiscoveryItem({ name, variant, market, condition })) return;
  const terms = [name, partNumber, variant].filter((s): s is string => !!s);
  if (!productTerms(terms.join(' ')) || !productTerms([name, variant, partNumber].filter(Boolean).join(' '))) return;
  const masked = withoutProductNumbers({ name, partNumber, variant });
  const numbered = [masked.name, masked.partNumber, masked.variant].filter((s): s is string => !!s);
  // Three fields at most. Every pair is adjacent in both directions in these
  // rotations, including a name and variant separated by an unrelated part.
  for (let i = 0; i < terms.length; i++) {
    const [order, digits] = [terms, numbered].map(list => [...list.slice(i), ...list.slice(0, i)]);
    if (postalDetail(order.join(' '), digits.join(' '))
      || postalDetail(order.reverse().join(' '), digits.reverse().join(' '))) return;
  }
  return product;
}

export function discoveryItem(fields: Item) {
  const result = item.safeParse(fields);
  const product = result.success && validatedProduct(result.data);
  if (!product) throw new PluginError('invalid_input');
  return product;
}

const category = z.string().max(64).regex(/^[a-z]+(?:-[a-z]+)*$/).refine(productTerms);
const truth = z.union([
  z.strictObject({ kind: z.literal('guidance'), category }),
  z.strictObject({ kind: z.literal('claim'), category: category.optional(),
    attribute: z.literal('memory'), value: z.enum(['8GB', '16GB', '24GB', '32GB', '36GB', '48GB', '64GB', '96GB', '128GB']) }),
  z.strictObject({ kind: z.literal('claim'), category: category.optional(),
    attribute: z.literal('storage'), value: z.enum(['256GB', '512GB', '1TB', '2TB', '4TB', '8TB']) }),
  z.strictObject({ kind: z.literal('claim'), category: category.optional(),
    attribute: z.literal('menuLanguage'), value: z.enum(['English', 'Japanese', 'German']) }),
  z.strictObject({ kind: z.literal('follow_up'), ref }),
]);
const sources = z.strictObject({
  search: z.boolean().optional(), sellers: z.boolean().optional(), rates: z.boolean().optional(),
  truth: truth.optional(), merchant: z.strictObject({ domain, verify: z.boolean() }).optional(),
}).refine(value => Object.values(value).some(Boolean));
const criteria = z.array(z.enum(['price', 'portability', 'performance', 'warranty', 'availability',
  'compatibility', 'durability', 'repairability'])).min(1).max(8).refine(values => new Set(values).size === values.length);

const previewInput = z.strictObject({ item, criteria: criteria.optional(), sources }).refine(input => {
  const product = validatedProduct(input.item);
  if (!product) return false;
  const { name, partNumber, variant, condition, market: country, currency } = product;
  const text = [name, partNumber, variant, condition === 'any' ? '' : condition].filter(Boolean).join(' ');
  if (text.length > 200) return false;
  if (!input.sources.search) return true;
  const { fields } = offerRequest('perplexity', { text, partNumber, country, currency });
  return 'query' in fields && typeof fields.query === 'string' && fields.query.length <= 200;
});

// Money is in integer hundredths of the home currency. Percentages are basis points.
const money = z.int().nonnegative().max(999_999_999_999);
const bps = z.int().min(0).max(10000);
const estimateInput = z.strictObject({
  rate: z.union([
    z.strictObject({ source: z.literal('manual'), asOf: z.iso.date(), value: z.number().positive() }),
    z.strictObject({ source: z.literal('ecb'), ref }),
  ]).optional(),
  localShipping: money.optional(), localTax: money.optional(), localOther: money.optional(),
  importShipping: money.optional(), importTax: money.optional(), importOther: money.optional(),
  duty: money.optional(), fxBps: bps.optional(), vatBps: bps.optional(), euCirculation: z.boolean().optional(),
});
const compareInput = z.strictObject({
  selections: z.array(ref).min(2).max(3), estimate: estimateInput.optional(),
}).refine(({ selections, estimate }) => (!estimate || selections.length === 2)
  && new Set(selections.map(r => r.runId + ':' + r.optionId)).size === selections.length);

export const inputSchemas = {
  preview: previewInput,
  research: z.strictObject({ previewId: id }),
  compare: compareInput,
  brief: z.strictObject({ comparisonId: id }),
};
export type Operation = keyof typeof inputSchemas;
export const scopes = {
  preview: 'commerce:preview', research: 'commerce:read', compare: 'commerce:compare', brief: 'commerce:read',
} as const satisfies Record<Operation, string>;
export type Inputs = { [K in Operation]: z.infer<typeof inputSchemas[K]> };
export type PreviewInput = Inputs['preview'];
export type ResearchInput = Inputs['research'];
export type CompareInput = Inputs['compare'];
export type BriefInput = Inputs['brief'];
export type Ref = z.infer<typeof ref>;
export type EstimateInput = z.infer<typeof estimateInput>;

export function parseInput<K extends Operation>(op: K, raw: unknown): Inputs[K] {
  if (!Object.hasOwn(inputSchemas, op)) throw new PluginError('invalid_input');
  const result = inputSchemas[op].safeParse(raw);
  if (!result.success) throw new PluginError('invalid_input');
  return result.data as Inputs[K];
}

export function atomicClaim(raw: PreviewInput): string {
  const { item, sources: { truth } } = parseInput('preview', raw);
  if (truth?.kind !== 'claim') throw new PluginError('invalid_input');
  const name = [item.name, item.partNumber, item.variant].filter(Boolean).join(' ');
  return truth.attribute === 'menuLanguage' ? name + ' supports menus in ' + truth.value + '.'
    : name + ' has ' + truth.value + ' of ' + truth.attribute + '.';
}

const base = { version: z.literal(1), summary: text };
const provider = z.enum(['perplexity', 'seller', 'axioms', 'simplycodes', 'ecb']);
const action = z.enum(['search', 'seller', 'guidance', 'claim', 'follow_up', 'merchant', 'verification', 'rates']);
// Explicit projection. No arbitrary provider dictionaries, headers or pending check IDs.
const outbound = z.strictObject({
  query: z.string().max(200).optional(), country: market.optional(),
  search_domain_filter: z.array(text).optional(), max_results: z.int().positive().optional(),
  max_tokens_per_page: z.int().positive().optional(), category: category.optional(), claim: text.optional(),
  ref: ref.optional(), merchant: domain.optional(), limit: z.literal(3).optional(),
});
const operation = z.strictObject({
  provider, action, method: z.enum(['GET', 'POST']), url: url.nullable(), fields: outbound,
  cap: z.union([z.literal(0), z.literal(1)]), available: z.boolean(), reason: text.nullable(),
  remaining: z.int().nonnegative().nullable(),
}).refine(op => op.available ? op.cap === 1 && op.url !== null : op.cap === 0 && op.reason !== null);
export function publicOperation(op: OperationSpec): PublicOperation {
  const { provider, action, method, url, fields, cap, available, reason, remaining } = op;
  const result = operation.safeParse({ provider, action, method, url, fields, cap, available, reason, remaining });
  if (!result.success) throw new PluginError('invalid_output');
  return result.data;
}
type PublicOperation = z.infer<typeof operation>;

const setup = z.strictObject({
  provider: z.enum(['axioms', 'simplycodes']), initialize: z.literal(1), initialized: z.literal(1),
  stream: z.literal(1), discovery: z.int().min(0).max(10), cleanup: z.literal(1),
});
const product = item.extend({ currency }).refine(p => offerMarkets.some(m => m.market === p.market && m.currency === p.currency));
const preview = z.strictObject({
  ...base, previewId: id, expiresAt: timestamp, reviewUrl: url, item: product,
  criteria: criteria.optional(), operations: z.array(operation).min(1), setup: z.array(setup).max(2),
}).refine(p => p.reviewUrl === URL.parse(p.reviewUrl)?.origin + '/review/' + p.previewId);

const relation = z.enum(['match', 'alternative', 'unresolved']);
const grade = z.strictObject({
  state: z.enum(['verified', 'failed_check', 'not_checkable', 'checked_not_settled', 'not_covered']),
  text, condition: text.nullable(), qualifier: text.nullable(), reason: text.nullable(),
  plainTruth: text.nullable(), whatWouldChange: text.nullable(), reuseUntil: timestamp,
});
const storeOffer = z.strictObject({
  attribution: z.literal('SimplyCodes'), scope: text, commission: text, merchant: domain,
  testedAt: timestamp.nullable(), testStatus: z.enum(['green', 'yellow', 'red', 'untested']).optional(),
  evidenceAt: timestamp.nullable(), startsOn: text.nullable().optional(), endsOn: text.nullable().optional(),
  percentOff: z.number().nullable().optional(), minimumSpendCents: money.nullable().optional(),
  amountOffCents: money.nullable().optional(), linkKind: z.enum(['store_page', 'reveal_code']).nullable().optional(),
  verdict: z.enum(['VERIFIED_OK', 'CONFIDENT_NO', 'UNTESTED']).optional(),
  workingCount: z.int().nonnegative().nullable().optional(), stale: z.boolean().optional(),
});
const evidence = z.strictObject({
  kind: z.enum(['lead', 'seller', 'guidance', 'claim', 'store', 'rate']),
  source: text, destination: url.nullable(), observedAt: timestamp, expiresAt: timestamp.optional(),
  optionId: id.optional(), title: text.optional(), market: market.optional(), merchant: domain.optional(),
  mpn: text.optional(), gtin: text.optional(), sku: text.optional(), unitId: text.optional(),
  variant: text.optional(), region: text.optional(), match: relation,
  condition: z.enum(['new', 'open_box', 'refurbished', 'used', 'unspecified']),
  stock: z.enum(['in_stock', 'out_of_stock', 'orderable', 'unknown']),
  priceCents: money.nullable(), currency: currency.nullable(), basis: z.enum(['listed', 'unknown']),
  limitations: notes, nextCheck: text,
  rateTable: z.strictObject({ asOf: z.iso.date(), rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()) }).optional(),
  grade: grade.optional(), retryAfterMs: z.int().nonnegative().optional(),
  tier: z.enum(['forged', 'probable']).optional(),
  verification: z.enum(['forged_verified', 'baseline_unverified']).nullable().optional(),
  store: storeOffer.optional(),
}).refine(e => {
  if (e.kind !== 'seller' && e.stock !== 'unknown') return false;
  if (e.kind !== 'seller' && e.kind !== 'lead' && e.priceCents !== null) return false;
  if (e.kind === 'store' ? !e.store : !!e.store) return false;
  if (e.rateTable && e.kind !== 'rate' || e.grade && e.kind !== 'claim') return false;
  return e.priceCents === null ? e.basis === 'unknown' : e.basis === 'listed'
    && e.currency !== null && (e.currency !== 'JPY' || e.priceCents % 100 === 0);
});

const source = z.strictObject({
  key: text, status: z.enum(['ok', 'pending', 'disabled', 'refused', 'rate_limited', 'timeout',
    'unsupported', 'no_match', 'unavailable', 'limit_reached', 'invalid_response']),
  observedAt: timestamp.nullable(), evidence: z.array(evidence), limitations: notes,
});
export type PublicSource = z.infer<typeof source>;
export type Evidence = z.infer<typeof evidence>;

export function publicSource({ key, status, observedAt, evidence, limitations }: SourceResult): PublicSource {
  const parsed = source.safeParse({ key, status, observedAt, evidence, limitations });
  if (!parsed.success) throw new PluginError('invalid_output');
  return parsed.data;
}

const research = z.strictObject({
  ...base, previewId: id, runId: id.optional(), item: product.optional(),
  state: z.enum(['awaiting_approval', 'running', 'partial', 'complete', 'cancelled', 'expired', 'unavailable']),
  sources: z.array(source),
}).refine(r => ['awaiting_approval', 'cancelled', 'expired'].includes(r.state) ? !r.runId
  : r.state === 'unavailable' || !!r.runId);

const sharedCharges = ['localShipping', 'localTax', 'localOther', 'importShipping', 'importTax', 'importOther'] as const;
const estimate = z.strictObject({
  state: z.enum(['pending', 'estimated']), currency, charges: estimateInput,
  rate: z.strictObject({ source: z.enum(['manual', 'ecb']), asOf: z.iso.date(), value: z.number().positive() }).nullable(),
  local: money.nullable(), imported: money.nullable(), fee: money.nullable(),
  difference: z.int().nullable(), missing: notes, invalid: notes,
}).refine(e => {
  const amounts = [e.local, e.imported, e.fee, e.difference, e.charges.duty, ...sharedCharges.map(k => e.charges[k])];
  if (e.currency === 'JPY' && amounts.some(n => n != null && n % 100)) return false;
  return e.state === 'pending' ? e.difference === null : e.local !== null && e.imported !== null
    && !e.missing.length && !e.invalid.length && e.difference === e.imported - e.local;
});
// Mirrors the applicable charges in the local landed-cost worksheet. Absent
// charges remain unknown. The first selected seller determines the home currency.
const customsUnion = new Set(['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT']);
const comparison = z.strictObject({
  ...base, comparisonId: id, baseline: ref, relation, decision: z.enum(['review', 'incomplete', 'unavailable']),
  reasons: notes.min(1), exclusions: z.array(z.strictObject({ ref, reason: text })),
  sources: z.array(z.strictObject({ ref, item: product, evidence })),
  estimate: estimate.optional(), topUnknown: text.nullable(), nextCheck: text,
}).refine(({ estimate, sources, baseline }) => {
  if (!estimate || estimate.state === 'pending') return true;
  const sellers = sources.filter(s => s.evidence.kind === 'seller');
  if (sellers.length !== 2 || sellers.some(s => s.evidence.priceCents === null
      || s.item.currency !== s.evidence.currency || (s.evidence.market && s.evidence.market !== s.item.market))) return false;
  const isHome = ({ ref }: typeof sellers[number]) => ref.runId === baseline.runId && ref.optionId === baseline.optionId;
  const home = sellers.find(isHome)?.item;
  const foreign = sellers.find(s => !isHome(s))?.item;
  if (!home || !foreign || home.currency !== estimate.currency) return false;
  const { charges, rate, fee } = estimate;
  if (sharedCharges.some(key => charges[key] === undefined)) return false;
  if (home.market !== foreign.market) {
    const cleared = charges.euCirculation && customsUnion.has(home.market) && customsUnion.has(foreign.market);
    if (charges.vatBps === undefined || (!cleared && charges.duty === undefined)) return false;
  } else if (charges.duty || charges.vatBps) return false;
  if (home.currency === foreign.currency) return !charges.fxBps;
  if (charges.fxBps === undefined || fee === null || !rate || charges.rate?.source !== rate.source) return false;
  return charges.rate.source === 'ecb' || (charges.rate.asOf === rate.asOf && charges.rate.value === rate.value);
});
export const outputSchemas = { preview, research, compare: comparison, brief: comparison };
export type Outputs = { [K in Operation]: z.infer<typeof outputSchemas[K]> };
export type Preview = Outputs['preview'];
export type Research = Outputs['research'];
export type Comparison = Outputs['compare'];
export type Brief = Outputs['brief'];
export type Estimate = z.infer<typeof estimate>;
export type PluginApi = { [K in Operation]: (actor: Actor, input: Inputs[K]) => Promise<Outputs[K]> };
export type CommerceClient = { [K in Operation]: (input: Inputs[K]) => Promise<Outputs[K]> };

export function parseOutput<K extends Operation>(op: K, raw: unknown): Outputs[K] {
  if (!Object.hasOwn(outputSchemas, op)) throw new PluginError('invalid_output');
  const result = outputSchemas[op].safeParse(raw);
  if (!result.success) throw new PluginError('invalid_output');
  return result.data as Outputs[K];
}
