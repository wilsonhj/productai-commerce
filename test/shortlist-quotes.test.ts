import assert from 'node:assert/strict';
import test from 'node:test';
import { shortlistExamples } from '../src/shortlist/examples.js';
import { assessQuotes } from '../src/shortlist/quotes.ts';

const now = Date.parse('2026-12-19T18:00:00Z');
const instant = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const laptop = {
  id: 'q1', candidateId: 'm5-24', storeId: 'store-a', method: 'delivery',
  partNumber: 'EX-M5P-24-1TB', condition: 'new', currency: 'USD',
  item: 120_099, tax: 9_100, shipping: 111, fee: 22, duty: 0, accessories: [], discount: 0,
  appraisal: 0, bonus: 0, redeem: 'later', stackingConfirmed: false,
  observedAt: instant(-120), expiresAt: null, stock: 'ready', stockAt: instant(-60), confirmedAt: instant(-30),
};
const body = (...quotes: unknown[]) => ({ exampleId: 'macbooks', currency: 'USD', quotes });
const assess = (...quotes: unknown[]) => assessQuotes(body(...quotes), now).cases[0];
const single = (changes: object) => assess({ ...laptop, ...changes }).quotes[0];

test('purchase case ranks by cash and breaks ties on due today, without cross-configuration savings', () => {
  const { asOf, cases } = assessQuotes(body(
    laptop,
    { ...laptop, id: 'q2', storeId: 'store-b', appraisal: 42_123, redeem: 'same_transaction' },
    { ...laptop, id: 'q3', storeId: 'store-c', item: 120_100, appraisal: 60_000, redeem: 'same_transaction' },
    { ...laptop, id: 'q4', candidateId: 'm5-48', partNumber: 'EX-M5P-48-1TB', item: 110_000 },
  ), now);
  assert.equal(asOf, instant(0));
  assert.deepEqual(cases.map(c => [c.caseId, c.first, c.fallback, c.savingCents]), [
    ['example-m5-24-new', 'q2', 'q1', 0], ['example-m5-48-new', 'q4', null, null],
  ]);
  const brief = cases[0].quotes.find(q => q.id === 'q2')!;
  assert.equal(brief.totalCents, 129_332);
  assert.equal(brief.outOfPocketCents, 87_209);
  assert.equal(brief.stockAgeMs, 3_600_000);
  assert.deepEqual(brief.sources.map(s => s.observedAt).sort(), [instant(-120), instant(-60), instant(-30)]);
  assert.ok(brief.sources.every(s => s.source === 'shopper' && s.url === null));
});

test('accessories, duty, discount and two credit timings reconcile to the cent', () => {
  const rig = {
    ...laptop, candidateId: 'fx5-kit', partNumber: 'EX-FX5-KIT-XLR2', accessories: [4_599], duty: 25,
    discount: 456, bonus: 2_100, appraisal: 16_000, redeem: 'same_transaction', bonusRedeem: 'later',
    expiresAt: instant(1), stackingConfirmed: true,
  };
  const cameras = (quote: unknown) => assessQuotes({ ...body(quote), exampleId: 'cameras' }, now).cases[0].quotes[0];
  const result = cameras(rig);
  assert.equal(result.totalCents, 133_500);
  assert.equal(result.outOfPocketCents, 117_500);
  assert.equal(result.deferredCents, 2_100);
  assert.deepEqual(result.lines.filter(l => l.kind === 'credit').map(l => l.redeem), ['same_transaction', 'later']);
  assert.equal(result.lines.find(l => l.kind === 'discount')?.cents, 456);
  assert.equal(result.validUntil, instant(1));
  assert.equal(result.lines.find(line => line.label === 'Approved CFexpress Type A card')?.cents, 4_599);
  assert.equal(cameras({ ...rig, accessories: [null] }).ranked, false);
  assert.throws(() => cameras({ ...rig, accessories: [] }));
});

test('missing charges, expired promotions and unconfirmed stacking cannot win or support a saving', () => {
  for (const [change, reason] of [
    [{ duty: null }, /duty/i], [{ fee: null }, /fee/i], [{ tax: null }, /tax/i],
    [{ appraisal: null }, /appraisal/i], [{ discount: null }, /discount/i],
    [{ discount: 500 }, /expir/i], [{ expiresAt: instant(0) }, /expir/i],
    [{ discount: 500, appraisal: 5_000, expiresAt: instant(1) }, /combin/i],
    [{ bonus: 500, appraisal: 5_000, expiresAt: instant(1) }, /combin/i],
    [{ confirmedAt: null }, /confirm/i], [{ observedAt: null }, /quote/i],
    [{ confirmedAt: instant(-121) }, /confirm/i], [{ confirmedAt: instant(1) }, /confirm/i],
  ] as const) {
    const result = assess(laptop, { ...laptop, id: 'cheap', storeId: 'store-b', item: 10_000, ...change });
    assert.equal(result.first, laptop.id);
    assert.equal(result.fallback, null);
    assert.equal(result.savingCents, null);
    const held = result.quotes.find(q => q.id === 'cheap')!;
    assert.match(held.holds.join(' '), reason);
    assert.deepEqual([held.totalCents, held.outOfPocketCents, held.deferredCents], [null, null, null]);
  }
});

