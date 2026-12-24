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
  // One dash on each side of the pipe is enough, so a long run of dashes is read once.
  if (/-:?\s*\|\s*:?-/.test(text)) return true;
  const rows = text.split(/[\r\n]/).filter(row => row.includes('|'));
  if (rows.length > 1) return true;
  const row = rows[0]?.trim() ?? '';
  return row.indexOf('|') !== row.lastIndexOf('|') && (row.startsWith('|') || row.endsWith('|'));
}

// A number that opens the next field can continue a price split by a stray separator: its thousands group or
// cents ("$2. 499", "$2 · 599.99"), or a second amount beside a whole one ("$149.99\n599.99"). A count with a
// unit ("4th Generation", "24.2MP", "73-key", "2-in") or a return or warranty period cannot.
const moneyLike = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+[.,]\d{2}`;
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
  + String.raw`|${shipping}\s+(?:(?:available\s+)?(?:only|exclusively|restricted)\s+to\s+${memberGroup}|requires?\s+${membershipPlan})`
  + String.raw`|members?\s+(?:get|receive)\s+${shipping}|(?:membership|members?\s+account)\s+(?:is\s+)?required\s+for\s+${shipping})\b`, 'giu');

// A store can reserve a service for members without restricting the item.
const memberService = new RegExp(String.raw`\b(?:support|returns?)\s+(?:(?:is|are)\s+)?(?:restricted|limited)\s+to\s+${memberGroup}\b`, 'giu');

export function withoutUnrelatedTerms(text: string): string {
  // Negated financing requirements do not qualify the price. Zero down
  // payment, by contrast, can still describe an instalment offer.
  return text.replace(memberShipping, ' ').replace(memberService, ' ').replace(
    /\b(?:no financing (?:is )?|financing (?:is )?not )(?:required|necessary|needed|mandatory)\b/gi, ' ');
}

// A requirement that its own clause negates ("No Prime membership required", "Doesn't require a membership")
// is not one. Clauses are matched separately, so a negation never reaches into the next one.
const notNegated = String.raw`(?<!\b(?:no|not|never|doesnt|dont|didnt|isnt|arent|without)(?: [\p{L}\d]+){0,3} )`;
// "For … members" qualifies a price when a price word leads into it, or when it opens its own clause right after
// the amount ("$2,499.00. For rewards members."); "Great for band members" describes the product.
const priceWord = String.raw`(?:\d+|prices?|pricing|rates?|deals?|offers?|discounts?|specials?|savings?)`;

// A purchase gate can be expressed as a requirement on the buyer or as
// an action reserved for members. Free shipping by itself is a separate perk.
const buy = String.raw`(?:buy|purchase|order|shop|check ?out|place (?:an?|the) order|make a purchase|(?:see|get|receive|pay|access|claim|unlock) (?:(?:this|the) )?(?:prices?|rates?|deals?|discounts?|offers?))`;
const toBuy = String.raw`(?=\s*$| (?:(?:in order )?to|before(?: you(?: can)?)?) ${buy}\b)`;
const memberGate = new RegExp(String.raw`\b${notNegated}(?:(?:only|exclusively) ${memberGroup} (?:can|may|are (?:eligible|able|allowed) to) ${buy}`
  + String.raw`|only if (?:youre|you are|you become) (?:an? )?${memberGroup}`
  + String.raw`|(?:(?:must|have to|need to) be|(?:sign|log) in as) (?:an? )?${memberGroup}(?: of (?:[\p{L}\d]+ ){0,2}club)?${toBuy}`
  + String.raw`|(?:must|have to|need to) (?:have|hold) (?:an? )?${membershipPlan}${toBuy})\b`, 'iu');

const membership = new RegExp(String.raw`\b${notNegated}(?:(?:membership|members? account) (?:is )?(?:required|mandatory|necessary|needed)`
  + String.raw`|(?:requires?|needs?|(?:only|exclusively) with) (?:an? )?${membershipPlan}`
  + String.raw`|(?:restricted|limited) to ${memberGroup}|requires? (?:an? )?paid subscription`
  + String.raw`|(?<!\bfree )membership (?:only|exclusive|prices?|rates?|pricing)`
  + String.raw`|(?:price|rate|[0-9]+(?: usd| eur| gbp)?) with (?:an? )?(?:(?:store|rewards|club|paid|active|loyalty) ){0,3}membership`
  + String.raw`|members? (?:only|exclusive|prices?|rates?|pays?|pricing|discounts?|deals?|specials?|offers?|savings?|(?:get|receive) (?:this|the|a) (?:price|rate|deal))`
  + String.raw`|(?:(?<=^\s*)|${priceWord} (?:only )?)for ${memberGroup}|(?:exclusive(?:ly)?|only) (?:available )?(?:to|for) ${memberGroup}|available (?:only )?to ${memberGroup})\b`, 'iu');

// An optional or absent trade-in does not qualify the price ("Optional trade-in credit", "No trade-in required").
const tradeItem = String.raw`(?:(?:an?|your|the|eligible|valid|qualifying|old|instant|device|camera|phone|laptop) ){0,4}`;
const tradeIn = new RegExp(String.raw`\b${notNegated}(?<!\boptional )(?:(?:with|after|requires?|includes?|assumes?|(?:contingent|conditional|dependent) on) ${tradeItem}trade(?: ?in| of|(?=\s*$))`
  + String.raw`|(?:requires?(?: you to)?|includes?|assumes?|must|(?:when|if)(?: you)?) trad(?:e|ing) in`
  + String.raw`|trade in (?:[\p{L}\d]+ ){1,6}to ${buy}`
  + String.raw`|trade ?in (?:credit|value|prices?|pricing|bonus|savings)(?! (?:(?:is )?(?:available|optional))\b)`
  + String.raw`|trade(?: ?in)?s? (?:is |are )?(?:required|mandatory|necessary|needed|a requirement|must be (?:completed|made|provided)))\b`, 'iu');

const paymentPeriod = String.raw`(?:days?|weeks?|months?|years?)`;
// A deposit qualifies a price only as a payment ("$50 deposit", "deposit required"), never as residue ("mineral deposits").
const deposit = String.raw`${notNegated}(?:\d+ deposits?|deposits? (?:is |of |required|due|needed)|(?:requires?|with|plus|pay|after|refundable|security|reservation|is|as) (?:an? )?deposit)`;
const financing = new RegExp(String.raw`\b(?:(?:with|requires?) (?:(?:approved|eligible|qualifying) )?financing|financing (?:is )?(?:required|mandatory)`
  + String.raw`|down ?payments?|${deposit}`
  + String.raw`|(?:pay|payments?|charg(?:e|ed|es)) (?:every|each|per) (?:\d+ )?${paymentPeriod}`
  + String.raw`|pay (?:in|over) \d+ (?:[\p{L}]+ ){0,3}(?:${paymentPeriod}|instal{1,2}ments?|payments?)`
  // "Pay in 4: $624.75" labels the amount as one instalment; "Pay in 4 with PayPal" only offers a plan.
  + String.raw`|pay (?:in|over) \d+ (?=\d))\b`, 'iu');

// An auction amount is a bid, not a price the buyer can pay ("Current bid $1,250.00", "Auction. Starting bid $1").
const auction = new RegExp(String.raw`\b${notNegated}(?:(?:current|starting|opening|winning|highest|top|minimum|min|last) bid|bids? (?:now|from|at)`
  + String.raw`|place (?:an? |your )?bids?|\d+ bids|(?<=^\s*)auction|auction(?: (?:ends?|ending|closes|listing|item|price))?(?=\s*$))\b`, 'iu');

// Something sold beside the item: an amount it labels prices the add-on, accessory or package, not the item.
export const planLabel = String.raw`(?:protection|service|care|replacement|accident(?:al)?(?: damage)?) plans?`;
export const addOnLabel = String.raw`${planLabel}|(?:extended )?warrant(?:y|ies)`
  + String.raw`|accessor(?:y|ies)|cables?|kits?|bundles?|packages?|(?:multi[- ]?)?packs?|combo|pair`;

// Keep the symbol and slash until we have checked labels attached to an amount.
// A period alone ("12 month warranty") or a reference to members is not a rate.
const currencyCode = [...currencies].join('|');
const money = String.raw`\p{Sc}\s*\d+(?:[.,]\d+)*(?:\s+(?:${currencyCode})\b)?`;
// Keep the label next to its amount even when the seller prints a country or ISO currency prefix.
const amountLabel = String.raw`\s*(?:[:|·•–—-]\s*)?(?:[a-z]{1,3}\s*)?${money}`;
const nonItemAmount = new RegExp(String.raw`\b(?:pay (?:in|over) \d+|bid)${amountLabel}`, 'iu');
const memberAmount = new RegExp(String.raw`^\s*(?:(?:club|loyalty|rewards|paid) )?members?${amountLabel}`
  + String.raw`|${money}\s+with\s+(?:an?\s+)?${membershipPlan}\b`, 'iu');
// A count can stand in the period ("$89.00 / 7 days"); a return, warranty or trial period after the amount is not a rate.
const interval = String.raw`(?:\/\s*(?:\d+\s*)?|(?:per|each|a)\s+|(?:per|every)\s+\d+\s*)(?:${paymentPeriod}|wks?|mos?|yrs?)\b(?![\s-]*(?:free\s+)?(?:returns?|warranty|guarantee|trial)\b)`;
const periodicAmount = new RegExp(String.raw`${money}\s*\(?(?:${interval}|daily|weekly|monthly|yearly|annually)\b`
  + String.raw`|^\s*(?:price\s*(?::\s*)?)?${interval}\s*$`, 'iu');

// Clause boundaries: sentence and field marks, and a comma or dash that is not inside a number.
const clauses = /\b(?:but|yet|however)\b|[;!?|·•\n]|\.(?!\d)|,(?!\d)|\s[-–—]\s/i;

export function hasQualifiedPurchaseTerms(...details: string[]): boolean {
  return details.some(detail => {
    const context = withoutUnrelatedTerms(detail);
    // Keep punctuation for amount labels. “Members: $99” is different
    // from a reference to staff or faculty members earlier in the sentence.
    // The amount takes every dot and comma after it, so a long run of them can be read only one way.
    if (/[$€£]\s*[\d.,]+(?![\d.,])(?:\s*(?:USD|EUR|GBP))?[\s).,|·•;:–—-]*(?<!\d)(?:with membership\b|\(\s*(?:(?:club|loyalty|rewards|paid) )?members?\s*\))/i.test(context)) return true;
    if (nonItemAmount.test(context) || memberAmount.test(context)) return true;
    return context.split(clauses).some(clause => {
      if (periodicAmount.test(clause) || memberAmount.test(clause)) return true;
      const text = clause.replace(/[’']/g, '').replace(/[^\p{L}\d]+/gu, ' ');
      return /\bnot (?:sold|available) to non ?members?\b/i.test(text)
        || memberGate.test(text) || membership.test(text) || tradeIn.test(text) || financing.test(text) || auction.test(text);
    });
  });
}

// Shelf prices in these countries include VAT or GST. In North America and Hong Kong they do not, or none applies.
const taxInclusive = new Set(['AT', 'AU', 'BE', 'DE', 'ES', 'FI', 'FR', 'GB', 'GR', 'IE', 'IT', 'JP', 'LU', 'MX', 'NL', 'NZ', 'PT', 'SG']);
// "ex VAT", "plus GST", "zzgl. 19% MwSt.", "sin IVA". Plain "tax" is left out: "plus tax" is a US shelf price.
const salesTax = String.raw`(?:VAT|GST)`;
// "+ VAT invoice" offers a document.
const withoutTax = String.raw`(?:(?:\b(?:ex|excl?|excluding|exclude[sd]?|exclusive of|before|plus|without)\b\.?|\+)\s*(?:UK |\d{1,2}(?:[.,]\d)?\s?% )?${salesTax}\b(?!\s+(?:invoice|receipt))`
  + String.raw`|\b${salesTax} (?:is )?(?:not included|excluded)\b`
  + String.raw`|\b(?:zzgl|exkl|exklusive|ohne|excl)\b\.?\s*(?:(?:der |die )?gesetzl(?:\.|ich\p{L}*)?\s*)?(?:\d{1,2}(?:[.,]\d)?\s?%\s*)?(?:MwSt|Mehrwertsteuer|USt)\b`
  + String.raw`|(?:\+|(?<!\bd[ií]a )\b(?:sin|sem|más|mas)\b)\s*IVA\b|\bIVA (?:esclusa|escl\b|no incluido|excluida?)|\bhors (?:TVA|taxes?)\b|\b(?:excl|ex|zonder)\b\.?\s*btw\b)`;
// "netto" and "HT" are also ordinary words (net weight), so they count only right beside an amount. Netto is a
// German shop too.
const netMark = String.raw`(?:${withoutTax}|\bnetto(?:preis)?\b(?![ -]?(?:online|marken))|\bHT\b(?!-))`;
// An amount ends in a digit (or "499,-"), so the punctuation after it can be read only one way.
const digits = String.raw`\d(?:[.,\u00a0\u202f]?\d)*(?:[.,]?[-–])?`;
const priced = String.raw`(?:\p{Sc}\s*${digits}|(?<![\d.,\u00a0\u202f])${digits}\s*(?:\p{Sc}|EUR\b|GBP\b))(?:\s*(?:AUD|NZD|SGD|MXN|EUR|GBP)\b)?`;
const between = String.raw`[\s*()\[\]·|,:;.–—-]*`;
const exclusiveAmount = new RegExp([
  String.raw`${priced}${between}(?:each )?${netMark}`,
  String.raw`${netMark}(?: price)?${between}${priced}`,
  // A statement about every price on the page: "All prices exclude VAT", "Alle Preise zzgl. MwSt."
  String.raw`\b(?:prices?|preise?|prix|prezzi|precios)\b[^.!?|]{0,30}?${withoutTax}`,
].join('|'), 'iu');
const exclusiveTitle = new RegExp(withoutTax, 'iu');

// A snippet giving both amounts: the listing's own price is the one shoppers pay.
const withTax = /\b(?:incl?\.?|including|inclusive of)\s*(?:\d{1,2}(?:[.,]\d)?\s?% )?(?:VAT|GST)\b|\b(?:VAT|GST) inc(?:luded\b|l\b)|\binkl\.?\s*(?:\d{1,2}(?:[.,]\d)?\s?%\s*)?(?:MwSt|USt)|\bTTC\b|\bIVA (?:incluido|inclusa)\b|\bincl\.?\s*btw\b/i;

/** Whether the listing says its amount leaves out a tax that shoppers in this country pay in the shelf price. */
export function excludesSalesTax(country: string, title: string, snippet: string): boolean {
  return taxInclusive.has(country.toUpperCase()) && (exclusiveTitle.test(title) || exclusiveAmount.test(title) || (!withTax.test(snippet) && exclusiveAmount.test(snippet)));
}
