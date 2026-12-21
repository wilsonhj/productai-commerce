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

type Mention<T> = { before: string; after: string; values: T[] };
const listJoin = /^(?:(?:sellers?|shops?|stores?|retailers?|offers?|listings?|bod(?:y|ies)|cameras?)\s*)?(?:,|\/|&|,?\s*(?:and|or|nor|vs\.?))(?:\s+the)?$/i;
const negative = /\b(?:excl\.?|exclud(?:e|ing)|avoid(?:ing)?|ignor(?:e|ing)|skip(?:ping)?|without|except|no(?! more than)|not(?!\s+(?:sure|certain|know)\b)|don['’]t(?!\s+know\b)|never|omit|leave out|rule out)\b/i;
function currentClause(text: string) {
  return text.split(/[,;!?]|\.(?:\s|$)|\b(?:but|instead|however)\b/i).at(-1)!;
}
function negativeAfter(text: string) {
  const predicate = text.trimStart().replace(/^(?:sellers?|shops?|stores?|retailers?|offers?|listings?|bod(?:y|ies)|cameras?)\s+/i, '');
  return /^(?:(?:must|should|will|can|to)\s+be\s+|(?:is|are)\s+)?(?:excluded|ignored|omitted|skipped|off[-\s]+limits|out[-\s]+of[-\s]+scope)\b/i.test(predicate)
    || /^(?:(?:must|should|will|can)\s+not\s+be|(?:is|are)\s+not)\s+(?:allowed|included|considered)\b/i.test(predicate);
}
const onlyAfter = /^\s+(?:(?:sellers?|shops?|stores?|retailers?|offers?|cameras?)\s+)?(?:only|exclusively)\b/i;
const onlyBefore = /\b(?:only|exclusively)(?:\s+(?:want|need|use|buy|order|shop|include|search|check|consider|show|compare|look|for|from|in|the|new|prices?|pricing|availability|stock|and|deals?|offers?|sellers?|shops?|stores?|retailers?))*$/i;

// Treat a coordinated list as one request. Exclusions remove earlier choices,
// and independent exclusive lists must agree before any request can be made.
function selection<T>(mentions: Mention<T>[]) {
  const requested = new Set<T>();
  const excluded = new Set<T>();
  let allowed: Set<T> | undefined;
  let group = new Set<T>();
  let exclusive = false;
  let excluding = false;
  function finishGroup() {
    if (excluding) for (const value of group) excluded.add(value);
    else {
      for (const value of group) requested.add(value);
      if (exclusive) {
        if (!allowed) allowed = group;
        else for (const value of allowed) if (!group.has(value)) allowed.delete(value);
      }
    }
    group = new Set<T>();
    exclusive = excluding = false;
  }
  for (const { before, after, values } of mentions) {
    const only = onlyAfter.test(after);
    if (!listJoin.test(before) || (excluding && before.includes(',') && only)) finishGroup();
    const clause = currentClause(before);
    excluding ||= negative.test(clause) || /\bexcl\.$/i.test(before) || negativeAfter(after);
    exclusive ||= only || onlyBefore.test(clause);
    for (const value of values) group.add(value);
  }
  finishGroup();
  return { requested: allowed ?? requested, excluded, exclusive: Boolean(allowed) };
}

// In "not only A but also B", both choices are requested.
function inclusiveLists(prompt: string) {
  return prompt.replace(/\bnot\s+(?:only|just|merely)\s+(?=[^;.!?]*\bbut\b)/gi, '');
}

export function cameraMentions(prompt: string) {
  const text = inclusiveLists(prompt).replace(/[^a-z0-9α,;.!?&/'’]+/gi, ' ');
  const matches = products.filter(p => p.profile.kind === 'camera').flatMap(({ id, aliases }) =>
    Array.from(text.matchAll(new RegExp(aliases, 'gi')), match => ({ id, match })))
    .sort((a, b) => a.match.index - b.match.index);
  let end = 0;
  const newModels = new Set<string>();
  const mentions = matches.map(({ id, match }) => {
    const before = text.slice(end, match.index).trim();
    end = match.index + match[0].length;
    // "The new Sony a7 V" and "new Sony a7 V release" name a recent model, not a condition.
    const novelty = /\b(?:the|this|that)\s+new$/i.test(before) || /^\s*(?:release|launch|announcement)\b/i.test(text.slice(end));
    if (!novelty && /(?<!\b(?:like|prefer|not|no) )\bnew(?: body only)?$/i.test(before)) newModels.add(id);
    return { before, after: text.slice(end), values: [id] };
  });
  const { requested, excluded, exclusive } = selection(mentions);
  return { requested: [...requested].filter(id => !excluded.has(id)).map(id => ({ id, newRequired: newModels.has(id) })),
    excluded, exclusive };
}

// Recognize other markets without making them search targets. A positive
// request for one of these must not trigger the default US policy lookup.
type MarketChoice = Country | 'unsupported';
// Use Node's offline region names, plus common short forms and adjectives.
// Match longer names first so "American Samoa" cannot request US stores.
const regionNames = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const alphabet = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const marketNames = new Set([
  'canadian', 'mexican', 'french', 'australian', 'singaporean', 'hong kong', 'japanese', 'chinese', 'korea', 'korean',
  'austrian', 'belgian', 'spanish', 'finnish', 'greek', 'irish', 'italian', 'dutch', 'portuguese', 'swiss', 'norwegian',
  'danish', 'swedish', 'polish', 'czech', 'hungarian', 'romanian', 'icelandic', 'ukrainian', 'russian', 'turkey', 'turkish',
  'indian', 'taiwanese', 'thai', 'malaysian', 'indonesian', 'vietnamese', 'filipino', 'uae', 'israeli', 'south african',
  'brazilian', 'argentinian', 'chilean', 'colombian', 'peruvian', 'non-us', 'non us',
  // A GB storefront cannot establish a more specific pickup or seller location.
  'england', 'scotland', 'scottish', 'wales', 'welsh', 'northern ireland',
  'asia', 'asian', 'africa', 'african', 'south america', 'latin america', 'middle east', 'oceania',
]);
for (const first of alphabet) for (const second of alphabet) {
  const name = regionNames.of(first + second);
  if (name) marketNames.add(name.toLowerCase());
}
const regionPattern = [...marketNames].sort((a, b) => b.length - a.length)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const storeNoun = String.raw`(?:sellers?|shops?|stores?|storefronts?|retailers?|dealers?|merchants?|marketplaces?)`;
const sellerNoun = String.raw`(?:${storeNoun}|offers?|prices?|markets?)`;
// A country can qualify a store description without enumerating every product category.
// Stop at another market, conjunction or address. "Spanish guitar prices" alone can describe a product.
const sellerKind = String.raw`(?:(?:online|authori[sz]ed|official|local|physical|brick[- ]and[- ]mortar|retail|independent|reputable|trusted|domestic|major|big[- ]box|certified|approved|specialist)\s+){0,3}`;
const storeModifier = String.raw`(?!(?:and|or|but|in|for|from|to|with|at|near|only|my|want|shipping|address|delivery|residents?|customers?|buyers?|shoppers?|${regionPattern}|uk|usa?|eu|gb|de|german|british|american)\b)[a-z]+(?:-[a-z]+)*\s+`;
const storeLabel = String.raw`(?:-based)?\s+(?:${sellerKind}${sellerNoun}|(?:${storeModifier}){1,4}${storeNoun})\b`;
const sellerLabel = new RegExp('^' + storeLabel, 'i');
const foreignSellers = new RegExp(String.raw`(?:international|foreign|overseas)(?=${storeLabel}|\s+only\b)`, 'i');
const regions = new RegExp(String.raw`\b(?:${regionPattern}|${foreignSellers.source}|europe(?:an)?|eu|german|de|thomann\.de|uk|gb|british|britain|andertons|usa?|american|guitar center)\b`, 'gi');

// A trailing seller label can qualify several markets after an address,
// as in "I live in the US, UK and German retailers only".
function sellerList(after: string) {
  if (sellerLabel.test(after)) return true;
  let end = 0;
  for (const match of after.matchAll(regions)) {
    if (!listJoin.test(after.slice(end, match.index).trim())) break;
    end = match.index + match[0].length;
    if (sellerLabel.test(after.slice(end))) return true;
  }
  return false;
}

function shopperLocation(before: string, after: string, prefix: string) {
  if (sellerLabel.test(after)) return false;
  if (/\b(?:i(?:['’]m| am)|we(?:['’]re| are))$/i.test(before) && /^-based\b/i.test(after)) return true;
  // Collapse intermediate address fields before a country ("city, state,
  // country" or "city, state (country)"). Stop at the last market so a
  // following storefront request is never folded into the same address.
  const earlier = prefix.slice(0, prefix.length - before.length);
  before = before.replace(/\s*\($/, ',');
  if (before.endsWith(',')) {
    before = before.replace(/\b\p{Lu}\p{Ll}?\./gu, word => word.slice(0, -1))
      .replace(/(?:,[\p{L}\p{N}'’\s-]+)+,$/u, ',');
  }
  const residence = /\b(?:i(?:['’]m| am)?|we(?:['’]re| are)?)\s+(?:(?:currently|now)\s+)?(?:(?:based|located|living|live|reside)\s+in|(?:shopping )?from|in)(?:\s+the)?(?:\s+[\w -]+,)?$/i;
  const address = /\b(?:(?:shipping|delivery|home|billing) (?:address|destination)|(?:my|our) (?:address|location|residence|home)|destination)\b(?:\s*(?:is|in|at|to|:|=|-))*(?:\s+the)?(?:\s+[\w -]+,)?$/i;
  // The prefix includes any origin in "ship from Germany to my US address".
  // A recipient or city can also intervene, as in "to customers in the US".
  const delivery = /\b(?:ship(?:ped|ping|s|ments?)?|deliver(?:y|ed|ing|s|ies)?|send(?:s|ing)?|sent)\b[^,;.!?]*,?$/i
    .exec(earlier + before)?.[0];
  // A route may contain a recipient, region or other qualifiers. Keep its
  // direction local to this mention so "ship to the US based in the UK"
  // does not lose its UK origin.
  const direction = /\b(?:to|into|within|across|throughout|anywhere in|everywhere in)\b/i;
  if (residence.test(before) || address.test(before) || (delivery && direction.test(delivery.slice(-before.length)))
    || /^\s+(?:residents?|customers?|buyers?|shoppers?|address(?:es)?)\b/i.test(after)) return true;
  // "Stores in Germany shipping to ..." names a seller. "With US shipping"
  // describes a delivery requirement, even when the destination follows.
  const origin = /\b(?:from|(?:sellers?|shops?|stores?|retailers?) in)(?:\s+the)?$/i;
  if ((!before || /\b(?:check|only|search|compare)$/i.test(before)) && /^\s+shipping to\b/i.test(after)) return false;
  return !origin.test(before) && /^\s+(?:delivery|shipment|shipping)\b/i.test(after);
}

// Only an explicit storefront phrase may change the market (product rules).
// A bare country word, adjective or unit in an ordinary prompt ("Spanish
// guitar", "trip to Japan", "my son Jordan", "de-esser") is not one.
const sellerWord = new RegExp(String.raw`\b${sellerNoun}\b`, 'i');
const sellerOrigin = new RegExp(String.raw`\b(?:${sellerNoun}(?:\s+(?:located|based))?|sold|ship(?:s|ped|ping)?|(?:(?:buy(?:ing)?|order(?:ing)?|purchas(?:e|ing))(?:\s+(?:it|one|them|this))?)|shop(?:ping)?|cheap(?:er|est)|available|availability|deals?)\s+(?:in|from)(?:\s+the)?$`, 'i');
const marketVerb = /\b(?:compare|check|search|include|show|find|use|consider|try|look(?:ing)?\s+(?:at|in|for)|cheap(?:er|est)\s*[,:]|(?:best|lowest) price\s*[,:])(?:\s+(?:only|also|just|the|both|either))*$/i;
const marketNegation = /\b(?:no|not|exclud(?:e|ing)|excl\.?|except|ignor(?:e|ing)|skip(?:ping)?|avoid(?:ing)?|without|omit|leave out|rule out|never)(?:\s+(?:check(?:ing)?|includ(?:e|ing)|search(?:ing)?|show(?:ing)?|us(?:e|ing)|consider(?:ing)?|any|the))*$/i;
// After a verb the market must be the object, not a modifier ("Compare Spanish guitar interfaces").
const standsAlone = /^\s*(?:$|[,;.!?()]|(?:and|or|nor|vs\.?|versus|but|only|exclusively|too|instead|please)\b)/i;
const controlWord = /\b(?:only|exclusively|and|or|nor|vs|versus|the|excl|excluding|exclude|except|no|not|but|also|please|compare|check|search|show|find|ignore|skip|avoid)\b/i;
const controlWords = new RegExp(controlWord.source, 'gi');

function storefrontPhrase(prompt: string, index: number, region: string, before: string, after: string) {
  if (/^(?:thomann\.de|andertons|guitar center)$/i.test(region)) return true;
  // A country domain such as amazon.de or amazon.co.uk names a storefront.
  if (/[a-z\d]\.$/i.test(prompt.slice(0, index))) return true;
  if (sellerLabel.test(after) || /^\s+(?:deals?|pricing)\b/i.test(after) || sellerList(after) || onlyAfter.test(after)) return true;
  if (sellerOrigin.test(before)) return true;
  if (/\b(?:located|based)\s+in(?:\s+the)?$/i.test(before)
    && sellerWord.test(currentClause(prompt.slice(0, index)))) return true;
  // "Germany shipping to the US" names the origin; "Germany or the UK has better prices".
  if (/^\s+(?:(?:that|which|who)\s+)?(?:ship(?:s|ping)?|deliver(?:s|ing)?|send(?:s|ing)?)\s+to\b/i.test(after)
    || /^\s+(?:ha(?:s|ve)|offers?|sells?|gets?)\s+(?:the\s+)?(?:better|best|lower|lowest|cheaper|cheapest)\s+(?:prices?|deals?|offers?)\b/i.test(after)) return true;
  if (standsAlone.test(after) && (marketVerb.test(before) || marketNegation.test(before) || onlyBefore.test(before))) return true;
  // A prompt or sentence made only of markets and list or scope words ("UK", "E.U. and U.S.A.", "US and Europe excl UK").
  const start = Math.max(...[...prompt.slice(0, index).matchAll(/[.;!?](?:\s|$)/g)].map(m => m.index + 1), 0);
  const stop = /[.;!?](?:\s|$)/.exec(prompt.slice(index))?.index;
  const sentence = prompt.slice(start, stop === undefined ? undefined : index + stop);
  const markets = sentence.match(regions)?.length ?? 0;
  const rest = sentence.replace(regions, ' ').replace(controlWords, ' ');
  return !/[\p{L}\p{N}]/u.test(rest)
    && (markets > 1 || controlWord.test(sentence.replace(regions, ' ')) || sentence.trim() === prompt.trim());
}

// When another market is named, an incidental US reference must not opt
// the shopper into a US pickup query. Accept explicit storefront language,
// named sellers and coordinated markets in either order.
function usStorefront({ before, after }: Mention<MarketChoice>, next?: Mention<MarketChoice>) {
  return listJoin.test(before) || (next && listJoin.test(next.before))
    || sellerLabel.test(after) || onlyAfter.test(after)
    || /\b(?:(?:shops?|sellers?|retailers?|stores?|prices?|offers?) (?:in|from)|ship(?:s|ping)? from|compare|include|search|check|show|only)(?: the)?$/i.test(before)
    || negative.test(currentClause(before)) || negativeAfter(after);
}

function marketSelection(prompt: string) {
  // Pickup selects a storefront, just like "UK stores only". Shipping and
  // residence can name a destination independently of the requested seller.
  prompt = inclusiveLists(prompt).replace(/\bonline-only\b/gi, 'online').replace(/-only\b/gi, ' only')
    .replace(/\boutside(?: of)?(?= (?:the )?(?:us|u\.s|united states)\b)/gi, 'excluding')
    .replace(/\b(?:listings?|vendors?|suppliers?)\b/gi, 'sellers')
    .replace(/\b(?:(?:that offer|with) (?:in-store )?)?pick[- ]?up(?:\s+(?:stores?|locations?|options?))?\b/gi, 'stores')
    .replace(/\b(?:u\.s(?:\.a)?|u\.k|e\.u|g\.b)\b\.?/gi, name => name.replaceAll('.', '').toUpperCase());
  const candidates: { index: number; end: number; region: string; after: string; explicit: boolean }[] = [];
  let end = 0;
  let inLocationList = false;
  for (const match of prompt.matchAll(regions)) {
    const before = prompt.slice(end, match.index).trim();
    const after = prompt.slice(match.index + match[0].length);
    const location = shopperLocation(before, after, prompt.slice(0, match.index).trimEnd());
    // Leave US state names in the address when matching the country that follows.
    if ((/^georgia$/i.test(match[0]) || (location && /^de$/i.test(match[0])))
      && /^(?:,|\s*\()\s*(?:usa?|united states)\b/i.test(after)) continue;
    if (/^(?:jersey|england|mexico)$/i.test(match[0]) && /\bnew$/i.test(before)) continue;
    // "128 GB" is a size, never a storefront.
    if (/^gb$/i.test(match[0]) && /\d$/.test(prompt.slice(0, match.index).trimEnd())) continue;
    end = match.index + match[0].length;
    if (match[0] === 'us' && /\b(?:show|find|give|tell|get|help|let|send|for)\b$/i.test(before)) continue;
    // A single shipping direction covers all the destinations in a list.
    // An explicit seller label starts a new request, as does a trailing
    // market restriction after an address ("Delivery to Boston, US, UK only").
    inLocationList = location || (inLocationList && listJoin.test(before)
      && !sellerList(after) && !(candidates.length === 0 && onlyAfter.test(after)));
    if (inLocationList) continue;
    candidates.push({ index: match.index, end, region: match[0], after,
      explicit: storefrontPhrase(prompt, match.index, match[0], before, after) });
  }
  // A coordinated list shares its storefront phrase: "Germany or the UK has
  // better prices", "Canadian and US stores", "check Germany but also the UK".
  let group: typeof candidates = [];
  for (const [i, candidate] of [...candidates, undefined].entries()) {
    const between = candidate && i > 0 ? prompt.slice(candidates[i - 1].end, candidate.index).trim() : '';
    if (!candidate || !(listJoin.test(between) || /^(?:,?\s*but\s+)?also(?:\s+the)?$/i.test(between))) {
      if (group.some(member => member.explicit)) for (const member of group) member.explicit = true;
      group = [];
    }
    if (candidate) group.push(candidate);
  }
  const mentions: (Mention<MarketChoice> & { region: string })[] = [];
  let lastSeller = 0;
  for (const { index, end, region, after, explicit } of candidates) {
    if (!explicit) continue;
    const values: MarketChoice[] = /^europe(?:an)?$/i.test(region) ? ['DE', 'GB']
      : /^(?:eu|european union|germany?|de|thomann\.de)$/i.test(region) ? ['DE']
      : /^(?:uk|gb|british|britain|united kingdom|andertons)$/i.test(region) ? ['GB']
      : /^(?:usa?|united states|american|guitar center)$/i.test(region) ? ['US'] : ['unsupported'];
    // Preserve the negation in "no US shipping or American retailers".
    const sellerPrefix = prompt.slice(lastSeller, index).trim()
      .replace(/\b(?:(?:that )?ships?|shipping) from(?: the)?$/i, 'from')
      .replace(/\b(?:based|located) in(?: the)?$/i, 'in');
    // Give selection the same seller phrase we recognized above, including a trailing “only”.
    mentions.push({ before: sellerPrefix, after: after.replace(sellerLabel, ' sellers'), values, region });
    lastSeller = end;
  }
  const hasForeignMarket = mentions.some(m => !m.values.includes('US'));
  const intent = selection(mentions.filter((mention, i) => !hasForeignMarket || !mention.values.includes('US')
    || /^guitar center$/i.test(mention.region) || usStorefront(mention, mentions[i + 1])));
  if (!intent.exclusive && !intent.requested.size) intent.requested.add('US');
  return intent;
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
    const { requested, excluded, exclusive } = cameraMentions(prompt);
    const includeHome = !excluded.has(profile.model) && (!exclusive || requested.some(item => item.id === profile.model));
    if (exclusive || excluded.size) home.exactModelOnly = true;
    const others = requested.filter(({ id }) => id !== profile.model);
    const targets: Target[] = includeHome ? [home] : [];
    for (const { id } of others) targets.push({ card: cards.find(item => item.id === id)!, country: 'US', exactModelOnly: true });
    return targets;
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
