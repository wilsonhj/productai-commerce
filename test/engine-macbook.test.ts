import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compareCase } from '../src/engine/case.ts';
import type { PurchaseCase } from '../src/engine/case.ts';
import { parseCase } from '../src/engine/load.ts';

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

test('inside the competitor-match blackout the price match is excluded and Micro Center leads', () => {
  const result = compareCase(macbook(c => { c.context.purchaseOn = '2026-11-30'; }));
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
