import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCase, compareCase } from '../src/engine/case.ts';
import type { CostLine, Path, PurchaseCase } from '../src/engine/case.ts';

// Example MacBook case from .agents/skills/compare-purchase-options/references/macbook-us.md.
// Every amount below is a literal from that worked example; nothing is computed by the engine.
const MPN = 'MX4Q3LL/A';

function line(kind: CostLine['kind'], cents: number | null, status: CostLine['status'] = cents == null ? 'unknown' : 'confirmed'): CostLine {
  return { kind, cents, status, evidence: 'e-cart' } as CostLine;
}

function path(id: string, item: number, tax: number | null, extra: Partial<Path> = {}): Path {
  return {
    id, seller: id, domain: `${id}.example`,
    offered: { mpn: MPN, variant: { condition: 'new' }, evidence: 'e-page' },
    channel: 'direct',
    eligibility: { state: 'eligible', rule: 'Public price', evidence: 'e-policy', effectiveOn: '2026-12-01' },
    fulfilment: { method: 'pickup', stock: 'ready', evidence: 'e-page' },
    lines: [line('item', item), line('tax', tax), line('shipping', 0), line('fee', 0)],
    ...extra,
  };
}

function macbook(paths: Path[], context: Partial<PurchaseCase['context']> = {}): PurchaseCase {
  return {
    id: 'case-macbook',
    item: { name: 'MacBook Pro 16-inch', mpn: MPN, shelf: { slug: 'laptops', status: 'matched' }, variant: { condition: 'new' } },
    context: { currency: 'USD', purchaseOn: '2026-12-01', destination: { country: 'US', region: 'CA' }, withProtection: false, ...context },
    paths,
    evidence: Object.fromEntries(['e-cart', 'e-page', 'e-policy'].map(id => [id, { id, source: 'page' as const, url: null, observedAt: '2026-12-01T17:40:00Z', text: 'Example' }])),
  };
}

const microCenter = () => path('micro-center', 280000, 25200);
const appleEducation = () => path('apple-education', 287500, 23000, { channel: 'education' });
const bestBuy = () => path('best-buy', 300000, 24000);

function find(c: ReturnType<typeof compareCase>, id: string) {
  const found = [...c.ranked, ...c.unranked].find(a => a.path === id);
  assert.ok(found, `no assessment for ${id}`);
  return found;
}

test('eligible matching paths with confirmed totals are ranked by cash total', () => {
  const result = compareCase(macbook([bestBuy(), appleEducation(), microCenter()]));
  assert.deepEqual(result.ranked.map(a => [a.path, a.totalCents]), [
    ['micro-center', 305200], ['apple-education', 310500], ['best-buy', 324000],
  ]);
  assert.equal(result.first, 'micro-center');
  assert.equal(result.fallback, 'apple-education');
  assert.equal(result.savingCents, 5300);
});

test('an unknown required line leaves the path without a total and names the line', () => {
  const result = compareCase(macbook([microCenter(), path('best-buy', 300000, null)]));
  const unknownTax = find(result, 'best-buy');
  assert.equal(unknownTax.totalCents, null);
  assert.deepEqual(unknownTax.missing, ['tax']);
  assert.equal(unknownTax.ranked, false);
  assert.equal(unknownTax.reason, 'missing_line');
});

test('an absent required line counts as unknown, never as zero', () => {
  const noShipping = path('best-buy', 300000, 24000);
  noShipping.lines = noShipping.lines.filter(l => l.kind !== 'shipping');
  const result = compareCase(macbook([microCenter(), noShipping]));
  assert.equal(find(result, 'best-buy').totalCents, null);
  assert.deepEqual(find(result, 'best-buy').missing, ['shipping']);
});

test('a price match is excluded on a date its rule excludes and pending the day after', () => {
  const match = () => path('best-buy-match', 280000, 22400, {
    channel: 'price_match', matches: 'micro-center',
    eligibility: {
      state: 'pending', rule: 'Needs approval at the counter', evidence: 'e-policy', effectiveOn: '2026-12-01',
      excludedDates: [{ from: '2026-11-19', to: '2026-11-30' }],
    },
  });
  const cyberMonday = compareCase(macbook([microCenter(), match()], { purchaseOn: '2026-11-30' }));
  assert.equal(find(cyberMonday, 'best-buy-match').reason, 'excluded');
  assert.equal(find(cyberMonday, 'best-buy-match').ranked, false);

  const tuesday = compareCase(macbook([microCenter(), match()], { purchaseOn: '2026-12-01' }));
  assert.equal(find(tuesday, 'best-buy-match').reason, 'pending');
  assert.equal(find(tuesday, 'best-buy-match').totalCents, 302400);
  assert.equal(tuesday.first, 'micro-center');
});

