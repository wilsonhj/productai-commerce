// Read one JSON array of normalized USD quotes on stdin. All amounts are cents.
import { readFileSync } from 'node:fs';

function amount(value, name) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(name + ' must be nonnegative integer cents or null');
  return value;
}

function sum(values) {
  if (values.includes(null)) return null;
  return amount(values.reduce((total, value) => total + value, 0), 'total');
}

function evaluate(quote) {
  if (!quote || typeof quote.name !== 'string' || !quote.name.trim()) throw new Error('each quote needs a name');
  const base = sum(['itemCents', 'shippingCents', 'feesCents', 'taxCents'].map(key => amount(quote[key], key)));
  const protectedTotal = sum([base, amount(quote.planIncrementCents, 'planIncrementCents')]);
  return { name: quote.name, baseCents: base, protectedCents: protectedTotal };
}

try {
  const quotes = JSON.parse(readFileSync(0, 'utf8'));
  if (!Array.isArray(quotes)) throw new Error('expected an array of USD quotes');
  console.log(JSON.stringify(quotes.map(evaluate), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
