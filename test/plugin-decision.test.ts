import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOutput } from '../src/plugin/contract.ts';
import { estimate } from '../src/plugin/costs.ts';
import { decide, summarize } from '../src/plugin/decision.ts';

// Example data. All seller observations are local fixtures.
const now = Date.parse('2026-12-21T12:00:00Z');
const time = (offset = 0) => new Date(now + offset).toISOString();
const comparisonId = 'comparison_example';
const selection = n => ({ runId: 'example_run_id_0' + n, optionId: 'example_option_id_' + n });
const first = selection(1);
const second = selection(2);
const third = selection(3);
const selections = [first, second];
const charges = { localShipping: 0, localTax: 0, localOther: 0, importShipping: 0, importTax: 0, importOther: 0 };
const rate = { source: 'manual', asOf: '2026-12-21', value: 150 };
const complete = { ...charges, rate, duty: 0, fxBps: 0, vatBps: 0 };
const input = { selections, estimate: complete };
const home = {
  kind: 'seller', source: 'Example data', merchant: 'home.example', destination: 'https://home.example/model',
  title: 'Example model', sku: 'item', mpn: 'EX-1', market: 'US', currency: 'USD', priceCents: 250000,
  observedAt: time(-1000), match: 'match', condition: 'new', basis: 'listed', stock: 'in_stock',
  limitations: ['Example data'], nextCheck: 'Review seller terms.',
};
const foreign = { ...home, merchant: 'second.example', destination: 'https://second.example/model',
  market: 'JP', currency: 'JPY', priceCents: 30000000 };

function run(ref, observation, request = {}) {
  const { market, currency, observedAt } = observation;
  const item = { name: 'Example model', market, condition: 'new', ...request };
  const sources = { sellers: true, rates: true };
  return {
    runId: ref.runId, previewId: ref.runId, item: { ...item, currency }, input: { item, sources },
    state: 'complete', summary: 'Example data', sources: [
      { key: 'seller:1', status: 'ok', observedAt, limitations: [], evidence: [{ ...observation, optionId: ref.optionId }] },
    ],
  };
}
function workspace(a = home, b = foreign) {
  return { expiresAt: now + 1800000, comparisons: [{ comparisonId, input }],
    runs: [run(first, a), run(second, b)] };
}
function compare(ws, args = input) {
  return parseOutput('compare', { ...decide(ws, args, now), comparisonId });
}

test('unselected sellout withdraws brief', () => {
  const ws = workspace();
  assert.equal(summarize(ws, comparisonId, now).estimate.difference, -50000);
  ws.runs.push(run(third, { ...home, observedAt: time(), stock: 'out_of_stock', priceCents: null, basis: 'unknown' }));
  const snapshot = structuredClone(ws);
  const after = parseOutput('brief', summarize(ws, comparisonId, now));
  assert.equal(after.decision, 'incomplete');
  assert.ok(after.reasons.includes('sold_out'));
  assert.equal(after.estimate?.difference ?? null, null);
  assert.equal(after.estimate.local, null);
  assert.equal(after.estimate.imported, null);
  assert.deepEqual(after.sources.at(-1).ref, third);
  assert.equal(after.sources.at(-1).evidence.observedAt, time());
  assert.deepEqual(ws, snapshot);
  ws.runs.reverse();
  assert.deepEqual(summarize(ws, comparisonId, now), after);
});

test('a sellout without a price or currency still withdraws the selected price', () => {
  const soldOut = { ...home, observedAt: time(), stock: 'out_of_stock', priceCents: null, basis: 'unknown' };
  const ws = workspace();
  const later = run(third, soldOut);
  later.sources[0].evidence[0].currency = null;
  ws.runs.push(later);
  const after = parseOutput('brief', summarize(ws, comparisonId, now));
  assert.ok(after.reasons.includes('sold_out'));
  assert.equal(after.estimate?.local ?? null, null);
  // Only a sellout in the same market may omit its currency. Otherwise it is another listing.
  for (const fields of [{ currency: null, stock: 'unknown' }, { currency: 'EUR' }, { currency: null, market: 'JP' }]) {
    Object.assign(later.sources[0].evidence[0], soldOut, fields);
    assert.equal(summarize(ws, comparisonId, now).estimate.difference, -50000);
  }
});