test('a listing for a different variant is an alternative, not a match', () => {
  const european = path('thomann', 280000, 25200, { offered: { mpn: MPN, variant: { condition: 'new', voltage: '230 V' }, evidence: 'e-page' } });
  const item = macbook([microCenter(), european]);
  item.item.variant.voltage = '120 V';
  item.paths[0].offered.variant.voltage = '120 V';
  const result = compareCase(item);
  assert.equal(find(result, 'thomann').relation, 'alternative');
  assert.equal(find(result, 'thomann').ranked, false);
  assert.equal(find(result, 'micro-center').relation, 'match');
});

test('a listing that does not state an attribute the item requires is unresolved, not a match', () => {
  const silent = path('reseller', 270000, 24300);
  const item = macbook([microCenter(), silent]);
  item.item.variant.voltage = '120 V';
  item.paths[0].offered.variant.voltage = '120 V';
  const result = compareCase(item);
  assert.equal(find(result, 'reseller').relation, 'unresolved');
  assert.equal(find(result, 'reseller').ranked, false);
  assert.deepEqual(result.ranked.map(a => a.path), ['micro-center']);
});

test('an open-box listing of the same part number is an alternative to a new item', () => {
  const openBox = path('micro-center-open-box', 252000, 22680, { offered: { mpn: MPN, variant: { condition: 'open_box' }, evidence: 'e-page' } });
  const result = compareCase(macbook([microCenter(), openBox]));
  assert.equal(find(result, 'micro-center-open-box').relation, 'alternative');
  assert.equal(result.first, 'micro-center');
});

test('a listing without a part number or with an unstated condition is unresolved', () => {
  const noId = path('marketplace', 259900, 23391, { offered: { variant: { condition: 'new' }, evidence: 'e-page' } });
  const unstated = path('reseller', 259900, 23391, { offered: { mpn: MPN, variant: { condition: 'unspecified' }, evidence: 'e-page' } });
  const result = compareCase(macbook([microCenter(), noId, unstated]));
  assert.equal(find(result, 'marketplace').relation, 'unresolved');
  assert.equal(find(result, 'reseller').relation, 'unresolved');
  assert.deepEqual(result.ranked.map(a => a.path), ['micro-center']);
});

test('a listing whose part number disagrees is not a match even when its GTIN agrees', () => {
  const conflicting = path('reseller', 270000, 24300, { offered: { mpn: 'MX4R3LL/A', gtin: '0000000000001', variant: { condition: 'new' }, evidence: 'e-page' } });
  const item = macbook([microCenter(), conflicting]);
  item.item.gtin = '0000000000001';
  const result = compareCase(item);
  assert.equal(find(result, 'reseller').relation, 'alternative');
  assert.equal(find(result, 'reseller').ranked, false);
  assert.equal(result.first, 'micro-center');
});

test('a listing that shares one identifier and leaves the other unstated is a match', () => {
  const gtinOnly = path('reseller', 270000, 24300, { offered: { gtin: '0000000000001', variant: { condition: 'new' }, evidence: 'e-page' } });
  const item = macbook([gtinOnly]);
  item.item.gtin = '0000000000001';
  assert.equal(find(compareCase(item), 'reseller').relation, 'match');
});

test('an unknown trade-in credit is reported as unknown, not as zero or a partial sum', () => {
  const pending = appleEducation();
  pending.lines.push(line('credit', 65000), line('credit', null));
  const none = microCenter();
  const result = compareCase(macbook([pending, none]));
  assert.equal(find(result, 'apple-education').creditCents, null);
  assert.equal(find(result, 'apple-education').totalCents, 310500);
  assert.equal(find(result, 'apple-education').ranked, true);
  assert.equal(find(result, 'micro-center').creditCents, 0);
});

test('a discount line lowers the total by its amount, once', () => {
  const discounted = bestBuy();
  discounted.lines.push(line('discount', 5000));
  const result = compareCase(macbook([discounted]));
  assert.equal(find(result, 'best-buy').totalCents, 319000);
});

