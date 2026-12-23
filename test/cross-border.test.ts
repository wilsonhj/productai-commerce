import assert from 'node:assert/strict';
import test from 'node:test';
import { convertPrice, currentPrices, manualCents, mountCrossBorder, referenceRate } from '../src/reader/cross-border.js';
import { reconcileSellers } from '../src/reader/discovery-stock.js';

test('manual entry preserves hundredths and accepts whole yen only', () => {
  assert.equal(manualCents('19.9', 'USD'), 1990);
  assert.equal(manualCents('0.01', 'USD'), 1);
  assert.equal(manualCents('345600', 'JPY'), 34560000);
  assert.equal(manualCents('345600.25', 'JPY'), undefined);
  for (const text of ['', '0', '-1', 'USD 2', '1e3', '1,500', '0.009', '12345678901']) {
    assert.equal(manualCents(text, 'USD'), undefined);
  }
});

test('rates are foreign units per home unit, rounded once in the home currency', () => {
  assert.equal(convertPrice(34560000, 'USD', '150'), 230400);
  assert.equal(convertPrice(101, 'JPY', '.0066666667'), 15100);
  assert.equal(convertPrice(101, 'JPY', '1', '150'), 15200);
  assert.equal(convertPrice(201, 'USD', '2'), 101);
  assert.equal(convertPrice(18000, 'USD', '180', '1.17'), 117);
  for (const rate of ['', '-1', '0', '1.2.3', 'Infinity', '0x10', '1e2', '3,5', '0.0000000001']) {
    assert.equal(convertPrice(12000, 'USD', rate), undefined);
  }
  assert.equal(convertPrice(1, 'USD', '9999'), undefined);
});

test('ECB rate pairs require a recent real UTC date and numeric quotes for both currencies', () => {
  const data = { asOf: '2026-03-01', rates: { EUR: 1, USD: 1.17, JPY: 180 } };
  const end = Date.parse('2026-03-06');
  const pair = (payload: unknown, now = end - 1) => referenceRate(payload, 'USD', 'JPY', now);
  assert.deepEqual(pair(data), { asOf: data.asOf, end, foreignRate: '180', homeRate: '1.17' });
  assert.equal(pair(data, end), undefined);
  assert.equal(pair(data, Date.parse('2026-02-28')), undefined);
  assert.equal(pair({ ...data, asOf: '2026-02-30' }), undefined);
  for (const rate of ['180', null, 0, -1, Infinity, undefined]) {
    assert.equal(pair({ ...data, rates: { ...data.rates, JPY: rate } }), undefined);
  }
});

const now = Date.parse('2026-03-01T13:00:00Z');
const item = { market: 'JP', currency: 'JPY', condition: 'new', name: 'Camera' };
const row = { currency: 'JPY', checkedAt: '2026-03-01T12:00:00Z', priceCents: 30000,
  url: 'https://shop.example/camera', sku: '42', stock: 'in_stock', productName: 'Camera (Japanese-only menus)' };

test('only fresh direct prices enter the selectors, in source order, preserving edition and unknown condition', () => {
  const file = { ...row, priceCents: 10000, unitId: 'U2', expiresAt: '2026-03-01T14:00:00Z' };
  const listings = [row, { ...row, reason: 'ambiguous' }, { ...row, superseded: true }, { ...row, priceCents: null },
    { ...row, stock: 'unknown' }, { ...row, currency: 'USD' }, { ...row, checkedAt: '2026-03-03T14:00:00Z' }];
  const candidate = { item, leads: [row], sellers: { listings, inventory: { status: 'matched', rows: [file] } } };
  const results = [{ ...candidate, stale: true }, candidate];
  const prices = currentPrices(results, now);
  assert.deepEqual(prices.map(price => price.cents), [30000, 10000]);
  assert.equal(prices[0].condition, undefined);
  assert.equal(prices[0].model, row.productName);
  assert.equal(currentPrices(results, Date.parse(file.expiresAt)).length, 1);
  assert.equal(currentPrices(results, Date.parse(row.checkedAt) + 86_400_000).length, 0);
});

