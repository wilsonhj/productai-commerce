import { sellerPlan, readSellers, type SellerSettings } from './discovery-sellers.ts';
import { createApprovals, fingerprint } from './approvals.ts';
import { offerMarkets, offerRequest, OfferError, type OfferSource, type OfferLead } from './engine/offers.ts';
import { personalDetail } from './engine/privacy.ts';
import { anotherModel } from './item-labels.ts';
import { units, withoutProductNumbers } from './product-numbers.ts';

const conditions = ['any', 'new', 'open-box', 'refurbished', 'used'] as const;

export type DiscoveryItem = {
  name: string;
  partNumber?: string;
  variant?: string;
  condition: typeof conditions[number];
  market: string;
  currency: string;
};

function terms(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value === value.trim()
    && /[\p{L}\d]/u.test(value) && /^[\p{L}\p{M}\d .+_()'’&/,-]+$/u.test(value)
    && !/\b[a-z\d-]+\.[a-z]{2,}\b|\/\/|\b(?:zip|postcode|postal|phone|email|address|contact)\b/i.test(value);
}

/** Currency comes from the chosen market. Never accept a URL, prompt, ZIP or checkout details. */
export function parseDiscoveryItem(body: Record<string, unknown>): DiscoveryItem | undefined {
  if (Object.keys(body).some(key => !['name', 'partNumber', 'variant', 'market', 'condition'].includes(key))) return;
  const { name, partNumber, variant, condition } = body;
  const market = offerMarkets.find(entry => entry.market === body.market);
  if (!market || !terms(name, 90) || (variant !== undefined && !terms(variant, 60))
      || (partNumber !== undefined && (!terms(partNumber, 40) || !/^[a-z\d][a-z\d./_-]*$/i.test(partNumber)))
      || !conditions.some(choice => choice === condition)) return;
  const text = [name, partNumber, variant].filter(Boolean).join(' ').normalize('NFKC');
  // Restrict post town prefixes and skip the Apple /A regional suffix. A
  // loose UK postcode pattern would reject laptop codes such as MJ2W4LL/A.
  const ukPostcode = /\b(?:gir *0aa|[a-pr-uwyz][a-hk-y]?\d[a-z\d]? *\d[abd-hjlnp-uw-z]{2})\b(?!\/a\b)/i;
  // A split ZIP can span fields. Keep measurements such as 24-105 mm and 16/512 GB.
  const splitZip = /\b(?:\d[ ./_-]*){4}\d\b(?!\s*(?:mm|gb|tb)\b)/i;
  // Only the five-digit checks skip proven product numbers, such as LEGO 10294 or 15000 BTU.
  const masked = withoutProductNumbers({ name, partNumber, variant });
  const digits = [masked.name, masked.partNumber, masked.variant].filter(Boolean).join(' ');
  // An underscore is a word character to the boundary checks, so read it as a space too.
  const spellings = [digits, digits.replace(/_/g, ' ')];
  // A state and a postcode from its own range, so "Commodore VIC 1541" is not one.
  const australian = /\b(?:NSW [12]|VIC [38]|QLD [49]|SA 5|WA 6|TAS 7|NT 0|ACT [02])\d{3}\b/;
  // Two capitals after four digits are a Dutch postcode, but not in product wording such as "4060 OC".
  const dutch = /(?<![\p{L}\d-])[1-9]\d{3} ?(?!GB|MB|XT|OC|TI|XL|FM|(?:EU|UK|US) (?:plug|version))[A-Z]{2}(?![\p{L}\d])/u;
  const worded = /\b(?:SP \d{4}DN|Brio \d{4} HD|EOS \d{4} DC|Caffeo \d{4} SE)\b/g;
  // "14,000 BTU" is a figure with its unit, not a comma-written code.
  const coded = new RegExp(String.raw`\b(?:\d{5,6}|\d{2},(?!\d(?:00|50)[ -]?${units})\d{3})\b`, 'u');
  if (personalDetail(text, undefined) || ukPostcode.test(text) || (market.market === 'AU' && australian.test(text))
      || (market.market === 'NL' && dutch.test(text.replace(worded, ' model ')))
      || spellings.some(value => splitZip.test(value) || coded.test(value))
      || /\b\d{3}-\d{4}\b|\b[a-z]\d[a-z] ?\d[a-z]\d\b/i.test(text)) return;
  return { name, ...(partNumber && { partNumber }), ...(variant && { variant }),
    condition: condition as DiscoveryItem['condition'], ...market };
}

export function plan(provider: 'perplexity' | 'serper', body: Record<string, unknown>, settings: SellerSettings) {
  const { checkSellers = false, ...fields } = body;
  if (typeof checkSellers !== 'boolean') return;
  const item = parseDiscoveryItem(fields);
  if (!item) return;
  const { name, partNumber, variant, market: country, condition, currency } = item;
  const text = [name, partNumber, variant, condition === 'any' ? '' : condition].filter(Boolean).join(' ');
  if (text.length > 200) return;
  const query = { text, partNumber, country, currency };
  const request = { provider, method: 'POST', ...offerRequest(provider, query) };
  const sellers = checkSellers ? sellerPlan(item, settings) : undefined;
  return { item, query, request, sellers, scope: fingerprint({ item, request, sellers }) };
}

// A title can repeat the requested terms without establishing identity.
// Keep partial matches as links only and never derive a ranking or total.
export function displayLead(item: DiscoveryItem, lead: OfferLead) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
    .replace(/(?:α|\ba)7\s*v\b/g, 'a7 v').replace(/(\d)\s+(gb|tb)\b/g, '$1$2');
  const words = (value: string): string[] => normalize(value).match(/[\p{L}\d]+/gu) ?? [];
  const title = words(lead.title);
  const mentions = (value: string) => words(value).every(word => title.includes(word));
  const review: string[] = [];
  // A MacBook Pro can still carry a base chip, a Pro chip or a Max chip.
  // The word Pro in the product line cannot identify the processor.
  const chips = (value: string) => [...normalize(value).matchAll(/\bm\d+\b(?:[ -]+(?:pro|max|ultra)\b)?/g)]
    .map(match => match[0].replace(/[ -]/g, ''));
  const requested = chips(item.name + ' ' + (item.variant ?? ''));
  const listed = chips(lead.title);
  const conflict = requested.length && (listed.length !== 1 || !requested.every(chip => chip === listed[0]));
  if (!mentions(item.name) || (item.partNumber && !lead.namesPartNumber) || conflict
    || anotherModel(lead.title, item.name + ' ' + (item.variant ?? ''), item.partNumber)) review.push('Check model');
  if (item.variant && !mentions(item.variant)) review.push('Check configuration');
  if (item.condition !== 'any' && lead.condition !== item.condition.replace('-', '_')) review.push('Check condition');
  if (lead.saleWarning) review.push(lead.saleWarning === 'import' ? 'Possible import' : 'Possible rental');
  if (!lead.domain || /\b(?:for|replacement|compatible|accessory|bundle|review|vs)\b/i.test(lead.title)) review.push('Check listing');
  return { ...lead, review, priceCents: review.length ? null : lead.priceCents };
}

