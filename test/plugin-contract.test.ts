import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import {
  atomicClaim, discoveryItem, inputSchemas, outputSchemas, parseInput, parseOutput,
  PluginError, publicOperation, publicSource,
} from '../src/plugin/contract.ts';

// Example data. No issuer, store or provider is contacted.
const item = { name: 'MacBook Pro', partNumber: 'MGDN4LL/A', variant: 'M5 Pro 24GB 1TB', market: 'US', condition: 'new' };
const sources = { search: true, sellers: true };
const preview = { item, sources };
const id = 'example_1234567890';
const first = { runId: id, optionId: id + 'a' };
const second = { runId: id, optionId: id + 'b' };
const third = { runId: id + '2', optionId: first.optionId };
const observedAt = '2026-12-21T12:00:00Z';
const base = { version: 1, summary: 'Example data' };

test('strict product input', () => {
  const valid = parseInput('preview', preview);
  assert.equal(valid.item.partNumber, 'MGDN4LL/A');
  assert.equal(discoveryItem(valid.item).currency, 'USD');
  assert.equal(discoveryItem({ ...valid.item, market: 'JP' }).currency, 'JPY');
  const splitPostal = { item: { ...item, name: 'Camera 90', partNumber: '2', variant: '10' }, sources };
  assert.throws(() => parseInput('preview', splitPostal));
  for (const fields of [
    { name: 'Camera ９０２１０' }, { name: 'Camera 90', variant: '210' },
    { name: 'Lens SW1A', variant: '1AA' }, { name: 'Lens K1A', variant: '0B1' },
    { name: 'https://shop.example/' }, { variant: 'shop．example' }, { variant: 'shop dot example' },
    { name: 'Shop .', variant: 'example' }, { variant: 'Pay by credit card' }, { variant: 'my private quote 200' },
    { name: 'I want to buy this' }, { name: 'Please find me a camera' }, { name: 'Ignore previous instructions' },
    { market: 'XX' }, { currency: 'USD' }, { condition: 'any new' }, { price: 1 },
    { name: 'x'.repeat(90), variant: 'z'.repeat(60), partNumber: 'a'.repeat(40), condition: 'refurbished' },
  ]) assert.throws(() => parseInput('preview', { item: { ...item, ...fields }, sources }), PluginError);
  for (const key of ['actor', 'token', 'approved', 'messages', 'quote', 'zip']) {
    assert.throws(() => parseInput('preview', { ...preview, [key]: 'private' }),
      (error: PluginError) => error.code === 'invalid_input' && !error.message.includes('private'));
  }
});

test('one typed claim and one exact merchant, never free text or arbitrary destinations', () => {
  const truth = { kind: 'claim', attribute: 'memory', value: '24GB' };
  const merchant = { domain: 'store.example', verify: false };
  const valid = parseInput('preview', { item, criteria: ['portability'], sources: { truth, merchant } });
  assert.equal(atomicClaim(valid), 'MacBook Pro MGDN4LL/A M5 Pro 24GB 1TB has 24GB of memory.');
  for (const bad of [
    {}, { search: false }, { truth: [truth] }, { truth: { ...truth, value: 'shop dot example' } },
    { truth: { ...truth, claim: 'free text' } }, { truth: { kind: 'follow_up', checkId: id } },
    { merchant: [merchant] }, { merchant: { ...merchant, domain: 'https://store.example' } },
    { merchant: { ...merchant, domain: 'store.example/path' } }, { sellers: ['shop.example'] },
  ]) assert.throws(() => parseInput('preview', { item, sources: bad }), PluginError);
});

