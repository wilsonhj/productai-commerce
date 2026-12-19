import { cards, products } from './cards.ts';
import type { Card } from './contract.ts';
import { catalogSearch } from './models.ts';

function nordStore(country: 'DE' | 'GB') {
  const target = products.find(p => p.id === 'nord-electro-7-hp')!.targets.find(t => t.country === country)!;
  const url = new URL(target.url);
  return { domain: url.hostname.replace(/^www\./, ''), path: url.pathname };
}

export const markets = {
  US: { currency: 'USD' },
  DE: { currency: 'EUR', ...nordStore('DE'), seller: /^(?:musikhaus )?thomann(?:\.de)?$/i },
  GB: { currency: 'GBP', ...nordStore('GB'), seller: /^andertons(?: music co\.?|\.co\.uk)?$/i },
} as const;

export type Country = keyof typeof markets;
export type Target = { card: Card; country: Country; includeExports?: boolean; exactModelOnly?: boolean };

// Apply exclusions to the entire list, ending at a new clause or explicit request.
function excludedMention(between: string, continuing: boolean, only = false) {
  const list = /^(?:(?:sellers?|stores?|retailers?|offers?|listings?|bodies|cameras?)\s*)?(?:,|\/|&|,?\s*(?:and|or|nor))(?:\s+the)?$/i.test(between);
  // A negative verb still governs prepositional phrases such as
  // “avoid any outlets with headquarters in” up to the next clause.
  const clause = between.split(/[,;!?]|\.(?:\s|$)|\b(?:but|instead|however)\b/i).at(-1)!;
  if (/\b(?:exclude|excluding|avoid|skip|without|except|no need to|do not|don['’]t|never)\b/i.test(clause)) return true;
  return /\b(?:excl(?:\.?|ud(?:e|ing))|avoid(?:ing)?|without|no|not|never|except|skip(?:ping)?|don['’]t)(?:\s+(?:check|show|include|search|query|contact|compare|use|consider|list|any|the|in|from|based|located|for|me|listings?|sellers?|stores?|retailers?|offers?|prices?|cameras?))*$/i.test(between)
    || (continuing && list && !(between.includes(',') && only));
}

export function cameraMentions(prompt: string) {
  const text = prompt.replace(/[^a-z0-9α,;.!?&/'’]+/gi, ' ');
  const mentions = products.filter(p => p.profile.kind === 'camera').flatMap(({ id, aliases }) =>
    Array.from(text.matchAll(new RegExp(aliases, 'gi')), match => ({ id, match })))
    .sort((a, b) => a.match.index - b.match.index);
  let previousEnd = 0;
  let excluding = false;
  const requested = new Map<string, boolean>();
  const excluded = new Set<string>();
  for (const { id, match } of mentions) {
    const between = text.slice(previousEnd, match.index).trim();
    previousEnd = match.index + match[0].length;
    excluding = excludedMention(between, excluding, /^\s+only\b/i.test(text.slice(previousEnd)));
    if (excluding) excluded.add(id);
    else if (!requested.has(id)) requested.set(id, /(?<!\b(?:like|prefer|not|no) )\bnew(?: body only)?$/i.test(between));
  }
  return { requested: [...requested].filter(([id]) => !excluded.has(id)).map(([id, newRequired]) => ({ id, newRequired })), excluded };
}

function marketSelection(prompt: string) {
  prompt = prompt.replace(/\bexclusively\b/gi, 'only').replace(/-only\b/gi, ' only').replace(/\b(?:u\.s(?:\.a)?|u\.k|e\.u|g\.b)\b\.?/gi, name => name.replaceAll('.', '').toUpperCase());
  const requested = new Set<Country>();
  // An explicit “only” applies to its coordinated list. Intersect separate
  // restrictions instead of treating later mentions as additional consent.
  let allowed: Set<Country> | undefined;
  let group = new Set<Country>();
  let exclusiveGroup = false;
  function finishGroup() {
    if (exclusiveGroup && group.size) {
      if (!allowed) allowed = group;
      else for (const name of allowed) if (!group.has(name)) allowed.delete(name);
    }
    group = new Set<Country>();
    exclusiveGroup = false;
  }
  const excluded = new Set<Country>();
  const regions = /\b(?:europe(?:an)?|eu|germany?|de|thomann\.de|uk|gb|british|britain|united kingdom|andertons|usa?|united states|american|guitar center)\b/gi;
  let previousEnd = 0;
  let excluding = false;
  for (const match of prompt.matchAll(regions)) {
    const between = prompt.slice(previousEnd, match.index).trim();
    previousEnd = match.index + match[0].length;
    // In “show us UK sellers”, “us” refers to the shoppers.
    if (match[0] === 'us' && /\b(?:show|find|give|tell|get|help|let|send|for)\b$/i.test(between)) continue;
    // A delivery destination does not specify a storefront.
    if (/\b(?:ship(?:ped|ping|s|ments?)?|deliver(?:y|ed|ing|s|ies)?)\s+(?:to|into|within)(?:\s+the)?$/i.test(between)) continue;
    const after = prompt.slice(previousEnd);
    if (/^\s+(?:shipping|shipment|delivery|pickup)\b/i.test(after)) continue;
    const only = /^\s+(?:(?:sellers?|stores?|retailers?)\s+)?only\b/i.test(prompt.slice(previousEnd));
    excluding = excludedMention(between, excluding, only);
    if (excluding || !/^(?:(?:sellers?|stores?|retailers?|offers?)\s*)?(?:,|\/|&|,?\s*(?:and|or|vs\.?))(?:\s+the)?$/i.test(between)) finishGroup();
    if (!excluding && (only || /\bonly(?:\s+(?:use|buy|order|shop|include|search|check|consider|show|from|in|the|sellers?|stores?|retailers?))*$/i.test(between))) exclusiveGroup = true;
    const set = excluding ? excluded : group;
    if (/^europe/i.test(match[0])) set.add('DE').add('GB');
    else if (/^(?:eu|german|de|thomann)/i.test(match[0])) set.add('DE');
    else if (/^(?:uk|gb|brit|united kingdom|andertons)/i.test(match[0])) set.add('GB');
    else set.add('US');
    if (!excluding) for (const name of group) requested.add(name);
  }
  finishGroup();
  if (!requested.size) requested.add('US');
  return { requested: allowed ?? requested, excluded, exclusive: Boolean(allowed) };
}

// Never splice free text into the query. Only the selected card, its catalog
// peers and reviewed Nord storefronts can become product searches.
export function comparisonTargets(card: Card, prompt: string): Target[] {
  const profile = catalogSearch(card.productName);
  const { requested, excluded, exclusive } = marketSelection(prompt);
  const home: Target = { card, country: 'US' };
  // Other cards have no approved non-US storefront. Never silently substitute
  // a US policy query (which can contain a ZIP) for a foreign-only request.
  if (profile?.kind !== 'keyboard' && (!requested.has('US') || excluded.has('US'))) return [];
  if (profile?.kind === 'camera') {
    const { requested, excluded } = cameraMentions(prompt);
    if (excluded.has(profile.model)) return [];
    if (excluded.size) home.exactModelOnly = true;
    const others = requested.filter(({ id }) => id !== profile.model);
    return [home, ...others.map(({ id }) => ({ card: cards.find(item => item.id === id)!, country: 'US' as const }))];
  }
  if (profile?.kind !== 'keyboard') return [home];
  const targets: Target[] = [];
  for (const country of ['US', 'DE', 'GB'] as const) {
    if (!requested.has(country) || excluded.has(country)) continue;
    // The Nord USD export page ships from Germany. An explicit US-only
    // request or exclusion of its origin also rules out that storefront.
    const includeExports = country === 'US' && !excluded.has('DE')
      && (!exclusive || requested.has('DE')) && !/\b(?:domestic(?: sellers?| stores?| retailers?)? only|only domestic|no imports?)\b/i.test(prompt);
    targets.push({ card, country, includeExports });
  }
  return targets;
}

export function regionalProduct(url: URL, country: Exclude<Country, 'US'>, seller?: string) {
  const market = markets[country];
  return url.hostname.replace(/^www\./, '') === market.domain && !url.search && !url.hash
    && url.pathname.replace(/\/$/, '') === market.path.replace(/\/$/, '')
    && (seller === undefined || market.seller.test(seller));
}

// A whole field with an explicit local currency only. German storefronts
// put the euro sign after the amount and use a comma for decimal cents.
export function regionalPrice(value: unknown, country: Exclude<Country, 'US'>): number | null {
  if (typeof value !== 'string') return null;
  const field = value.trim().replace(/^(?:preis|price)\s*:\s*/i, '');
  const match = country === 'DE'
    ? /^(€\s*)?(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})(?:,(\d{2}))?(\s*€)?$/.exec(field)
    : /^(£)\s*(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{2}))?$/.exec(field);
  if (!match || Boolean(match[1]) === Boolean(match[4])) return null;
  const amount = Number(match[2].replace(/[,.]/g, '')) * 100 + Number(match[3] ?? 0);
  return amount > 0 && amount <= 100_000_000 ? amount : null;
}
