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
  + String.raw`|(?<!\b(?:with|includes?|including) )\bonly the (?:(?:original|retail|empty) )?(?:box|packaging)${only}`, 'iu');
const forParts = new RegExp(String.raw`\bfor (?:(?:spare )?parts|spares)(?=\s*(?:$|[^\p{L}\p{N}\s]|(?:or|and|only|not)\b))`
  + String.raw`|\bparts only\b|\bspares ?(?:or|and|\/|&) ?repairs?\b|\b(?:not working|non[- ]working|does not work|doesn['’]t work)\b`
  + String.raw`|[([]\s*(?:broken|faulty|defective)\b`, 'iu');

// A manual named for what it is. "User and service manual" is one manual.
const booklet = String.raw`(?:(?:user|instructions?|owner(?:['’]?s)?|service|repair|operating|operation|quick[- ]start)(?: (?:and|&))? )+(?:manual|guide|handbook)`
  + String.raw`|(?:reference|printed) manual|manual(?= (?:only\b|for\b)| \(?pdf\b)`;
// Something sold to go with the item. It must be the last word of its phrase: a "water filter pitcher" is a pitcher.
const phraseEnd = String.raw`(?=\s*(?:$|[()\[\]|,:]|[-–—]\s|(?:for|fits|compatible)\b))`;
const accessory = String.raw`(?:(?:dust|protective|silicone|carry(?:ing)?|travel) (?:covers?|cases?)|decksaver(?: cover)?|screen protectors?|lens caps?`
  + String.raw`|(?:vinyl|skin) decals?|decal stickers?|(?:descaling|cleaning|service|repair|maintenance|accessory|seal|gasket) (?:kits?|solutions?|tablets?)`
  + String.raw`|spare parts?|replacement (?!(?:warranty|guarantee|policy)\b)(?:[\p{L}\p{N}-]+ ){0,2}?\p{L}+)${phraseEnd}`;
const extras = new RegExp(String.raw`\b(?:${booklet}|${planLabel}|extended warrant(?:y|ies)|warranty (?:plan|extension)|${accessory})`, 'giu');

// An item that is never itself a manual (a camera, a keyboard, an interface): a title or slug ending in
// "manual" sells the booklet. "Manual focus" and a "semi-automatic/manual" machine do not end that way.
const lastManual = /(?<![/-])(?<!\b(?:semi[- ]?automatic|fully|auto) )\bmanual\b(?=\s*(?:$|[()\[\]|]|[-–—]\s))/giu;
// The word right after the item's name sells something for it: "ESP-900XL cover". A catalog camera, keyboard or
// interface is never one of these, and an item outside the catalog is not when its own name ends there.
const afterName = (nouns: string) => new RegExp(
  String.raw`^[\s:,|–—-]*(?:(?:leather|official|genuine) )?(?:${nouns})s?(?=\s*(?:$|[()\[\]|]|[-–—]\s|for\b))`, 'iu');
const catalogTrailing = afterName('cover|case|skin|sleeve');
const trailing = afterName('cover|case|skin|sleeve|decal|sticker|strap|manual|warranty|portafilter|water tank|drip tray|power cord|gasket|carry bag|carrying bag|stand|accessories');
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
  for (const name of names) {
    const match = bounded(name).exec(title);
    if (match) return match.index + match[0].length;
  }
  return -1;
}

/** Whether the title sells something made for the requested item, named by its part number or first two words. */
function soldForItem(title: string, request: string, partNumber?: string): boolean {
  if (/\bfor\b/i.test(request)) return false;
  const names = [...spelled(partNumber), phrase(request.trim().split(/\s+/).slice(0, 2))].map(bounded);
  for (const match of title.matchAll(madeFor)) {
    const before = title.slice(0, match.index), after = title.slice(match.index + match[0].length);
    // An item named before "for" is the thing sold: "ESP-900XL, the machine for Acme ESP-900XL owners".
    if (!names.some(name => name.exec(after)?.index === 0) || names.some(name => name.test(before))) continue;
    if (/\b(?:prices?|deals?|shop|buy|offers?)\s*$/i.test(before)) continue;
    // The requested words in another order: "Mario Kart 8 for Nintendo Switch".
    const named = before.match(/[\p{L}\p{N}]+/gu);
    if (named?.every(word => asks(request, word))) continue;
    const head = /\p{L}+(?=[^\p{L}\p{N}]*$)/u.exec(before)?.[0];
    if (!head || !asks(request, head)) return true;
  }
  return false;
}

const singular = (word: string) => word.toLowerCase().replace(/(?<=\p{L}{3})s$/u, '');
const synonyms = [['manual', 'guide', 'handbook'], ['cover', 'decksaver'], ['warranty', 'plan', 'protection', 'coverage', 'care']];

/** Whether the requested name asks for what this word names, so a listing of it is the item. */
export function asks(request: string, word: string): boolean {
  const wanted = singular(word);
  const words = synonyms.find(group => group.includes(wanted)) ?? [wanted];
  return (request.match(/[\p{L}\p{N}]+/gu) ?? []).some(entry => words.includes(singular(entry)));
}

/** Whether the words around a mention say it comes along with the item ("with manual", "dust cover included"). */
function bundled(title: string, start: number, length: number, end: number): boolean {
  if (/^[\s)\]]*(?:(?:is|are) )?(?:included|inside|incl\b)|^\s*[+&]\s/i.test(title.slice(start + length))) return true;
  const afterItem = end >= 0 && end <= start;
  const before = title.slice(afterItem ? end : Math.max(0, start - 40), start);
  // Words for what the item is, then a comma, begin a list of what comes with it.
  if (afterItem && /\p{L}{3}[^,]*,/u.test(before)) return true;
  return /\b(?:with|includes?|including|incl|inc|comes|bundled|bundle|complete|free|bonus|boxed?|and)\b|\bw\/|[+&]|\bin(?: (?:a|an|its))?\s*$|\bplus(?: (?:free|a|an|the))?\s*$/i.test(before);
}

/** Whether a title, or a catalog product's URL slug, sells something other than the requested item. */
export function notTheItem(title: string, request: string, partNumber?: string, catalog = false): boolean {
  // The box and a unit for parts are never a complete product with something added, so nothing bundles them.
  if (!/\b(?:box|packaging) only\b|\bempty box\b/i.test(request) && emptyBox.test(title)) return true;
  if (!/\b(?:parts|spares|repair)\b/i.test(request) && forParts.test(title)) return true;
  if (soldForItem(title, request, partNumber)) return true;
  const end = itemEnd(title, request, partNumber);
  const mentions = [...title.matchAll(extras), ...(catalog ? title.matchAll(lastManual) : [])];
  const after = end < 0 ? null : (catalog ? catalogTrailing : trailing).exec(title.slice(end));
  if (after) mentions.push(Object.assign(after, { index: end }));
  return mentions.some(mention => !asks(request, /\p{L}+(?=[^\p{L}]*$)/u.exec(mention[0])![0])
    && !bundled(title, mention.index, mention[0].length, end));
}
