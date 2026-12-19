import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compareCase } from '../src/engine/case.ts';
import type { PurchaseCase } from '../src/engine/case.ts';
import { parseCase, validateCase } from '../src/engine/load.ts';
import { checkoutBrief } from '../src/engine/server.ts';

// A real purchase on 2026-12-12, from the shopper's notes (not verified prices). Seller domains are
// reserved example domains. In the file, tax and the recycling fee are estimates everywhere except the
// tax on the Best Buy receipt.
const text = readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8');

function macbook(change: (c: PurchaseCase) => void = () => {}): PurchaseCase {
  const c = parseCase(text);
  change(c);
  return c;
}

function confirmFee(c: PurchaseCase, pathId: string) {
  const fee = c.paths.find(p => p.id === pathId)!.lines.find(l => l.kind === 'fee')!;
  fee.status = 'confirmed';
}

test('while tax and fees are estimates nothing is confirmed, and the price match leads provisionally', () => {
  const result = compareCase(macbook());
  assert.deepEqual(result.ranked, []);
  assert.equal(result.first, null);
  assert.equal(result.savingCents, null);
  // Both leaders cost $3,291.36 in cash; only Best Buy takes the trade-in in the same transaction.
  assert.deepEqual(result.provisional.map(a => [a.path, a.totalCents, a.outOfPocketCents]), [
    ['bb-match', 329136, 219136],
    ['mc-tustin', 329136, 329136],
    ['bb-direct', 366849, 256849],
  ]);
});

test('a provisional pick names its estimated lines', () => {
  const result = compareCase(macbook());
  assert.deepEqual(result.provisional.map(a => a.estimated), [['fee'], ['fee', 'tax'], ['fee', 'tax']]);
});

test('once the receipt confirms the fee, the price match is the confirmed first choice', () => {
  const result = compareCase(macbook(c => confirmFee(c, 'bb-match')));
  const [first] = result.ranked;
  assert.deepEqual([first.path, first.totalCents, first.outOfPocketCents, first.creditCents], ['bb-match', 329136, 219136, 110000]);
  assert.equal(result.first, 'bb-match');
  assert.deepEqual(result.provisional.map(a => a.path), ['mc-tustin', 'bb-direct']);
  // A saving is claimed only between two confirmed totals.
  assert.equal(result.savingCents, null);
});

test('a same-transaction credit breaks a confirmed tie on cash', () => {
  const result = compareCase(macbook(c => {
    for (const p of c.paths) for (const l of p.lines) if (l.status === 'estimated') l.status = 'confirmed';
    // Renamed so that the path id, the last tie-break, would put Micro Center first.
    c.paths.find(p => p.id === 'mc-tustin')!.id = 'a-mc-tustin';
    c.paths.find(p => p.id === 'bb-match')!.matches = 'a-mc-tustin';
  }));
  assert.deepEqual(result.ranked.map(a => a.path), ['bb-match', 'a-mc-tustin', 'bb-direct']);
  assert.equal(result.savingCents, 0);
});

test('cash stays the first ranking key: a credit never lifts a dearer path', () => {
  const result = compareCase(macbook(c => {
    c.paths.find(p => p.id === 'mc-tustin')!.lines.find(l => l.kind === 'item')!.cents = 304998;
  }));
  assert.deepEqual(result.provisional.map(a => a.path), ['mc-tustin', 'bb-match', 'bb-direct']);
});

test('a sold-out competitor rules out a price match before and after the fee is confirmed', () => {
  const c = macbook();
  c.paths.find(p => p.id === 'mc-tustin')!.fulfilment.stock = 'sold_out';
  assert.deepEqual(compareCase(c).provisional.map(a => a.path), ['bb-direct']);
  confirmFee(c, 'bb-match');
  const result = compareCase(c);
  assert.equal(result.first, null);
  assert.equal(result.unranked.find(a => a.path === 'bb-match')!.reason, 'match_unavailable');
  assert.throws(() => checkoutBrief(c, 'bb-match'), /match_unavailable/);
});

