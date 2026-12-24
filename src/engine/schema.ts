// The shape of a purchase case's parts, as JSON Schema, with the validator that enforces it.
// One definition per argument: it is published to clients as the tool's JSON Schema and it is
// what the server validates against, so the two cannot drift apart.
import { isTimestamp } from '../deals/result.ts';
export type Schema = {
  type?: 'object' | 'string' | 'number' | 'boolean' | 'array' | 'null'; anyOf?: Schema[];
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false;
  items?: Schema; minItems?: number; maxItems?: number; enum?: string[]; pattern?: string; minLength?: number; maxLength?: number;
  description?: string; format?: 'date' | 'date-time' | 'provider-time';
};
export const str = (description?: string): Schema => ({ type: 'string', minLength: 1, maxLength: 500, ...(description ? { description } : {}) });
export const choice = (...values: string[]): Schema => ({ type: 'string', enum: values });
const instant = (description?: string): Schema => ({ ...str(description), format: 'date-time' });
// A date a provider gave, in any form the deals adapter accepts: a bare day or a date and time with an offset.
const providerTime = (description?: string): Schema => ({ ...str(description), format: 'provider-time' });
export const day = (description: string): Schema => ({ type: 'string', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description });
export const list = (items: Schema, maxItems: number): Schema => ({ type: 'array', items, maxItems });
export const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
/** An object with exactly these keys; a key ending in "?" is optional. */
export function obj(fields: Record<string, Schema>, description?: string): Schema {
  const entries = Object.entries(fields);
  return {
    type: 'object', ...(description ? { description } : {}),
    properties: Object.fromEntries(entries.map(([key, value]) => [key.replace(/\?$/, ''), value])),
    required: entries.filter(([key]) => !key.endsWith('?')).map(([key]) => key),
    additionalProperties: false,
  };
}

