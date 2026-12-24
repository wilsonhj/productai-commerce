import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

// Feed a single listing through the public browser and case search interfaces.
// Both contacts are local doubles, including the browser's follow-up policy query.
async function search(cardId: string, title: string, provider: 'perplexity' | 'serper', path = 'item', snippet = 'Price: $2,499.00',
  { prompt = '', text, partNumber, shoppingPrice }: { prompt?: string; text?: string; partNumber?: string; shoppingPrice?: string } = {}) {
  const card = cards.find(c => c.id === cardId)!;
  const link = 'https://shop.example/products/' + path;
  const fetch = async () => Response.json({
    results: [{ title, url: link, snippet, content: snippet }],
    shopping: [{ title, source: 'Shop', link, price: shoppingPrice ?? '$2,499.00', snippet: shoppingPrice ? snippet : undefined }], organic: [],
  });
  const browser = await createLiveComparison('example-only', { fetch, provider, retailers: new Map([['shop', 'shop.example']]) })(card, { prompt });
  const query = { text: text ?? card.productName, partNumber, country: 'US', currency: 'USD' };
  const lookup = provider === 'perplexity' ? createPerplexityOfferSource : createShoppingOfferSource;
  const leads = await lookup('example-only', { fetch }).find(query);
  const project = (rows: { condition: string; priceCents: number | null }[]) => rows.map(row => [row.condition, row.priceCents]);
  if (provider === 'perplexity') {
    const tavily = await createWebOfferSource('example-only', { fetch }).find(query);
    assert.deepEqual(project(tavily), project(leads), title);
  }
  if (snippet.endsWith('· Rental')) {
    assert.match(browser.evidence.find(row => row.field === 'product_page')?.text ?? '', /rental/i);
    assert.equal(leads[0]?.saleWarning, 'rental');
  }
  return { browser: project(browser.options), leads: project(leads) };
}

const camera = 'Sony a7 V ILCE-7M5';

