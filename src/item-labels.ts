// What a listing title sells when it is not the item itself: its empty box, a unit for parts, a manual or an
// accessory. The browser and case searches read these through the listing rules, and seller page names through
// the variant check. A shopper who asked for that very thing keeps the listing.

// "Box only" must end its phrase ("box only opened once" says something else), and a box that comes "with" an
// item, or an item that is "new in box", is not a box on its own.
const only = String.raw`(?=\s*(?:$|[^\p{L}\p{N}\s]|(?:no|for)\b))`;
const notOnlyABox = String.raw`(?<!\b(?:with|includes?|including|in|open|opened|new)\s(?:(?:the|its|original|retail)\s){0,2})`;
const emptyBox = new RegExp(String.raw`\bempty (?:(?:retail|original|gift) )?(?:box|packaging)\b`
  + String.raw`|${notOnlyABox}\b(?:box|packaging) only${only}`
  + String.raw`|(?<!\b(?:with|includes?|including) )\bonly the (?:(?:original|retail|empty) )?(?:box|packaging)${only}`, 'iu');
const forParts = new RegExp(String.raw`\bfor (?:(?:spare )?parts|spares|repair)(?=\s*(?:$|[^\p{L}\p{N}\s]|(?:or|and|only|not)\b))`
  + String.raw`|\bparts only\b|\bspares ?(?:or|and|\/|&) ?repairs?\b|\b(?:not working|non[- ]working|does not work|doesn['’]t work)\b`
  + String.raw`|[([]\s*(?:broken|faulty|defective)\b`, 'iu');

// A manual named for what it is. "User and service manual" is one manual.
const booklet = String.raw`(?:(?:user|instructions?|owner(?:['’]?s)?|service|repair|operating|operation|reference|printed|quick[- ]start)(?: (?:and|&))? )+(?:manual|guide|handbook)`
  + String.raw`|manual(?= (?:only\b|for\b)| \(?pdf\b)`;
// Something sold to go with the item. It must be the last word of its phrase: a "water filter pitcher" is a pitcher.
const accessory = String.raw`(?:(?:dust|protective|silicone|carry(?:ing)?|travel) (?:covers?|cases?)|decksaver(?: cover)?|screen protectors?|lens caps?`
  + String.raw`|(?:vinyl |skin )?decals?|stickers?)(?=\s*(?:$|[()\[\]|,:]|[-–—]\s|(?:for|fits|compatible)\b))`;
const extras = new RegExp(String.raw`\b(?:${booklet}|${accessory})`, 'giu');

// An item that is never itself a manual (a camera, a keyboard, an interface): a title or slug ending in
// "manual" sells the booklet. "Manual focus" and a "semi-automatic/manual" machine do not end that way.
const lastManual = /(?<![/-])(?<!\b(?:semi[- ]?automatic|fully|auto) )\bmanual\b(?=\s*(?:$|[()\[\]|]|[-–—]\s))/giu;
// An item that is never itself a case: the word right after its name sells the cover.
const trailing = /^[\s:,|–—-]*(?:(?:leather|official|genuine) )?(?:cover|case|skin|sleeve)s?(?=\s*(?:$|[()\[\]|]|[-–—]\s|for\b))/iu;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bounded = (source: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${source})(?![\p{L}\p{N}])`, 'iu');

/** Where the requested item's name or part number ends in the title, or -1 when the title does not show it. */
function itemEnd(title: string, request: string, partNumber?: string): number {
  const code = partNumber?.replace(/[^\p{L}\p{N}]/gu, '');
  const tokens = request.trim().split(/\s+/);
  const names = code ? [[...code].map(escape).join(String.raw`[\s./_-]?`)] : [];
  // A case can describe the item further than a seller does, so shorter openings of the name count too.
  for (let length = tokens.length; length >= Math.min(2, tokens.length); length--) {
    names.push(tokens.slice(0, length).map(escape).join(String.raw`[\s_-]*`));
  }
  for (const name of names) {
    const match = bounded(name).exec(title);
    if (match) return match.index + match[0].length;
  }
  return -1;
}

const singular = (word: string) => word.toLowerCase().replace(/(?<=\p{L}{3})s$/u, '');
const synonyms = [['manual', 'guide', 'handbook'], ['cover', 'decksaver']];

/** Whether the requested name asks for what this word names, so a listing of it is the item. */
function asks(request: string, word: string): boolean {
  const wanted = singular(word);
  const words = synonyms.find(group => group.includes(wanted)) ?? [wanted];
  return (request.match(/[\p{L}\p{N}]+/gu) ?? []).some(entry => words.includes(singular(entry)));
}

/** Whether the words around a mention say it comes along with the item ("with manual", "dust cover included"). */
function bundled(title: string, start: number, length: number, end: number): boolean {
  if (/^[\s)\]]*(?:(?:is|are) )?(?:included|inside|incl\b)|^\s*[+&]\s/i.test(title.slice(start + length))) return true;
  const before = title.slice(end >= 0 && end <= start ? end : Math.max(0, start - 40), start);
  return /\b(?:with|includes?|including|incl|inc|comes|bundled|bundle|complete|free|bonus|boxed?|and)\b|\bw\/|[+&]|\bin(?: (?:a|an|its))?\s*$|\bplus(?: (?:free|a|an|the))?\s*$/i.test(before);
}

/** Whether a catalog product's title or URL slug sells its box, a parts unit, a manual or an accessory. */
export function notTheItem(title: string, request: string, partNumber?: string): boolean {
  // The box and a unit for parts are never a complete product with something added, so nothing bundles them.
  if (!/\b(?:box|packaging) only\b|\bempty box\b/i.test(request) && emptyBox.test(title)) return true;
  if (!/\b(?:parts|spares|repair)\b/i.test(request) && forParts.test(title)) return true;
  const end = itemEnd(title, request, partNumber);
  const mentions = [...title.matchAll(extras), ...title.matchAll(lastManual)];
  const after = end < 0 ? null : trailing.exec(title.slice(end));
  if (after) mentions.push(Object.assign(after, { index: end }));
  return mentions.some(mention => !asks(request, /[\p{L}]+(?=[^\p{L}]*$)/u.exec(mention[0])![0])
    && !bundled(title, mention.index, mention[0].length, end));
}
