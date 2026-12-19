const currencies = new Set(Intl.supportedValuesOf('currency'));

// Codes can touch digits (HKD1234) or be separated from a price by punctuation.
export function hasUnexpectedCurrencyCode(text: string, allowed?: string): boolean {
  for (const [word] of text.matchAll(/(?<!\p{L})[a-z]{3}(?!\p{L})/giu)) {
    const code = word.toUpperCase();
    // Ordinary prose such as “all” or “try” can share a currency abbreviation.
    if (/^(?:ALL|TRY|TOP)$/.test(code) && word !== code) continue;
    if (currencies.has(code) && code !== allowed) return true;
  }
  return false;
}

// Inspect raw fields before HTML or line breaks are stripped. A breadcrumb
// with text on both sides of its pipes is not by itself a Markdown table.
export function isTablePrice(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  if (/<\/?(?:table|thead|tbody|tr|td|th)\b/i.test(text)) return true;
  if (/:?-+:?\s*\|\s*:?-+:?/.test(text)) return true;
  const rows = text.split(/[\r\n]/).filter(row => row.includes('|'));
  if (rows.length > 1) return true;
  const row = rows[0]?.trim() ?? '';
  return row.indexOf('|') !== row.lastIndexOf('|') && (row.startsWith('|') || row.endsWith('|'));
}

// A policy duration or sensor size in its own field cannot extend a price.
export function splitAmount(after: string, hasCents: boolean) {
  if (/^\s*[.·•;|\n]\s*\d{1,3}[- ](?:days?|months?|years?)\b[\p{L} -]*\b(?:returns?|warranty|guarantee)\b/iu.test(after)) return false;
  if (hasCents && /^\.\s+35\s?mm[- ]full[- ]frame\b/i.test(after)) return false;
  return /^[^\p{L}\p{N}]*\p{Nd}/u.test(after);
}

// Recognize member groups by their position in a phrase, regardless of the retailer's tier names.
const memberGroup = String.raw`(?:[\p{L}\p{N}]+[\s\p{Pd}]+){0,3}members?`;
const membershipPlan = String.raw`(?:[\p{L}\p{N}]+[\s\p{Pd}]+){0,3}membership`;
// An optional shipping perk can name members without qualifying the item price.
const shipping = String.raw`free\s+(?:standard\s+)?(?:shipping|delivery)`;
const memberShipping = new RegExp(String.raw`(?:,\s*)?\b(?:(?:with\s+)?${shipping}\s+(?:for\s+${memberGroup}|with\s+(?:a\s+)?membership|for\s+membership holders?)(?:\s+only)?`
  + String.raw`|${shipping}\s+(?:(?:available\s+)?(?:only|exclusively)\s+to\s+${memberGroup}|requires?\s+${membershipPlan})`
  + String.raw`|members?\s+(?:get|receive)\s+${shipping}|(?:membership|members?\s+account)\s+(?:is\s+)?required\s+for\s+${shipping})\b`, 'giu');

export function withoutMemberShipping(text: string): string {
  return text.replace(memberShipping, ' ');
}

const membership = new RegExp(String.raw`\b(?:(?<!\bno )(?:membership|members? account) (?:is )?(?:required|mandatory|needed)`
  + String.raw`|(?<!\b(?:not|never) )(?:requires?|needs?|(?:only|exclusively) with) (?:an? )?${membershipPlan}`
  + String.raw`|(?<!\bfree )membership (?:only|exclusive|prices?|rates?|pricing)`
  + String.raw`|members? (?:only|exclusive|prices?|rates?|pays?|pricing|discounts?|deal|special|(?:get|receive) (?:this|the|a) (?:price|rate|deal))`
  + String.raw`|(?:price|rate|[0-9]+(?: usd| eur| gbp)?) with (?:an? )?(?:(?:store|rewards|club|paid|active|loyalty) ){0,3}membership`
  + String.raw`|(?:for|(?:exclusive(?:ly)?|only) (?:available )?to) ${memberGroup})\b`, 'iu');

const tradeIn = new RegExp(String.raw`\b(?:(?:with|after) (?:an? |your |eligible |qualifying )*trade ?in|when (?:you )?trad(?:e|ing) in`
  + String.raw`|(?:with|after) (?:an? |your )?(?:eligible|qualifying) trade`
  + String.raw`|trade ?in (?:credit|value|prices?|pricing|bonus|savings)(?! (?:(?:is )?(?:available|optional))\b)`
  + String.raw`|(?<!\bno )trade ?ins? (?:is |are )?(?:required|mandatory|needed)`
  + String.raw`|(?:requires?|includes?) (?:an? )?(?:(?:qualifying|eligible) )?trade ?in)\b`, 'i');

const paymentPeriod = String.raw`(?:days?|weeks?|months?|years?)`;
const financing = new RegExp(String.raw`\b(?:(?:with|requires?) (?:(?:approved|eligible|qualifying) )?financing|financing (?:is )?(?:required|mandatory)`
  + String.raw`|down ?payments?|deposits?`
  + String.raw`|(?:pay|payments?|charg(?:e|ed|es)) (?:every|each|per) (?:\d+ )?${paymentPeriod}`
  + String.raw`|pay (?:in|over) \d+ (?:[\p{L}]+ ){0,3}(?:${paymentPeriod}|instal{1,2}ments?|payments?))\b`, 'iu');

const noMembership = new RegExp(String.raw`\bno (?:(?:store|rewards|club|paid|active|loyalty) ){0,3}membership (?:is )?(?:required|mandatory|needed)\b`, 'giu');

export function hasQualifiedPurchaseTerms(...details: string[]): boolean {
  return details.some(detail => {
    const text = withoutMemberShipping(detail).replace(/[’']/g, '').replace(/[^\p{L}\d]+/gu, ' ');
    return membership.test(text.replace(noMembership, ' ')) || tradeIn.test(text) || financing.test(text);
  });
}