test('Nord prices ending in 61 cents do not identify the 61-key model', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    const shoppingPrice = '$3,699.61';
    const lookup = (suffix: string) => search('nord-electro-7-hp', 'Nord Electro 7 HP', provider, 'item',
      'Price: ' + shoppingPrice + suffix, { shoppingPrice });
    const priced = [['unspecified', 369961]];
    assert.deepEqual(await lookup(''), { browser: priced, leads: priced });
    for (const variant of ['61-key', 'Nord Electro 7 61']) {
      assert.deepEqual(await lookup('. ' + variant), { browser: [], leads: [['unspecified', null]] });
    }
  }
});

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' checks Scarlett models and generations against the decoded seller path', async () => {
    const two = 'Focusrite Scarlett 2i2 (4th Generation)';
    const solo = 'Focusrite Scarlett Solo (4th Generation)';
    for (const [id, title, path] of [
      ['scarlett-2i2', two, 'scarlett-solo'],
      ['scarlett-2i2', two, 'scarlettSolo'],
      ['scarlett-solo', solo, 'scarlett_2i2'],
      ['scarlett-2i2', solo, '2i2'],
      ['scarlett-2i2', two, 'scarlett-2i2-gen-3'],
      ['scarlett-2i2', two, 'scarlett-2i2-gen3'],
      ['scarlett-2i2', two, 'scarlett-2i2-gen-iii'],
      ['scarlett-2i2', two, 'scarlett-2i2-gen-three'],
      ['scarlett-2i2', two, 'scarlett-2i2-3-gen'],
      ['scarlett-2i2', two, 'scarlett-2i2-mk3'],
      ['scarlett-solo', solo, 'scarlett-solo-ii-generation'],
      ['scarlett-2i2', two, 'scarlett-2i2-third-generation'],
      ['scarlett-2i2', two, 'scarlett%2Dsolo'],
      ['scarlett-2i2', two + ' MOSC0033', 'scarlett-solo'],
      ['scarlett-2i2', two, 'MOSC0032'],
    ]) {
      assert.deepEqual(await search(id, title, provider, path), { browser: [], leads: [] }, path);
    }
    if (provider === 'perplexity') {
      const note = 'Price: $2,499.00. Third generation.';
      assert.deepEqual(await search('scarlett-2i2', 'Scarlett 2i2', provider, 'scarlett-2i2', note),
        { browser: [], leads: [['unspecified', null]] });
    }
    const priced = [['unspecified', 249900]];
    for (const path of ['scarlett-2i2', 'scarlett-2i2-gen-4', 'scarlett-2i2-gen-iv',
      'scarlett-2i2-generation-four', 'scarlett_2i2_fourth_generation', 'MOSC0033', '12345']) {
      assert.deepEqual(await search('scarlett-2i2', two, provider, path), { browser: priced, leads: priced }, path);
    }
    for (const [title, path] of [[solo, 'scarlett-solo'], ['Scarlett 2i2 3rd Gen', 'scarlett-2i2-gen-3']]) {
      assert.deepEqual(await search('scarlett-2i2', title, provider, path), { browser: priced, leads: [] }, path);
    }
  });

  test(provider + ' reads title condition consistently in catalog research and case search', async () => {
    for (const [label, condition] of [
      ['- Demo', 'open_box'], ['Demo', 'open_box'], ['[Demo]', 'open_box'], ['OpenBox', 'open_box'], ['B-Stock', 'open_box'], ['Ex-display', 'open_box'],
      ['Body Only', 'unspecified'], ['Used', 'used'], ['(New)', 'new'], ['Open Box', 'open_box'],
      ['(New) | Shop', 'new'], ['- New — Shop', 'new'], ['(New) | Other', 'unspecified'],
      ['Like New', 'used'], ['Renewed', 'refurbished'], ['can be used with Mac', 'unspecified'],
    ]) {
      const result = await search('sony-a7-v', camera + ' ' + label, provider);
      const expected = [[condition, 249900]];
      assert.deepEqual(result, { browser: expected, leads: expected }, label);
    }
  });
}

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' excludes non-purchases and incompatible variants before accepting a price', async () => {
    const hp = 'Nord Electro 7 73 HP';
    for (const [id, title, path] of [
      ['sony-a7-v', camera + ' (Asia)'], ['sony-a7-v', camera, 'sony-intl-version'],
      ['sony-a7-v', camera + ' Rental'], ['sony-a7-v', camera + ' Not in stock'],
      ['sony-a7-v', camera, 'sony-a7-v-not-in-stock'], ['sony-a7-v', camera, 'sony-rentals'],
      ['sony-a7-v', camera + ' (International Version)'], ['sony-a7-v', camera + ' 28-70mm Lens Kit'],
      ['sony-a7-v', 'Sony a7 IV ILCE-7M5'], ['sony-a7-v', camera, 'sony-a7-iv'],
      ['nord-electro-7-hp', 'Nord Electro 7 73 Waterfall'], ['nord-electro-7-hp', hp + ' Stand'],
      ['nord-electro-7-hp', hp, 'nord-electro-7-61'], ['nord-electro-7-hp', hp + ' Rental'],
    ]) {
      assert.deepEqual(await search(id, title, provider, path), { browser: [], leads: [] }, title);
    }
    const expected = [['unspecified', 249900]];
    assert.deepEqual(await search('nord-electro-7-hp', hp, provider), { browser: expected, leads: expected });
  });
}

test('contradictory or missing snippet evidence leaves a link without a price on both surfaces', async () => {
  const ordinary = [['unspecified', 249900]];
  for (const snippet of ['Price: $2,499.00. Includes a 3 year warranty.', 'Price: $2,499.00. No import fees.', 'Price: $2,499.00. Demo video available.', 'Price: $2,499.00. Watch a video demo']) {
    assert.deepEqual(await search('sony-a7-v', camera, 'perplexity', 'item', snippet),
      { browser: ordinary, leads: ordinary }, snippet);
  }
  for (const snippet of [
    'Price: $2,499.00. Without US warranty.', 'Price: $2,499.00. US warranty not included.',
    'Price: $2,499.00. No U.S. warranty.', 'Price: $2,499.00. Intl version.',
    'Check in store', 'Price: $2,499.00 · Used - Good', 'Price: $2,499.00 · Rental',
    'Price: $2,499.00 · Canon EOS R6 Mark III', 'Price: $2,499.00 · Lens kit',
    'Price: $2,499.00 · International model', 'Price: $2,499.00 · Sold out',
    'Price: $2,499.00 (Demo)', 'Price: $2,499.00. Not in stock.', 'Price: $2,499.00. 28-70 F2.8.',
  ]) {
    const result = await search('sony-a7-v', camera, 'perplexity', 'item', snippet);
    assert.deepEqual(result, { browser: [], leads: [['unspecified', null]] }, snippet);
  }
});