test('catalog identity, condition, store, unit and remaining warranty are independent guards', () => {
  const box = { candidateId: 'm5-24-box-b', condition: 'open-box', storeId: 'notebook-outlet-tustin', unitId: 'B12' };
  assert.equal(single(box).ranked, true);
  for (const change of [
    { candidateId: 'm6-24', partNumber: 'EX-M6-24-1TB' },
    { partNumber: 'EX-M5P-48-1TB' }, { condition: 'open-box' }, { ...box, condition: 'new' },
    { ...box, unitId: 'A42' }, { ...box, unitId: undefined }, { ...box, storeId: 'store-a' },
    { ...box, candidateId: 'm5-24-box-a', unitId: 'A42' },
  ]) assert.equal(single(change).ranked, false);
});

test('stock needs a dated, ready observation and confirmation, with an inclusive 24-hour limit', () => {
  assert.equal(single({ stockAt: instant(-1440) }).ranked, true);
  for (const change of [
    { stockAt: new Date(now - 86_400_001).toISOString() }, { stockAt: instant(1) }, { stockAt: null },
    { stock: 'unknown' }, { stock: 'sold_out' }, { stock: 'online', method: 'pickup' },
    { stockAt: instant(-15) },
  ]) assert.equal(single(change).ranked, false);
});

test('a newer sellout suspends only matching stock and a return requires fresh confirmation', () => {
  const sold = { ...laptop, id: 'sold', stock: 'sold_out', stockAt: instant(-25), confirmedAt: null };
  const other = { ...laptop, id: 'other', method: 'pickup', item: 130_000 };
  assert.equal(assess(laptop, sold, other).first, 'other');
  assert.equal(assess(laptop, { ...sold, storeId: 'store-b' }).first, 'q1');
  assert.equal(assess(laptop, { ...sold, stockAt: laptop.stockAt }).first, null);
  const returned = { ...laptop, id: 'back', stockAt: instant(-10) };
  assert.equal(assess(laptop, returned).first, null);
  assert.equal(assess(laptop, sold, returned).first, null);
  const outage = { ...returned, stock: 'unknown' };
  assert.equal(assess(laptop, outage).first, 'q1');
  assert.equal(assess(laptop, sold, outage).first, null);
  assert.equal(assess(laptop, sold, { ...returned, confirmedAt: instant(0) }).first, 'back');
});

test('convert each line once with exact decimal half-up rounding and dated evidence', () => {
  const fx = { rate: '1.005', source: 'bank', observedAt: instant(-90) };
  const eur = { currency: 'EUR', item: 100, tax: 0, fee: 0, shipping: 0 };
  const result = single({ ...eur, fx });
  assert.equal(result.totalCents, 101);
  assert.deepEqual(result.lines[0], { kind: 'item', label: 'Item', originalCents: 100, cents: 101 });
  assert.ok(result.sources.some(s => s.observedAt === fx.observedAt));
  for (const partial of [undefined, { ...fx, observedAt: null }, { ...fx, observedAt: instant(1) }]) {
    const held = single({ ...eur, fx: partial });
    assert.equal(held.totalCents, null);
    assert.match(held.holds.join(' '), /rate/i);
  }
});

test('refuse invalid shapes, arbitrary identity overrides, private fields and unsafe arithmetic', () => {
  for (const value of [
    null, body(), body(laptop, laptop), body(...Array(21).fill(laptop)),
    { ...body(laptop), exampleId: 'unknown' }, { ...body(laptop), asOf: instant(-90) },
    ...[
      { id: 'q?1' }, { candidateId: 'fx5-kit' }, { caseId: 'other' }, { notes: 'private' }, { '': 'private' },
      { stockAt: '2026-02-30T01:00:00Z' }, { observedAt: '2026-12-19' }, { confirmedAt: '2026-12-19T12:00:00.0001Z' },
      { storeId: 'store.example' }, { method: 'other' }, { currency: 'JPY' }, { discount: 159_999 },
      { tax: -1 }, { fee: 1.005 }, { duty: Number.MAX_SAFE_INTEGER }, { accessories: [0] },
      { currency: 'EUR', fx: { rate: '1e3', source: 'bank', observedAt: instant(-90) } },
    ].map(change => body({ ...laptop, ...change })),
  ]) assert.throws(() => assessQuotes(value, now));
});