test('a price match requires two identifiable, independent sellers', () => {
  const c = macbook();
  const [competitor, match] = c.paths;
  confirmFee(c, match.id);
  for (const domain of [match.domain + '.', 'www.' + match.domain, 'shop.' + match.domain, 'https://' + match.domain, '?']) {
    competitor.domain = domain;
    assert.equal(compareCase(c).unranked.find(a => a.path === match.id)?.reason, 'match_unavailable', domain);
    assert.throws(() => checkoutBrief(c, match.id), /match_unavailable/);
  }
  // Real public and private suffixes exercise the offline suffix list. No hosts are contacted.
  for (const suffix of ['example', 'co.uk', 'myshopify.com']) {
    match.domain = 'pickup.seller.' + suffix;
    competitor.domain = 'shop.seller.' + suffix;
    assert.equal(compareCase(c).first, null, suffix);
    assert.throws(() => checkoutBrief(c, match.id), /match_unavailable/);
    competitor.domain = 'shop.other.' + suffix;
    assert.equal(compareCase(c).first, match.id, suffix);
  }
  competitor.domain = 'other.example';
  competitor.seller = ' ' + match.seller.toUpperCase();
  assert.equal(compareCase(c).first, null);
});

test('inside the competitor-match blackout the price match is excluded and Micro Center leads', () => {
  const result = compareCase(macbook(c => {
    c.context.purchaseOn = '2026-11-30';
    c.evidence['e-notes'].observedAt = '2026-11-30T10:00:00Z';
  }));
  assert.equal(result.unranked.find(a => a.path === 'bb-match')!.reason, 'excluded');
  assert.equal(result.provisional[0].path, 'mc-tustin');
});

test('the trade-in does not reduce the cash total, so tax stays on the full item price', () => {
  const withCredit = compareCase(macbook()).provisional.find(a => a.path === 'bb-match')!;
  const without = compareCase(macbook(c => {
    const p = c.paths.find(p => p.id === 'bb-match')!;
    p.lines = p.lines.filter(l => l.kind !== 'credit');
  })).provisional.find(a => a.path === 'bb-match')!;
  assert.equal(withCredit.totalCents, without.totalCents);
  assert.equal(without.outOfPocketCents, without.totalCents);
});

test('a credit paid later, or redeemable at another seller, does not reduce out-of-pocket', () => {
  for (const change of [{ redeem: 'later' as const }, { at: 'microcenter.example' }, { redeem: undefined }]) {
    const result = compareCase(macbook(c => {
      Object.assign(c.paths.find(p => p.id === 'bb-match')!.lines.find(l => l.kind === 'credit')!, change);
    }));
    const assessed = result.provisional.find(a => a.path === 'bb-match')!;
    assert.equal(assessed.outOfPocketCents, 329136, JSON.stringify(change));
    assert.equal(assessed.creditCents, 110000);
  }
});

test('the other configurations stay alternatives and are never ranked against this item', () => {
  const result = compareCase(macbook());
  const reasons = Object.fromEntries(result.unranked.map(a => [a.path, a.reason]));
  assert.equal(reasons['bb-match-14'], 'alternative');
  assert.equal(reasons['bb-openbox-48'], 'alternative');
  assert.equal(reasons['bb-match-48'], 'excluded');
  assert.ok(!result.provisional.some(a => a.path.endsWith('-14') || a.path.endsWith('-48')));
});

test('a case file that is not a valid case is refused with the reason', () => {
  assert.throws(() => parseCase('{'), /not valid JSON/);
  assert.throws(() => parseCase('{"id":"x"}'), /Invalid purchase case/);
  const broken = JSON.parse(text);
  broken.paths[0].lines[0].evidence = 'e-missing';
  assert.throws(() => parseCase(JSON.stringify(broken)), /unknown evidence "e-missing"/);
});

test('redemption details belong only on credit lines', () => {
  const broken = JSON.parse(text);
  broken.paths[0].lines[0].redeem = 'same_transaction';
  assert.throws(() => parseCase(JSON.stringify(broken)), /mc-tustin: only a credit line can say how it is redeemed/);
});

test('an unknown trade-in amount never wins a tie on cash', () => {
  const result = compareCase(macbook(c => {
    const credit = c.paths.find(p => p.id === 'bb-match')!.lines.find(l => l.kind === 'credit')!;
    credit.cents = null;
    credit.status = 'unknown';
  }));
  assert.deepEqual(result.provisional.map(a => [a.path, a.outOfPocketCents]).slice(0, 2), [['mc-tustin', 329136], ['bb-match', null]]);
});