test('a protection plan counts only when the case includes protection', () => {
  const withPlan = microCenter();
  withPlan.lines.push(line('plan', 21691));
  const noPlan = appleEducation();

  const hardware = compareCase(macbook([withPlan, noPlan]));
  assert.equal(find(hardware, 'micro-center').totalCents, 305200);
  assert.equal(find(hardware, 'apple-education').totalCents, 310500);

  const protectedCase = compareCase(macbook([withPlan, noPlan], { withProtection: true }));
  assert.equal(find(protectedCase, 'micro-center').totalCents, 326891);
  assert.equal(find(protectedCase, 'apple-education').totalCents, null);
  assert.deepEqual(find(protectedCase, 'apple-education').missing, ['plan']);
});

test('a sold-out path is never the first choice or the fallback', () => {
  const soldOut = path('bh-photo', 270000, 24300, { fulfilment: { method: 'delivery', stock: 'sold_out', evidence: 'e-page' } });
  const result = compareCase(macbook([soldOut, microCenter(), appleEducation()]));
  assert.equal(find(result, 'bh-photo').reason, 'sold_out');
  assert.equal(find(result, 'bh-photo').totalCents, 294300);
  assert.equal(result.first, 'micro-center');
  assert.equal(result.fallback, 'apple-education');
});

test('a search lead can support a provisional price, while store and category evidence cannot', () => {
  const offer = path('example-seller', 100, 24000);
  offer.lines[0] = { ...offer.lines[0], status: 'estimated', evidence: 'e-lead' };
  const c = macbook([microCenter(), offer]);
  c.evidence['e-lead'] = {
    id: 'e-lead', source: 'search', url: 'https://search.example/models', observedAt: c.evidence['e-page'].observedAt,
    text: 'Example lead',
  };
  const search = compareCase(c);
  assert.deepEqual(search.provisional.map(row => [row.path, row.totalCents]), [[offer.id, 24100]]);
  assert.deepEqual(search.ranked.map(row => row.path), ['micro-center']);
  for (const source of ['truth_graph', 'simplycodes'] as const) {
    c.evidence['e-lead'].source = source;
    const result = compareCase(c);
    assert.deepEqual(result.provisional, []);
    assert.deepEqual(result.ranked, search.ranked);
    const held = find(result, offer.id);
    assert.equal(held.reason, 'unconfirmed_amount');
    assert.equal(held.totalCents, null);
    assert.deepEqual(held.unconfirmed, ['item']);
    assert.deepEqual(held.estimated, []);
  }
});

test('a seller page must belong to the quoted seller to support a provisional price', () => {
  const offer = path('example-seller', 100, 0);
  offer.lines[0] = { ...offer.lines[0], status: 'estimated', evidence: 'e-price' };
  const c = macbook([microCenter(), offer]);
  c.evidence['e-price'] = { ...c.evidence['e-page'], id: 'e-price', url: 'https://checkout.example-seller.example/offer' };
  assert.deepEqual(compareCase(c).provisional.map(row => [row.path, row.totalCents]), [[offer.id, 100]]);
  c.evidence['e-price'].url = 'https://another-seller.example/offer';
  const result = compareCase(c);
  assert.deepEqual(result.provisional, []);
  assert.equal(result.first, 'micro-center');
  const held = find(result, offer.id);
  assert.equal(held.reason, 'unconfirmed_amount');
  assert.equal(held.totalCents, null);
  assert.deepEqual(held.unconfirmed, ['item']);
});

test('an estimated line gives a total but keeps the path out of the ranking', () => {
  const estimatedTax = path('best-buy', 270000, 21600);
  estimatedTax.lines[1].status = 'estimated';
  const result = compareCase(macbook([microCenter(), estimatedTax]));
  assert.equal(find(result, 'best-buy').totalCents, 291600);
  assert.equal(find(result, 'best-buy').reason, 'estimated');
  assert.equal(result.first, 'micro-center');
});

test('trade-in credit is reported beside the cash total and never subtracted', () => {
  const withCredit = appleEducation();
  withCredit.lines.push(line('credit', 65000));
  const result = compareCase(macbook([withCredit]));
  assert.equal(find(result, 'apple-education').totalCents, 310500);
  assert.equal(find(result, 'apple-education').creditCents, 65000);
});