test('a trusted catalog selects the case and does not enable unrelated example identities', () => {
  const catalog = [{
    id: 'reviewed',
    create() {
      const list = shortlistExamples.find(e => e.id === 'macbooks')!.create();
      list.id = 'reviewed';
      list.candidates[0].caseId = 'reviewed-case';
      return list;
    },
  }];
  const payload = { ...body(laptop), exampleId: 'reviewed' };
  assert.throws(() => assessQuotes(payload, now));
  assert.throws(() => assessQuotes(body(laptop), now, catalog));
  const [group] = assessQuotes(payload, now, catalog).cases;
  assert.equal(group.caseId, 'reviewed-case');
  assert.equal(group.first, 'q1');
});

test('conflicting terms from the same store at one instant cannot create a saving', () => {
  const competitor = { ...laptop, storeId: 'store-b', id: 'other', item: 125_000 };
  for (const change of [
    { item: 130_000 }, { tax: 0 }, { fee: 33 }, { promisedBy: '2026-12-21' },
    { discount: 100, expiresAt: instant(30) }, { appraisal: 40_000, redeem: 'same_transaction' },
  ]) {
    const conflict = { ...laptop, id: 'conflict', storeId: 'STORE-A', observedAt: '2026-12-19T08:00:00-08:00', ...change };
    const result = assess({ ...laptop, item: 100_000 }, { ...conflict, item: change.item ?? 100_000 }, competitor);
    assert.equal(result.first, 'other');
    assert.equal(result.fallback, null);
    assert.equal(result.savingCents, null);
    for (const row of result.quotes.filter(q => q.id !== 'other')) {
      assert.match(row.holds.join(' '), /conflict/i);
      assert.equal(row.totalCents, null);
    }
  }
});

test('only the latest written terms can rank and copies cannot fill the fallback slot', () => {
  const revised = { ...laptop, id: 'revised', observedAt: instant(-90), item: 150_000 };
  const copy = { ...revised, id: 'copy' };
  const pickup = { ...laptop, method: 'pickup', id: 'pickup', item: 151_000 };
  for (const entries of [[laptop, revised], [revised, laptop]]) {
    const current = assess(...entries, copy, pickup);
    assert.equal(current.first, 'revised');
    assert.equal(current.fallback, 'pickup');
    assert.equal(current.savingCents, 1_000);
    assert.match(current.quotes.find(q => q.id === 'copy')!.holds.join(' '), /duplicate/i);
    assert.match(current.quotes.find(q => q.id === 'q1')!.holds.join(' '), /newer/i);
  }
  assert.equal(assess(laptop, { ...revised, confirmedAt: null }).first, null);
  assert.equal(assess(laptop, { ...revised, observedAt: instant(30) }).first, 'q1');
  assert.equal(assess(laptop, { ...revised, partNumber: 'mismatch' }).first, 'q1');
});

test('the same quote ID never reuses evidence for changed terms', () => {
  const original = single({});
  const updated = single({ item: 140_000, observedAt: instant(-100), stockAt: instant(-35), confirmedAt: instant(-10) });
  assert.ok(updated.sources.every(source => !original.sources.some(previous => previous.id === source.id)));
});

test('a UTC deadline requires a current, timely promise and caps the brief at midnight', () => {
  const deadline = (neededBy: string, promisedBy?: string) => assessQuotes({
    ...body({ ...laptop, promisedBy }), neededBy,
  }, now).cases[0].quotes[0];
  const today = '2026-12-19';
  const tomorrow = '2026-12-20';
  assert.equal(deadline(today, today).validUntil, '2026-12-20T00:00:00.000Z');
  assert.equal(deadline(tomorrow, tomorrow).ranked, true);
  assert.equal(deadline(today, tomorrow).ranked, false);
  assert.equal(deadline(today).ranked, false);
  assert.equal(deadline('2026-12-18', '2026-12-18').ranked, false);
  assert.equal(deadline(tomorrow, '2026-12-18').ranked, false);
  for (const invalid of ['2026-02-29', '2026-12-00', '12/20/26', '2026-12-19T12:00:00Z']) {
    assert.throws(() => deadline(invalid, today));
    assert.throws(() => deadline(tomorrow, invalid));
  }
});