test('camera alternatives can be compared on the card but are not leads for the requested camera', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    const result = await search('sony-a7-v', 'Canon EOS R6 Mark III', provider);
    assert.deepEqual(result, { browser: [['unspecified', 249900]], leads: [] });
  }
});

test('lens ranges, mismatched camera codes and incompatible keyboard actions invalidate an apparent model match', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    for (const [id, title, path] of [
      ['sony-a7-v', 'Sony a7 V 24–70'], ['sony-a7-v', camera, 'sony-a7-v-28-70'],
      ['sony-a7-v', 'Sony a7 V + FE 28-70'], ['sony-a7-v', 'Sony a7 V Camera with FE 28-70'],
      ['sony-a7-v', 'Sony a7 V + 24-70 F2.8 GM II'], ['sony-a7-v', 'Sony a7 V + 24–70 F2.8'],
      ['sony-a7-v', 'Sony a7 V Mirrorless Camera w/ 28-70'],
      ['sony-a7-v', camera, 'sony-a7-v-with-24-70-f2-8'], ['sony-a7-v', camera, 'sony-a7-v-plus-28-70'],
      ['sony-a7-v', camera, 'sony-a7-v+24-70'], ['sony-a7-v', camera, 'sony_a7_v_plus_28-70'],
      ['sony-a7-v', 'Sony a7 V ILCE-7M4'], ['sony-a7-v', camera, 'sony-a7-v-fe-28-70'],
      ['sony-a7-v', camera, 'sony-a7-v-scarlett-solo-4th-gen'], ['sony-a7-v', camera, 'sony-a7-v-a6700'],
      ['sony-a7-v', camera, 'nikon-zf'], ['sony-a7-v', camera, 'canon-eos-rp'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-stage4'],
      ['sony-a7-v', camera, 'nikon-z8-body'], ['sony-a7-v', camera, 'canon-eos-r5-mark-ii'],
      ['sony-a7-v', camera, 'sony-fx3'], ['sony-a7-v', camera, 'nord-electro-6-hp'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-electro-6-hp'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-stage-4'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP 73 SW'], ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-electro-7-sw'],
      ['sony-a7-v', camera, 'sony-a7-v-ilce7m4'], ['sony-a7-v', 'Sony a7 V ILCE-7M5K'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP 61'], ['nord-electro-7-hp', 'Nord Electro 7 HP (SW73)'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-electro-7-hp-sw-73'],
    ]) {
      assert.deepEqual(await search(id, title, provider, path), { browser: [], leads: [] }, title);
    }
    for (const [id, title] of [['sony-a7-v', 'Sony a7 V 24-30 fps'], ['sony-a7-v', 'Sony a7 V ILCE-7M5/B Body Only'], ['nord-electro-7-hp', 'Nord Electro 7 HP 73']]) {
      const expected = [['unspecified', 249900]];
      assert.deepEqual(await search(id, title, provider), { browser: expected, leads: expected }, title);
    }
  }
});

test('a conflicting URL label is recognized even when the separator is encoded or an underscore', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    for (const path of ['sony-a7-v-openbox', 'sony-a7-v-grade-b', 'sony-a7-v-demo.html', 'demo-sony-a7-v', 'sony-a7-v-demo', 'sony_a7_v_used', 'sony%5Fa7%5Fv%5Fused', 'sony-a7-v%20open%20box', 'sony%2Drental', 'sony%2Dilce%2D7m4', 'sony%255Fused', 'sony%zz']) {
      assert.deepEqual(await search('sony-a7-v', 'Sony a7 V Body (New)', provider, path), { browser: [], leads: [] }, path);
    }
    const expected = [['used', 249900]];
    assert.deepEqual(await search('sony-a7-v', camera + ' Used', provider, 'sony_a7_v_used'), { browser: expected, leads: expected });
  }
});

