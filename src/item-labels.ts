import { planLabel } from './price-context.ts';

// What a listing title sells when it is not the item itself: its empty box, a unit for parts, a manual, a
// protection plan or an accessory. The browser and case searches read these through the listing rules, and
// seller page names through the variant check. A shopper who asked for that very thing keeps the listing.

// "Box only" must end its phrase ("box only opened once" says something else), and a box that comes "with" an
// item, or an item that is "new in box", is not a box on its own.
const only = String.raw`(?=\s*(?:$|[^\p{L}\p{N}\s]|(?:no|for)\b))`;
const notOnlyABox = String.raw`(?<!\b(?:with|includes?|including|in|open|opened|new)\s(?:(?:the|its|original|retail)\s){0,2})`;
const emptyBox = new RegExp(String.raw`\bempty (?:(?:retail|original|gift) )?(?:box|packaging)\b`
  + String.raw`|${notOnlyABox}\b(?:box|packaging) only${only}`
  + String.raw`|(?<!\b(?:with|includes?|including) )\bonly the (?:(?:original|retail|empty) )?(?:box|packaging)${only}`
  // "Box, manual and strap only", "original box and inserts only (no camera)".
  + String.raw`|${notOnlyABox}\b(?:box|packaging)(?:,? (?:(?:and|&) )?(?:inserts?|instructions?|manuals?|papers?|paperwork|straps?))+ only${only}`
  + String.raw`|\b(?:box|packaging)\b[^|]{0,40}\bno (?:camera|console|unit|device|headphones|bricks|item|product)\b(?!\s+(?:strap|bag|case|cap|charger|lens))`
  + String.raw`|\b(?:bo[iî]te vide|scatola vuota|solo scatola|caja vac[ií]a|leerkarton|leere (?:ovp|verpackung)|nur (?:die )?(?:ovp|verpackung))(?!\p{L})`, 'iu');
// A toolbox or organiser is "for parts, bits and fasteners".
const forParts = new RegExp(String.raw`(?<!\b(?:toolbox|organi[sz]er|bins?|storage|trays?|drawers?) )\bfor (?:(?:spare )?parts|spares)(?=\s*(?:$|[^\p{L}\p{N}\s]|(?:or|and|only|not)\b))`
  + String.raw`|\bparts only\b|\bspares ?(?:or|and|\/|&) ?repairs?\b|\b(?:not working|non[- ]working|does not work|doesn['’]t work)\b`
  + String.raw`|[([]\s*(?:broken|faulty|defective)\b|^\s*spares\s*:`
  + String.raw`|\b(?:does not|doesn['’]t|will not|won['’]t|not) (?:turn(?:ing)?|power(?:ing)?) on\b`, 'iu');

// A manual named for what it is. "User and service manual" is one manual.
const booklet = String.raw`(?:(?:user|instructions?|owner(?:['’]?s)?|service|repair|operating|operation|quick[- ]start)(?: (?:and|&))? )+(?:manual|guide|handbook)`
  + String.raw`|(?:reference|printed) manual|manual(?= (?:only\b|for\b)| \(?pdf\b)`;
// Something sold to go with the item. It must be the last word of its phrase: a "water filter pitcher" is a pitcher.
const phraseEnd = String.raw`(?=\s*(?:$|[()\[\]|,:]|[-–—]\s|(?:for|fits|compatible)\b))`;
const accessory = String.raw`(?:(?:dust|protective|silicone|carry(?:ing)?|travel) (?:covers?|cases?)|decksaver(?: cover)?|screen protectors?|lens caps?`
  + String.raw`|(?:vinyl|skin) decals?|decal stickers?|(?:descaling|cleaning|service|repair|maintenance|accessory|seal|gasket) (?:kits?|solutions?|tablets?)`
  + String.raw`|spare parts?|replacement (?!(?:warranty|guarantee|policy)\b)(?:[\p{L}\p{N}-]+ ){0,2}?\p{L}+)${phraseEnd}`;
// A plan that is only on offer ("Care Plan Eligible") comes beside the item.
const plan = String.raw`(?:${planLabel}|extended warrant(?:y|ies)|warranty (?:plan|extension)s?)(?!\p{L}|\s+(?:eligible|available|offers?|offered)\b)`;
const download = String.raw`pdf download|replica(?![ -](?:jerseys?|shirts?|kits?)\b)`;
const extras = new RegExp(String.raw`\b(?:${booklet}|${plan}|${download}|${accessory})`, 'giu');
// Several of the item at one price.
const units = /\(\s*([2-9]|[1-9]\d{1,2})[ -]?pack\s*\)|\blot of ([2-9]|[1-9]\d{1,2})\b/i;