export function createDiscovery(provider: 'perplexity' | 'serper', source: OfferSource, now = Date.now, settings: SellerSettings = {}) {
  const approvals = createApprovals(now);
  let remaining = 10;
  let active = false;
  let resumeAt = 0;

  function preview(session: string, body: Record<string, unknown>) {
    approvals.invalidate(session);
    const selection = plan(provider, body, settings);
    if (!session || !selection) return { error: 'invalid' } as const;
    if (!remaining) return { error: 'allowance_used' } as const;
    const approval = approvals.issue(session, selection.scope);
    if (!approval) return { error: 'busy' } as const;
    return { ...approval, request: selection.request, sellers: selection.sellers, item: selection.item, remaining };
  }

  async function search(session: string, body: Record<string, unknown>) {
    const { approval, ...input } = body;
    const scope = approvals.consume(session, approval);
    const selection = plan(provider, input, settings);
    if (!selection || typeof approval !== 'string') return { error: 'invalid' } as const;
    if (selection.scope !== scope) return { error: 'expired' } as const;
    if (!remaining) return { error: 'allowance_used' } as const;
    if (active) return { error: 'busy' } as const;
    if (resumeAt > now()) return { error: 'rate_limited' } as const;
    active = true;
    remaining--;
    try {
      const [search, sellers] = await Promise.all([
        Promise.resolve().then(() => source.find(selection.query)).then(leads => ({ leads, failure: undefined }),
          error => ({ leads: [], failure: error instanceof OfferError ? error : new OfferError('unavailable') })),
        selection.sellers ? readSellers(selection.item, selection.sellers, settings, now) : undefined,
      ]);
      const { failure, leads } = search;
      if (failure?.code === 'rate_limited') resumeAt = now() + (failure.retryAfterSeconds ?? 30) * 1000;
      if (failure && !sellers?.listings.length && !sellers?.inventory) return { error: failure.code };
      return { item: selection.item, provider, retrievedAt: new Date(now()).toISOString(),
        leads: leads.filter(lead => selection.item.market !== 'JP' || lead.domain?.endsWith('.jp'))
          .map(lead => displayLead(selection.item, lead)), remaining, sellers, searchError: failure?.code };
    } finally {
      active = false;
    }
  }

  return { provider, preview, search, cancel: approvals.consume };
}