test('a new price for another unit cannot price a used listing, or the reverse', async () => {
  for (const [label, price, condition] of [
    ['(New)', 'Price: $899.00 · Used by the previous owner', 'new'],
    ['(New)', 'New $899.00. Used for seven months', 'new'],
    ['(New)', 'Price: $899.00 · Used on two shoots', 'new'],
    ['(New)', 'Price: $899.00. Condition: Demo', 'new'], ['(New)', 'Price: $899.00 · Demo', 'new'],
    ['(New)', 'Price: $899.00 - Demo', 'new'], ['(New)', 'Price: $899.00. Demo', 'new'],
    ['(New)', 'Price: $899.00 · Refurb', 'new'], ['(New)', 'Price: $899.00. Excellent condition', 'new'],
    ['(New)', 'Price: $899.00 · Grade B', 'new'], ['(New)', 'New $1499.00 (floor model)', 'new'],
    ['(New)', 'New $1499.00 (display unit)', 'new'],
    ['Used', 'New $2,499.00', 'used'], ['Open Box', 'Brand New $2,499.00', 'open_box'],
    ['(New)', 'Price: $2,499.00 used', 'new'], ['Used', 'Used - Good $2,499.00', 'used'],
  ]) {
    const result = await search('sony-a7-v', camera + ' ' + label, 'perplexity', 'item', price);
    assert.deepEqual(result, { browser: [], leads: [[condition, null]] }, label + ' ' + price);
  }
});

test('new-only research and case prices reject explicit prior use across field separators', async () => {
  for (const note of ['Used for approximately 3 months', 'Used for the past 2 years', 'Used for 6 mos', 'Used for seven months', 'Used for 10 minutes', 'Used for less than a year',
    'Used by one owner', 'Used by two previous owners', 'One owner', 'Used on seven shoots']) {
    for (const separator of ['. ', ' · ']) {
      const snippet = 'Price: $899.00' + separator + note;
      const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', snippet, { prompt: 'New only' });
      assert.deepEqual(result, { browser: [], leads: [['new', null]] }, snippet);
    }
  }
});

test('negated use and compatibility do not qualify a new price or hide a separate used label', async () => {
  for (const note of ['Never used', 'Not used', 'Can be used with Mac', 'Used for 4K video',
    'Used by professionals', 'Can be used for seven hours', 'When used on stage']) {
    for (const separator of ['. ', ' · ']) {
      const snippet = 'Price: $2,499.00' + separator + note;
      const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', snippet, { prompt: 'New only' });
      const expected = [['new', 249900]];
      assert.deepEqual(result, { browser: expected, leads: expected }, snippet);
    }
  }
  const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', 'Price: $899.00. Never used outdoors. Used for seven months.');
  assert.deepEqual(result, { browser: [], leads: [['new', null]] });
});