// An item that is never itself a manual (a camera, a keyboard, an interface): a title or slug ending in
// "manual" sells the booklet. "Manual focus" and a "semi-automatic/manual" machine do not end that way.
const lastManual = /(?<![/-])(?<!\b(?:semi[- ]?automatic|fully|auto) )\bmanual\b(?=\s*(?:$|[()\[\]|]|[-–—]\s))/giu;
// The word right after the item's name sells something for it: "ESP-900XL cover". A catalog camera, keyboard or
// interface is never one of these, and an item outside the catalog is not when its own name ends there.
const afterName = (nouns: string, end = '') => new RegExp(
  String.raw`^[\s:,|–—-]*(?:(?:leather|official|genuine) )?(?:${nouns})s?(?=\s*(?:$|[()\[\]|${end}]|[-–—]\s|for\b))`, 'iu');
const catalogTrailing = afterName('cover|case|skin|sleeve|strap|stand|remote(?: control)?|(?:battery )?(?:charger|grip)|batter(?:y|ie)|(?:lens )?filter'
  + '|(?:(?:ac|dc) )?power (?:supply|supplie|adapter|cord|cable)|(?:ac|dc) adapter|(?:(?:usb(?:-[abc])?|hdmi|charging) )?cable');
// Parts that are not a product of their own under the item's name or model code, so a comma can follow them.
// "Battery", "charger", "charging cable" and "headphone stand" are left out: "Anker 737 Charger" is the product.
const parts = 'portafilter|water tank|drip tray|power cord|gasket|steam wand|(?:grinder )?burr(?: set)?|filter basket|accessor(?:y|ies) kit'
  + '|ear ?(?:pad|cushion)(?: cushion)?|display (?:case|stand)|(?:led )?light(?:ing)? kit|instructions|wall dock|attachments|roller head';
