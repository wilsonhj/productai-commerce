// A demo label identifies stock. A video demo describes the product page.
export const openBox = /\b(?:open(?:ed)?[- ]?box|b[- ]?stock|ex[- ]?(?:display|demo)|scratch(?:ed)?[-\s]*(?:and|&|n)?[-\s]*dent(?:ed)?|(?:demo|display) (?:units?|models?)|floor models?|(?:store|floor)[- ]demo)\b/i;

export function demoLabel(title: string) {
  return /^demo\b(?![- ]video\b)|(?<!video[- ])\bdemo$|[([]demo[)\]]/i.test(title.trim());
}
