import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

// Feed a single listing through the public browser and case search interfaces.
// Both contacts are local doubles, including the browser's follow-up policy query.
async function search(cardId: string, title: string, provider: 'perplexity' | 'serper', path = 'item', snippet = 'Price: $2,499.00') {
  const card = cards.find(c => c.id === cardId)!;
  const link = 'https://shop.example/products/' + path;
  const fetch = async () => Response.json({
    results: [{ title, url: link, snippet, content: snippet }],
    shopping: [{ title, source: 'Shop', link, price: '$2,499.00' }], organic: [],
  });
  const browser = await createLiveComparison('example-only', { fetch, provider, retailers: new Map([['shop', 'shop.example']]) })(card, { prompt: '' });
  const query = { text: card.productName, country: 'US', currency: 'USD' };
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

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' reads title condition consistently in catalog research and case search', async () => {
    for (const [label, condition] of [
      ['- Demo', 'open_box'], ['B-Stock', 'open_box'], ['Ex-display', 'open_box'],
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
      ['sony-a7-v', camera + ' Rental'], ['sony-a7-v', camera, 'sony-rentals'],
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
  for (const snippet of ['Price: $2,499.00. No import fees.', 'Price: $2,499.00. Demo video available.']) {
    assert.deepEqual(await search('sony-a7-v', camera, 'perplexity', 'item', snippet),
      { browser: ordinary, leads: ordinary }, snippet);
  }
  for (const snippet of [
    'Price: $2,499.00. Without US warranty.', 'Price: $2,499.00. US warranty not included.',
    'Price: $2,499.00. No U.S. warranty.', 'Price: $2,499.00. Intl version.',
    'Check in store', 'Price: $2,499.00 · Used - Good', 'Price: $2,499.00 · Rental',
    'Price: $2,499.00 · Canon EOS R6 Mark III', 'Price: $2,499.00 · Lens kit',
    'Price: $2,499.00 · International model', 'Price: $2,499.00 · Sold out',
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
      ['sony-a7-v', 'Sony a7 V + FE 28-70'], ['sony-a7-v', 'Sony a7 V Camera with FE 28-70'],
      ['sony-a7-v', 'Sony a7 V + 24-70 F2.8 GM II'], ['sony-a7-v', 'Sony a7 V + 24–70 F2.8'],
      ['sony-a7-v', 'Sony a7 V Mirrorless Camera w/ 28-70'],
      ['sony-a7-v', camera, 'sony-a7-v-with-24-70-f2-8'], ['sony-a7-v', camera, 'sony-a7-v-plus-28-70'],
      ['sony-a7-v', camera, 'sony-a7-v+24-70'], ['sony-a7-v', camera, 'sony_a7_v_plus_28-70'],
      ['sony-a7-v', 'Sony a7 V ILCE-7M4'], ['sony-a7-v', camera, 'sony-a7-v-fe-28-70'],
      ['sony-a7-v', camera, 'sony-a7-v-ilce7m4'], ['sony-a7-v', 'Sony a7 V ILCE-7M5K'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP 61'], ['nord-electro-7-hp', 'Nord Electro 7 HP (SW73)'],
      ['nord-electro-7-hp', 'Nord Electro 7 HP', 'nord-electro-7-hp-sw-73'],
    ]) {
      assert.deepEqual(await search(id, title, provider, path), { browser: [], leads: [] }, title);
    }
    for (const [id, title] of [['sony-a7-v', 'Sony a7 V ILCE-7M5/B Body Only'], ['nord-electro-7-hp', 'Nord Electro 7 HP 73']]) {
      const expected = [['unspecified', 249900]];
      assert.deepEqual(await search(id, title, provider), { browser: expected, leads: expected }, title);
    }
  }
});

test('a conflicting URL label is recognized even when the separator is encoded or an underscore', async () => {
  for (const provider of ['perplexity', 'serper'] as const) {
    for (const path of ['sony-a7-v-grade-b', 'sony-a7-v-demo.html', 'demo-sony-a7-v', 'sony-a7-v-demo', 'sony_a7_v_used', 'sony%5Fa7%5Fv%5Fused', 'sony-a7-v%20open%20box', 'sony%2Drental', 'sony%2Dilce%2D7m4', 'sony%255Fused', 'sony%zz']) {
      assert.deepEqual(await search('sony-a7-v', 'Sony a7 V Body (New)', provider, path), { browser: [], leads: [] }, path);
    }
    const expected = [['used', 249900]];
    assert.deepEqual(await search('sony-a7-v', camera + ' Used', provider, 'sony_a7_v_used'), { browser: expected, leads: expected });
  }
});

test('a new price for another unit cannot price a used listing, or the reverse', async () => {
  for (const [label, price, condition] of [
    ['(New)', 'Price: $899.00 · Used by the previous owner', 'new'],
    ['(New)', 'Price: $899.00 · Used on two shoots', 'new'],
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