test('reject future, expired and day-old observations on every read', () => {
  for (const fields of [
    { observedAt: time(1) }, { observedAt: time(-86400000) }, { expiresAt: time() },
    { stock: 'unknown' }, { stock: 'orderable' }, { priceCents: null, basis: 'unknown' },
  ]) {
    const after = summarize(workspace({ ...home, ...fields }), comparisonId, now);
    assert.equal(after.decision, 'incomplete');
    assert.equal(after.estimate.difference, null);
    assert.ok(after.topUnknown);
  }
  const ws = workspace({ ...home, expiresAt: time(1) });
  assert.equal(compare(ws).decision, 'review');
  assert.equal(summarize(ws, comparisonId, now + 1).estimate.difference, null);
});

test('same-page and same-SKU updates retire prices, separate units do not', () => {
  for (const fields of [
    { priceCents: 249900 }, { stock: 'out_of_stock' }, { priceCents: 240000, observedAt: time(), sku: 'other' },
    { priceCents: 230000, observedAt: time(), destination: 'https://www.home.example/other' },
  ]) {
    const ws = workspace();
    ws.runs.push(run(third, { ...home, ...fields }));
    assert.equal(summarize(ws, comparisonId, now).estimate.difference, null);
  }
  const ws = workspace({ ...home, unitId: 'a' });
  ws.runs.push(run(third, { ...home, unitId: 'b', observedAt: time(), stock: 'out_of_stock' }));
  assert.equal(summarize(ws, comparisonId, now).estimate.difference, -50000);
});

test('first selection is the baseline and different configurations stay side by side', () => {
  const mac = { name: 'MacBook Pro', variant: 'M5 Pro 24GB 1TB', partNumber: 'MGDN4LL/A' };
  const m6 = { ...mac, variant: 'M6 24GB 1TB', partNumber: 'MHWX4LL/A' };
  const apple = (ref, model) => run(ref, { ...(ref === first ? home : foreign), market: 'US', currency: 'USD',
    mpn: model.partNumber, variant: model.variant, title: model.name + ' ' + model.variant }, model);
  const ws = { ...workspace(), runs: [apple(first, mac), apple(second, m6)] };
  const m5ProVsM6 = compare(ws, { selections });
  assert.notEqual(m5ProVsM6.relation, 'match');
  assert.equal(m5ProVsM6.sources.length, 2);
  const reversed = compare(ws, { selections: [second, first] });
  assert.equal(reversed.baseline.optionId, second.optionId);
  assert.equal(reversed.relation, 'alternative');
  for (const variant of ['M5 Max 24GB 1TB', 'M5 Pro 48GB 1TB', 'M5 Pro 24GB 2TB']) {
    ws.runs[1] = apple(second, { ...mac, variant });
    assert.equal(compare(ws, { selections, estimate: charges }).estimate.difference, null);
  }
  ws.runs[1] = apple(second, mac);
  ws.runs[1].sources[0].evidence[0].title = 'MacBook Pro M5 Max 48GB 2TB';
  assert.notEqual(compare(ws, { selections }).relation, 'match');
});

test('open-box requests cannot borrow a new price and any cannot establish condition', () => {
  const ws = workspace();
  ws.runs[0].item.condition = 'open-box';
  assert.equal(compare(ws).estimate.difference, null);
  ws.runs = [home, foreign].map((row, i) => run(selections[i],
    { ...row, condition: 'open_box', unitId: 'unit-' + i }, { condition: 'open-box' }));
  assert.equal(compare(ws).relation, 'match');
  ws.runs[0] = run(first, { ...home, condition: 'unspecified' }, { condition: 'any' });
  assert.equal(compare(ws).relation, 'unresolved');
  assert.equal(compare(ws).estimate.difference, null);
});