test('a weakly supported credit paid later leaves a cheaper confirmed cash total first', () => {
  // Alpha's cash lines are confirmed; only its later credit cites evidence that cannot confirm an amount.
  const weak = {
    'own-policy': { source: 'policy', url: 'https://www.alpha.example/promo/gift-card' },
    'store-check': { source: 'simplycodes', url: null },
  } as const;
  const cases = [['own-policy', 'estimated'], ['own-policy', 'confirmed'], ['store-check', 'estimated'], ['store-check', 'confirmed']] as const;
  for (const [[evidence, status], elsewhere] of cases.flatMap(entry => [[entry, false], [entry, true]] as const)) {
    const alpha = path('alpha', 100000, 8000);
    // A same-transaction credit redeemable only at another seller is no more taken at this checkout.
    alpha.lines.push({ kind: 'credit', cents: 15000, status, evidence, ...(elsewhere ? { redeem: 'same_transaction', at: 'other.example' } : { redeem: 'later' }) });
    const c = macbook([alpha, path('beta', 110000, 8800)]);
    c.evidence[evidence] = { id: evidence, ...weak[evidence], observedAt: '2026-12-01T17:40:00Z', text: 'Gift card with purchase' };
    const result = compareCase(c);
    const label = `${evidence} ${status}${elsewhere ? ' elsewhere' : ''}`;
    assert.deepEqual([result.first, result.fallback, result.savingCents], ['alpha', 'beta', 10800], label);
    const credited = find(result, 'alpha');
    assert.deepEqual([credited.totalCents, credited.reasons, credited.unconfirmed], [108000, [], ['credit']], label);
    // The credit amount stays unknown; the amount at checkout is the cash total, since nothing is taken off it there.
    assert.deepEqual([credited.creditCents, credited.outOfPocketCents], [null, 108000], label);
    assert.match(credited.nextCheck!, /Confirm the credit and redemption terms/, label);
  }
});

test('import paths and lines seen in another currency are not supported in the first release', () => {
  const imported = path('thomann', 280000, 25200, { channel: 'import' });
  const euros = path('euro-seller', 280000, 25200);
  euros.lines[0].observed = { cents: 259000, currency: 'EUR', rate: 1.081, rateEvidence: 'e-page' };
  const c = macbook([microCenter(), imported, euros]);
  c.evidence.older = { ...c.evidence['e-page'], id: 'older', observedAt: '2026-11-20T00:00:00Z' };
  imported.fulfilment.evidence = euros.fulfilment.evidence = 'older';
  const result = compareCase(c);
  for (const id of ['thomann', 'euro-seller']) {
    assert.equal(find(result, id).reason, 'unsupported');
    assert.equal(find(result, id).stockIssue, 'stale_stock');
    assert.equal(find(result, id).totalCents, null);
  }
});

test('ties are ranked in a stable order by path id', () => {
  const result = compareCase(macbook([path('b-store', 280000, 25200), path('a-store', 280000, 25200)]));
  assert.deepEqual(result.ranked.map(a => a.path), ['a-store', 'b-store']);
  assert.equal(result.savingCents, 0);
});

test('with one ranked path there is no fallback and no saving', () => {
  const result = compareCase(macbook([microCenter()]));
  assert.equal(result.first, 'micro-center');
  assert.equal(result.fallback, null);
  assert.equal(result.savingCents, null);
});

test('a record is rejected when discounts exceed the item price', () => {
  const tooMuch = bestBuy();
  tooMuch.lines.push(line('discount', 300001));
  assert.match(checkCase(macbook([tooMuch])).join('\n'), /best-buy: discounts exceed the item price/);
});

test('an unknown item price with a known discount leaves that path unranked and the rest compared', () => {
  const noPrice = path('best-buy', 300000, 24000);
  noPrice.lines[0] = line('item', null);
  noPrice.lines.push(line('discount', 5000));
  const c = macbook([microCenter(), noPrice]);
  assert.deepEqual(checkCase(c), []);
  const result = compareCase(c);
  assert.equal(find(result, 'best-buy').reason, 'missing_line');
  assert.deepEqual(find(result, 'best-buy').missing, ['item']);
  assert.equal(result.first, 'micro-center');
});

