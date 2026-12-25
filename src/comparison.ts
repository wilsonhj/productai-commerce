import { createHash } from 'node:crypto';
import { groupListingsByPage, interpretListing, listingTextLimit, productCondition, retailerPageTitle } from './listing.ts';
import { cameraMentions, comparisonTargets, markets, regionalPrice, regionalProduct, type Country, type Target } from './comparison-search.ts';
import { catalogSearch, mixedModels } from './models.ts';
import { audioInterface, retailerDomains } from './cards.ts';
import type { Card, ComparisonEvidence, ComparisonOption, ComparisonRequest, ComparisonResult } from './contract.ts';
import { directProduct, perplexitySearch, productSites, snippetPrice, standalone } from './perplexity.ts';

export type { ComparisonEvidence, ComparisonOption, ComparisonRequest, ComparisonResult } from './contract.ts';
export type ComparisonAdapter = (card: Card, input: ComparisonRequest) => Promise<ComparisonResult>;

const SHOPPING = 'https://google.serper.dev/shopping';
const SEARCH = 'https://google.serper.dev/search';
const responseLimit = 512 * 1024;
const actionTimeoutMs = 6500;
const shoppingTimeoutMs = 4000;

// What to settle before paying, one line for each fact that no source has established.
const unknowns: Record<Exclude<ComparisonEvidence['field'], 'product_page'>, string> = {
  online_availability: 'Open the retailer’s product page and check that this exact version can be ordered today.',
  pickup: 'Ask the store you would collect from whether it holds the item and when it could be ready.',
  delivery: 'Enter the destination in the retailer’s cart to see the shipping charge and arrival date.',
  tax: 'Go as far as the retailer’s checkout to see the tax charged for the destination.',
  condition: 'Ask the seller whether the unit is new, open box, refurbished or used, and what comes with it.',
  returns: 'Read the retailer’s return policy for this item, including the deadline and any fees.',
  warranty: 'Check with the seller and the manufacturer who covers repairs, and for how long.',
  deals: 'Try any coupon or promotion in the retailer’s cart and rely only on the total shown there.',
};

// Text in angle brackets is dropped as markup, except these labels that sellers write themselves and an
// amount: "<$2,000, used only, >20MP" is a shopper's request, not a tag.
const sellerLabel = /<\s?(used|pre-?owned|open[ -]box|refurbished|renewed|box only|for parts(?: only)?|sold out|out of stock)\s?>/gi;

const hiddenCharacters = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

function text(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(hiddenCharacters, ' ')
    .replace(sellerLabel, ' ($1) ').replace(/<(?!\s?\$?\s?\d)[^<>]*>/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, limit);
}