test('Sony domestic uncertainty, Nord store SKUs and stock without a price', () => {
  const sony = { name: 'Sony a7 V body only' };
  const ws = workspace();
  ws.runs = [run(first, { ...home, title: sony.name, mpn: undefined }, sony),
    run(second, { ...foreign, title: sony.name, region: 'JP', mpn: 'ILCE-7M5',
      condition: 'unspecified', match: 'unresolved' }, { ...sony, partNumber: 'ILCE-7M5' })];
  assert.match(compare(ws).summary, /menu/i);
  assert.match(compare(ws).summary, /warranty/i);
  assert.equal(compare(ws).estimate.difference, null);

  const nord = { name: 'Nord Electro 7 HP' };
  ws.runs = [home, { ...foreign, market: 'GB', currency: 'GBP', priceCents: null, basis: 'unknown' },
    { ...foreign, merchant: 'third.example', destination: 'https://third.example/item', market: 'DE', currency: 'EUR' }]
    .map((row, i) => run(selection(i + 1), { ...row, title: nord.name, mpn: undefined }, nord));
  const three = compare(ws, { selections: [...selections, third] });
  assert.equal(three.relation, 'unresolved');
  assert.deepEqual(three.sources.map(s => s.evidence.currency), ['USD', 'GBP', 'EUR']);
  assert.equal(three.sources[1].evidence.stock, 'in_stock');
  assert.match(three.summary, /SKU/);
  ws.runs[1].sources[0].evidence[0].title = 'Nord Electro 7 73 Waterfall';
  assert.ok(compare(ws, { selections }).exclusions.some(e => e.ref.optionId === second.optionId));
});

test('only owned current product references can be priced', () => {
  const ws = workspace();
  assert.throws(() => decide(ws, { selections: [first, third] }, now), { code: 'not_found' });
  assert.throws(() => summarize(ws, 'different_comparison', now), { code: 'not_found' });
  assert.throws(() => summarize(ws, comparisonId, ws.expiresAt), { code: 'expired' });
  ws.runs[0] = run(first, { ...home, kind: 'lead', stock: 'unknown', match: 'unresolved' });
  assert.equal(compare(ws, { selections }).decision, 'incomplete');
  assert.throws(() => compare(ws), { code: 'invalid_input' });
});

test('explicit cost inputs', () => {
  const pair = [home, foreign];
  const blank = estimate(pair, { rate }, now);
  assert.equal(blank.difference, null);
  assert.ok(blank.missing.includes('duty'));
  assert.ok(blank.missing.includes('importOther'));
  const zeros = estimate(pair, complete, now);
  assert.equal(zeros.difference, -50000);
  const withShippingAndFx = estimate(pair, { ...complete, importShipping: 2000, fxBps: 300 }, now);
  assert.equal(withShippingAndFx.difference, -42000);
  assert.equal(withShippingAndFx.fee, 6000);
  assert.deepEqual(withShippingAndFx.rate, rate);
  assert.equal(estimate(pair, { ...complete, vatBps: 2500, fxBps: 300 }, now).fee, 4800);
  assert.throws(() => estimate([foreign, home], { ...complete, localTax: 1 }, now), { code: 'invalid_input' });
  for (const asOf of ['2026-12-16', '2026-12-22']) {
    const stale = estimate(pair, { ...complete, rate: { ...rate, asOf } }, now);
    assert.equal(stale.difference, null);
    assert.ok(stale.invalid.includes('rate'));
  }
  assert.equal(estimate([home, { ...foreign, priceCents: 30000001 }], complete, now).difference, null);
  assert.equal(estimate([home, { ...foreign, mpn: 'EX-2' }], complete, now).difference, null);
});

test('only an owned current ECB table can price a rate reference', () => {
  const ws = workspace();
  const args = { selections, estimate: { ...complete, rate: { source: 'ecb', ref: third } } };
  assert.throws(() => compare(ws, args), { code: 'not_found' });
  const rates = run(third, home);
  rates.sources[0].key = 'rates';
  const observation = { kind: 'rate', optionId: third.optionId, observedAt: time(), source: 'European Central Bank',
    destination: 'https://rates.example/daily', match: 'unresolved', condition: 'unspecified',
    stock: 'unknown', priceCents: null, currency: null, basis: 'unknown', limitations: ['Example data'],
    nextCheck: 'Confirm fees.', rateTable: { asOf: rate.asOf, rates: { EUR: 1, USD: 1.1, JPY: 165 } } };
  rates.sources[0].evidence = [observation];
  ws.runs.push(rates);
  const priced = compare(ws, args);
  assert.equal(priced.estimate.difference, -50000);
  assert.equal(priced.estimate.rate.source, 'ecb');
  assert.deepEqual(priced.sources.at(-1).ref, third);
  ws.comparisons[0].input = args;
  observation.rateTable.asOf = '2026-12-15';
  assert.equal(summarize(ws, comparisonId, now).estimate.difference, null);
});