test('only an explicit matching camera kit request can receive the kit price', async () => {
  const kit = 'Sony a7 V ILCE-7M5K 28-70mm Lens Kit';
  const request = { text: kit, partNumber: 'ILCE-7M5K' };
  for (const provider of ['perplexity', 'serper'] as const) {
    const partOnly = await search('sony-a7-v', kit, provider, 'item', undefined, { text: 'Sony a7 V', partNumber: 'ILCE-7M5K' });
    assert.deepEqual(partOnly, { browser: [], leads: [['unspecified', 249900]] }, provider);
    assert.deepEqual(await search('sony-a7-v', kit + ' (ILCE-7M5K) 28-70mm Lens Kit', provider,
      'ilce7m5k-28-70mm-kit-ilce7m5k', undefined, request), { browser: [], leads: [['unspecified', 249900]] });
    const byRange = 'Sony a7 V 28–70 mm Lens Kit';
    assert.deepEqual(await search('sony-a7-v', byRange, provider, 'item', undefined, { text: byRange }),
      { browser: [], leads: [['unspecified', 249900]] }, provider);
    for (const path of ['item', 'sony-a7-v-ilce7m5k-28-70mm-lens-kit']) {
      const result = await search('sony-a7-v', kit, provider, path, undefined, request);
      assert.deepEqual(result, { browser: [], leads: [['unspecified', 249900]] }, provider);
    }
    for (const [title, path] of [
      [kit.replace('28-70mm', '24-50')], [kit.replace('28-70mm', '24-105')], [kit.replace('28-70', '24-105')], [kit.replace('7M5K', '7M5K2')], [kit + ' battery'],
      [kit, 'sony-a7-v-body-only'], [kit, 'sony-ilce7m4'], [kit, 'sony-a7-v-24-105mm-kit'],
      [kit, 'sony-a7-v-plus-24-70'], [kit + ' + 24-70'],
    ]) {
      assert.deepEqual(await search('sony-a7-v', title, provider, path, undefined, request),
        { browser: [], leads: [] }, title + ' ' + path);
    }
  }
});

test('browser product prices exclude plan tables while retaining standalone fields', async () => {
  for (const snippet of ['| Single-device plan | Price: $10.00 |',
    'Plan | Cost\n--- | ---\nSingle device | Price: $10.00']) {
    const result = await search('sony-a7-v', camera, 'perplexity', 'item', snippet);
    assert.deepEqual(result, { browser: [], leads: [['unspecified', null]] }, snippet);
  }
  const result = await search('sony-a7-v', camera, 'perplexity', 'item', 'Price: $2,499.00 | Free shipping');
  assert.deepEqual(result.browser, [['unspecified', 249900]]);
});

test('case searches judge regional versions against the destination, independently of currency', async () => {
  // Web prices require the actual country suffix. These names are only parsed by
  // the in-memory transport. The generic US control can use a reserved domain.
  for (const [country, currency, host, amount, domestic, foreign] of [
    ['GB', 'GBP', 'shop.co.uk', '£899', 'UK', 'US'],
    ['CA', 'CAD', 'shop.ca', '$899', 'Canadian', 'UK'],
    ['DE', 'EUR', 'shop.de', '€899', 'EU', 'UK'],
    ['US', 'USD', 'shop.example', '$899', 'US', 'UK'],
  ]) {
    const query = { text: camera, partNumber: 'ILCE-7M5', country, currency };
    for (const [label, slug, note, expected, suffix = ''] of [
      [domestic + ' Version', 'item', '', [89900]],
      [domestic + ' Version', 'item', '', [89900], '. No import fees.'],
      [domestic, domestic + '-model', domestic + ' version', [89900]],
      [foreign + ' Version', 'item', '', []],
      [domestic + ' Version', foreign + '-model', '', []],
      [domestic + ' Import', 'item', '', []],
      ['Rental', 'item', '', []],
    ] as const) {
      const title = camera + ' Body Only (' + label + ')' + suffix;
      const url = 'https://' + host + '/products/' + slug;
      const snippet = 'Price: ' + amount + '. ' + note;
      const fetch = async () => Response.json({
        results: [{ title, url, snippet, content: snippet }],
        shopping: [{ title, link: url, source: 'Shop', price: amount }],
      });
      for (const make of [createShoppingOfferSource, createPerplexityOfferSource, createWebOfferSource]) {
        const leads = await make('example-only', { fetch }).find(query);
        assert.deepEqual(leads.map(row => row.priceCents), expected, [country, label, slug, make.name].join(' '));
      }
    }
  }
});

test('opaque seller IDs and matching camera paths still price the body', async () => {
  const expected = [['unspecified', 249900]];
  for (const path of ['1935439-REG', 'a123456789', 'isoa7m5', 'sony-a7-v-camera-body']) {
    assert.deepEqual(await search('sony-a7-v', camera, 'perplexity', path), { browser: expected, leads: expected }, path);
  }
});

