import { cards } from './cards.ts';
import type { Card } from './contract.ts';
import { cameraMentions, catalogSearch } from './models.ts';

export const markets = {
  US: { currency: 'USD' },
  DE: { currency: 'EUR', domain: 'thomann.de', path: '/de/clavia_nord_electro_7_hp.htm', seller: /^(?:musikhaus )?thomann(?:\.de)?$/i },
  GB: { currency: 'GBP', domain: 'andertons.co.uk', path: '/nord-electro-7-hp-stage-piano/', seller: /^andertons(?: music co\.?|\.co\.uk)?$/i },
} as const;

export type Country = keyof typeof markets;
export type Target = { card: Card; country: Country };

// Never splice free text into the query. Only the selected card, its catalog
// peers and reviewed Nord storefronts can become product searches.
export function comparisonTargets(card: Card, prompt: string): Target[] {
  const profile = catalogSearch(card.productName);
  const home: Target = { card, country: 'US' };
  if (profile?.kind === 'camera') {
    const others = cameraMentions(prompt).filter(({ id }) => id !== profile.model);
    return [home, ...others.map(({ id }) => ({ card: cards.find(item => item.id === id)!, country: 'US' as const }))];
  }
  if (profile?.kind !== 'keyboard') return [home];
  prompt = prompt.replace(/\b(?:u\.s(?:\.a)?|u\.k|e\.u|g\.b)\b\.?/gi, name => name.replaceAll('.', '').toUpperCase());
  const requested = new Set<Country>();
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
    if (/\b(?:ship(?:ped|ping|s)?|deliver(?:y|ed|ing|s|ies)?)\s+to(?:\s+the)?$/i.test(between)) continue;
    // "No US sellers or UK sellers" continues the exclusion. "UK, US only"
    // starts a new market request after the comma.
    const list = /^(?:(?:sellers?|stores?|retailers?|offers?)\s*)?(?:,|\/|&|,?\s*(?:and|or|nor))(?:\s+the)?$/i.test(between);
    const only = /^\s+(?:(?:sellers?|stores?|retailers?)\s+)?only\b/i.test(prompt.slice(previousEnd));
    excluding = /\b(?:excl(?:\.?|ud(?:e|ing))|avoid(?:ing)?|without|no|not|except|skip(?:ping)?)(?:\s+the)?$/i.test(between)
      || (excluding && list && !(between.includes(',') && only));
    const set = excluding ? excluded : requested;
    if (/^europe/i.test(match[0])) set.add('DE').add('GB');
    else if (/^(?:eu|german|de|thomann)/i.test(match[0])) set.add('DE');
    else if (/^(?:uk|gb|brit|united kingdom|andertons)/i.test(match[0])) set.add('GB');
    else set.add('US');
  }
  if (!requested.size) requested.add('US');
  const targets: Target[] = [];
  for (const country of ['US', 'DE', 'GB'] as const) {
    if (requested.has(country) && !excluded.has(country)) targets.push({ card, country });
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
