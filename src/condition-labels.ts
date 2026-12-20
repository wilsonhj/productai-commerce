// Negating a condition does not establish another one.
export const negatedNew = /\b(?:not|never|no(?:[\s-]+longer)?|nearly|almost|practically|isn['’]t)(?:[\s-]+(?:a|in))?[\s-]+[(\["“]?\s*(?:brand[\s-]+)?new\b/i;

// Localized seller labels can qualify a price even outside the German storefront.
export const germanUsed = /\b(?:gebraucht\w*|wie neu)\b/i;
export const germanOpenBox = /\b(?:b[- ]?ware|(?<!kostenlose )(?<!kostenfreie )retoure\w*|ausstellungsstück\w*|vorführ\w*)\b/i;
export const germanRefurbished = /\bgeneralüberholt\w*\b/i;
export const germanCondition = new RegExp([germanUsed, germanOpenBox, germanRefurbished, /\bmiet\w*\b/]
  .map(label => label.source).join('|'), 'i');

// A demo label identifies stock. A video demo describes the product page.
export const openBox = /\b(?:open(?:ed)?[- ]?box|b[- ]?stock|ex[- ]?(?:display|demo)|scratch(?:ed)?[-\s]*(?:and|&|n)?[-\s]*dent(?:ed)?|(?:demo|display) (?:units?|models?)|floor models?|(?:store|floor)[- ]demo)\b/i;

export function demoLabel(title: string) {
  return /^demo\b(?![- ]video\b)|(?<!video[- ])\bdemo$|[([]demo[)\]]/i.test(title.trim());
}

export type StatedCondition = 'new' | 'open_box' | 'used' | 'refurbished' | 'unspecified';

export const refurbished = /\b(?:refurb(?:ished)?|renewed|reconditioned)\b/i;
// Separate generic descriptions ("used on stage") from an owner, counted outings or a duration.
const count = /(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|several|a few|a couple of)/;
const owner = /(?:previous|prior|former|original|first|last)/;
const byOwner = String.raw`by (?:me|(?:the |its |${count.source} )?(?:${owner.source} )?owners?)`;
const duration = String.raw`for (?:(?:less than|more than|about|over|only|just|nearly|(?:the )?(?:past|last)) )?${count.source} (?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)`;
const priorUse = String.raw`(?:${byOwner}|on ${count.source} \w+|${duration})`;
const label = /(?! (?:by|to|with(?! (?:original )?box\b)|as(?! is\b)|on|for)\b)/;
// Apply negation and compatibility to each occurrence, both in titles and when scanning prices.
export const used = new RegExp(String.raw`\b(?:(?<!\b(?:be|when|never|not)\s+)used(?: ${priorUse}|${label.source})|(?:one|single)[- ]owner|pre[- ]?owned|second[- ]?hand|like[- ]new)\b`, 'i');
export const grade = /\b(?:grade[- ]?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i;
const statedNew = /\b(?:brand[- ]new|new in box|new condition)\b/i;
const newLabel = /(?:\s[-–—|:]\s*new|\(new\))$/i;

/**
 * The one reading of a listing's condition, for titles, URL paths and snippets alike. `label` marks a title or
 * path, whose first or last word labels the unit ("Demo", "- New"). A snippet's first word may describe the page
 * instead ("Demo: how to…"), so a snippet is read for stated conditions only.
 */
export function statedCondition(value: string, label = true): StatedCondition {
  if (openBox.test(value) || (label && demoLabel(value))) return 'open_box';
  if (refurbished.test(value)) return 'refurbished';
  if (used.test(value) || grade.test(value)) return 'used';
  if (statedNew.test(value) || (label && newLabel.test(value.trim()))) return 'new';
  return 'unspecified';
}

/**
 * Whether a snippet's stated condition contradicts the listing's. A snippet that states nothing, or confirms new
 * under a title that states nothing, agrees; any other difference is a conflict.
 */
export function conditionsConflict(listing: StatedCondition, snippet: StatedCondition): boolean {
  return snippet !== 'unspecified' && snippet !== listing && !(listing === 'unspecified' && snippet === 'new');
}