test('negated condition labels never satisfy new-only requests or substantiate a new price', async () => {
  for (const provider of ['serper', 'perplexity'] as const) {
    for (const label of ['Nearly Brand New', 'No longer brand new', 'Not Brand New', 'Not New in Box', 'Not in New Condition', 'Not Brand-New']) {
      const result = await search('sony-a7-v', camera + ' - ' + label, provider, 'item', undefined, { prompt: 'New only' });
      assert.deepEqual(result, { browser: [], leads: [['unspecified', null]] }, label);
    }
    const expected = [['new', 249900]];
    const result = await search('sony-a7-v', camera + ' - Brand New', provider, 'item', undefined, { prompt: 'New only' });
    assert.deepEqual(result, { browser: expected, leads: expected });
  }
  const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', 'Not Brand New $2,499.00');
  assert.deepEqual(result, { browser: [], leads: [['new', null]] });
});

test('German condition labels withhold prices across title, URL and snippet', async () => {
  for (const [label, condition] of [['Gebraucht', 'used'], ['B-Ware', 'open_box'], ['Wie neu', 'used']]) {
    for (const provider of ['serper', 'perplexity'] as const) {
      const result = await search('sony-a7-v', camera + ' ' + label, provider);
      assert.deepEqual(result, { browser: [], leads: [[condition, null]] }, label);
      assert.deepEqual(await search('sony-a7-v', camera, provider, encodeURIComponent(label)), { browser: [], leads: [] });
    }
    const result = await search('sony-a7-v', camera, 'perplexity', 'item', 'Price: $2,499.00 · ' + label);
    assert.deepEqual(result, { browser: [], leads: [['unspecified', null]] });
  }
});

test('standalone demo labels cannot substantiate new prices', async () => {
  for (const snippet of ['Demo: $2,499.00', 'Price: $2,499.00 · Demo - in store']) {
    const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', snippet);
    assert.deepEqual(result, { browser: [], leads: [['new', null]] });
  }
  for (const provider of ['perplexity', 'serper'] as const) {
    const result = await search('sony-a7-v', camera + ' - Demo - Body Only (New)', provider, 'item', undefined, { prompt: 'New only' });
    assert.deepEqual(result.browser, []);
    assert.equal(result.leads[0]?.[0], 'open_box');
  }
});

test('Sony body codes and official camera category are positive matches while URL labels cannot establish condition', async () => {
  const url = cards.find(card => card.id === 'sony-a7-v')!.sourceUrl;
  const title = 'Sony a7 V Interchangeable Lens Camera';
  const fetch = async () => Response.json({ results: [{ title, url, snippet: 'Price: $2,499.00' }] });
  const leads = await createPerplexityOfferSource('example-only', { fetch }).find({ text: camera, country: 'US', currency: 'USD' });
  assert.deepEqual(leads.map(row => row.priceCents), [249900]);
  const expected = [['unspecified', 249900]];
  for (const provider of ['perplexity', 'serper'] as const) {
    for (const [listingTitle, slug] of [['ILCE7M5B', 'ilce7m5b'], [title, 'interchangeable-lens-camera'], [camera, 'sony-a7-v-brand-new']]) {
      assert.deepEqual(await search('sony-a7-v', listingTitle, provider, slug), { browser: expected, leads: expected });
    }
    const result = await search('sony-a7-v', camera, provider, 'brand-new', undefined, { prompt: 'New only' });
    assert.deepEqual(result.browser, []);
  }
});

test('a lens request may refer to a compatible camera without becoming a body search', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    const result = await search('sony-a7-v', 'Sony FE 24-70mm GM II Lens for Sony a7 V', provider,
      'sony-fe-24-70mm-lens', undefined, { text: 'Sony FE 24-70mm f/2.8 GM II' });
    assert.deepEqual(result, { browser: [], leads: [['unspecified', 249900]] });
  }
});

