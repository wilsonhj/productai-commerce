// Negating a condition does not establish another one. Whitespace may follow an opening bracket only, so no two
// adjacent quantifiers can split one whitespace run: a long run then costs linear time, not quadratic.
export const negatedNew = /\b(?:not|never|no(?:[\s-]+longer)?|nearly|almost|practically|isn['’]t)(?:[\s-]+(?:a|in))?[\s-]+(?:[(\["“]\s*)?(?:brand[\s-]+)?new\b/i;

// Localized seller labels can qualify a price even outside the German storefront.
export const germanUsed = /\b(?:gebraucht\w*|wie neu)\b/i;
export const germanOpenBox = /\b(?:b[- ]?ware|(?<!kostenlose )(?<!kostenfreie )retoure\w*|ausstellungsstück\w*|vorführ\w*)\b/i;
export const germanRefurbished = /\bgeneralüberholt\w*\b/i;
export const germanCondition = new RegExp([germanUsed, germanOpenBox, germanRefurbished, /\bmiet\w*\b/]
  .map(label => label.source).join('|'), 'i');

// A demo label identifies stock. A video demo describes the product page.
export const openBox = /\b(?:open(?:ed)?[- ]?box|(?:store|floor)[- ]demo|b[- ]?stock|ex[- ]?(?:display|demo)|scratch(?:ed)?[-\s]*(?:and|&|n)?[-\s]*dent(?:ed)?|(?:demo(?:nstration)?|display) (?:units?|models?|items?)|floor models?|(?<=[(\[])demo(?=[\])])|(?<=^|[.·:|–—-]\s*)demo(?=\s*(?:[.·|–—-]|:\s*(?:[$€£\d]|price\b)|!?$)))\b/i;

export function demoLabel(title: string) {
  return /^demo\b(?![- ]video\b)|(?<!video[- ])\bdemo$|[([]demo[)\]]/i.test(title.trim());
}

// A title labels returned stock; a snippet's "customer returns" usually describes a return policy.
const customerReturn = /\bcustomer[- ]return(?:ed)?\b/i;

export type StatedCondition = 'new' | 'open_box' | 'used' | 'refurbished' | 'unspecified';

export const refurbished = /\b(?:refurb(?:ished)?|renewed|reconditioned|recertified)\b/i;
// Separate generic descriptions ("used on stage") from an owner, counted outings or a duration.
const units = /(?:one|two|three|four|five|six|seven|eight|nine)/;
const tens = /(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/;
const count = String.raw`(?:\d+(?:\.\d+)?|${units.source}|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${tens.source}(?:[- ]${units.source})?|an?|several|a few|a couple of|only)`;
const byOwner = String.raw`by (?:me|(?:the |its |${count} )?(?:(?:previous|prior|former|original|first|last|single)[ -])?owners?)`;
const extent = String.raw`for (?:(?:less than|more than|approximately|about|over|only|just|nearly|(?:the )?(?:past|last)) )?(?:a single|${count})`;
const duration = String.raw`${extent} (?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)`;
const outings = String.raw`${extent} (?:(?:(?:photo|video)[ -]?)?shoots?|photos?|weddings?|sessions?|events?|gigs?|shows?|jobs?|trips?)`;
// Apply negation and compatibility to each occurrence, both in titles and when scanning prices.
const use = /(?<!\b(?:be|when|never|not)[ \t]+)\bused/;
export const priorUse = new RegExp(String.raw`(?:${use.source} (?:${byOwner}|on ${count} \w+|(?:in|at) ${count} (?:weddings?|shows?|events?|gigs?|sessions?|shoots?)|${outings}|(?:by (?:[\w-]+ ){1,5})?${duration})`
  + String.raw`|(?<!\b(?:never|not) )\b(?:previously (?:used|owned)|(?<!\bmodel )(?:was|has been) used (?:by|on|for))`
  + String.raw`|(?<!\bby )\b(?:one|single)[- ]owner)\b`, 'i');
const usedLabel = /(?! (?:by|to|with(?! (?:(?:original )?box|care)\b)|as(?! is\b)|on|for)\b)/;
// "As new" can label a unit or introduce a clause about a future update.
const asNew = /as[- ]+[(\["“]?\s*new(?=\s*(?:$|[.,;:!?|·•"”\])–—-]|condition\b))/;
export const used = new RegExp(String.raw`${priorUse.source}|${use.source}${usedLabel.source}\b|[([]\s*returned\s*[)\]]|\b(?:pre[- ]?owned|pre[- ]?loved|(?:gently|lightly)[- ]loved|(?:second|2nd)[- ]?hand|like[- ]+[(\["“]?\s*new|${asNew.source})\b`, 'i');
export const grade = /\b(?:grade[- ]?[abc]|(?:excellent|very good|good|fair|acceptable) condition)\b/i;
const statedNew = /\b(?:brand[- ]new|new in box|new condition)\b/i;
const newLabel = /(?:\s[-–—|:]\s*new|\(new\))$/i;

/**
 * The one reading of a listing's condition, for titles, URL paths and snippets alike. `label` marks a title or
 * path, whose first or last word labels the unit ("Demo", "- New"). A snippet's first word may describe the page
 * instead ("Demo: how to…"), so a snippet is read for stated conditions only.
 */
export function statedCondition(value: string, label = true): StatedCondition {
  if (germanOpenBox.test(value) || openBox.test(value) || (label && (demoLabel(value) || customerReturn.test(value)))) return 'open_box';
  if (germanRefurbished.test(value) || refurbished.test(value)) return 'refurbished';
  if (germanUsed.test(value) || used.test(value) || grade.test(value)) return 'used';
  if (negatedNew.test(value)) return 'unspecified';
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