test('a matching sellout revokes a selected observation even after removing the sellout', () => {
  const sellers = { listings: [{ ...row }] };
  const sold = { listings: [{ ...row, stock: 'out_of_stock' }] };
  const results = [{ item, sellers }];
  assert.equal(currentPrices(results, now).length, 1);
  reconcileSellers([sellers, sold]);
  assert.deepEqual(currentPrices([...results, { item, sellers: sold }], now), []);
  assert.deepEqual(currentPrices(results, now), []);
});

test('direct price selectors lead with the amount even for a long seller name', () => {
  const merchant = 'long-camera-store.example.com';
  const listings = [{ ...row, merchant, priceCents: 38900000 }];
  const [price] = currentPrices([{ item, sellers: { listings } }], now);
  assert.match(price.label, /^JPY\s389,000 · JP · long-camera-store\.example\.com$/);
});

test('the browser uses a dated Easter fallback only until Tuesday publication time', () => {
  for (const [asOf, expires] of [
    ['2026-04-02', '2026-04-07T15:00:00Z'],
    ['2027-03-25', '2027-03-30T15:00:00Z'],
    ['2028-04-13', '2028-04-18T15:00:00Z'],
    ['2027-03-18', '2027-03-23T00:00:00Z'],
    ['2027-03-24', '2027-03-29T00:00:00Z'],
  ]) {
    const data = { asOf, rates: { EUR: 1, USD: 1.2, JPY: 180 } };
    const end = Date.parse(expires);
    assert.equal(referenceRate(data, 'USD', 'JPY', end - 1)?.end, end);
    assert.equal(referenceRate(data, 'USD', 'JPY', end), undefined);
  }
});

test('one seller price cannot fill both sides, and the page says what else is needed', t => {
  const elements = new Map<string, any>();
  const element = (id: string) => {
    if (!elements.has(id)) {
      const made: any = { value: '', dataset: {}, options: [{ value: '' }, { value: 'manual' }],
        selectedOptions: [{ dataset: {} }], textContent: '', hidden: false, children: [] as any[],
        add: (option: unknown) => made.options.push(option), append: (...nodes: unknown[]) => made.children.push(...nodes),
        replaceChildren: (...nodes: unknown[]) => { made.children = nodes; }, removeAttribute() {} };
      elements.set(id, made);
    }
    return elements.get(id);
  };
  const saved = { document: (globalThis as any).document, Option: (globalThis as any).Option };
  t.after(() => Object.assign(globalThis, saved));
  Object.assign(globalThis, {
    document: { getElementById: element, createElement: () => element('new-' + elements.size) },
    Option: function (text: string, value: string) { return { text, value }; },
  });
  const listing = { ...row, checkedAt: new Date(Date.now() - 1000).toISOString() };
  mountCrossBorder(new Map([['one', { item, sellers: { listings: [listing] } }]]), async () => null, () => {});
  const disabled = (side: string) => element(side + '-offer').options.map((option: any) => Boolean(option.disabled));
  const need = () => element('price-need').textContent;
  assert.match(need(), /^Only one seller price is current\b.*check another seller or choose .Enter a price manually/);
  assert.deepEqual(disabled('foreign'), [false, false, false]);

  element('home-offer').value = element('home-offer').options[2].value;
  element('home-slot').oninput();
  assert.deepEqual(disabled('foreign'), [false, false, true]);
  assert.deepEqual(disabled('home'), [false, false, false]);
  assert.match(need(), /^Only one seller price/);

  // Observation and expiry times name their time zone.
  const times = element('home-details').children.map((child: any) => child.textContent).at(-1);
  const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
    .formatToParts(Date.now()).find(part => part.type === 'timeZoneName')!.value;
  assert.equal(times.split(zone).length, 3, times);

  element('foreign-offer').value = 'manual';
  element('foreign-slot').oninput();
  assert.equal(need(), '');

  element('home-offer').value = 'manual';
  element('home-slot').oninput();
  assert.deepEqual([disabled('home'), disabled('foreign')], [[false, false, false], [false, false, false]]);
});