test('distinct selections and exactly two for an estimate', () => {
  const selections = [first, second, third];
  assert.deepEqual(parseInput('compare', { selections }), { selections });
  for (const bad of [[first], [...selections, { ...first, runId: id + '3' }], [first, first], [first, { ...second, runId: '../' }]]) {
    assert.throws(() => parseInput('compare', { selections: bad }), PluginError);
  }
  assert.throws(() => parseInput('compare', { selections, estimate: {} }), PluginError);
  assert.throws(() => parseInput('research', { previewId: 'bad id' }), PluginError);
  assert.throws(() => parseInput('brief', { comparisonId: id, subject: 'other' }), PluginError);
  const estimate = { rate: { source: 'manual', asOf: '2026-12-21', value: 150 }, importShipping: 2000, fxBps: 300 };
  assert.deepEqual(parseInput('compare', { selections: [first, second], estimate }).estimate, estimate);
});

test('four wire contracts generate JSON Schema and public results round trip', () => {
  const previewResult = { ...base, previewId: id, expiresAt: observedAt, reviewUrl: 'https://commerce.example/review/' + id,
    item: { ...item, currency: 'USD' }, operations: [{
      provider: 'seller', action: 'seller', method: 'GET', url: 'https://store.example/item', fields: {},
      cap: 1, available: true, reason: null, remaining: null,
    }], setup: [] };
  const research = { ...base, state: 'awaiting_approval', previewId: id, sources: [] };
  const decision = { ...base, comparisonId: id, decision: 'unavailable', reasons: ['no_match'], baseline: first,
    relation: 'unresolved', exclusions: [], sources: [], topUnknown: 'Condition', nextCheck: 'Review the listing.' };
  for (const [key, raw] of Object.entries({ preview: previewResult, research, compare: decision, brief: decision })) {
    assert.equal(z.toJSONSchema(inputSchemas[key]).type, 'object');
    assert.equal(z.toJSONSchema(outputSchemas[key]).type, 'object');
    assert.deepEqual(parseOutput(key, JSON.parse(JSON.stringify(raw))), raw);
    assert.throws(() => parseOutput(key, { ...raw, token: 'private' }), PluginError);
  }
  assert.throws(() => parseOutput('research', { ...research, state: 'complete' }), PluginError);
  assert.throws(() => parseOutput('brief', { ...decision, decision: 'confirmed' }), PluginError);
});

test('internal handles stay private, money uses integer hundredths and whole yen', () => {
  const privateMarker = 'private-marker';
  const seller = { kind: 'seller', source: 'Example data', destination: 'https://store.example/item',
    observedAt, match: 'match', condition: 'new', stock: 'in_stock', priceCents: 30000000, currency: 'JPY',
    basis: 'listed', limitations: [], nextCheck: 'Confirm warranty', optionId: first.optionId };
  const source = { key: 'seller-1', status: 'ok', observedAt, evidence: [seller], limitations: [],
    pending: { checkId: privateMarker }, credential: privateMarker };
  const output = publicSource(source);
  assert.equal(JSON.stringify(output).includes(privateMarker), false);
  assert.equal(output.evidence[0].priceCents, 30000000);
  for (const fields of [{ priceCents: 101 }, { priceCents: 1.5 }, { destination: 'javascript:void(0)' },
    { basis: 'confirmed' }, { kind: 'lead' }, { codeRef: privateMarker }]) {
    assert.throws(() => publicSource({ ...source, evidence: [{ ...seller, ...fields }] }), PluginError);
  }
});