// Decompose before lowercasing, so that marks added by either step are removed together.
function normalized(value: string): string {
  const letters = value.normalize('NFKD').toLowerCase().replace(/\p{M}+/gu, '');
  return (letters.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
}

// "4th gen", "fourth generation", "generation 4" and "gen4" all name the same thing.
const spelledGeneration: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
const generation = new RegExp(String.raw`\b(?:(\d)(?:st|nd|rd|th)|(${Object.keys(spelledGeneration).join('|')})) gen(?:eration)?\b`
  + String.raw`|\bgen(?:eration )?(\d)\b`, 'g');

function titleKey(value: string): string {
  return normalized(value)
    .replace(generation, (_, ordinal, spelled, digit) => `gen ${ordinal ?? digit ?? spelledGeneration[spelled]}`)
    // Titles often add the product type, so it says nothing about which model this is.
    .replace(/(?:^| )(?:usb (?:c )?)?audio interface\b/g, '').trim();
}

const dnsName = /^(?=.{4,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;
const privateName = /\.(?:local|internal|localhost|invalid)$/;

function publicLink(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 1800 || /[\s\\\p{Cc}]/u.test(value)) return null;
  // The URL parser forgives missing slashes, empty user names and default ports, so read the authority as written.
  if (!/^https:\/\/[^/?#@:]+(?:[/?#]|$)/i.test(value)) return null;
  const url = URL.parse(value);
  return url && dnsName.test(url.hostname) && !privateName.test(url.hostname) ? url : null;
}

function officialHost(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
}

const onGoogle = (url: URL) => url.hostname === 'google.com' || url.hostname === 'www.google.com';

function googleShoppingPage({ pathname, searchParams }: URL): boolean {
  if (pathname !== '/search') return /^\/shopping\/product\/\d+\/?$/.test(pathname);
  return searchParams.has('prds') || searchParams.get('udm') === '28' || searchParams.get('tbm') === 'shop';
}

function shoppingLink(value: unknown, seller: string, anchorMerchant: string, retailers: ReadonlyMap<string, string>): string | null {
  const url = publicLink(value);
  if (!url || typeof value !== 'string') return null;
  if (onGoogle(url)) return googleShoppingPage(url) ? value : null;
  const domains = [retailers.get(normalized(seller)), seller.toLowerCase() === anchorMerchant ? anchorMerchant : undefined];
  const ownPage = url.pathname !== '/' && domains.some(domain => domain !== undefined && officialHost(url, domain));
  return ownPage ? value : null;
}

// Trimming first leaves the pattern no two neighbouring runs of spaces to retry.
const dollarPrice = /^(?:US\s*)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.\d{1,2})?)(?:\s*USD)?$/i;

function dollars(value: unknown): number | null {
  const amount = typeof value === 'string' ? dollarPrice.exec(value.trim())?.[1] : undefined;
  if (!amount) return null;
  const cents = Math.round(Number(amount.replaceAll(',', '')) * 100);
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The product type to search for when looking for an alternative.
function category(productName: string): string {
  const search = catalogSearch(productName);
  if (search) return search.category;
  if (/\b(?:scarlett|audio interface)\b/i.test(productName)) return audioInterface.category;
  return normalized(productName).split(' ', 5).join(' ');
}

const accessory = /\b(?:adapter|bag|bracket|case|cover|mount|replacement|repair|skin|stand|sticker)\b/;
// Plurals also describe real interfaces, so they count only where the title names nothing else.
const accessories = /\b(?:adapters|bags|brackets|cases|covers|decals?|mounts|skins|stands|stickers)$/;

// Whether a listing that no catalog rule covers could stand in for the product.
function related(title: string, productName: string): boolean {
  const words = normalized(title);
  const mainItem = normalized(title.split(/\b(?:for|with|includes?|including|plus)\b|[+&]/i, 1)[0]!);
  if (accessory.test(words) || (accessories.test(mainItem) && !title.includes(',') && !/\baudio interface\b| and |\bw /.test(words))) return false;
  if (category(productName).toLowerCase().includes('audio interface')) {
    return !/\b(?:cables?|power suppl(?:y|ies)|manuals?|pdf|user guides?)\b/.test(mainItem)
      && /\baudio interface\b|\bscarlett (?:solo|2i2|4i4|8i6|16i16|18i20)\b/.test(mainItem);
  }
  const offered = new Set(words.split(' '));
  const wanted = [...new Set(titleKey(productName).split(' '))].filter(word => word.length > 2);
  return wanted.filter(word => offered.has(word)).length >= Math.max(2, wanted.length / 2);
}

const leadBudget = /(?:\b(?:under|below|up to|no more than|max(?:imum)?(?: of)?|budget(?: is| of)?:?)|(?:\bless than|<)(?=\s*\$|\s*\d[\d,.]*k\b))\s*(\$\s*)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(k\b)?(?![\p{L}\d%]|[.,]\d)/giu;
const trailingBudget = /(\$)\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(k\b)?\s*(?:max(?:imum)?\b|or less\b|budget(?=\s*(?:$|[.,;:!?)]|(?:and|but|max)\b)))/giu;
// An amount in another currency is left unread rather than taken for dollars.
const foreignAmount = /^\s*(?:[€£¥]|(?:euros?|eur|gbp|sterling|quid|yen|jpy|chf|francs?|(?:dollars\s+)?(?:canadian|australian)|aud|cad|nzd|inr|rupees?|krw|sek|nok|dkk|yuan|cny)\b)/i;
const measure = /^\s*(?:[-–]\s*)?(?:lbs?|pounds?|oz|kg|g|in(?!\s+total\b)|inch(?:es)?|ft|feet|mm|cm|m|gb|tb|mb|ch|channels?|inputs?|outputs?|hz|khz|fps|w|watts?|v|volts?|db|ms|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|(?:(?:business|working)\s+)?days?|wks?|weeks?|months?|years?)\b/i;

// "2k" without a dollar sign is money only when the clause ends there or goes on like a price,
// not in "under 4k monitor", "under 2k euros" or "records video up to 4k".
const moneyFollows = /^\s*(?:$|[.,;:!?)]|(?:max(?:imum)?|budget|total|in total|tops|or less|please|and|but|if|with|body|on\s+(?:it|this|that)|for(?!\s+(?:video|recording|filming|footage)\b)|all[- ]in|incl(?:uding)?|shipped|delivered|dollars|bucks|usd)\b)/i;
const captureTalk = /\b(?:video|record\w*|shoot\w*|film\w*|footage|resolution|upscal\w*|support\w*|handl\w*|display\w*|output\w*|play\w*|stream\w*|goes|does)\b[^.;!?,]*$/i;
// "Not less than", "at least" and "don't want to spend under" state a floor.
const floorBefore = /(?:\b(?:not|no|nothing|never|(?:at least|more than)(?:\s+an?)?)|n[’']t(?:\s+want\s+to)?\s+(?:spend|pay)|n[’']t\s+want\s+anything)\s+$/i;
// An amount the shopper once paid is not what they will pay now.
const pastAmount = /\b(?:paid|sold|was|were|got|had|cost\w*|last|ago)\b/i;
// A saving, a delivery cost or an instalment is not the price of the item. "Fast delivery under $500" is.
const otherAmountBefore = /\b(?:sav(?:e|es|ing|ings)|payments?|instal?lments?)(?:\s+(?:is|of|at))?\s+$/i;
const deliveryBefore = /\b(?:shipping|delivery|fees?)(?:\s+(?:is|of|at))?\s+$/i;
const otherAmountAfter = /^\s*(?:off(?![- ]?(?:brand|camera|white|road|grid))|savings?|discount|rebate|(?:shipping|delivery)(?!\s+(?:is\s+)?included)|monthly|(?:a|per)\s+month)\b/i;
// "Less than $900" counts on its own or after words about spending, not in "a lens costs less than $300".
const spendFrame = /^\s*(?:(?:and|so|but|ideally|preferably|please)\s+)?(?:(?:I|we|looking|hoping)\b[^]*\b(?:spend|pay)|(?:spend|pay)(?:ing)?|(?:(?:my|our)\s+)?budget(?:\s+is)?:?|keep it)?\s*$/i;

// The amount in cents, or null when the words around it do not make it a maximum for this purchase.
// A number without a dollar sign is money only when no unit follows it, and up to four digits so a ZIP code is not.
function maximum(prompt: string, match: RegExpExecArray): number | null {
  const [written, dollar, number, fraction = '', thousands] = match;
  const before = prompt.slice(0, match.index);
  const after = prompt.slice(match.index + written.length);
  const clause = before.split(/[.;!?,]/).at(-1)!;
  const loose = /^(?:less than|<)/i.test(written);
  if (otherAmountBefore.test(before) || otherAmountAfter.test(after)) return null;
  if (deliveryBefore.test(before) && !thousands && Number(number!.replaceAll(',', '')) < 100) return null;
  if (foreignAmount.test(after) || floorBefore.test(before) || ((loose || thousands) && pastAmount.test(clause))
    || (loose && !spendFrame.test(clause))) return null;
  if (!dollar && !thousands && (/^\d{5,}$/.test(number!) || measure.test(after))) return null;
  // "Under 4k?" asks about a resolution, and 4k to 8k need a word about money.
  if (!dollar && thousands && (!moneyFollows.test(after) || /^[^.;!?]*\?/.test(after)
    || (/^(?:up to|max)/i.test(written) && captureTalk.test(before))
    || (/^(?:[4568]|12)$/.test(number!) && !/\b(?:budget|spend|pay|bucks|dollars|usd)\b/i.test(clause + written)))) return null;
  const cents = dollars(`$${number}${fraction}`);
  if (cents === null || !thousands) return cents;
  return cents * 1000 <= 100_000_000 ? cents * 1000 : null;
}

// "$2k-$3k", "$1,500 to 2000" and "2-3k" are ranges, and the higher amount is the most the shopper will
// pay. The second amount needs a mark, or words after it that go with money.
const rangeEnd = /^\s*(?:[-–—]|to\b)\s*(\$\s*)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(k\b)?(?![\p{L}\d%]|[.,]\d)/iu;
function rangeMaximum(prompt: string, match: RegExpExecArray): number {
  const after = prompt.slice(match.index + match[0].length);
  const second = rangeEnd.exec(after);
  if (!second) return 0;
  const [written, dollar, number, fraction = '', thousands] = second;
  const rest = after.slice(written.length);
  if (otherAmountAfter.test(rest) || foreignAmount.test(rest) || (!dollar && !thousands && !moneyFollows.test(rest))) return 0;
  const cents = (dollars(`$${number}${fraction}`) ?? 0) * (thousands ? 1000 : 1);
  return cents <= 100_000_000 ? cents : 0;
}

// Two different maximum amounts give none: the shopper sees that nothing was read, and nothing is hidden.
function budget(prompt: string): number | null {
  const found = [...prompt.matchAll(leadBudget), ...prompt.matchAll(trailingBudget)].flatMap(match => {
    const cents = maximum(prompt, match);
    if (cents === null) return [];
    const end = rangeMaximum(prompt, match);
    return [{ cents: Math.max(cents, end), marked: end > cents || Boolean(match[1] ?? match[4]) }];
  });
  // A dollar sign or a "k" marks money. Without one, a count such as "max 5 lenses" yields to a larger amount.
  const pool = [found.filter(row => row.marked), found.filter(row => row.cents >= 10_000), found].find(rows => rows.length);
  const amounts = new Set(pool?.map(row => row.cents));
  return amounts.size === 1 ? [...amounts][0]! : null;
}

// A shopper can request "new" even though the same word in a model name proves nothing.
const promptConditions: Record<string, ComparisonOption['condition']> = {
  'open box': 'open_box',
  refurbished: 'refurbished', refurb: 'refurbished', refurbs: 'refurbished', renewed: 'refurbished', reconditioned: 'refurbished',
  used: 'used', preowned: 'used', 'pre owned': 'used', secondhand: 'used', 'second hand': 'used', 'like new': 'used',
  'brand new': 'new', 'new in box': 'new', 'new condition': 'new', new: 'new',
};
// "No new old stock" and "not new-open box" do not speak about new items.
const conditionTerm = String.raw`\b(?!new[- ](?:old[- ]stock|open))(?:${Object.keys(promptConditions).join('|').replaceAll(' ', '[- ]')})\b`;
const conditionTerms = new RegExp(conditionTerm, 'gi');

function requestedCondition(term: string) {
  return promptConditions[term.toLowerCase().replaceAll('-', ' ')];
}

const conditionNoun = String.raw`(?:units?|items?|listings?|options?|ones?|(?:and|&)\s+(?:(?:factory[- ])?sealed|unopened))`;
const conditionItem = String.raw`${conditionTerm}(?:\s+${conditionNoun}\b)?`;
const conditionList = String.raw`${conditionItem}(?:\s*(?:,\s*(?:(?:or|and)\s+)?|\b(?:or|and)\s+)${conditionItem})*`;
const onlyConditions = new RegExp(String.raw`\bonly\s+(${conditionList})|(${conditionList})\s+only\b(?!\s+if\b)`, 'gi');
const acceptedCondition = new RegExp(String.raw`^(?:(?:or|and)\s+)*(?:${conditionNoun}\s+)?(?:(?:is|are|would be)\s+)?(?:only(?!\s+if\b)|fine|ok(?:ay)?|acceptable|preferred|works?)\b`, 'i');

// Ways of requiring a condition besides "only". Each captures a condition list. Nothing but a connecting
// word may follow, so "new to photography" and "a new lens" state no condition.
const conditionEnd = String.raw`(?=\s*(?:$|[.,;:!?)]|(?:only|please|and|not|no|with|from|in|for)\b))`;
const listed = `(${conditionList})`;
const must = new RegExp(String.raw`\b(?:must|needs?\s+to|has\s+to|have\s+to|got\s+to|gotta)\s+(?:be|come|arrive)\s+(?:(?:in|an?)\s+)?(?:(?:completely|totally|absolutely|actually|really)\s+)?${listed}${conditionEnd}`, 'gid');
// Weaker wording. It requires new only when the list names new alone and no other condition is accepted.
const plain = [
  String.raw`\b(?:need|want|require)(?:s|d|ed)?\s+(?:(?:it|them|this|that|mine|one)\s+(?:to\s+be\s+)?)?(?:an?\s+)?${listed}${conditionEnd}`,
  String.raw`(?<=^\s*|[.,;!?]\s*)(?:a\s+)?((?:brand[- ]new|new[- ]in[- ]box|new[- ]condition|new(?=\s+please\b))(?:\s+${conditionNoun})?)(?:\s+please)?(?=\s*(?:$|[.,;!?]))`,
].map(source => new RegExp(source, 'gid'));

// "I've never used a camera", "not used to it" and "will not be used for video" name no condition.
function usedAsVerb(prompt: string, start: number): boolean {
  const term = /^used\b/i.exec(prompt.slice(start));
  if (!term) return false;
  const before = prompt.slice(0, start);
  const after = prompt.slice(start + term[0].length);
  return /(?:\b(?:I|we)(?:[’']d)?|['’]ve|(?<!\b(?:not|to|rather)\s)\b(?:have|has|had|haven[’']?t|hasn[’']?t))(?:\s+(?:never|not|only|always|ever|also))?\s+$/i.test(before)
    || (/\b(?:never|not)\s+$/i.test(before) && /^\s+(?:to|an?|the|one\s+before)\b/i.test(after))
    || (/\b(?:be|been|being)\s+$/i.test(before) && /^\s+(?:for|with|as|by|on|in|from|daily|much|often|a\s+lot)\b/i.test(after))
    || (/\b(?:get|gets|getting|got)\s+$/i.test(before) && /^\s+(?:to|much|often|daily|a\s+lot)\b/i.test(after));
}

// Whether the sentence at this point is a question.
const asked = (prompt: string, index: number) => /^[^.;!?]*\?/.test(prompt.slice(index))
  || /^\s*(?:do(?!n['’]?t| not)|does|did|is|are|can|could|would)\b/i.test(prompt.slice(0, index).split(/[.;!?]/).at(-1)!);
const hearsay = /\b(?:if|whether|said|says|think\w*|thought|wonder\w*|which|what)\b/i;

// The requirements that the wording states, with where each condition list sits.
function requirements(prompt: string, patterns: RegExp[], onlyNew = false) {
  return patterns.flatMap(pattern => [...prompt.matchAll(pattern)].flatMap(match => {
    const kinds = (match[1]!.match(conditionTerms) ?? []).map(requestedCondition);
    const before = clauseBefore(prompt, match.index);
    // A question, hearsay, "I don't need it new" and "no need to be new" ask for nothing.
    // "I need new or used" leaves the choice open; only "must" and "only" make a list a requirement.
    return (onlyNew && kinds.some(kind => kind !== 'new')) || usedAsVerb(prompt, match.indices![1]![0])
      || denial.test(before) || /\bno\s*$/i.test(before)
      || asked(prompt, match.index) || hearsay.test(before) ? [] : [{ kinds, span: match.indices![1]! }];
  }));
}

// Polarity is read first, then the condition it applies to. Only the refusing word nearest to a condition
// term, at most three words before it, says anything about it.
const refusing = /^([\s\S]*)\b((?:any|every|no)thing (?:but|except|other than|less than)|except|no(?! more than)|not|without|never|nothing|neither|nor|avoid\w*|exclud\w+|skip\w*|refus\w+|reject\w*|hat(?:e|es|ed)|rul(?:e|es|ed|ing) out|filter(?:ing)? out|stay(?:ing)? away from|(?:don|won|can|wouldn)[’']?t(?= (?:want|buy|accept|show|include|take|consider|get|stand)\b))\b((?:\s+\S+){0,3})\s*$/i;
// "used is not ok", "used not wanted", "used? no thanks".
const refusedAfter = new RegExp(String.raw`^(?:\s+(?:gear|${conditionNoun}))?\s*\??\s*(?:(?:is|are)\s+)?(?:(?:not|isn[’']?t|aren[’']?t)\s+(?:ok(?:ay)?|wanted|acceptable|welcome|fine|an option)\b|(?:a\s+)?no(?:\s+thanks\b|(?=\s*(?:$|[.;!])))|unacceptable\b|off the table\b|out(?=\s*(?:$|[.,;!]|of the question)))`, 'i');
// A denial right before a refusing word cancels it: "don't exclude", "why not", "no need to avoid".
const denier = String.raw`(?:\b(?:not|never|cannot|why|refus\w+|no\s+(?:need|reason|requirement))\b|\b(?:do|does|did|is|are|would|will|ca|wo)n[’']?t\b)`;
// "I don't need a new one" and "not only new" state no requirement.
const denial = new RegExp(String.raw`${denier}(?:\s+\S+){0,3}\s*$`, 'i');
const cancelled = new RegExp(String.raw`${denier}(?:\s+\S+){0,2}\s*$`, 'i');
// A second negative also welcomes the condition: "no problem with", "nothing wrong with".
const objection = /\b(?:opposed|against|averse|objections?|problems?|issues?|wrong|mind|bothered|worried|concerned|qualms?|hesitations?|reservations?)\b/i;
// A denied need or an open choice neither requires nor rules out: "no need for", "not necessarily", "not only".
const optional = /\b(?:need(?:s|ed)?|necessar(?:y|ily)|required?|must|ha(?:ve|s) to|only|just|essential|matters?|preference|feelings?|miss|fussed|sure|certain)\b/i;
const openChoice = /\b(?:(?:whether or|if) not|need not)\b(?:\s+\S+){0,2}\s*$/i;
const notNeeded = /^(?:(?:is|are)\s+)?(?:not|isn[’']?t|aren[’']?t)\s+(?:(?:a\s+)?(?:problem|issue|must)|required|needed|necessary|essential)\b/i;
const clauseBreak = /[.;!?,]|(?<!\b(?:any|every|no)thing )\bbut\b|\band\s+(?=only\b)/i;

// "I hate used gear" refuses used; "I hate used car salesmen" does not.
const endsPhrase = /^(?:\s+(?:gear|stuff|units?|items?|listings?|options?|ones?))?\s*(?:$|[.,;:!?()/&]|[-–—]\s|(?:or|and|nor|but|please|thanks|either|altogether|at all|for me)\b)/i;

type Polarity = 'excluded' | 'required' | 'welcomed' | 'optional' | 'stated';

function polarity(before: string, after: string, kind: ComparisonOption['condition'], question: boolean): Polarity {
  if (openChoice.test(before)) return 'optional';
  const [, head, negator, between] = refusing.exec(before) ?? [];
  // "Is used not ok?" asks; it does not refuse.
  if (!negator) return kind !== 'new' && !/^\s*(?:is|are)\s*$/i.test(before) && refusedAfter.test(after) ? 'excluded' : 'stated';
  const denied = cancelled.exec(head!.split(conditionTerms).at(-1)!)?.[0];
  // "Nothing but new" requires it, as does refusing "anything but new". "Anything but used" excludes it.
  // Plain negations count wherever they stand. Refusing verbs need the condition to end its phrase.
  const negation = /^(?:no|not|without|nothing|never|avoid)$/i.test(negator)
    || (/^don[’']?t$/i.test(negator) && /^\s*want\b/i.test(between!));
  if (!negation && (question || !(endsPhrase.test(after) || refusedAfter.test(after)))) return 'stated';
  if (/\b(?:but|except|than)$/i.test(negator)) {
    if (denied && objection.test(denied)) return 'welcomed';
    if (denied || /^nothing/i.test(negator)) return 'required';
    return refusedAfter.test(after) ? 'required' : 'excluded';
  }
  const bare = /^(?:no|not|nothing|never)$/i.test(negator);
  if (denied || (bare && objection.test(between!))) return 'welcomed';
  if (optional.test(between!) || (/^nothing$/i.test(negator) && /^\s*(?:is\s+)?(?:required|needed)\b/i.test(after))) return 'optional';
  // "No new features" and "not new to this" are not about the condition. A misread "no new" hides nearly every listing.
  return kind === 'new' && !endsPhrase.test(after) && !refusedAfter.test(after) ? 'stated' : 'excluded';
}

// The words that govern the text at this point: its own clause, after any condition named earlier in it.
function clauseBefore(prompt: string, index: number): string {
  const clause = prompt.slice(0, index).split(clauseBreak).at(-1)!;
  return clause.split(conditionTerms).at(-1)!;
}

// The conditions that "only" requires. In "not used, new only" the refusal ends at the comma and
// "only" speaks for what follows. In "I don't need new or used only" the refusal covers the whole list.
function onlyThese(prompt: string, match: RegExpExecArray): ComparisonOption['condition'][] {
  const before = clauseBefore(prompt, match.index);
  const denied = denial.test(before);
  const list = match[2] && (denied || refusing.test(before))
    ? match[0].split(/,(?!\s*(?:or|and)\b)/i).at(-1)! : match[0];
  if (denied && list === match[0]) return [];
  const start = match.index + match[0].length - list.length;
  if (usedAsVerb(prompt, start + list.toLowerCase().indexOf('used'))) return [];
  return (list.match(conditionTerms) ?? []).map(requestedCondition);
}

// The policy search leads with whatever the shopper asked about.
function policySearch(prompt: string): string {
  const words = new Set(prompt.match(/\w+/g)?.map(word => word.toLowerCase()));
  const mentions = (...topics: string[]) => topics.some(topic => words.has(topic));
  if (mentions('warranty', 'protection')) return 'warranty returns shipping policy';
  if (mentions('sale', 'deal', 'deals', 'discount')) return 'deals discounts shipping policy';
  return 'shipping returns warranty policy';
}

export function preferences(input: ComparisonRequest) {
  const prompt = text(input.prompt, 600);
  const budgetCents = budget(prompt);
  const required = new Set([...prompt.matchAll(onlyConditions)].flatMap(match => onlyThese(prompt, match)));
  const stated = [...requirements(prompt, [must]), ...requirements(prompt, plain, true)];
  const inRequirement = (index: number) => stated.some(({ span: [start, end] }) => index >= start && index < end);
  const excluded = new Set<ComparisonOption['condition']>();
  const preferred = new Map<ComparisonOption['condition'], string>();
  let listEnd = -1;
  let listPolarity: Polarity = 'stated';
  for (const match of prompt.matchAll(conditionTerms)) {
    if (usedAsVerb(prompt, match.index)) continue;
    const kind = requestedCondition(match[0]);
    const before = prompt.slice(0, match.index).split(clauseBreak).at(-1)!;
    const end = match.index + match[0].length;
    const separator = prompt.slice(listEnd, match.index).trim();
    const listContinues = listEnd >= 0 && /^(?:,|,?\s*(?:or|and))$/i.test(separator);
    // An affirmative predicate or an explicit requirement can start a new request after an exclusion.
    const predicate = prompt.slice(end).split(/[.;!?,]|\bbut\b/i, 1)[0]!.replace(conditionTerms, '').trim();
    const accepted = acceptedCondition.test(predicate) || notNeeded.test(predicate);
    let stated = polarity(before, prompt.slice(end), kind, asked(prompt, match.index));
    // A requirement is not undone by an earlier exclusion in the same clause, as in "nothing less than brand new".
    if (inRequirement(match.index)) continue;
    if (stated === 'stated' && listContinues && !accepted) stated = listPolarity;
    if (stated === 'excluded' || stated === 'required') {
      (stated === 'excluded' ? excluded : required).add(kind);
      listEnd = end;
      listPolarity = stated;
    } else if (stated !== 'optional') {
      if (kind !== 'new') preferred.set(kind, kind === 'open_box' ? 'open box' : match[0]);
    }
  }
  // "I want new, but used is fine" requires nothing.
  for (const { kinds } of stated) {
    if ([...preferred.keys()].every(kind => excluded.has(kind) || kinds.includes(kind))) for (const kind of kinds) required.add(kind);
  }
  if (!required.size && cameraMentions(prompt).requested.some(model => model.newRequired)) required.add('new');
  function accepts(priceCents: number | null, kind: ComparisonOption['condition']): boolean {
    return (priceCents === null || budgetCents === null || priceCents <= budgetCents)
      && (!required.size || required.has(kind)) && !excluded.has(kind);
  }
  // Retailer product pages rarely say "new" in the title. When the shopper requires new items, a page that
  // states no condition can still be linked, but its condition stays unconfirmed and it never sets a price.
  function unconfirmedNew(kind: ComparisonOption['condition']): boolean {
    return kind === 'unspecified' && required.has('new');
  }
  for (const kind of excluded) preferred.delete(kind);
  // A condition both asked for and ruled out is filtered on neither way, and the reading line says so.
  const conflicting = [...required].filter(kind => excluded.has(kind));
  for (const kind of conflicting) { required.delete(kind); excluded.delete(kind); }
  const interpretation = { requiredConditions: [...required], excludedConditions: [...excluded], conflictingConditions: conflicting, budgetCents };
  const labels = [...required].map(kind => kind.replace('_', ' '));
  const condition = required.size
    ? (labels.length > 1 ? `(${labels.join(' OR ')})` : labels[0] ?? '')
    : preferred.get('open_box') ?? preferred.values().next().value ?? '';
  return {
    budgetCents, condition, accepts, unconfirmedNew, interpretation, policy: policySearch(prompt),
    zip: /^\d{5}$/.test(input.zip ?? '') ? input.zip : undefined,
  };
}

type ListingRow = {
  country: Country; title: string; source: string; link: string; listing: ReturnType<typeof interpretListing>;
};

type ListingObservation = ListingRow & { page: URL; eligible: boolean; snippet?: string; unconfirmed?: boolean };

function shoppingObservations(rows: unknown[], card: Card, retailers: ReadonlyMap<string, string>,
  country: Country, targetId?: string): ListingObservation[] {
  const observations: ListingObservation[] = [];
  for (const row of rows) {
    if (!object(row) || typeof row.title !== 'string' || row.title.length > listingTextLimit
      || (typeof row.snippet === 'string' && row.snippet.length > listingTextLimit)) continue;
    const title = text(row.title, listingTextLimit);
    const snippet = text(row.snippet, listingTextLimit);
    const source = text(row.source, 85);
    const link = country === 'US' ? shoppingLink(row.link, source, card.merchant, retailers) : row.link;
    const url = publicLink(link);
    if (!title || !source || typeof link !== 'string' || !url) continue;
    if (country !== 'US' && !regionalProduct(url, country, source)) continue;
    const listing = interpretListing({ country, product: card.productName, title, url, snippet,
      currency: markets[country].currency, priceCents: country === 'US' ? dollars(row.price) : regionalPrice(row.price, country) });
    const eligible = !listing.excluded && (!targetId || catalogSearch(listing.title)?.model === targetId)
      && (country === 'US' || standalone(title, url.pathname));
    observations.push({ country, title, source, link, listing, page: url, eligible });
  }
  return observations;
}

// The offers of one relation, in order, within the places that each group and seller may take.
function withinPlaces(offers: ComparisonOption[]): ComparisonOption[] {
  const places = new Map<string, number>();
  return offers.filter(({ relation, condition, merchant }) => {
    // Used, refurbished and open-box units of the same item have their own places, so they never push out a new one.
    const group = relation === 'matching_title' && !['new', 'unspecified'].includes(condition) ? 'labelled' : 'other';
    const key = `${group} ${normalized(merchant)}`;
    const total = places.get(group) ?? 0;
    const seller = places.get(key) ?? 0;
    if (total >= 4 || seller >= 2) return false;
    places.set(group, total + 1).set(key, seller + 1);
    return true;
  });
}

function optionsFrom(rows: ListingRow[], card: Card, observedAt: string): ComparisonOption[] {
  const anchor = titleKey(card.productName);
  const candidates = rows.flatMap(({ country, title, source: merchant, link: url, listing }): ComparisonOption[] => {
    const { condition, priceCents } = listing;
    if (!priceCents) return [];
    // An open-box unit of the recommended product is still that product. Its condition is shown beside it.
    const relation = listing.relation === 'unresolved'
      ? anchor && itemTitle(title, condition) === anchor ? 'matching_title' : 'alternative'
      : listing.relation;
    if (!relation || (relation === 'alternative' && !catalogSearch(card.productName) && !related(title, card.productName))) return [];
    const fingerprint = JSON.stringify([titleKey(title), normalized(merchant), country, priceCents]);
    return [{
      id: createHash('sha256').update(fingerprint).digest('hex').slice(0, 20),
      title: title.slice(0, 180), merchant, priceCents, currency: markets[country].currency, country, url, relation, condition, observedAt,
    }];
  });
  // One offer can come back from several searches. Prefer the link that opens the retailer's own page.
  const offers = [...Map.groupBy(candidates, offer => offer.id).values()]
    .map(copies => copies.find(copy => !onGoogle(new URL(copy.url))) ?? copies[0]!);
  const byRelation = Map.groupBy(offers, offer => offer.relation);
  return [...withinPlaces(byRelation.get('matching_title') ?? []), ...withinPlaces(byRelation.get('alternative') ?? [])];
}

type MerchantScope = { domain: string; options: ComparisonOption[] };

function merchantScopes(card: Card, options: ComparisonOption[], retailers: ReadonlyMap<string, string>,
  pages: ReadonlyMap<string, ComparisonEvidence> = new Map()): MerchantScope[] {
  const home = publicLink(card.retailerUrl);
  const own = home && officialHost(home, card.merchant) ? [card.merchant] : [];
  const byDomain = Map.groupBy(options, ({ merchant }) => {
    const domain = retailers.get(normalized(merchant)) ?? (merchant.toLowerCase() === card.merchant ? card.merchant : '');
    // The domain goes into a search query, so it must be a plain host name.
    return publicLink(`https://${domain}/`)?.hostname === domain ? domain : '';
  });
  // The card's own merchant, then two more: sellers of the options before those with only a product page.
  const domains = new Set([...own, ...byDomain.keys(), ...pages.keys()]);
  domains.delete('');
  return [...domains].slice(0, own.length + 2).map(domain => ({ domain, options: byDomain.get(domain) ?? [] }));
}
// The same words the prompt matcher knows, as they appear once a title is normalized.
const titleLabel = Object.keys(promptConditions).join('|');
const conditionLabel = new RegExp(`^(?:${titleLabel}) | (?:${titleLabel})$`, 'g');

function itemTitle(value: string, condition: ComparisonOption['condition']): string {
  const name = titleKey(value);
  return condition === 'unspecified' ? name : name.replace(conditionLabel, '').trim();
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december'];
// An end phrase followed by a full date with a four-digit year: MM/DD/YYYY (US order), YYYY-MM-DD or "Month D, YYYY".
const endDate = new RegExp(String.raw`\b(?:ends?|ended|expires?|expired|valid (?:through|thru|until)|through|thru)\s+(?:on\s+)?`
  + String.raw`(?:(\d{1,2})/(\d{1,2})/(\d{4})|(\d{4})-(\d{2})-(\d{2})|(${monthNames.join('|')})\s+(\d{1,2}),?\s+(\d{4}))\b`, 'gi');

function passedEndDate(excerpt: string, nowMs: number): boolean {
  const today = Math.floor(nowMs / 86_400_000) * 86_400_000;
  for (const match of excerpt.matchAll(endDate)) {
    const [year, month, day] = match[3] ? [match[3], match[1], match[2]]
      : match[4] ? [match[4], match[5], match[6]]
      : [match[9], String(monthNames.indexOf(match[7]!.toLowerCase()) + 1), match[8]];
    const date = Date.UTC(Number(year), Number(month) - 1, Number(day));
    const parsed = new Date(date);
    if (parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) continue;
    // More than one full day in the past, so no shopper time zone can still be on that date.
    if (date < today - 86_400_000) return true;
  }
  return false;
}

const returnWords = /\b(?:return|refund|exchange)(?:s|ed)?\b/;
const offerNoun = String.raw`\b(?:coupons?|promo codes?|discounts?|clearance|special offers?)\b`;
// Up to three words between the verb and the offer noun; a decimal amount such as 20.00 is one word.
const offerAction = new RegExp(String.raw`\b(?:use|apply|redeem|claim|get|receive|enjoy|take|save)(?: (?:\d+(?:\.\d+)?|\w+)){0,3} ${offerNoun}`);
const offerStatus = new RegExp(String.raw`${offerNoun} (?:(?:is|are|now) )*(?:available|offered|active|valid)\b`);

function affirmativeOffer(excerpt: string, nowMs: number): boolean {
  if (passedEndDate(excerpt, nowMs)) return false;
  // Keep the sentence terminator for questions and keep decimal percentages with their qualifiers.
  const sentences = excerpt.split(/(?<=[!?;])|(?<=\.)(?!\d)/);
  return sentences.some((sentence, index) => {
    if (sentence.endsWith('?')) return false;
    // An adjacent notice can withdraw the preceding offer without invalidating a later one.
    if (/^\s*(?:(?:this|that|the) )?(?:offer|deal|coupon|discount|promotion|promo code|it) (?:(?:has|is|now|already) )*expired\b/i.test(sentences[index + 1] ?? '')) return false;
    const words = sentence.toLowerCase().replace(/[^\p{L}\d%.]+/gu, ' ').trim();
    if (returnWords.test(words) || /\b(?:no|not|never|without|cannot|(?:can|couldn|didn|doesn|don|isn|aren|won|wasn|weren|wouldn) t|except|unavailable|unable|fail(?:s|ed)?|ineligible|exclu(?:des?|ded|ding|sions?)|expired)\b/.test(words)) return false;
    return /\b\d+(?:\.\d+)? *% *(?:off|discount)\b/.test(words) || offerAction.test(words) || offerStatus.test(words);
  });
}

// Threads written by shoppers, and storefronts for other countries, are not the US retailer's own terms.
// A help centre such as support.example.com/en-gb/ names the language of its articles, not a country.
const shopperThread = /^(?:discussions?|forums?)\.|\/(?:discussions?|forums?|t5|threads?)\//i;
const helpCentre = /^(?:help|support)\.|\/(?:hc|help|support)\//i;
const otherStorefront = new RegExp(String.raw`^(?:au|ca|de|eu|fr|ie|it|jp|nz|uk)\.|/(?:au|eu|gb|ie|jp|nz|uk`
  + String.raw`|(?:da|de|en|es|fr|it|ja|nl|no|pl|pt|sv)[-_](?:at|au|be|ca|ch|de|dk|es|eu|fr|gb|ie|it|jp|nl|no|nz|pl|pt|se|uk))(?:/|$)`, 'i');

const pickupRuledOut = /\b(?:not|never|cannot|no longer|(?:can|don|doesn|isn|aren|won) t|unavailable|unable|ineligible|suspended|discontinued)\b|\bno (?:(?:in )?store|curbside) pickup\b/;

// Pickup counts only from sentences that do not rule it out.
function describesPickup(excerpt: string): boolean {
  const terms = excerpt.split(/(?<=[.!?;])\s/).map(normalized).filter(sentence => !pickupRuledOut.test(sentence)).join(' ');
  return /\b(?:store pickup|curbside pickup|pick up at)\b/.test(terms)
    && /\b(?:available|eligible|pick up at|ready|select|offered)\b/.test(terms);
}

type PolicyField = keyof typeof unknowns;
const policyFields = Object.keys(unknowns) as PolicyField[];

function unconfirmed(merchant: string, field: PolicyField): ComparisonEvidence {
  return { merchant, field, status: 'needs_confirmation', text: unknowns[field], url: null };
}

// Phrases as they read once a page is normalized.
const anyOf = (...phrases: string[]) => new RegExp(String.raw`\b(?:${phrases.join('|')})\b`);
const wording = {
  privacy: anyOf('privacy', 'cookie', 'cookies'),
  warranty: anyOf('warranty', 'warranties'),
  cover: anyOf('warranty', 'warranties', 'coverage', 'guarantee', 'guarantees'),
  salesTax: anyOf('sales tax', 'sales taxes', 'tax at checkout', 'taxes at checkout', 'applicable taxes'),
  importTax: anyOf('import', 'imports', 'imported', 'customs', 'canada', 'canadian'),
  stock: anyOf('in stock', 'out of stock', 'available to order', 'sold out'),
  shipping: anyOf('domestic shipping', 'free shipping', 'shipping rate', 'shipping rates', 'delivery option', 'delivery options',
    'ship within', 'ships within'),
  sendingBack: anyOf('return shipping', 'shipping on return', 'shipping on a return', 'shipping on your return', 'ship it back'),
};

type PolicyPage = {
  surface: string; excerpt: string; terms: string; condition: ComparisonOption['condition'];
  isItem: boolean; isPromotion: boolean; aboutReturns: boolean;
};

// What a page has to say to settle a field, and the sentence shown for it. The sentence is ours, never the page's.
const publishedFacts: { field: PolicyField; text: string; stated: (page: PolicyPage, nowMs: number) => boolean }[] = [
  { field: 'returns', stated: page => page.aboutReturns && returnWords.test(page.terms),
    text: 'The retailer publishes return terms, which can limit or rule out returns. Check the item-specific window, fees, and exceptions.' },
  { field: 'warranty', stated: page => wording.warranty.test(page.surface) && wording.cover.test(page.terms),
    text: 'The retailer publishes warranty information, which can limit or rule out cover. Confirm product and seller eligibility.' },
  { field: 'tax', stated: page => wording.salesTax.test(page.terms) && !wording.importTax.test(page.terms),
    text: 'The retailer discusses sales tax. Get a checkout quote for the destination.' },
  { field: 'deals', stated: (page, nowMs) => !page.aboutReturns && (page.isPromotion || page.isItem) && affirmativeOffer(page.excerpt, nowMs),
    text: 'The retailer advertises a promotion. Check in its cart whether this item and order qualify.' },
  { field: 'online_availability', stated: page => page.isItem && wording.stock.test(page.terms),
    text: 'An indexed item page mentions availability, in stock or sold out. Confirm current online stock on that page.' },
  { field: 'condition', stated: page => page.isItem && page.condition !== 'unspecified',
    text: 'The item title states a condition. Confirm the variant and what is included on the product page.' },
  { field: 'pickup', stated: page => !page.aboutReturns && describesPickup(page.excerpt),
    text: 'The retailer describes pickup. Confirm store stock and timing before you travel.' },
  { field: 'delivery', stated: page => !page.aboutReturns && wording.shipping.test(page.terms) && !wording.sendingBack.test(page.terms),
    text: 'The retailer describes shipping terms, which can limit or rule out delivery. Confirm the cost and arrival date for the destination.' },
];

function evidenceFor(scope: MerchantScope, rows: unknown[], nowMs: number): ComparisonEvidence[] {
  const policy = new Map<ComparisonEvidence['field'], ComparisonEvidence>();
  for (const row of rows) {
    const url = object(row) ? publicLink(row.link) : null;
    if (!object(row) || !url || !officialHost(url, scope.domain)) continue;
    const title = retailerPageTitle(text(row.title, 200), scope.domain);
    const excerpt = text(row.snippet, 500);
    if (!title || !excerpt) continue;
    const address = url.hostname + url.pathname;
    if (shopperThread.test(address) || (otherStorefront.test(address) && !helpCentre.test(address))) continue;
    const surface = normalized(`${url.pathname} ${title}`);
    // Links strung together with three separators or more are a navigation menu, not a statement.
    const isMenu = /(?:·[^·]*){3}/.test(excerpt);
    if (isMenu || wording.privacy.test(surface)) continue;
    const condition = productCondition(title);
    const name = itemTitle(title, condition);
    const isItem = name !== '' && scope.options.some(option => {
      if (name !== itemTitle(option.title, option.condition)) return false;
      const listingUrl = new URL(option.url);
      // When Shopping points to the retailer, the URL can select a configuration even if the title does not.
      if (officialHost(listingUrl, scope.domain)) {
        return url.href === listingUrl.href
          && (condition === option.condition || condition === 'unspecified' || option.condition === 'unspecified');
      }
      return condition === option.condition;
    });
    const heading = normalized(title);
    const isPolicy = /^(?:(?:our|customer|store|in store|order|domestic|online|curbside|sales) )*(?:polic(?:y|ies)|returns?|refunds?|exchanges?|shipping|delivery|pickup|warrant(?:y|ies)|help|faq|support|terms|tax(?:es)?)\b/.test(heading);
    const isPromotion = /^(?:(?:current|online|store|weekly|exclusive) )?(?:deals?|promotions?|coupons?|discounts?|clearance|special offers?)(?: (?:and|deals?|promotions?|coupons?|discounts?|offers?|terms|policy))*$/.test(heading);
    if (!isItem && (condition !== 'unspecified' || (!isPolicy && !isPromotion))) continue;
    const page = { surface, excerpt, terms: normalized(excerpt), condition, isItem, isPromotion, aboutReturns: returnWords.test(surface) };
    // The first page that settles a field speaks for it.
    for (const { field, text: fact, stated } of publishedFacts) {
      if (policy.has(field) || !stated(page, nowMs)) continue;
      policy.set(field, { merchant: scope.domain, field, status: 'published', text: fact, url: url.href });
    }
  }
  return policyFields.map(field => policy.get(field) ?? unconfirmed(scope.domain, field));
}
// Give up on a body without waiting for the provider to agree.
function discard(body: { cancel(): Promise<void> } | null) {
  void body?.cancel().catch(() => {});
}

export async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) {
    discard(response.body);
    throw new Error('Comparison provider unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = '';
  let size = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > responseLimit) {
        discard(reader);
        throw new Error('Comparison response too large');
      }
      body += decoder.decode(part.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(body + decoder.decode());
}

const sampleFacts = new Map<PolicyField, string>([
  ['delivery', 'Example data. This sample retailer describes its delivery options.'],
  ['returns', 'Example data. This sample retailer describes its return terms.'],
]);

export const fixtureComparison: ComparisonAdapter = async (card, input) => {
  const { accepts, interpretation } = preferences(input);
  const [matchingCents, alternativeCents] = catalogSearch(card.productName) ? [240000, 189900] : [14900, 9900];
  const sample = { currency: 'USD', observedAt: '2026-01-01T00:00:00.000Z' } as const;
  const matching: ComparisonOption = {
    ...sample, id: 'example-matching', relation: 'matching_title', title: card.productName, condition: 'unspecified',
    priceCents: matchingCents, merchant: 'example.com', url: 'https://example.com/sample-listing',
  };
  const alternative: ComparisonOption = {
    ...sample, id: 'example-alternative', relation: 'alternative', title: `Example alternative: ${category(card.productName)}`,
    condition: 'open_box', priceCents: alternativeCents, merchant: 'example.org', url: 'https://example.org/sample-alternative',
  };
  const evidence = policyFields.map((field): ComparisonEvidence => {
    const fact = sampleFacts.get(field);
    if (!fact) return unconfirmed('example.com', field);
    return { merchant: 'example.com', field, status: 'published', text: fact, url: `https://example.com/sample-${field}` };
  });
  return {
    mode: 'fixture', options: [matching, alternative].filter(option => accepts(option.priceCents, option.condition)), evidence, interpretation,
    notice: 'Example data. These listings and prices are samples. Verify real checkout totals with each retailer.',
  };
};
// Keep search results separate from structured Shopping rows. In particular,
// never consume provider-supplied merchant, price or link fields here.
function productObservations(rows: unknown[], card: Card, intent: ReturnType<typeof preferences>,
  retailers: ReadonlyMap<string, string>, { country, card: target }: Target, focused: boolean): ListingObservation[] {
  const observations: ListingObservation[] = [];
  const domains = new Set([card.merchant, ...retailers.values()]);
  for (const row of rows) {
    if (!object(row) || typeof row.url !== 'string' || typeof row.title !== 'string' || row.title.length > 180
      || typeof row.snippet !== 'string' || row.snippet.length > listingTextLimit) continue;
    const url = publicLink(row.url);
    if (!url) continue;
    const domain = url.hostname.replace(/^(?:www|us)\./, '');
    if (country === 'US' ? !domains.has(domain) || !directProduct(url, target.retailerUrl) : !regionalProduct(url, country)) continue;
    const raw = text(row.title, 180);
    const priceCents = country === 'US' ? dollars(snippetPrice(raw, url.pathname, row.snippet)) : regionalPrice(row.snippet, country);
    const listing = interpretListing({ country, product: card.productName, title: raw, url, snippet: row.snippet,
      currency: markets[country].currency, priceCents: country !== 'US' && intent.budgetCents !== null ? null : priceCents });
    const { title } = listing;
    const matches = standalone(title, url.pathname) && !listing.excluded
      && (!focused || catalogSearch(title)?.model === target.id)
      && (catalogSearch(card.productName) || related(title, card.productName));
    const { condition, snippetCondition } = listing;
    const accepted = intent.accepts(null, condition);
    const unconfirmed = !accepted && intent.unconfirmedNew(condition);
    const eligible = matches && (accepted || unconfirmed)
      && (snippetCondition === 'unspecified' || intent.accepts(null, snippetCondition));
    observations.push({ country, title, source: domain, link: row.url, page: url, listing, snippet: row.snippet, eligible, unconfirmed });
  }
  return observations;
}

function productResults(observations: ListingObservation[], conflicting: ReadonlySet<ListingObservation>,
  card: Card, { country, card: target }: Target) {
  const pages = new Map<string, ComparisonEvidence>();
  const scarlett = normalized(card.productName).match(/\bscarlett (?:solo|2i2|4i4|8i6|16i16|18i20)\b/)?.[0];
  // Only an explicitly requested alternative can contribute its own unpriced page.
  const alternative = target.id !== card.id;
  const listings: ListingObservation[] = [];
  for (const { rows: group } of groupListingsByPage(observations)) {
    const item = group.find(row => row.eligible);
    if (!item) continue;
    const conflict = conflicting.has(item);
    if (!conflict && !item.unconfirmed && item.listing.priceCents) {
      listings.push(item);
      continue;
    }
    if (pages.has(item.source) || (item.listing.relation === 'alternative') !== alternative) continue;
    if (!scarlett && item.listing.relation === 'unresolved' && titleKey(item.title) !== titleKey(card.productName)) continue;
    if (item.listing.relation === 'unresolved' && mixedModels(`${card.productName} ${item.title} ${item.page.pathname}`)) continue;
    if (scarlett && !normalized(item.title).includes(scarlett)) continue;
    const saleWarning = group.find(row => row.listing.saleWarning)?.listing.saleWarning;
    const warning = (conflict ? 'Search results conflict for this page. ' : '')
      + (saleWarning ? `The search mentions a ${saleWarning === 'rental' ? 'rental' : 'possible import'}. ` : '');
    const currency = markets[country].currency;
    const label = alternative ? 'Alternative · ' : '';
    pages.set(item.source, {
      merchant: item.source, field: 'product_page', status: 'published', url: item.link,
      country, currency, relation: alternative ? 'alternative' : 'matching_title',
      text: `${label}${country} · ${currency} · ${item.title}. ${warning}` + (item.unconfirmed
        ? 'The page title states no condition. Confirm it is new, and check the exact configuration and current price on the retailer’s page.'
        : 'Check the exact configuration and current price on the retailer’s page.'),
    });
  }
  return { listings, pages };
}

export function createLiveComparison(
  key: string, {
    provider = 'perplexity', fetch: fetchProvider = globalThis.fetch, now = Date.now, retailers: sellers = retailerDomains,
  }: { provider?: 'perplexity' | 'serper'; fetch?: typeof fetch; now?: () => number; retailers?: ReadonlyMap<string, string> } = {},
): ComparisonAdapter {
  const credential = key.trim();
  const perplexity = provider === 'perplexity';
  const retailers = perplexity ? new Map([...sellers.values()].map(domain => [normalized(domain), domain])) : sellers;
  return async (card, input) => {
    const intent = preferences(input);
    const { interpretation } = intent;
    if (!credential) {
      const evidence = merchantScopes(card, [], retailers).flatMap(scope => evidenceFor(scope, [], now()));
      return { mode: 'live', options: [], evidence, interpretation, notice: 'Live comparison is unavailable.' };
    }
    const targets = comparisonTargets(card, input.prompt);
    if (!targets.length) return { mode: 'live', options: [], evidence: [], interpretation, notice: 'No supported model or market matches these preferences. Choose a model or market and try again.' };
    const focused = targets.length > 1 || targets[0].country !== 'US' || targets[0].exactModelOnly === true;
    const profile = catalogSearch(card.productName);
    let alternatives = [category(card.productName), intent.condition].filter(Boolean).join(' ');
    if (intent.budgetCents !== null) alternatives += ` under $${(intent.budgetCents / 100).toFixed(2)}`;
    const policy = intent.zip ? `${intent.policy} store pickup ${intent.zip}` : intent.policy;
    const signal = AbortSignal.timeout(actionTimeoutMs);

    async function query(q: string, kind: 'shopping' | 'organic', deadline: AbortSignal, country: Country = 'US'): Promise<unknown[]> {
      const endpoint = perplexity ? perplexitySearch : kind === 'shopping' ? SHOPPING : SEARCH;
      const response = await fetchProvider(endpoint, {
        method: 'POST', redirect: 'error', signal: deadline,
        headers: perplexity ? { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` }
          : { 'Content-Type': 'application/json', 'X-API-KEY': credential },
        body: JSON.stringify(perplexity ? { query: q, country, max_results: 12 } : { q, gl: country.toLowerCase(), hl: country === 'DE' ? 'de' : 'en', num: 12 }),
      });
      const data = await boundedJson(response);
      const found = object(data) && data.error == null ? data[perplexity ? 'results' : kind] : undefined;
      if (!Array.isArray(found)) throw new Error('Invalid comparison response');
      const rows: unknown[] = found.slice(0, perplexity ? 12 : 24);
      if (!perplexity || kind === 'shopping') return rows;
      return rows.filter(object).map(({ title, snippet, url }) => ({ title, snippet, link: url }));
    }

    const shoppingSignal = AbortSignal.any([signal, AbortSignal.timeout(shoppingTimeoutMs)]);
    const searches = targets.flatMap(({ card: target, country }) => {
      const product = text(target.productName, 120).replace(/[^\p{L}\d-]+/gu, ' ').trim();
      const variant = profile?.kind === 'camera' ? 'body only' : profile?.kind === 'keyboard' ? '73 hammer action' : '';
      const exact = [product, variant, intent.condition].filter(Boolean).join(' ');
      const sites = country === 'US' ? profile?.sites ?? productSites : `site:${markets[country].domain}`;
      const terms = focused || alternatives === exact ? [exact] : [exact, alternatives];
      const suffix = perplexity ? ` price ${markets[country].currency} buy ${sites}` : country === 'US' ? '' : ` ${sites}`;
      return terms.map(q => query(q + suffix, 'shopping', shoppingSignal, country));
    });
    const shopping = await Promise.allSettled(searches);
    const observationsByTarget = targets.map((target, index) => {
      const responses = focused ? [shopping[index]] : shopping;
      const rows = responses.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      return perplexity ? productObservations(rows, card, intent, retailers, target, focused)
        : shoppingObservations(rows, card, retailers, target.country, focused ? target.card.id : undefined);
    });
    // Search slots stay tied to their own responses, but a URL can conflict across slots in the same market.
    const byMarket = Map.groupBy(observationsByTarget.flat(), row => row.country);
    const conflicting = new Set([...byMarket.values()].flatMap(observations =>
      groupListingsByPage(observations).flatMap(({ rows, conflict }) => conflict ? rows : [])));
    const groups = targets.map((target, index) => {
      const observations = observationsByTarget[index];
      if (perplexity) return productResults(observations, conflicting, card, target);
      const listings = groupListingsByPage(observations).flatMap(({ rows }) => {
        const item = rows.find(row => row.eligible && !conflicting.has(row));
        return item ? [item] : [];
      });
      return { listings, pages: new Map<string, ComparisonEvidence>() };
    });
    // Give each named model/market a turn before one seller or model exhausts a display limit.
    const choices = groups.map(group => group.listings.filter(({ country, listing }) =>
      (country === 'US' || intent.budgetCents === null) && listing.priceCents && intent.accepts(listing.priceCents, listing.condition)));
    const rows: ListingRow[] = [];
    for (let i = 0; choices.some(items => i < items.length); i++) {
      for (const items of choices) if (items[i]) rows.push(items[i]);
    }
    const options = optionsFrom(rows, card, new Date(now()).toISOString());
    const pages = groups[0].pages;
    const scopes = targets.some(target => target.country === 'US')
      ? merchantScopes(card, options, retailers, pages) : [];
    // Pages and prices came from the same search, before the separate policy lookup.
    const observedAt = options[0]?.observedAt ?? new Date(now()).toISOString();
    const sites = scopes.map(scope => `site:${scope.domain}`).join(' OR ');
    const scopeQuery = scopes.length > 1 ? `(${sites})` : sites;
    const [research] = scopes.length && shopping.length < 3
      ? await Promise.allSettled([query(`${scopeQuery} ${policy}`, 'organic', signal)]) : [];
    const answers = Map.groupBy(research ? [...shopping, research] : shopping, result => result.status);
    if (!answers.has('fulfilled')) throw new Error('Comparison provider unavailable');
    const sources = research?.status === 'fulfilled' ? research.value : [];
    const evidenceRows = perplexity ? [...sources, ...groups.flatMap(group => group.listings)] : sources;
    const evidence = scopes.flatMap(scope => {
      const page = focused ? undefined : pages.get(scope.domain);
      const facts = evidenceFor(scope, evidenceRows, now());
      return page ? [{ ...page, observedAt }, ...facts] : facts;
    });
    if (focused) {
      for (const group of groups) {
        const page = group.pages.values().next().value;
        if (page) evidence.push({ ...page, observedAt });
      }
    }
    const foreign = targets.some(target => target.country !== 'US');
    const foundPages = !options.length && evidence.some(row => row.field === 'product_page');
    const notice = [
      answers.has('rejected') && 'Some live sources were unavailable.',
      !options.length && !foundPages && 'No usable live listings were found.',
      foundPages ? 'Perplexity Search found product pages. Check prices and availability directly with each seller.'
        : (perplexity ? 'Prices from Perplexity Search snippets may be outdated.' : 'Google Shopping listing prices can change.')
          + ' Confirm exact configuration, inventory, shipping, tax, and final checkout total with the retailer.',
      shopping.length === 3 && 'All three searches covered products. Check retailer policies separately.',
      foreign && 'Foreign listings do not establish US delivery, import costs, warranty or price-match eligibility.',
      foreign && intent.budgetCents !== null && 'Foreign prices are withheld for a US dollar budget.',
    ].filter(Boolean).join(' ');
    return { mode: 'live', options, evidence, interpretation, notice };
  };
}