test('a case file with an unrecognised choice is refused, not read as eligible', () => {
  const broken = JSON.parse(text);
  broken.paths[1].eligibility.state = 'exclude';
  assert.throws(() => parseCase(JSON.stringify(broken)), /Invalid purchase case: .*paths\[1\]\.eligibility\.state/);
});

test('an estimated trade-in does not break a confirmed tie, and is named as an estimate', () => {
  const result = compareCase(macbook(c => {
    for (const p of c.paths) for (const l of p.lines) if (l.status === 'estimated') l.status = 'confirmed';
    c.paths.find(p => p.id === 'bb-match')!.lines.find(l => l.kind === 'credit')!.status = 'estimated';
    c.paths.find(p => p.id === 'mc-tustin')!.id = 'a-mc-tustin';
    c.paths.find(p => p.id === 'bb-match')!.matches = 'a-mc-tustin';
  }));
  assert.equal(result.first, 'a-mc-tustin');
  const match = result.ranked.find(a => a.path === 'bb-match')!;
  assert.equal(match.outOfPocketCents, null);
  assert.deepEqual(match.estimated, ['credit']);
});

test('a case file may carry stored store checks, keyed by seller domain', () => {
  const withStores = JSON.parse(text);
  const record = { check: { verdict: 'VERIFIED_OK', workingCount: 1, lastTestedAt: '2026-12-05T00:00:00Z', stale: false }, checkedAt: '2026-12-14T02:00:00.000Z' };
  withStores.platform = { stores: { 'bestbuy.example': record, 'microcenter.example': { check: null, checkedAt: '2026-12-14T02:00:00.000Z' } } };
  assert.deepEqual(parseCase(JSON.stringify(withStores)).platform!.stores!['bestbuy.example'], record);
  for (const stores of [['bestbuy.example'], { 'bestbuy.example': null }, { 'bestbuy.example': { check: null } }, { 'bestbuy.example': { check: null, checkedAt: 'recently' } },
    { 'bestbuy.example': { ...record, check: { ...record.check, verdict: 'PROBABLY' } } }, { 'bestbuy.example': { ...record, check: { ...record.check, workingCount: -1 } } }]) {
    withStores.platform = { stores };
    assert.throws(() => parseCase(JSON.stringify(withStores)), /case\.platform\.stores/, JSON.stringify(stores));
  }
});

const codeCheck = { state: 'scoped_negative', offers: 0, channels: ['web', 'app'], checkedAt: '2026-12-14T02:00:00.000Z', evidence: 'codes:bestbuy.example:1' };
function withChecks() {
  const c = JSON.parse(text);
  c.evidence[codeCheck.evidence] = { id: codeCheck.evidence, source: 'simplycodes', url: null, observedAt: codeCheck.checkedAt, text: 'SimplyCodes checkout lookup for bestbuy.example.' };
  c.platform = {
    stores: { 'bestbuy.example': { check: { verdict: 'VERIFIED_OK', workingCount: 1, lastTestedAt: '2026-12-05T00:00:00Z', stale: false }, checkedAt: '2026-12-14T02:00:00.000Z' } },
    lookups: { 'bestbuy.example': codeCheck },
  };
  return c;
}

test('a case file may carry stored code checks, keyed by seller host, each citing its evidence', () => {
  assert.deepEqual(parseCase(JSON.stringify(withChecks())).platform!.lookups!['bestbuy.example'], codeCheck);
  for (const lookup of [{ ...codeCheck, state: 'maybe' }, { ...codeCheck, offers: -1 }, { ...codeCheck, offers: 1.5 }, { ...codeCheck, checkedAt: 'recently' },
    { ...codeCheck, channels: ['x'.repeat(41)] }, { ...codeCheck, codeRef: 'synthetic-ref' }, { ...codeCheck, link: 'https://bestbuy.example/' }]) {
    const c = withChecks();
    c.platform.lookups['bestbuy.example'] = lookup;
    assert.throws(() => parseCase(JSON.stringify(c)), /case\.platform\.lookups/, JSON.stringify(lookup));
  }
  const dangling = withChecks();
  delete dangling.evidence[codeCheck.evidence];
  assert.throws(() => parseCase(JSON.stringify(dangling)), /platform\.lookups\.bestbuy\.example: unknown evidence "codes:bestbuy\.example:1"/);
  const other = withChecks();
  other.platform.notes = {};
  assert.throws(() => parseCase(JSON.stringify(other)), /case\.platform may hold only stores and lookups/);
});