test('specifications in snippets do not turn the requested product into an accessory', async () => {
  for (const [id, title, detail] of [
    ['sony-a7-v', camera, 'Body with 35mm full-frame sensor, E-mount, NP-FZ100 battery, dual SD card slots'],
    ['nord-electro-7-hp', 'Nord Electro 7 HP', 'Sustain pedal input, power cable and OLED screen'],
  ]) {
    const expected = [['unspecified', 249900]];
    const result = await search(id, title, 'perplexity', 'item', 'Price: $2,499.00. Features: ' + detail);
    assert.deepEqual(result, { browser: expected, leads: expected });
  }
  const accessory = await search('sony-a7-v', camera, 'perplexity', 'item', 'NP-FZ100 battery: $89.00');
  assert.deepEqual(accessory, { browser: [], leads: [['unspecified', null]] });
  for (const detail of ['35mm lens', 'Replacement NP-FZ100 battery', 'Body + SD card', 'Extra battery and charger']) {
    const result = await search('sony-a7-v', camera, 'perplexity', 'item', 'Price: $2,499.00. ' + detail);
    assert.deepEqual(result, { browser: [], leads: [['unspecified', null]] });
  }
});

test('punctuation cannot turn a negated label, used item or demo into a new body', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    for (const label of ['Not (New)', 'Not [Brand New]', 'Like (New)', 'As (New)', 'Store demo', 'Opened box']) {
      const result = await search('sony-a7-v', camera + ' - ' + label, provider, 'item', undefined, { prompt: 'New only' });
      assert.deepEqual(result.browser, [], label);
      assert.notEqual(result.leads[0]?.[0], 'new', label);
      if (label.startsWith('Not')) assert.equal(result.leads[0]?.[1], null);
    }
    for (const path of ['sony-a7-v-demo-body-only', 'sony-a7-v-opened-box']) {
      assert.deepEqual(await search('sony-a7-v', camera + ' (New)', provider, path), { browser: [], leads: [] });
    }
  }
  for (const label of ['Store demo', 'Floor demo', 'Opened box']) {
    const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', 'Price: $2,499.00. ' + label + '.');
    assert.deepEqual(result, { browser: [], leads: [['new', null]] }, label);
  }
});

test('camera specifications after a complete price are distinct from split amounts', async () => {
  const expected = [['new', 249900]];
  for (const spec of ['35mm full-frame, 33 MP', 'Battery life 630 shots']) {
    const result = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', 'Price: $2,499.00. ' + spec + '.');
    assert.deepEqual(result, { browser: expected, leads: expected }, spec);
  }
  const split = await search('sony-a7-v', camera + ' (New)', 'perplexity', 'item', 'Price: $2. 499.00.');
  assert.deepEqual(split, { browser: [], leads: [['new', null]] });
});