test('shared currencies need no rate, EU duty needs affirmative circulation', () => {
  const ws = workspace({ ...home, market: 'DE', currency: 'EUR' }, { ...foreign, market: 'FR', currency: 'EUR' });
  const fields = { ...charges, vatBps: 0 };
  assert.deepEqual(compare(ws, { selections, estimate: fields }).estimate.missing, ['duty']);
  assert.equal(compare(ws, { selections, estimate: { ...fields, euCirculation: true } }).estimate.state, 'estimated');
  const { duty, ...noDuty } = complete;
  assert.equal(compare(workspace(), { selections, estimate: { ...noDuty, euCirculation: true } }).estimate.state, 'pending');
  const domestic = workspace(home, { ...foreign, market: 'US', currency: 'USD' });
  assert.equal(compare(domestic, { selections, estimate: charges }).estimate.state, 'estimated');
});

test('a simultaneous identity conflict withdraws a selected price', () => {
  const ws = workspace();
  ws.runs.push(run(third, { ...home, condition: 'used' }));
  const decision = compare(ws);
  assert.equal(decision.estimate.difference, null);
  assert.ok(decision.reasons.includes('conflict'));
  assert.equal(decision.sources.at(-1).evidence.condition, 'used');
});

test('three options must agree on every shared identifier, including a padded GTIN', () => {
  const ws = workspace(home, { ...foreign, gtin: '0123456789012' });
  const args = { selections: [...selections, third] };
  ws.runs.push(run(third, { ...home, merchant: 'third.example', destination: 'https://third.example/model',
    gtin: '123456789012' }));
  assert.equal(compare(ws, args).relation, 'match');
  ws.runs[2].sources[0].evidence[0].gtin = '123456789013';
  assert.equal(compare(ws, args).relation, 'alternative');
});

test('a rate-shaped observation from another operation is not an approved ECB rate', () => {
  const ws = workspace();
  const args = { selections, estimate: { ...complete, rate: { source: 'ecb', ref: third } } };
  ws.runs.push(run(third, { ...home, kind: 'rate', stock: 'unknown', priceCents: null, basis: 'unknown',
    rateTable: { asOf: rate.asOf, rates: { EUR: 1, USD: 1, JPY: 150 } } }));
  assert.throws(() => compare(ws, args), { code: 'invalid_input' });
});

test('pending costs include every missing charge even with no conversion rate or unverified identity', () => {
  const ws = workspace(home, { ...foreign, mpn: undefined });
  const decision = compare(ws, { selections, estimate: {} });
  assert.equal(decision.relation, 'unresolved');
  assert.equal(decision.estimate.difference, null);
  assert.deepEqual(decision.estimate.missing.sort(), Object.keys(complete).sort());
  assert.match(decision.summary, /shipping/i);
  assert.match(decision.summary, /duty/i);
  assert.match(decision.summary, /rate/i);
});

test('yen home currency rounds only after applying the rate, VAT and FX', () => {
  const ws = workspace(foreign, home);
  const args = { selections, estimate: { ...complete, rate: { ...rate, value: 0.0066666667 }, vatBps: 2000, fxBps: 300 } };
  const costs = compare(ws, args).estimate;
  assert.equal(costs.currency, 'JPY');
  assert.equal(costs.imported, 32187500);
  assert.equal(costs.fee, 937500);
  assert.equal(costs.difference, 2187500);
  assert.throws(() => compare(ws, { ...args, estimate: { ...args.estimate, duty: 1 } }), { code: 'invalid_input' });
});

test('fractional inputs and overflowing totals cannot produce a numeric estimate', () => {
  assert.throws(() => estimate([home, foreign], { ...complete, localTax: 0.5 }, now), { code: 'invalid_input' });
  const overflow = compare(workspace(), { selections, estimate: { ...complete, localTax: 999999999999 } });
  assert.ok(overflow.estimate.invalid.includes('total'));
  assert.equal(overflow.estimate.difference, null);
});

test('a pending claim cannot qualify and unrelated source failure leaves a seller available', () => {
  const ws = workspace();
  ws.runs[0].state = 'partial';
  ws.runs[0].sources.push({ key: 'search', status: 'refused', evidence: [], observedAt: time(), limitations: [] });
  assert.equal(compare(ws).estimate.difference, -50000);
  ws.runs[0].sources[0].status = 'pending';
  ws.runs[0].sources[0].evidence[0].kind = 'claim';
  assert.throws(() => compare(ws, { selections }), { code: 'pending' });
});