test('a checkout brief for a saved case shows the store and code checks the case file carries', () => {
  const brief = checkoutBrief(parseCase(JSON.stringify(withChecks())), 'bb-direct') as Record<string, unknown>;
  assert.deepEqual(brief.storeCheck, { verdict: 'VERIFIED_OK', workingCount: 1, lastTestedAt: '2026-12-05T00:00:00Z', stale: false });
  assert.equal(brief.storeCheckedAt, '2026-12-14T02:00:00.000Z');
  assert.deepEqual(brief.codeCheck, { ...codeCheck, source: 'SimplyCodes',
    scope: 'Savings checks cover the store. Confirm whether this product qualifies at checkout.',
    summary: 'SimplyCodes has no claim either way for this store.' });
  const unchecked = checkoutBrief(parseCase(JSON.stringify(withChecks())), 'mc-tustin') as Record<string, unknown>;
  assert.deepEqual([unchecked.storeCheck, unchecked.storeCheckedAt, unchecked.codeCheck], ['not_checked', null, 'not_checked']);
});

test('a case refused for its shape names where it first departs, and is told the path limit only when that is the problem', () => {
  const many = JSON.parse(text);
  many.paths = Array.from({ length: 41 }, (_, i) => ({ ...many.paths[0], id: `path-${i}` }));
  assert.deepEqual(validateCase(many), { at: 'case.paths', problems: ['case.paths: a case holds at most 40 ways to buy'] });
  assert.throws(() => parseCase(JSON.stringify(many)), /Invalid purchase case: case\.paths: a case holds at most 40 ways to buy/);
  // An earlier problem is the one reported, even with too many paths.
  many.evidence['e-notes'].url = 5;
  many.item.variant.condition = 'mint';
  assert.deepEqual(validateCase(many), { at: 'case.evidence.e-notes.url', problems: ['case.evidence.e-notes.url'] });
  many.evidence['e-notes'].url = null;
  assert.deepEqual(validateCase(many), { at: 'case.item.variant.condition', problems: ['case.item.variant.condition'] });
  // A path that is wrong inside a short list is named by its place, without the limit.
  const one = JSON.parse(text);
  one.paths[2].channel = 'auction';
  assert.deepEqual(validateCase(one), { at: 'case.paths[2].channel', problems: ['case.paths[2].channel'] });
  assert.equal(validateCase(JSON.parse(text)), null);
});

test('a case file whose evidence link carries credentials, a query or a fragment is refused, so no secret is loaded', () => {
  for (const url of ['https://bestbuy.example/site/p?session=example-only', 'https://bestbuy.example/site/p#token=example-only', 'ftp://bestbuy.example/site/p',
    'https://example-user:example-password@bestbuy.example/site/p', 'https://example-user@bestbuy.example/site/p']) {
    const value = JSON.parse(text);
    value.evidence['e-notes'].url = url;
    assert.throws(() => parseCase(JSON.stringify(value)), /e-notes: evidence url must be http or https with no credentials, query or fragment/, url);
  }
  const clean = JSON.parse(text);
  clean.evidence['e-notes'].url = 'https://bestbuy.example/site/p';
  assert.doesNotThrow(() => parseCase(JSON.stringify(clean)));
});

test('either side of a price match needs a stock observation within 24 hours through the decision instant', () => {
  const c = macbook();
  c.context.asOf = '2026-12-12T12:00:00-08:00';
  confirmFee(c, 'bb-match');
  c.evidence.stock = { ...c.evidence['e-notes'], id: 'stock' };
  for (const path of c.paths.slice(0, 2)) {
    path.fulfilment.evidence = 'stock';
    for (const [time, reason] of [
      ['2026-12-11T19:59:59.999Z', 'stale_stock'],
      ['2026-12-12T20:00:00.001Z', 'future_stock'],
      ['2026-12-11T20:00:00Z', null],
      ['2026-12-12T20:00:00Z', null],
    ] as const) {
      c.evidence.stock.observedAt = time;
      const result = compareCase(c);
      if (reason) {
        assert.equal(result.first, null);
        assert.equal(result.unranked.find(a => a.path === path.id)?.reason, reason);
        assert.throws(() => checkoutBrief(c, 'bb-match'), /cannot be bought/);
      } else {
        assert.equal(result.first, 'bb-match');
        assert.equal((checkoutBrief(c, 'bb-match') as { ranked: boolean }).ranked, true);
      }
    }
    path.fulfilment.evidence = 'e-notes';
  }
});