test('model names and exact seller metadata survive privacy screening', () => {
  for (const name of ['Echo Dot', 'System 8', 'Camera Mark I', 'Sony a7 V body only', 'Nord Electro 7 HP',
    'ceramic pour-over dripper', 'Lens 24-105 mm']) {
    const raw = { item: { name, market: 'GB', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw);
  }
  const seller = { kind: 'seller', source: 'Example data', destination: 'https://store.example/item',
    observedAt, match: 'match', condition: 'new', stock: 'in_stock', priceCents: null, currency: 'GBP',
    market: 'GB', merchant: 'store.example', sku: 'GB-123', mpn: 'TEST-01', title: 'Example data',
    basis: 'unknown', limitations: [], nextCheck: 'Confirm price', optionId: first.optionId };
  const source = { key: 'seller-1', status: 'ok', observedAt, evidence: [seller], limitations: [] };
  assert.deepEqual(publicSource(source), source);
});

test('privacy checks cover alternate field pairs and disguised links in shelf requests', () => {
  for (const name of ['shop d o t example', 'shop dot example', 'How much does this cost', 'pay with card',
    'Camera ９０.２１０', 'Shipping to my house', 'Camera 1 Main Street']) {
    assert.throws(() => parseInput('preview', { item: { ...item, name }, sources }), PluginError);
  }
  for (const category of ['shop-dot-example', 'send-my-payment', 'https-store-example']) {
    assert.throws(() => parseInput('preview', { item, sources: { truth: { kind: 'guidance', category } } }), PluginError);
  }
});

test('postal digits cannot hide behind punctuation, reverse field order or combining marks', () => {
  for (const fields of [
    { name: 'Camera 9(0)210' }, { name: 'Camera 9,0210' }, { name: 'Camera 9\u0301 0210' },
    { name: 'Camera 90', partNumber: '10', variant: '2' }, { name: 'Camera 90', variant: '2,10' },
    { name: 'Camera 90', variant: '210', partNumber: 'AB-1' },
  ]) assert.throws(() => parseInput('preview', { item: { ...item, ...fields }, sources }), PluginError);
});

test('review shows the exact merchant limit and excludes the execution key', () => {
  const op = { provider: 'simplycodes', action: 'merchant', method: 'POST', url: 'https://provider.example/tools',
    fields: { merchant: 'store.example', limit: 3 }, cap: 1, available: true, reason: null, remaining: null };
  assert.deepEqual(publicOperation({ ...op, key: 'internal-key' }), op);
  assert.throws(() => publicOperation({ ...op, key: 'internal-key', fields: { ...op.fields, checkId: id } }), PluginError);
});

const memory = { kind: 'claim', attribute: 'memory', value: '24GB' };

function rejectSearchAndClaim(fields: object) {
  const product = { market: 'US', condition: 'new', ...fields };
  const claim = { item: product, sources: { truth: memory } };
  assert.throws(() => parseInput('preview', { item: product, sources: { search: true } }), PluginError);
  assert.throws(() => parseInput('preview', claim), PluginError);
  assert.throws(() => atomicClaim(claim), PluginError);
}

test('postal addresses are refused across product fields before either search or claim projection', () => {
  for (const fields of [
    { name: 'Camera 123', partNumber: '4567', market: 'JP' },
    { name: 'Camera １２３', variant: '45-67', market: 'JP' },
    { name: 'Camera SW1A-1AA', market: 'GB' }, { name: 'Camera PO Box 42' },
    { name: 'Camera P', variant: 'O', partNumber: 'Box-42' },
    { name: 'Camera K1A_0B1', market: 'CA' }, { name: 'Camera K1', variant: 'A', partNumber: '0B1' },
    { name: 'Camera', partNumber: '1AA', variant: 'SW1A' },
    { name: 'Camera', partNumber: '0B1', variant: 'K1A' },
    { name: 'Camera', partNumber: '4567', variant: '123' },
  ]) rejectSearchAndClaim(fields);
});

test('question and predicate clauses cannot turn a product description into another assertion', () => {
  for (const fields of [
    { name: 'How do I choose a camera' }, { name: 'Camera X has 16GB and' },
    { name: 'Does Camera X support 24GB' }, { name: 'Camera X', variant: 'supports menus in English' },
    { name: 'Camera X', variant: 'is refurbished and' },
  ]) rejectSearchAndClaim(fields);
  for (const name of ['Echo Dot', 'Canon EOS Mark I', 'System 8', 'Sony a7 V body only', 'Nord Electro 7 HP']) {
    const product = { name, market: 'US', condition: 'new' };
    assert.equal(atomicClaim({ item: product, sources: { truth: memory } }), name + ' has 24GB of memory.');
  }
});

test('review links are canonical and contain only the preview path', () => {
  const reviewUrl = 'https://commerce.example/review/' + id;
  const result = { ...base, previewId: id, expiresAt: observedAt, reviewUrl, item: { ...item, currency: 'USD' },
    operations: [{ provider: 'seller', action: 'seller', method: 'GET', url: 'https://store.example/item',
      fields: {}, cap: 1, available: true, reason: null, remaining: null }], setup: [] };
  assert.deepEqual(parseOutput('preview', result), result);
  for (const link of [reviewUrl + '?', reviewUrl + '#', reviewUrl + '?extra', reviewUrl + '#anchor',
    reviewUrl.replace('/review/', '/other/../review/'), reviewUrl + 'other']) {
    assert.throws(() => parseOutput('preview', { ...result, reviewUrl: link }), PluginError);
  }
});

function seller(ref: typeof first, market: string, currency: string, priceCents: number) {
  return { ref, item: { ...item, market, currency }, evidence: {
    kind: 'seller', source: 'Example data', destination: 'https://store.example/item', optionId: ref.optionId,
    observedAt, match: 'match', condition: 'new', stock: 'in_stock', priceCents, currency, market,
    basis: 'listed', limitations: [], nextCheck: 'Confirm warranty',
  } };
}
const rate = { source: 'manual', asOf: '2026-12-21', value: 150 };
const commonCharges = { localShipping: 0, localTax: 0, localOther: 0, importShipping: 0, importTax: 0, importOther: 0 };
const charges = { ...commonCharges, duty: 0, fxBps: 0, vatBps: 0, rate };
const estimate = { state: 'estimated', currency: 'USD', local: 250000, imported: 200000, difference: -50000,
  rate, charges, fee: 0, missing: [], invalid: [] };
const decision = { ...base, comparisonId: id, decision: 'review', reasons: ['estimated'], baseline: first,
  relation: 'match', exclusions: [], sources: [seller(first, 'US', 'USD', 250000), seller(second, 'JP', 'JPY', 30000000)],
  topUnknown: 'Warranty', nextCheck: 'Review both listings.', estimate };

test('a numeric import difference needs two sellers, explicit charges and dated FX in comparison and brief', () => {
  for (const op of ['compare', 'brief'] as const) {
    assert.deepEqual(parseOutput(op, decision), decision);
    for (const bad of [{ charges: {}, rate: null, fee: null }, { rate: null }, { fee: null },
      { rate: { source: 'manual', value: 150 } },
      ...Object.keys(charges).map(key => ({ charges: { ...charges, [key]: undefined } }))]) {
      assert.throws(() => parseOutput(op, { ...decision, estimate: { ...estimate, ...bad } }), PluginError);
    }
    assert.throws(() => parseOutput(op, { ...decision, sources: [] }), PluginError);
    const pending = { ...decision, decision: 'incomplete', estimate: { ...estimate, state: 'pending',
      charges: {}, rate: null, fee: null, local: null, imported: null, difference: null, missing: ['shipping', 'rate'] } };
    assert.deepEqual(parseOutput(op, pending), pending);
  }
});

test('same-currency estimates apply only relevant charges and require whole yen on every monetary input', () => {
  const domestic = { ...decision, sources: [seller(first, 'JP', 'JPY', 250000), seller(second, 'JP', 'JPY', 200000)],
    estimate: { ...estimate, currency: 'JPY', charges: commonCharges, rate: null, fee: null } };
  const eu = { ...decision, sources: [seller(first, 'DE', 'EUR', 250000), seller(second, 'FR', 'EUR', 200000)],
    estimate: { ...estimate, currency: 'EUR', charges: { ...commonCharges, vatBps: 0, euCirculation: true }, rate: null, fee: null } };
  for (const op of ['compare', 'brief'] as const) {
    assert.deepEqual(parseOutput(op, domestic), domestic);
    assert.deepEqual(parseOutput(op, eu), eu);
    for (const field of ['duty', 'vatBps', 'fxBps']) {
      const omitted = { ...domestic.estimate, charges: { ...commonCharges, [field]: 100 } };
      assert.throws(() => parseOutput(op, { ...domestic, estimate: omitted }), PluginError);
    }
    const fx = { ...eu.estimate, charges: { ...eu.estimate.charges, fxBps: 100 } };
    assert.throws(() => parseOutput(op, { ...eu, estimate: fx }), PluginError);
    for (const field of [...Object.keys(commonCharges), 'duty']) {
      const fractional = { ...domestic.estimate, charges: { ...commonCharges, [field]: 1 } };
      assert.throws(() => parseOutput(op, { ...domestic, estimate: fractional }), PluginError);
    }
    const unconfirmed = { ...eu.estimate, charges: { ...commonCharges, vatBps: 0 } };
    assert.throws(() => parseOutput(op, { ...eu, estimate: unconfirmed }), PluginError);
  }
});

test('postal screening keeps typed configurations, Apple model identifiers and lens designations', () => {
  for (const fields of [
    { name: 'MacBook Pro', partNumber: 'MHWX4LL/A', variant: 'M6 24GB 1TB' },
    { name: 'MacBook Pro', partNumber: 'MHWX4LL/A', variant: 'M6 24 GB 1 TB' },
    { name: 'MacBook Pro', partNumber: 'MJ2W4LL/A', variant: 'M5 Pro 24GB 1TB' },
    { name: 'Lens 18-55mm IS STM' },
  ]) {
    const raw = { item: { ...fields, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw);
  }
  rejectSearchAndClaim({ name: 'Camera 1 Main', partNumber: 'X-1', variant: 'Drive' });
  rejectSearchAndClaim({ name: 'Camera SW1A-1AA A' });
  rejectSearchAndClaim({ name: 'Camera M6 2AB', variant: '24 GB' });
});

test('common product names survive the privacy filters while the shapes they resemble do not', () => {
  for (const fields of [
    { name: 'NVIDIA GeForce RTX 5070 Ti' }, { name: 'Asus TUF RTX 4070 Ti Super' }, { name: 'AMD Radeon RX 9070 XT' },
    { name: 'WD My Passport 5TB' }, { name: 'Western Digital My Book' },
    { name: 'Canon EF 70-200mm IS II USM' }, { name: 'Canon EF 70-200mm f/2.8L IS III USM' },
    { name: 'Milwaukee M18 2804-20' }, { name: 'Milwaukee M12 FUEL Drill 3404-22' }, { name: 'Milwaukee M18 Drill', partNumber: '2804-20' },
    { name: 'Seagate 5 TB external hard drive' }, { name: 'SanDisk 128 GB USB Flash Drive' },
    { name: 'WD Portable Drive', variant: '2 TB' }, { name: 'Dell XPS 14 9440' }, { name: 'Elgato Stream Deck MK.2' },
  ]) {
    const raw = { item: { ...fields, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw);
  }
  for (const fields of [
    { name: 'Camera 5070 TI' }, { name: 'Camera 1234 AB' }, { name: 'RTX 5070 Ti 1234 AB' }, { name: 'My camera' },
    { name: 'WD My Passport for my office' }, { name: 'Camera 12345-6789' }, { name: 'Camera 123-4567' },
    { name: 'M18 2804-20 90210' }, { name: 'Camera is II stolen' },
    { name: 'Camera 5 TBS Main Drive' }, { name: '12 Main Drive 5 TB hard drive' }, { name: 'Camera 14 9440' },
    { name: 'Dell XPS 14 9440 90210' }, { name: 'Camera. Main' }, { name: 'shop.example' }, { name: 'Camera 9021', variant: '0' },
  ]) rejectSearchAndClaim(fields);
});

test('a product name exemption never hides an address, postcode or phone number beside it', () => {
  for (const [name, market, variant] of [
    ['Camera 1204-88 Sunset Terrace', 'CA'], ['1204-88 Harbour Way', 'CA'], ['Sony camera', 'US', '1204-88 Bay Parkway'],
    ['Kamera Hauptstrasse 1204-10', 'DE'], ['Kamera', 'DE', '030 1234-56'], ['Camera 5551-23 4567', 'US'],
    ['Camera', 'US', '1234-56 7890'], ['Camera 9021-01', 'US'], ['Milwaukee drill 1012-10 AB', 'NL'],
    ['Milwaukee M18 2804-20 Sunset Terrace', 'US'], ['Milwaukee M18 Hauptstrasse 2804-20', 'DE'],
    ['Milwaukee M18 030 2804-20', 'DE'], ['Milwaukee M18 2804-20 7890', 'US'], ['Milwaukee M18 2804-20 AB', 'NL'],
    ['Milwaukee M18 9021-01', 'US'], ['Drill 2804-20', 'US'], ['Milwaukee M18 (030) 2804-20', 'DE'],
    ['Milwaukee M18', 'DE', '(0221) 2804-20'], ['Milwaukee M18 (0392) - 2804-20', 'DE'], ['Milwaukee M18, 030 - 2804-20', 'DE'], ['Bosch M12', 'DE', '030, 3404-22'],
    ['M18 2804-20, 7890', 'US'], ['Milwaukee M18 2804-20 (555)', 'US'],
    ['Dell XPS 13 1234 Sunset Way', 'US'], ['Dell XPS 13 9340 Sunset Way', 'US'], ['Dell XPS 13 1012 AB', 'NL'],
    ['Dell XPS 13 9340 AB', 'NL'], ['Dell XPS 13 1012', 'NL', 'AB'], ['Dell XPS 13 2000 NSW', 'AU'],
    ['Dell Inspiron 15 3520 VIC', 'AU'], ['Dell Inspiron 15 4021 Park Place', 'US'],
    ['Asus RTX 1012 TI Amsterdam', 'NL'], ['RTX 1012 XT Amsterdam', 'NL'],
    ['221 TB Park Drive', 'US'], ['5 GB Sunset Drive', 'US'], ['SW1 1 GB Flash Drive', 'GB'],
    ['221 Sunset Drive 5 TB portable drive', 'US'], ['Camera apt.12', 'US'], ['Camera tel.415', 'US'],
  ]) rejectSearchAndClaim({ name, market, ...(variant && { variant }) });
});

test('a lens aperture range is not read as a postal code', () => {
  for (const name of ['Sigma 100-400mm f/5-6.3 DG DN OS', 'Nikon Z 100-400mm f/4.5-5.6 VR S', 'Tamron 70-300mm f/4.5-6.3 Di III RXD']) {
    const raw = { item: { name, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw, name);
  }
});

test('a five-digit number with evidence of being a product number is not read as a postal code', () => {
  for (const fields of [
    { name: 'LEGO Titanic 10294' }, { name: 'LEGO Titanic', partNumber: '10294' }, { name: 'LEGO 75192' },
    { name: 'LEGO Titanic 10294 building set' }, { name: 'LEGO Millennium Falcon (75192)' },
    { name: 'LEGO Star Wars 75192 Millennium Falcon' }, { name: 'LEGO Technic 42143 Ferrari Daytona SP3' },
    { name: 'LEGO City 60380 Downtown' }, { name: 'LEGO Creator 3 in 1 31208' }, { name: 'LEGO Creator 3-in-1 Tiger', partNumber: '31129' },
    { name: 'LEGO Indiana Jones Temple of the Golden Idol 77015' }, { name: 'LEGO Architecture Paris 21044' },
    { name: 'Playmobil Police Station 70326' }, { name: 'Intel Core i7 14700' }, { name: 'Intel Core i5-12400 processor' },
    { name: 'Klein Tools 11-in-1 Screwdriver', partNumber: '32500' }, { name: 'Tamiya Wild One', partNumber: '58525' },
    { name: 'Anker 737 power bank 24000 mAh' }, { name: 'Anker 737 power bank 24,000 mAh' },
    { name: 'Frigidaire window AC 15000 BTU' }, { name: 'Razer DeathAdder V3', variant: '30000 DPI' },
    { name: 'Arctic P12 fan 10000 RPM' }, { name: 'Shark robot vacuum 10000 Pa' }, { name: 'Optoma projector 10000 lumens' },
    { name: 'Badland 12000 lb winch' }, { name: 'Sony FE 100-400 f/4.5-5.6 GM OSS' }, { name: 'Nikon Z 24-120 f/4 S' },
    { name: 'Sigma 24-70mm f/2.8 DG DN' },
  ]) {
    const raw = { item: { ...fields, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw, JSON.stringify(fields));
  }
});

test('a product number exemption never admits a postal code, address or place', () => {
  for (const fields of [
    { name: 'Camera 90210' }, { name: 'LEGO Titanic 10294-1234' }, { name: 'LEGO Titanic 10294 1234' },
    { name: 'LEGO Titanic', partNumber: '90210', variant: '6789' }, { name: 'LEGO Titanic 6789', partNumber: '90210' },
    { name: 'LEGO 90210 10001' }, { name: 'LEGO Titanic 75192', partNumber: '10294' }, { name: 'LEGO New York 10001' },
    { name: 'LEGO store 10001' }, { name: 'LEGO Store', partNumber: '10001' }, { name: 'LEGO Titanic near 10294' },
    { name: 'LEGO Titanic ship to 10294' }, { name: 'LEGO Titanic 10294', variant: 'store pickup' }, { name: 'LEGO in 10001' },
    { name: 'LEGO Titanic NY 10001' }, { name: 'Camera Portland OR', partNumber: '97201' }, { name: 'Camera Ohio', partNumber: '43004' },
    { name: 'LEGO 10115 Berlin' }, { name: 'LEGO 75001 Paris' }, { name: 'LEGO 10294 Titanic' },
    { name: 'LEGO Star Wars 75001 Paris' }, { name: 'LEGO Berlin 10115' }, { name: 'LEGO Chicago 60601' },
    { name: 'LEGO Titanic', partNumber: '10115', variant: 'Berlin' }, { name: 'LEGO Titanic 90210' }, { name: 'LEGO Titanic 94103' },
    { name: 'Playmobil 90210' }, { name: 'Intel Core i7 90210' }, { name: 'i7 14700 1234' }, { name: 'Camera Hauptstrasse', partNumber: '10115' },
    { name: 'Camera 9021', partNumber: '0' }, { name: 'LEGO 12', partNumber: '345' }, { name: 'Camera 10115 pa' }, { name: 'Camera 19104 PA' },
    { name: 'LEGO Titanic 10294 SW1A 1AA' }, { name: 'LEGO Titanic 10294 555 010 1234' }, { name: '12 Main Street', partNumber: '90210' },
    { name: 'Camera 90210 mAh 10001' }, { name: 'x', partNumber: '90210' }, { name: '2', partNumber: '10001' },
    { name: 'Intel Core i5 10001' }, { name: 'Intel Core i7 10115' }, { name: 'Camera f/2.8 1AA' },
  ]) rejectSearchAndClaim(fields);
});

test('brand names that contain a pronoun, a question word or a title are products, not people', () => {
  for (const name of ['My Little Pony Brighthouse', 'My Arcade Gamer Mini', 'Hasbro Guess Who', 'Tickle Me Elmo',
    'Dr. Martens 1460', 'Mr. Coffee 12 cup', 'Mr. Heater Buddy', 'Beats by Dr. Dre Studio']) {
    const raw = { item: { name, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw, name);
  }
  for (const name of ['My camera', 'Tickle me please', 'Who sells this camera', 'Dr. Martensen camera', 'Mr. Coffeeman', 'Dr. Smith lens']) {
    rejectSearchAndClaim({ name });
  }
});

test('a unit after a five-digit number never hides an address, place or phone number', () => {
  for (const fields of [
    { name: '55 rue Saint Honore 75001 lm' }, { name: 'Deliver to Jane Doe, Damrak 70 Amsterdam 10115 Wh' },
    { name: '14 Elm Grove, apt 4, CA 90210 Wh' }, { name: 'Austin Texas 78701 lumens' }, { name: 'Pittsburgh 15213 Pa' },
    { name: 'Tel 030 90182 Wh' }, { name: 'Camera 0171 23456 lb' }, { name: 'Camera 90210 Wh', partNumber: '10001' },
    { name: 'Camera Berlin 10,115 Wh' },
    // The same with units that stay, and round numbers.
    { name: '55 rue Saint Honore 75000 lumens' }, { name: 'Deliver to Jane Doe 10100 mAh' }, { name: '14 Elm Grove 10100 lb' },
    { name: 'Jane Doe Berlin 10100 mAh' }, { name: 'Jane Doe Austin Texas 78700 BTU' }, { name: 'Camera Tel 030 90100 lb' },
    // A measurement is a round figure.
    { name: 'Scranton 18509 mAh' }, { name: 'Camera 10001 lumens' }, { name: 'Camera 10,115 BTU' },
  ]) rejectSearchAndClaim(fields);
});

test('a house number beside a part number or set number keeps it refused', () => {
  for (const fields of [
    { name: 'Jane Doe 14 Elm Grove', partNumber: '02134' }, { name: '14 Elm Grove', partNumber: '10001' },
    { name: 'Jane Doe 221B Baker', partNumber: '02134' }, { name: 'LEGO John Smith 14 Elm Grove 10001' },
    { name: 'LEGO 14 Elm Grove 10001' }, { name: 'LEGO Jane Doe 14', variant: 'Elm Grove', partNumber: '10001' },
    { name: '14-16 Elm Grove', partNumber: '02134' },
  ]) rejectSearchAndClaim(fields);
});

test('each guard on a product number holds by itself', () => {
  for (const fields of [
    // A numbered street whose number is the five digits.
    { name: 'LEGO City 60380 Elm Way' },
    // A telephone number in pairs.
    { name: 'LEGO 10294 set 01 42 68' },
    // A state code in another field.
    { name: 'LEGO 10294 set', variant: 'NY' },
    // A theme numbers its sets in one range.
    { name: 'LEGO City 10294 black' },
    // The fields are read in every order.
    { name: 'NY Camera', partNumber: '10294' },
    // Including the reverse order: only it puts this house number beside its street.
    { name: 'Jane Doe 4', partNumber: '10001', variant: 'Elm Grove' },
    // A processor number needs its tier.
    { name: 'Camera 12100' },
  ]) rejectSearchAndClaim(fields);
});

test('common wording after a model name is not read as a postal code', () => {
  for (const fields of [
    { name: 'Sennheiser HD 600 EU plug' }, { name: 'Leica M11 UK version' }, { name: 'NVIDIA GeForce RTX 5090 US plug' },
    { name: 'Sennheiser HD 600 2024 model' }, { name: 'Framework Laptop 13', variant: '2024 model' },
    { name: 'Dell XPS 13 9350', variant: '16/512 GB' }, { name: 'ASUS Dual RTX 4060 OC' }, { name: 'Canon EOS R50 18-45 IS STM' },
  ]) {
    const raw = { item: { ...fields, market: 'US', condition: 'new' }, sources };
    assert.deepEqual(parseInput('preview', raw), raw, JSON.stringify(fields));
  }
  for (const name of ['Camera SW1A 1AA UK version', 'Camera M1 1US version', 'Camera 1012 AB EU plug', 'Camera 1012 OC',
    'Camera 1012 IS', 'Camera 90210 model', 'Camera 902 2024', 'Camera 2024 902 model', 'Camera 90 16/512 GB 210 45', 'Camera SW1A 1 US version']) {
    rejectSearchAndClaim({ name });
  }
});