/** The first place the value departs from the schema, or null when it fits. */
export function mismatch(value: unknown, schema: Schema, at: string): string | null {
  if (schema.anyOf) return schema.anyOf.some(option => mismatch(value, option, at) === null) ? null : at;
  switch (schema.type) {
    case 'null': return value === null ? null : at;
    case 'boolean': return typeof value === 'boolean' ? null : at;
    case 'number': return typeof value === 'number' ? null : at;
    case 'string':
      if (typeof value !== 'string' || (schema.enum && !schema.enum.includes(value))) return at;
      if (schema.minLength != null && value.trim().length < schema.minLength) return at;
      if (schema.maxLength != null && value.length > schema.maxLength) return at;
      if (schema.format) {
        const date = value.slice(0, 10);
        const day = new Date(date + 'T00:00:00Z');
        if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return at;
        if (schema.format === 'provider-time' && !isTimestamp(value)) return at;
        if (schema.format === 'date-time' && (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value)
          || !Number.isFinite(Date.parse(value)))) return at;
      }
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

export const variant = obj({
  'region?': str(), 'voltage?': str(), 'configuration?': str(),
  condition: choice('new', 'open_box', 'refurbished', 'used', 'unspecified'),
}, 'Use "unspecified" when a listing does not state its condition; never guess "new".');
export const itemSchema = obj({
  name: str(), 'mpn?': str('Manufacturer part number'), 'gtin?': str(), variant,
  shelf: obj({ slug: str('Truth Graph category slug, such as "laptops"'), status: choice('matched', 'unresolved') }),
}, 'The item the shopper wants.');
// Real time zones run from UTC-12:00 to UTC+14:00; Date.parse accepts any offset up to 23:59.
export const stockTime: Schema = {
  ...instant('Stock decision time on purchaseOn with time zone, from -12:00 to +14:00. Defaults to the end of that UTC day.'),
  pattern: '(?:[Zz]|[+-](?:0\\d|1[01]):[0-5]\\d|[+-]12:00|\\+1[23]:[0-5]\\d|\\+14:00)$',
};
export const contextSchema = obj({
  currency: { type: 'string', pattern: '^[A-Z]{3}$', description: 'ISO currency code for every amount in the case' },
  purchaseOn: day('The date the shopper would buy, YYYY-MM-DD; eligibility rules are judged for this date'),
  'asOf?': stockTime,
  // Searches are localized by this code and prices are kept only in its currency, so a name such as "Canada" is refused.
  destination: obj({
    country: { type: 'string', pattern: '^[A-Z]{2}$', description: 'ISO 3166-1 alpha-2 country code in capitals, such as US, CA or GB' },
    'region?': str(), 'postalCode?': str(),
  }),
  withProtection: { type: 'boolean', description: 'Whether an optional protection plan counts in the ranking' },
});
export const eligibilitySchema = obj({
  // "unknown" needs no rule, evidence or date. Every other state needs all three; the case check enforces that.
  state: choice('eligible', 'excluded', 'pending', 'unknown'), 'rule?': str('Required unless state is "unknown"'),
  'evidence?': str('Id of an evidence entry. Required unless state is "unknown"'),
  'effectiveOn?': day('The date the rule takes effect, YYYY-MM-DD. Required unless state is "unknown"'),
  'excludedDates?': list(obj({ from: day('First excluded day'), to: day('Last excluded day') }), 20),
});
export const lineSchema = obj({
  kind: choice('item', 'discount', 'shipping', 'fee', 'duty', 'tax', 'plan', 'adaptation', 'credit'),
  cents: nullable({ type: 'number', description: 'Nonnegative integer hundredths of the case currency, for every currency including JPY (¥149,800 is 14980000); null when unknown, never zero for unknown' }),
  status: choice('confirmed', 'estimated', 'unknown'), evidence: str('Id of an evidence entry'),
  'observed?': obj({ cents: { type: 'number', description: 'Integer hundredths of the observed currency' }, currency: str(), rate: { type: 'number' }, rateEvidence: str() }),
  'redeem?': choice('same_transaction', 'later'),
  'at?': str('Credit lines only: the domain of the seller that takes the credit'),
});
const offered = obj({ 'mpn?': str(), 'gtin?': str(), variant, evidence: str('Id of an evidence entry') }, 'What this seller actually lists.');
const location = { method: choice('pickup', 'delivery'), 'place?': str() };
export const pathSchema = obj({
  id: str(), seller: str(),
  domain: str('The seller\'s own host name, such as "bestbuy.com": no scheme, path, port or trailing dot, and an international name in its xn-- form'),
  offered,
  channel: choice('direct', 'education', 'price_match', 'import'), 'matches?': str('For a price match: the id of the path being matched'),
  eligibility: eligibilitySchema,
  fulfilment: obj({
    ...location, 'window?': str(),
    stock: choice('ready', 'orderable', 'sold_out', 'unknown'), 'evidence?': str('Required unless stock is "unknown"'),
  }),
  lines: list(lineSchema, 40),
}, 'One way to buy the item. item, shipping, fee and tax lines are needed for a total; give an explicit 0 for a known zero.');
/** The longest link a case file holds, once encoded. */
export const maxLink = 2000;
export const evidenceSchema = obj({
  id: str(), source: choice('shopper', 'page', 'search', 'truth_graph', 'simplycodes', 'policy'),
  url: nullable({ type: 'string', maxLength: maxLink, description: 'http or https; stored without its query string' }),
  observedAt: instant('ISO date and time the fact was observed'), text: str(),
});
export const evidenceList = list(evidenceSchema, 40);

const storeRecordSchema = obj({
  check: nullable(obj({
    verdict: choice('VERIFIED_OK', 'CONFIDENT_NO', 'UNTESTED'), workingCount: nullable({ type: 'number' }),
    lastTestedAt: nullable(providerTime()), stale: { type: 'boolean' },
  })),
  checkedAt: instant('ISO date and time of the check'),
});
const lookupRecordSchema = obj({
  state: choice('offers', 'empty', 'scoped_negative', 'untested', 'withheld', 'unresolved'),
  offers: { type: 'number' }, channels: list({ type: 'string', maxLength: 40 }, 10),
  checkedAt: instant('ISO date and time of the check'), evidence: str('Id of the evidence entry the check wrote'),
  'freshness?': choice('measured', 'stale', 'unmeasured'), 'evidenceAt?': nullable(providerTime('Date, or date and time, of the provider\'s evidence')),
  'regional?': { type: 'boolean' },
});
/** The most ways to buy one case file holds. */
export const maxPaths = 40;
const priorStock = obj({
  domain: str(), offered,
  fulfilment: obj({ ...location, stock: choice('sold_out', 'orderable'), evidence: str() }),
});
const caseSchema = obj({
  'priorStock?': { type: 'array', items: priorStock },
  id: str(), 'example?': { type: 'boolean', description: 'true for illustrative example data, never for a shopper\'s own case' },
  item: itemSchema, context: contextSchema, paths: list(pathSchema, maxPaths),
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const badStore = (entry: unknown) => {
  if (mismatch(entry, storeRecordSchema, 'store') !== null) return true;
  const count = (entry as { check: { workingCount: number | null } | null }).check?.workingCount;
  return count != null && (!Number.isSafeInteger(count) || count < 0);
};
const badLookup = (entry: unknown) => {
  if (mismatch(entry, lookupRecordSchema, 'lookup') !== null) return true;
  const { offers } = entry as { offers: number };
  return !Number.isSafeInteger(offers) || offers < 0;
};

/** Why a parsed JSON value is not a purchase case, or null. The evidence map is checked entry by entry. */
export function caseMismatch(value: unknown): string | null {
  if (!isRecord(value)) return 'case must be an object';
  const { evidence, platform, ...rest } = value;
  if (platform !== undefined) {
    if (!isRecord(platform) || Object.keys(platform).some(key => key !== 'stores' && key !== 'lookups')) return 'case.platform may hold only stores and lookups';
    const { stores, lookups } = platform;
    if (stores !== undefined && (!isRecord(stores) || Object.values(stores).some(badStore))) {
      return 'case.platform.stores must map each seller domain to a dated store check';
    }
    if (lookups !== undefined && (!isRecord(lookups) || Object.values(lookups).some(badLookup))) {
      return 'case.platform.lookups must map each seller host to a dated code check';
    }
  }
  if (!isRecord(evidence)) return 'case.evidence must be an object';
  for (const [id, entry] of Object.entries(evidence)) {
    const problem = mismatch(entry, evidenceSchema, `case.evidence.${id}`);
    if (problem) return problem;
    if ((entry as { id: string }).id !== id) return `case.evidence.${id} must carry the same id`;
  }
  return mismatch(rest, caseSchema, 'case');
}