test('a policy or store verdict cannot confirm a listing, stock, price, fee or discount on either side of a match', () => {
  for (const source of ['policy', 'simplycodes'] as const) {
    for (const id of ['mc-tustin', 'bb-match']) {
      for (const fact of ['identity', 'stock', 'item', 'fee', 'discount'] as const) {
        const c = macbook();
        confirmFee(c, 'bb-match');
        const p = c.paths.find(p => p.id === id)!;
        c.evidence.weak = { ...c.evidence['e-notes'], id: 'weak', source };
        if (fact === 'identity') p.offered.evidence = 'weak';
        else if (fact === 'stock') p.fulfilment.evidence = 'weak';
        else if (fact === 'discount') p.lines.push({ kind: fact, evidence: 'weak', status: 'confirmed', cents: 100 });
        else Object.assign(p.lines.find(l => l.kind === fact)!, { evidence: 'weak', status: 'confirmed' });
        const result = compareCase(parseCase(JSON.stringify(c)));
        const held = result.unranked.find(a => a.path === id)!;
        assert.equal(held?.reason, fact === 'stock' ? 'unknown_stock' : fact === 'identity' ? 'unresolved' : 'unconfirmed_amount',
          [id, source, fact].join(' '));
        assert.ok(held.nextCheck);
        assert.ok(!result.provisional.some(a => a.path === 'bb-match'));
        assert.ok(!result.ranked.some(a => a.path === 'bb-match'));
        assert.throws(() => checkoutBrief(c, 'bb-match'), /cannot be bought/);
      }
    }
  }
});

// Both delegation tests below require real private suffixes for the offline registrable-domain check.
test('a single seller page cannot establish both offers, even across a delegated domain', () => {
  for (const url of [null, 'https://spec-example.s3.amazonaws.com/offer']) {
    const c = macbook();
    const [direct, match] = c.paths;
    if (url) {
      direct.domain = new URL(url).hostname;
      match.domain = 'amazonaws.com';
    }
    Object.assign(c.evidence['e-notes'], { source: 'page', url });
    for (const status of ['estimated', 'confirmed'] as const) {
      match.lines.find(line => line.kind === 'fee')!.status = status;
      const result = compareCase(c);
      assert.ok(result.provisional.some(a => a.path === direct.id));
      assert.ok(![...result.ranked, ...result.provisional].some(a => a.path === match.id));
      assert.throws(() => checkoutBrief(c, match.id), { code: 'not_available' });
    }
  }
});

test('a page must be under the seller host and share its registrable domain', () => {
  const c = macbook();
  const [p] = c.paths;
  c.paths = [p];
  for (const [seller, host, usable] of [
    ['shop.example', 'checkout.shop.example', true],
    ['shop.seller.example', 'other.seller.example', false],
    ['myshopify.com', 'spec-example.myshopify.com', false],
    ['amazonaws.com', 'spec-example.s3.amazonaws.com', false],
  ] as const) {
    p.domain = seller;
    Object.assign(c.evidence['e-notes'], { source: 'page', url: 'https://' + host + '/offer' });
    const result = compareCase(c);
    assert.equal(result.provisional.length, usable ? 1 : 0, host);
    if (!usable) {
      assert.equal(result.unranked[0].stockIssue, 'unknown_stock');
      assert.deepEqual(result.unranked[0].unconfirmed, ['item', 'tax', 'shipping', 'fee']);
      assert.ok(result.unranked[0].reasons.includes('unknown_eligibility'));
    }
  }
});

