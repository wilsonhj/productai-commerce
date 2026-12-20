const currencies = new Set(Intl.supportedValuesOf('currency'));

// A currency code marks another amount only where it is written as one, in capitals: beside a number
// (HKD1234, EUR 139, 139 EUR, HKD: 1,168) or as a field of its own ("$2,000 · HKD"). A word such as
// "cup", "pen", "TOP seller" or "AMD Ryzen" is prose.
const amount = String.raw`\p{Sc}?\s*\d(?:[\d,.]*\d)?(?![\p{L}\d])`;
const field = String.raw`[·|•;\n]|\.(?:\s|$)`;
const codedAmount = new RegExp(String.raw`(?<![\p{L}\d])([A-Z]{3})\s*[:(]?\s*(?=${amount})`
  + String.raw`|(?<=\d)\s*\(?([A-Z]{3})(?![\p{L}\d])`
  + String.raw`|(?:^|${field})\s*([A-Z]{3})\s*(?=$|${field})`, 'gu');

export function hasUnexpectedCurrencyCode(text: string, allowed?: string): boolean {
  for (const match of text.matchAll(codedAmount)) {
    const code = match[1] ?? match[2] ?? match[3]!;
    if (currencies.has(code) && code !== allowed) return true;
  }
  return false;
}

// A separate currency field can disambiguate a shared dollar symbol even when the
// listing supplies its amount in a different field. A matching declaration is harmless.
export function conflictingCurrencyField(currency: string, ...details: string[]): boolean {
  return details.some(detail => {
    for (const match of detail.matchAll(/\bcurrency\s*[:=]\s*([a-z]{3})\b/gi)) {
      const code = match[1].toUpperCase();
      if (currencies.has(code) && code !== currency) return true;
    }
    return false;
  });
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

// A number that opens the next field can continue a price split by a stray separator: its thousands group or
// cents ("$2. 499", "$2 · 599.99"), or a second amount beside a whole one ("$149.99\n599.99"). A count with a
// unit ("4th Generation", "24.2MP", "73-key", "2-in") or a return or warranty period cannot.
const moneyLike = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2}`;
const notAUnit = String.raw`(?![\p{L}\p{N}]|[.,]\d|[-‐/]\p{L})`;
const splitWhole = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:${moneyLike})${notAUnit}`, 'u');
const splitPart = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:${moneyLike}|\d{2,3})${notAUnit}`, 'u');

export function splitAmount(after: string, hasCents: boolean) {
  if (/^\s*[.·•;|\n]\s*\d{1,3}[- ](?:days?|months?|years?)\b[\p{L} -]*\b(?:returns?|warranty|guarantee)\b/iu.test(after)) return false;
  return (hasCents ? splitWhole : splitPart).test(after);
}

// Recognize member groups by their position in a phrase, regardless of the retailer's tier names.
const memberGroup = String.raw`(?:[\p{L}\p{N}]+[\s\p{Pd}]+){0,3}members?`;
// A plan named after a requirement; "requires no membership" names none.
const membershipPlan = String.raw`(?:(?!(?:no|not|any)\b)[\p{L}\p{N}]+[\s\p{Pd}]+){0,3}membership`;
// An optional shipping perk can name members without qualifying the item price ("free 2-day shipping for members").
const shipping = String.raw`free\s+(?:[\p{L}\p{N}]+[\s\p{Pd}]+){0,2}?(?:shipping|delivery)`;
const memberShipping = new RegExp(String.raw`(?:,\s*)?\b(?:(?:with\s+)?${shipping}\s+(?:for\s+${memberGroup}|with\s+(?:a\s+)?membership|for\s+membership holders?)(?:\s+only)?`
  + String.raw`|${shipping}\s+(?:(?:available\s+)?(?:only|exclusively)\s+to\s+${memberGroup}|requires?\s+${membershipPlan})`
  + String.raw`|members?\s+(?:get|receive)\s+${shipping}|(?:membership|members?\s+account)\s+(?:is\s+)?required\s+for\s+${shipping})\b`, 'giu');

export function withoutMemberShipping(text: string): string {
  return text.replace(memberShipping, ' ');
}

// A requirement that its own clause negates ("No Prime membership required", "Doesn't require a membership")
// is not one. Clauses are matched separately, so a negation never reaches into the next one.
const notNegated = String.raw`(?<!\b(?:no|not|never|doesnt|dont|didnt|isnt|arent|without)(?: [\p{L}\d]+){0,3} )`;
// "For … members" qualifies a price when a price word leads into it, or when it opens its own clause right after
// the amount ("$2,499.00. For rewards members."); "Great for band members" describes the product.
const priceWord = String.raw`(?:\d+|prices?|pricing|rates?|deals?|offers?|discounts?|specials?|savings?)`;

const membership = new RegExp(String.raw`\b${notNegated}(?:(?:membership|members? account) (?:is )?(?:required|mandatory|needed)`
  + String.raw`|(?:requires?|needs?|(?:only|exclusively) with) (?:an? )?${membershipPlan}`
  + String.raw`|members? (?:only|exclusive|prices?|rates?|pay|pricing|discounts?|deals?|specials?|offers?|savings?|(?:get|receive) (?:this|the|a) (?:price|rate))`
  + String.raw`|(?:(?<=^\s*)|${priceWord} (?:only )?)for ${memberGroup}|(?:exclusive(?:ly)?|only) (?:available )?(?:to|for) ${memberGroup}|available (?:only )?to ${memberGroup})\b`, 'iu');

// An optional or absent trade-in does not qualify the price ("Optional trade-in credit", "No trade-in required").
const tradeIn = new RegExp(String.raw`\b(?<!\b(?:optional|no|not|without) )(?:(?:with|after) (?:an? |your |eligible |qualifying )*trade ?in|when (?:you )?trad(?:e|ing) in`
  + String.raw`|(?:with|after) (?:an? |your )?(?:eligible|qualifying) trade`
  + String.raw`|trade ?in (?:credit|value|prices?|pricing|bonus|savings)(?! (?:(?:is )?(?:available|optional))\b)`
  + String.raw`|trade ?ins? (?:is |are )?(?:required|mandatory|needed)`
  + String.raw`|(?:requires?|includes?) (?:an? )?(?:(?:qualifying|eligible) )?trade ?in)\b`, 'i');

const paymentPeriod = String.raw`(?:days?|weeks?|months?|years?)`;
// A deposit qualifies a price only as a payment ("$50 deposit", "deposit required"), never as residue ("mineral deposits").
const deposit = String.raw`${notNegated}(?:\d+ deposits?|deposits? (?:is |of |required|due|needed)|(?:requires?|with|plus|pay|after|refundable|security|reservation|is|as) (?:an? )?deposit)`;
const financing = new RegExp(String.raw`\b(?:(?:with|requires?) (?:(?:approved|eligible|qualifying) )?financing|financing (?:is )?(?:required|mandatory)`
  + String.raw`|down ?payments?|${deposit}`
  + String.raw`|(?:pay|payments?|charg(?:e|ed|es)) (?:every|each|per) (?:\d+ )?${paymentPeriod}`
  + String.raw`|pay (?:in|over) \d+ (?:[\p{L}]+ ){0,3}(?:${paymentPeriod}|instal{1,2}ments?|payments?))\b`, 'iu');

// Keep the symbol and slash until we have checked labels attached to an amount.
// A period alone ("12 month warranty") or a reference to members is not a rate.
const currencyCode = [...currencies].join('|');
const money = String.raw`\p{Sc}\s*\d+(?:[.,]\d+)*(?:\s+(?:${currencyCode})\b)?`;
const memberAmount = new RegExp(String.raw`\bmembers?\s*:?\s*(?:(?:${currencyCode})\s*|[A-Z]{1,2})?${money}`
  + String.raw`|${money}\s+with\s+(?:an?\s+)?${membershipPlan}\b`, 'iu');
const interval = String.raw`(?:\/\s*|(?:per|each|a)\s+)(?:${paymentPeriod}|wks?|mos?|yrs?)`;
const periodicAmount = new RegExp(String.raw`${money}\s*\(?(?:${interval}|daily|weekly|monthly|yearly|annually)\b`
  + String.raw`|^\s*(?:price\s*:?\s*)?${interval}\s*$`, 'iu');

// Clause boundaries: sentence and field marks, and a comma or dash that is not inside a number.
const clauses = /[;!?|·•\n]|\.(?!\d)|,(?!\d)|\s[-–—]\s/;

export function hasQualifiedPurchaseTerms(...details: string[]): boolean {
  return details.some(detail => withoutMemberShipping(detail).split(clauses).some(clause => {
    if (periodicAmount.test(clause) || memberAmount.test(clause)) return true;
    const text = clause.replace(/[’']/g, '').replace(/[^\p{L}\d]+/gu, ' ');
    return membership.test(text) || tradeIn.test(text) || financing.test(text);
  }));
}