// The box, a unit for parts, a manual or a cover is not the catalog product, however exactly the title names it.
for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' never prices a box, a parts unit, a manual or a cover as the catalog product', async () => {
    for (const [id, title, path] of [
      ['sony-a7-v', 'Sony a7 V box only'], ['sony-a7-v', 'Sony a7 V BOX ONLY - no camera'], ['sony-a7-v', 'Sony a7 V empty box'],
      ['sony-a7-v', 'Sony a7 V (broken, parts only)'], ['sony-a7-v', 'Sony Alpha a7 V manual'],
      ['sony-a7-v', 'Sony a7 V instruction and service manual'], ['sony-a7-v', 'Sony a7 V manual (English)'],
      ['sony-a7-v', 'Sony a7 V body - not working'], ['sony-a7-v', 'Sony a7 V faulty, spares/repairs'],
      ['sony-a7-v', 'Sony a7 V [Box Only]'], ['sony-a7-v', camera, 'sony-a7-v-box-only'],
      ['canon-r6-iii', 'Canon EOS R6 Mark III user guide'], ['nord-electro-7-hp', 'Nord Electro 7 HP user manual'],
      ['scarlett-solo', 'Focusrite Scarlett Solo for parts'], ['scarlett-solo', 'Focusrite Scarlett Solo box only'],
      ['scarlett-solo', 'Focusrite Scarlett Solo dust cover'], ['scarlett-solo', 'Decksaver cover for Focusrite Scarlett Solo'],
      ['scarlett-solo', 'Focusrite Scarlett Solo case'], ['scarlett-2i2', 'Focusrite Scarlett 2i2 manual'],
    ]) {
      assert.deepEqual(await search(id, title, provider, path), { browser: [], leads: [] }, title);
    }
  });

  test(provider + ' keeps a complete product whose title mentions its box, manual or cover', async () => {
    const expected = [['unspecified', 249900]];
    for (const [id, title] of [
      ['sony-a7-v', 'Sony a7 V with original box'], ['sony-a7-v', 'Sony a7 V manual focus ready'],
      ['sony-a7-v', 'Sony a7 V body, includes manual'], ['sony-a7-v', 'Sony a7 V with box and manual'], ['sony-a7-v', 'Sony a7 V box set'],
      ['sony-a7-v', 'Sony a7 V body (box opened)'], ['sony-a7-v', 'Sony a7 V with original box only opened once'],
      ['sony-a7-v', 'Sony a7 V, comes with box only'], ['nord-electro-7-hp', 'Nord Electro 7 HP with manual'],
      ['scarlett-solo', 'Focusrite Scarlett Solo (4th Generation) with dust cover'], ['scarlett-solo', 'Focusrite Scarlett Solo, dust cover included'],
      ['scarlett-solo', 'Focusrite Scarlett Solo with manual gain control'],
    ]) {
      // The card's page search already leaves "with" and "set" listings to review, so only the lead is asserted.
      assert.deepEqual((await search(id, title, provider)).leads, expected, title);
    }
    for (const title of ['Sony a7 V new in box', 'Sony a7 V (new in box)']) {
      assert.deepEqual(await search('sony-a7-v', title, provider), { browser: [['new', 249900]], leads: [['new', 249900]] }, title);
    }
  });
}

// A sale that already happened, or an item that cannot be bought, has no current price, in any supported language.
test('sold, discontinued and unavailable listings keep no price', async () => {
  const lead = async (title: string, snippet: string) => (await search('sony-a7-v', title, 'perplexity', 'item', snippet)).leads;
  for (const snippet of [
    'Sold for $2,499.00', 'Sold $2,499.00', 'Sold: $2,499.00', 'Sold at $2,499.00', 'Last sold price $2,499.00', '$2,499.00 (sold)', 'Item sold. $2,499.00',
    'No longer available. $2,499.00', 'Discontinued - was available at $2,499.00', 'Discontinued. $2,499.00', 'Price: $2,499.00 · Discontinued',
    'Temporarily unavailable $2,499.00', 'Not currently available. $2,499.00', 'This product is unavailable. $2,499.00',
    'Price: $2,499.00. Ausverkauft', 'Price: $2,499.00. Nicht lieferbar', 'Price: $2,499.00. Derzeit nicht verfügbar', 'Price: $2,499.00. Épuisé',
    'Price: $2,499.00. Rupture de stock', 'Price: $2,499.00. Indisponible', 'Price: $2,499.00. Non disponible', 'Price: $2,499.00. Non disponibile',
    'Price: $2,499.00. Esaurito', 'Price: $2,499.00. Agotado', 'Price: $2,499.00. No disponible', 'Price: $2,499.00. Uitverkocht',
  ]) {
    assert.deepEqual(await lead(camera, snippet), [['unspecified', null]], snippet);
  }
  for (const title of ['SOLD - ' + camera, camera + ' (Sold)', camera + ' (Discontinued)']) {
    assert.deepEqual((await lead(title, 'Price: $2,499.00')).map(row => row[1]), [null], title);
  }
  for (const snippet of [
    'Price: $2,499.00. Sold by Camera Shop.', 'Price: $2,499.00. Sold and shipped by Shop.', 'Best sold at $2,499.00', '12 sold $2,499.00',
    'Price: $2,499.00. Never discontinued.', 'Price: $2,499.00. Not discontinued.', 'Price: $2,499.00. Is Discontinued By Manufacturer : No.',
    'Price: $2,499.00. Sold with a box.', 'Price: $2,499.00. Disponible.', 'Price: $2,499.00. Disponibile.',
  ]) {
    assert.deepEqual(await lead(camera, snippet), [['unspecified', 249900]], snippet);
  }
});