const trailing = afterName('cover|case|skin|sleeve|decal|sticker|strap|manual|warranty|carry bag|carrying bag|stand|accessories');
const trailingPart = afterName(parts, ',');
// "Descaling kit for …", "Gasket fits …": something else, sold for the item.
const madeFor = /(?<![\p{L}\p{N}])(?:for|fits|compatible with|(?:designed|made) (?:for|to fit)|works with) (?:(?:the|your|a|an) )?/giu;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bounded = (source: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${source})(?![\p{L}\p{N}])`, 'iu');

const spelled = (partNumber: string | undefined) => {
  const code = partNumber?.replace(/[^\p{L}\p{N}]/gu, '');
  return code ? [[...code].map(escape).join(String.raw`[\s./_-]?`)] : [];
};
const phrase = (tokens: string[]) => tokens.map(escape).join(String.raw`[\s_-]*`);

/** Where the requested item's name or part number ends in the title, or -1 when the title does not show it. */
function itemEnd(title: string, request: string, partNumber?: string): number {
  const tokens = request.trim().split(/\s+/);
  const names = spelled(partNumber);
  // A case can describe the item further than a seller does, so shorter openings of the name count too.
  for (let length = tokens.length; length >= Math.min(2, tokens.length); length--) names.push(phrase(tokens.slice(0, length)));
  return endOf(title, names);
}

function endOf(title: string, names: string[]): number {
  for (const name of names) {
    const match = bounded(name).exec(title);
    if (match) return match.index + match[0].length;
  }
  return -1;
}

// A code with letters and digits names a model on its own ("Battery for WH-1000XM5"). "1080p" is a measure.
const measure = /^\d+(?:p|k|hz|ghz|v|w|mah|gb|tb|mm|cm|inch)$/i;
const modelCodes = (request: string) => request.split(/\s+/)
  .filter(word => word.length >= 5 && /\p{L}/u.test(word) && /\d/.test(word) && !measure.test(word));

const lastWord = (value: string) => value.match(/\p{L}+/gu)?.at(-1);

/** Whether the title sells something made for the requested item, named by its part number, model code or first two words. */
function soldForItem(title: string, request: string, partNumber?: string): boolean {
  if (/\bfor\b/i.test(request)) return false;
  const sources = [...spelled(partNumber), ...modelCodes(request).flatMap(spelled), phrase(request.trim().split(/\s+/).slice(0, 2))];
  const names = sources.map(bounded);
  // Sticky, so a name is tried only where "for" ends and a long title is not searched again from every one.
  const here = names.map(name => new RegExp(name.source, 'iuy'));
  const named = Math.min(...names.map(name => { const found = name.exec(title); return found ? found.index + found[0].length : Infinity; }));
  for (const match of title.matchAll(madeFor)) {
    const at = match.index + match[0].length;
    // An item named before "for" is the thing sold: "ESP-900XL, the machine for Acme ESP-900XL owners".
    if (named <= match.index || !here.some(name => { name.lastIndex = at; return name.test(title); })) continue;
    const before = title.slice(0, match.index);
    if (/\b(?:prices?|deals?|shop|buy|offers?)\s*$/i.test(before)) continue;
    // The requested words in another order: "Mario Kart 8 for Nintendo Switch".
    const words = before.match(/[\p{L}\p{N}]+/gu);
    if (words?.every(word => asks(request, word))) continue;
    const head = /(?<!\p{L})\p{L}+$/u.exec(words?.at(-1) ?? '')?.[0];
    if (!head || !asks(request, head)) return true;
  }
  return false;
}

const singular = (word: string) => word.toLowerCase().replace(/(?<=\p{L}{3})s$/u, '');
const synonyms = [['manual', 'guide', 'handbook', 'download'], ['cover', 'decksaver'], ['warranty', 'plan', 'protection', 'coverage', 'care'],
  ['light', 'lighting'], ['accessory', 'accessorie']];

/** Whether the requested name asks for what this word names, so a listing of it is the item. */
export function asks(request: string, word: string): boolean {
  const wanted = singular(word);
  const words = synonyms.find(group => group.includes(wanted)) ?? [wanted];
  return (request.match(/[\p{L}\p{N}]+/gu) ?? []).some(entry => words.includes(singular(entry)));
}

const comesWith = /\b(?:with|includes?|including|incl|inc|comes|bundled|bundle|complete|free|bonus|boxed?|and)\b|\bw\/|[+&]/i;
// "Stand (not included)", "battery (included)": the item is what is sold.
const besides = /^[\s([–—-]*(?:(?:is|are) )?(?:(?:not )?included|sold separately)(?=\s*(?:$|[)\]|]))/i;
const rightBefore = /\bin(?: (?:a|an|its))?\s*$|\bplus(?: (?:free|a|an|the))?\s*$/i;

/** Where the title begins to list what comes with the item it named, or Infinity. */
function listStart(title: string, end: number): number {
  const rest = end < 0 ? '' : title.slice(end);
  const kind = /\p{L}{3}/u.exec(rest);
  // Words for what the item is, then a comma, begin a list of what comes with it.
  const comma = kind ? rest.indexOf(',', kind.index + 3) : -1;
  const joined = comesWith.exec(rest);
  return Math.min(comma < 0 ? Infinity : end + comma + 1, joined ? end + joined.index + joined[0].length : Infinity);
}

/**
 * Reads whether the words around a mention say it comes along with the item ("with manual", "dust cover
 * included"). What follows the item's name is searched once, not from every mention, so a long title of
 * mentions costs no more than its length.
 */
function bundling(title: string, end: number) {
  const listed = listStart(title, end);
  return (start: number, length: number): boolean => {
    if (/^[\s)\]]*(?:(?:is|are) )?(?:included|inside|incl\b)|^\s*[+&]\s/i.test(title.slice(start + length))
      || besides.test(title.slice(start + length))) return true;
    const afterItem = end >= 0 && end <= start;
    const before = title.slice(Math.max(afterItem ? end : 0, start - 40), start);
    return (afterItem ? listed <= start : comesWith.test(before)) || rightBefore.test(before);
  };
}

/** Whether a title, or a catalog product's URL slug, sells something other than the requested item. */
export function notTheItem(name: string, request: string, partNumber?: string, catalog = false): boolean {
  const title = name.normalize('NFC');
  // The box and a unit for parts are never a complete product with something added, so nothing bundles them.
  if (!/\b(?:box|packaging) only\b|\bempty box\b/i.test(request) && emptyBox.test(title)) return true;
  if (!/\b(?:parts|spares|repair)\b/i.test(request) && forParts.test(title)) return true;
  if (soldForItem(title, request, partNumber)) return true;
  const end = itemEnd(title, request, partNumber);
  const mentions = [...title.matchAll(extras), ...(catalog ? title.matchAll(lastManual) : [])];
  const after = end < 0 ? null : (catalog ? catalogTrailing : trailing).exec(title.slice(end));
  if (after) mentions.push(Object.assign(after, { index: end }));
  if (!catalog) {
    // "Breville BES870XL drip tray" shortens "Breville Barista Express BES870XL". Only a part follows a code
    // alone, because "Pelican 1535AIR Case" is the item, and the code does not begin a list of what is included.
    const at = end < 0 ? endOf(title, modelCodes(request).flatMap(spelled)) : end;
    const part = at < 0 ? null : trailingPart.exec(title.slice(at))?.[0];
    // A request for a "building kit" does not ask for a "light kit", but one for a "light kit" asks for an "LED light kit".
    const asked = part && (/\bkits?\s*$/i.test(part) ? part.match(/(?!(?:led|leather|official|genuine)\b)\b\p{L}+/giu)! : [lastWord(part)!]).every(word => asks(request, word));
    if (part && !asked && !besides.test(title.slice(at + part.length))) return true;
  }
  const bundled = bundling(title, end);
  return mentions.some(mention => !asks(request, lastWord(mention[0])!) && !bundled(mention.index, mention[0].length));
}

// Words that name another model when they follow a word of the requested name.
const modelWord = /^(?:pro|max|plus|ultra|mini|lite|ti|super|se|i{2,3}|iv|vi{1,3}|ix)$/;
// "Ultra HD", "Mini LED": a feature, not a model.
const feature = /^(?:ultra (?:hd|uhd|wide|short|retina)|mini (?:led|usb|hdmi|displayport))$/;
const generation = ['', '', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix'];
// A size keeps its decimal, fraction, range or symbol, so none of its digits stands alone: 5.7, 3/8, 4-6, 8".
const modelWords = /\d+[.,]\d+|\d(?:[/⁄]\d+|[–-]\d{1,2}(?![\p{L}\d])|["”′×%°]|'(?!s))|[\p{L}\p{N}]+/gu;
const countOf = /^(?:in|inch|inches|ft|foot|feet|mm|cm|m|qts?|quarts?|cups?|oz|lbs?|kg|g|l|liters?|litres?|gal|gallons?|gb|tb|packs?|pcs?|pieces?|counts?|ct|sets?|speeds?|years?|yrs?|months?|person|people|doors?|drawers?|tiers?|ply|ports?|slices?|baskets?|burners?|zones?|stars?|hp|stage|way|x|k|v|w)$/;

/**
 * Whether the title names a sibling of the requested model: "iPhone 16 Pro Max" for "iPhone 16", "Switch 2"
 * for "Switch". The word after a brand describes less, so only the other requested words are followed. What a
 * bundle adds after the item ("with Nintendo Switch Pro Controller") is not read.
 */
export function anotherModel(name: string, request: string, partNumber?: string): boolean {
  const title = name.normalize('NFKC');
  if (partNumber && endOf(title, spelled(partNumber)) >= 0) return false;
  // "Mark II", "MkII" and "Mark 2" are read as "II".
  const words = (value: string): string[] => value.normalize('NFKC').toLowerCase()
    .replace(/\b(?:mark|mk)[ .-]?([2-9]|i{2,3}|iv|vi{0,3}|ix)\b/g, (_, mark) => generation[mark] ?? mark).match(modelWords) ?? [];
  const wanted = words(request), listed = words(title.slice(0, listStart(title, itemEnd(title, request))));
  const followed = new Set(wanted.length > 1 ? wanted.slice(1) : wanted);
  return listed.some((word, index) => {
    const before = listed[index - 1];
    if (!before || !followed.has(before) || wanted.includes(word)) return false;
    // "20V MAX" is a battery line.
    // "4070 Super" and "Ti Super" are models. "Super Retina" is a screen.
    if (word === 'super' && !/^(?:\d{4}|ti)$/.test(before)) return false;
    if (modelWord.test(word)) return !/^\d+v$/.test(before) && !feature.test(word + ' ' + listed[index + 1]);
    // "R6 V" and "S25 FE" follow a model code. "20 V" is a voltage and "FE 24-70" a mount.
    if (word === 'v' || word === 'fe') return /^\p{L}+\d+$/u.test(before);
    return /^[2-9]$/.test(word) && /\p{L}$/u.test(before) && !countOf.test(listed[index + 1] ?? '');
  });
}

/** Whether the title prices several units where the shopper asked for no pack or lot. */
export function severalUnits(title: string, request: string): boolean {
  const count = units.exec(title);
  return !!count && !/\b(?:packs?|lot)\b/i.test(request) && !new RegExp(String.raw`\b${count[1] ?? count[2]}\b`).test(request);
}