test('a rule that takes effect after the purchase date does not make a path eligible', () => {
  const nextYear = path('best-buy-match', 270000, 21600, {
    channel: 'price_match', matches: 'micro-center',
    eligibility: { state: 'eligible', rule: 'New match policy', evidence: 'e-policy', effectiveOn: '2027-01-01' },
  });
  const result = compareCase(macbook([microCenter(), nextYear]));
  assert.equal(find(result, 'best-buy-match').reason, 'unknown_eligibility');
  assert.equal(find(result, 'best-buy-match').ranked, false);
  assert.equal(result.first, 'micro-center');

  const onTheDay = macbook([microCenter(), nextYear], { purchaseOn: '2027-01-01' });
  assert.equal(compareCase(onTheDay).first, null);
  // One set of shopper notes records both sellers, including their new stock observations.
  for (const entry of Object.values(onTheDay.evidence)) entry.source = 'shopper';
  onTheDay.evidence['e-page'].observedAt = '2027-01-01T13:00:00Z';
  assert.equal(compareCase(onTheDay).first, 'best-buy-match');
});

test('an unknown eligibility needs no fabricated rule, while a stated eligibility requires rule, evidence and effectiveOn', () => {
  const unchecked = path('best-buy', 300000, 24000, { eligibility: { state: 'unknown' } });
  const c = macbook([microCenter(), unchecked]);
  assert.deepEqual(checkCase(c), []);
  const result = compareCase(c);
  assert.equal(find(result, 'best-buy').reason, 'unknown_eligibility');
  assert.equal(find(result, 'best-buy').ranked, false);

  const unsourced = path('best-buy', 300000, 24000, {
    eligibility: { state: 'eligible' } as unknown as Path['eligibility'],
  });
  assert.match(checkCase(macbook([unsourced])).join('\n'), /best-buy: eligibility "eligible" needs rule, evidence and effectiveOn/);
});

test('a line is rejected unless its amount is null exactly when its status is unknown', () => {
  // A case file is untyped JSON, so the CostLine union is enforced again at runtime.
  const unknownWithAmount = path('best-buy', 300000, 24000);
  unknownWithAmount.lines[1] = { kind: 'tax', cents: 24000, status: 'unknown', evidence: 'e-cart' } as unknown as CostLine;
  assert.match(checkCase(macbook([unknownWithAmount])).join('\n'), /best-buy: tax line is "unknown" but its amount is known/);

  const confirmedWithoutAmount = path('best-buy', 300000, 24000);
  confirmedWithoutAmount.lines[1] = { kind: 'tax', cents: null, status: 'confirmed', evidence: 'e-cart' } as unknown as CostLine;
  assert.match(checkCase(macbook([confirmedWithoutAmount])).join('\n'), /best-buy: tax line is "confirmed" but its amount is unknown/);
});

test('a record is rejected when a stated stock state has no evidence', () => {
  const unsourced = microCenter();
  unsourced.fulfilment = { method: 'pickup', stock: 'ready' } as unknown as Path['fulfilment'];
  assert.match(checkCase(macbook([unsourced])).join('\n'), /micro-center: stock "ready" needs evidence/);
});

test('a record is rejected when an amount is negative, fractional or unsafe', () => {
  for (const cents of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const bad = microCenter();
    bad.lines[0].cents = cents;
    assert.match(checkCase(macbook([bad])).join('\n'), /micro-center: item amount must be a nonnegative integer/);
  }
});

test('a record is rejected when it refers to evidence it does not hold', () => {
  const dangling = microCenter();
  dangling.lines[1].evidence = 'e-missing';
  assert.match(checkCase(macbook([dangling])).join('\n'), /micro-center: unknown evidence "e-missing"/);
});

test('a valid record has no errors, and comparing an invalid one throws', () => {
  assert.deepEqual(checkCase(macbook([microCenter(), appleEducation()])), []);
  const bad = microCenter();
  bad.lines[0].cents = -1;
  assert.throws(() => compareCase(macbook([bad])), /item amount must be a nonnegative integer/);
});