test('brief follows a merchant SKU across subdomains only for the same merchant and unit', () => {
  const selected = { ...home, unitId: 'unit-A', destination: 'https://shop.home.example/model' };
  const sellout = { ...selected, destination: 'https://stock.home.example/item', sku: 'ITEM',
    observedAt: time(), stock: 'out_of_stock', priceCents: null, basis: 'unknown' };
  for (const changes of [
    { merchant: 'elsewhere.example', destination: 'https://stock.elsewhere.example/item' },
    { unitId: 'unit-B' }, { sku: 'another' }, { sku: undefined },
  ]) {
    const ws = workspace(selected);
    ws.runs.push(run(third, { ...sellout, ...changes }));
    assert.equal(summarize(ws, comparisonId, now).estimate.difference, -50000);
  }
  const ws = workspace(selected);
  ws.runs.push(run(third, sellout));
  const result = parseOutput('brief', summarize(ws, comparisonId, now));
  assert.equal(result.estimate.difference, null);
  assert.ok(result.reasons.includes('sold_out'));
  assert.equal(result.sources.at(-1).evidence.destination, sellout.destination);
});

test('brief rejects a simultaneous identifier conflict despite one missing variant or region', () => {
  for (const field of ['variant', 'region']) {
    for (const id of ['mpn', 'gtin']) {
      for (const extraOnSelected of [false, true]) {
        const extra = { [field]: 'silver' };
        const a = { ...home, gtin: '123456789012', ...(extraOnSelected && extra) };
        const b = { ...foreign, gtin: a.gtin, ...(extraOnSelected && extra) };
        const ws = workspace(a, b);
        assert.equal(summarize(ws, comparisonId, now).estimate.difference, -50000);
        ws.runs.push(run(third, { ...home, gtin: a.gtin, [id]: '123456789013', ...(!extraOnSelected && extra) }));
        const result = summarize(ws, comparisonId, now);
        assert.equal(result.estimate.difference, null);
        assert.ok(result.reasons.includes('conflict'));
      }
    }
  }
});

test('a shared MacBook MPN cannot override hyphenated RAM and SSD conflicts in either order', () => {
  for (const specs of ['48-GB 1TB', '24GB 2-TB', '48‑GB 1TB', '24GB 512–GB']) {
    const a = { ...home, title: 'MacBook Pro M5 Pro 24GB 1TB', mpn: 'MGDN4LL/A' };
    const b = { ...foreign, title: 'MacBook Pro M5 Pro ' + specs, mpn: a.mpn, market: 'US', currency: 'USD' };
    for (const order of [selections, [second, first]]) {
      const ws = workspace(a, b);
      ws.comparisons[0].input = { selections: order, estimate: charges };
      const result = summarize(ws, comparisonId, now);
      assert.equal(result.relation, 'alternative');
      assert.equal(result.estimate.difference, null);
    }
  }
});

test('compare and brief withhold totals for nonzero fees the worksheet would omit', () => {
  const domestic = workspace(home, { ...foreign, market: 'US', currency: 'USD', priceCents: 249000 });
  const euro = workspace({ ...home, market: 'DE', currency: 'EUR' },
    { ...foreign, market: 'FR', currency: 'EUR', priceCents: 249000 });
  const zeros = { ...charges, duty: 0, fxBps: 0, vatBps: 0 };
  for (const ws of [domestic, euro]) {
    assert.equal(compare(ws, { selections, estimate: zeros }).estimate.difference, -1000);
    for (const [field, amount] of Object.entries(ws === domestic ? { duty: 5000, fxBps: 300, vatBps: 1000 } : { fxBps: 300 })) {
      const args = { selections, estimate: { ...zeros, [field]: amount } };
      ws.comparisons[0].input = args;
      for (const value of [compare(ws, args), parseOutput('brief', summarize(ws, comparisonId, now))]) {
        assert.equal(value.estimate.state, 'pending');
        assert.equal(value.estimate.difference, null);
        assert.ok(value.estimate.invalid.includes(field));
        assert.match(value.summary, /does not apply|do not apply/i);
      }
    }
  }
});
