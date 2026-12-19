// Negating a condition does not establish another one.
export const negatedNew = /\b(?:not|never|no(?:[\s-]+longer)?|nearly|almost|practically|isn['’]t)(?:[\s-]+(?:a|in))?[\s-]+[(\["“]?\s*(?:brand[\s-]+)?new\b/i;

// Localized seller labels can qualify a price even outside the German storefront.
export const germanUsed = /\b(?:gebraucht\w*|wie neu)\b/i;
export const germanOpenBox = /\b(?:b[- ]?ware|(?<!kostenlose )(?<!kostenfreie )retoure\w*|ausstellungsstück\w*|vorführ\w*)\b/i;
export const germanRefurbished = /\bgeneralüberholt\w*\b/i;
export const germanCondition = new RegExp([germanUsed, germanOpenBox, germanRefurbished, /\bmiet\w*\b/]
  .map(label => label.source).join('|'), 'i');