test('a quote recorded net of an instant discount totals the same as the offline totals helper', () => {
  const helper = fileURLToPath(new URL('../.agents/skills/compare-purchase-options/scripts/quote-totals.mjs', import.meta.url));
  const quote = { name: 'Micro Center pickup', itemCents: 280000, shippingCents: 0, feesCents: 0, taxCents: 25200 };
  const out = spawnSync(process.execPath, [helper], { input: JSON.stringify([quote]), encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const [{ baseCents }] = JSON.parse(out.stdout);
  assert.equal(find(compareCase(macbook([microCenter()])), 'micro-center').totalCents, baseCents);
});

test('the comparison records the case instant and rejects an ambiguous or mismatched decision time', () => {
  const c = macbook([microCenter()]);
  assert.equal(compareCase(c).asOf, '2026-12-01T23:59:59.999Z');
  for (const asOf of ['2026-12-01T18:00:00', '2026-12-01T18:00:00+25:00', '2026-12-02T18:00:00Z']) {
    c.context.asOf = asOf;
    assert.throws(() => compareCase(c), /asOf/);
  }
});

test('a decision time needs a real time-zone offset, from -12:00 to +14:00', () => {
  const c = macbook([microCenter()]);
  for (const asOf of ['2026-12-01T23:59:59-23:59', '2026-12-01T00:00:00+23:59', '2026-12-01T12:00:00-12:01', '2026-12-01T12:00:00+14:01', '2026-12-01T12:00:00+05:60']) {
    c.context.asOf = asOf;
    assert.throws(() => compareCase(c), /asOf/, asOf);
  }
  for (const [asOf, instant] of [['2026-12-01T23:59:59-12:00', '2026-12-02T11:59:59Z'], ['2026-12-01T00:00:00+14:00', '2026-11-30T10:00:00Z'], ['2026-12-01T12:00:00-00:00', '2026-12-01T12:00:00Z']]) {
    c.context.asOf = asOf;
    assert.equal(new Date(Date.parse(compareCase(c).asOf)).toISOString().replace('.000', ''), instant, asOf);
  }
});

test('a same-transaction credit cannot escape the evidence hold through a www alias', () => {
  for (const [domain, at] of [['alpha.example', 'www.alpha.example'], ['WWW.ALPHA.EXAMPLE', 'alpha.example']]) {
    const alpha = path('alpha', 100000, 8000, { domain });
    alpha.lines.push({ kind: 'credit', cents: 15000, status: 'confirmed', evidence: 'weak', redeem: 'same_transaction', at });
    const c = macbook([alpha, path('beta', 110000, 8800)]);
    c.evidence.weak = { id: 'weak', source: 'simplycodes', url: null, observedAt: '2026-12-01T17:40:00Z', text: 'Gift card' };
    const result = compareCase(c);
    assert.equal(result.first, 'beta', domain);
    assert.equal(result.savingCents, null);
    const held = find(result, 'alpha');
    assert.deepEqual(held.reasons, ['unconfirmed_amount']);
    assert.equal(held.outOfPocketCents, null);
  }
});

test('a malformed redemption domain cannot turn a same-transaction credit into later value', () => {
  for (const at of ['alpha.example.', 'https://www.alpha.example', 'www. alpha.example']) {
    const alpha = path('alpha', 100000, 8000, { domain: 'alpha.example' });
    alpha.lines.push({ kind: 'credit', cents: 15000, status: 'confirmed', evidence: 'weak', redeem: 'same_transaction', at });
    const c = macbook([alpha]);
    c.evidence.weak = { id: 'weak', source: 'simplycodes', url: null, observedAt: '2026-12-01T17:40:00Z', text: 'Gift card' };
    assert.throws(() => compareCase(c), /credit.*domain/, at);
  }
});

test('an item recorded without a part number or GTIN leaves a listing unresolved, not different', () => {
  const listed = path('reseller', 250000, 22500);
  const gtinOnly = path('marketplace', 240000, 21600, { offered: { gtin: '0000000000001', variant: { condition: 'new' }, evidence: 'e-page' } });
  const openBox = path('outlet', 200000, 18000, { offered: { mpn: MPN, variant: { condition: 'open_box' }, evidence: 'e-page' } });
  const unnamed = macbook([listed, gtinOnly, openBox]);
  delete unnamed.item.mpn;
  const result = compareCase(unnamed);
  for (const id of ['reseller', 'marketplace']) {
    assert.deepEqual([find(result, id).relation, find(result, id).ranked, find(result, id).reason], ['unresolved', false, 'unresolved'], id);
  }
  assert.equal(find(result, 'outlet').relation, 'alternative');
  assert.deepEqual([result.first, result.fallback, result.savingCents, result.provisional], [null, null, null, []]);
  // Identifiers of different kinds share nothing to compare either.
  assert.equal(find(compareCase(macbook([gtinOnly])), 'marketplace').relation, 'unresolved');
});