test('repeated whitespace and a variant stated on only one side cannot create a match', () => {
  for (const edit of [
    (c: PurchaseCase) => { c.paths[0].seller = ' BEST  Buy '; },
    (c: PurchaseCase) => { c.paths[0].offered.variant.region = 'Japan'; },
    (c: PurchaseCase) => { c.paths[1].offered.variant.region = 'Japan'; },
  ]) {
    const c = macbook(edit);
    confirmFee(c, 'bb-match');
    assert.equal(compareCase(c).first, null);
    assert.throws(() => checkoutBrief(c, 'bb-match'), /match_unavailable/);
  }
});

test('both ends of the stock window respect fractional milliseconds and timezone offsets', () => {
  const c = macbook();
  c.paths = c.paths.slice(0, 1);
  c.context.asOf = '2026-12-12T12:00:00.0005-08:00';
  for (const [time, issue] of [
    ['2026-12-11T20:00:00.0004999Z', 'stale_stock'],
    ['2026-12-11T20:00:00.00050Z', undefined],
    ['2026-12-12T20:00:00.000500Z', undefined],
    ['2026-12-12T20:00:00.0005001Z', 'future_stock'],
  ] as const) {
    c.evidence['e-notes'].observedAt = time;
    assert.equal(compareCase(c).unranked[0].stockIssue, issue, time);
    assert.equal(checkoutBrief(c, c.paths[0].id).stockIssue, issue, time);
  }
});

test('the brief keeps independent holds and checks when pending approval masks old stock', () => {
  const c = macbook();
  const [p] = c.paths;
  p.eligibility.state = 'pending';
  c.evidence.old = { ...c.evidence['e-notes'], id: 'old', observedAt: '2024-01-02T00:00:00Z' };
  p.fulfilment.evidence = 'old';
  p.lines = p.lines.filter(l => l.kind !== 'fee');
  for (const row of [compareCase(c).unranked[0], checkoutBrief(c, p.id)]) {
    assert.equal(row.reason, 'pending');
    assert.equal(row.stockIssue, 'stale_stock');
    assert.equal(row.stockObservedAt, c.evidence.old.observedAt);
    assert.deepEqual(row.reasons, ['pending', 'stale_stock', 'missing_line', 'estimated']);
    for (const check of [/approval/i, /recheck stock/i, /fee/i, /tax/i]) assert.match(row.nextCheck!, check);
  }
});

test('estimated later credits are labelled without holding back confirmed cash', () => {
  const c = macbook();
  const [p] = c.paths;
  for (const line of p.lines) line.status = 'confirmed';
  p.lines.push({ kind: 'credit', redeem: 'later', cents: 1000, status: 'estimated', evidence: 'e-notes' });
  for (const row of [compareCase(c).ranked[0], checkoutBrief(c, p.id)]) {
    assert.equal(row.ranked, true);
    assert.equal(row.creditCents, 1000);
    assert.deepEqual(row.estimated, ['credit']);
    assert.equal(row.outOfPocketCents, row.totalCents);
  }
});

test('a pending match still reports the competitor stock hold and the checks for both sellers', () => {
  const c = macbook();
  const [competitor, match] = c.paths;
  confirmFee(c, match.id);
  match.eligibility.state = 'pending';
  c.evidence.old = { ...c.evidence['e-notes'], id: 'old', observedAt: '2024-01-02T00:00:00Z' };
  competitor.fulfilment.evidence = 'old';
  const result = compareCase(c);
  const row = result.unranked.find(a => a.path === match.id)!;
  assert.equal(row.reason, 'pending');
  assert.deepEqual(row.reasons, ['pending', 'match_unavailable']);
  assert.ok(!result.provisional.includes(row));
  assert.match(row.nextCheck!, /approval/i);
  assert.match(row.nextCheck!, /competitor.*recheck stock.*24 hours/i);
  assert.throws(() => checkoutBrief(c, match.id), {
    code: 'not_available', message: /approval.*competitor.*recheck stock.*24 hours/i,
  });

  // A fresh stock check leaves the seller approval and competitor price as separate holds.
  // Once the seller approves, the estimated competitor price is discussable.
  competitor.fulfilment.evidence = 'e-notes';
  competitor.lines.find(l => l.kind === 'item')!.status = 'estimated';
  assert.deepEqual(compareCase(c).unranked.find(a => a.path === match.id)!.reasons, ['pending', 'competitor_price']);
  match.eligibility.state = 'eligible';
  assert.equal(checkoutBrief(c, match.id).priceMatch?.priceStatus, 'estimated');
});
