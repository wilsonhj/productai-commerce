import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { renderComparison, renderIndex, renderReader } from '../src/reader/page.ts';

test('the catalog preserves the Scarlett demo and links each product to a matching merchant', () => {
  const index = renderIndex(cards, 'fixture');
  const links = [...index.matchAll(/href="\/cards\/([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, cards.map(card => card.id));
  assert.deepEqual(links.slice(0, 2), ['scarlett-2i2', 'scarlett-solo']);
  assert.equal(new Set(links).size, cards.length);
  for (const card of cards) {
    const retailer = new URL(card.retailerUrl);
    assert.equal(retailer.protocol, 'https:');
    assert.equal(retailer.hostname.replace(/^www\./, ''), card.merchant);
    const page = renderReader(card, 'fixture', { index: true });
    for (const link of [card.sourceUrl, card.retailerUrl, `/cards/${card.id}/compare`]) {
      assert.ok(page.includes(`href="${link}"`), link);
    }
    assert.equal(page.includes('interface-drawing'), card.id.startsWith('scarlett-'));
  }
});

const bodies = [
  ['sony-a7-v', 'ILCE-7M5/B', '1935439'],
  ['canon-r6-iii', '7084C002', '1928858'],
  ['nikon-z6-iii', '1890', '1834803'],
];

test('each camera links to the other two bodies and keeps its own model on the worksheet', () => {
  for (const [id, model, product] of bodies) {
    const card = cards.find(entry => entry.id === id)!;
    assert.equal(card.merchant, 'bhphotovideo.com');
    assert.ok(card.retailerUrl.includes('/' + product + '-REG/'));
    const page = renderReader(card, 'live', { index: true });
    assert.match(page, /Body only/);
    assert.ok(page.includes(model));
    for (const [other] of bodies) assert.equal(page.includes(`href="/cards/${other}"`), other !== id);
    const worksheet = renderComparison(card, 'live', { automatic: true });
    assert.ok(worksheet.includes(model));
    assert.match(worksheet, /new body-only/);
    assert.doesNotMatch(worksheet, /price match/i);
  }
});

test('Nord guidance distinguishes the 73-key models and keeps a proposed match unconfirmed', () => {
  const nord = cards.find(card => card.id === 'nord-electro-7-hp')!;
  const page = renderReader(nord, 'fixture');
  assert.match(page, /Kawai hammer action/);
  assert.match(page, /semi-weighted waterfall/);
  assert.match(page, /identical item in stock at an authorized US dealer/);
  assert.match(page, /foreign offer alone/);
  assert.match(page, /1500000477627\.gc/);
  for (const automatic of [false, true]) {
    const worksheet = renderComparison(nord, 'fixture', { automatic });
    assert.match(worksheet, /shipping, taxes, duties and currency conversion fees/);
    assert.match(worksheet, /authorized US dealer.*identical in-stock HP/);
    assert.match(worksheet, /Needs confirmation<\/strong> until the store approves/);
    assert.match(worksheet, /href="https:\/\/www\.guitarcenter\.com\/pages\/low-price-guarantee"/);
    assert.match(worksheet, /<option value="pending">Needs confirmation/);
  }
});

import { createLiveComparison, fixtureComparison } from '../src/comparison.ts';

test('new categories isolate camera bodies and the HP keyboard from accessories and near matches', async () => {
  for (const [id, title, other, site] of [
    ['sony-a7-v', 'Sony a7 V Mirrorless Camera Body', 'Sony a7 IV Mirrorless Camera Body', 'adorama.com'],
    ['canon-r6-iii', 'Canon EOS R6 Mark III Body Only', 'Canon EOS R6 Mark II', 'adorama.com'],
    ['nikon-z6-iii', 'Nikon Z6III Mirrorless Camera', 'Nikon Z6 II Camera', 'adorama.com'],
    ['nord-electro-7-hp', 'Nord Electro 7HP 73-Key Stage Piano', 'Nord Electro 7 73 Stage Piano', 'sweetwater.com'],
  ]) {
    const card = cards.find(row => row.id === id)!;
    const queries: string[] = [];
    const adapter = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
      fetch: async (_url, init) => {
        queries.push(JSON.parse(String(init?.body)).query);
        return Response.json({ results: queries.length > 1 ? [] : [title, other, title + ' battery', title + ' kit'].map((name, i) =>
          ({ title: name, url: 'https://example.org/products/item-' + i, snippet: 'Price: $1999.99' })) });
      },
    });
    const result = await adapter(card, { prompt: '' });
    assert.equal(result.options.length, 1, id);
    assert.equal(result.options[0].relation, 'matching_title', id);
    assert.equal(result.options[0].title, title);
    assert.ok(queries[0].includes('site:' + site));
    assert.doesNotMatch(queries[0], /focusrite/);
    const demo = await fixtureComparison(card, { prompt: '' });
    assert.ok(demo.options[0].priceCents > 100000);
  }
});

test('camera cages, mismatched URLs and accessory or conflicting model snippets cannot set the body price', async () => {
  const card = cards.find(row => row.id === 'sony-a7-v')!;
  const make = (title: string, path: string, snippet = 'Price $89.00') =>
    ({ title, url: 'https://example.org/products/' + path, snippet });
  const adapter = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
    fetch: async () => Response.json({ results: [
      make('Sony a7 V Camera Cage', 'cage'), make('Sony A7V', 'canon-eos-r6-mark-iii'),
      make('Sony a7 V', 'sony-a7-iv'), make('Sony a7 V', 'body', 'Nikon Z6 III · Price $1999'),
      make('Sony a7 V', 'sony', 'Extra battery · Price $69.95'),
      make('Sony ILCE-7M5/B', 'body-only', 'Price $2698'),
      make('Canon EOS R6 Mark III', 'canon', 'Price $2599'),
    ] }),
  });
  const result = await adapter(card, { prompt: '' });
  assert.deepEqual(result.options.map(o => [o.priceCents, o.relation]).sort(),
    [[259900, 'alternative'], [269800, 'matching_title']]);
  assert.ok(result.evidence.every(row => !row.url?.includes('canon-eos') && !row.url?.includes('cage')));
});

test('another camera model is never shown as the retailer product page, even when it is found first', async () => {
  const card = cards.find(row => row.id === 'sony-a7-v')!;
  const nikon = { title: 'Nikon Z6III Mirrorless Camera', url: 'https://example.org/nikon-z6iii-mirrorless-camera/p/nkz6m3',
    snippet: 'Nikon Z6III Full-Frame Mirrorless Camera Body. In Stock.' };
  const sony = { title: 'Sony Alpha a7 V Mirrorless Camera', url: 'https://example.org/sony-alpha-a7-v-mirrorless-camera/p/isoa7m5',
    snippet: 'Sony Alpha a7 V Full-Frame Mirrorless Camera Body. In Stock.' };
  for (const [rows, expected] of [[[nikon, sony], sony.url], [[nikon], undefined]] as const) {
    for (const prompt of ['Sony a7 V body only, new only.', 'Sony a7 V body only.']) {
      const adapter = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
        fetch: async () => Response.json({ results: rows }) });
      const result = await adapter(card, { prompt });
      const pages = result.evidence.filter(row => row.field === 'product_page');
      assert.deepEqual(pages.map(row => row.url), expected ? [expected] : [], `${rows.length} ${prompt}`);
      assert.doesNotMatch(JSON.stringify(result), /Nikon/, `${rows.length} ${prompt}`);
    }
  }
});

test('a partial catalog never sends shoppers to missing cameras', () => {
  const sony = cards.find(card => card.id === 'sony-a7-v')!;
  const page = renderReader(sony, 'live', { catalog: [sony] });
  assert.doesNotMatch(page, /canon-r6-iii|nikon-z6-iii/);
});

test('an international, import or grey-market listing is never presented as the item', async () => {
  const canon = cards.find(row => row.id === 'canon-r6-iii')!;
  const scarlett = cards.find(row => row.id === 'scarlett-2i2')!;
  for (const [card, title, path] of [
    [canon, 'Canon EOS R6 Mark III Body (Canada Import)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body (Korea Import)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body (Australian Import)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - Japan Import', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - Import (No US Warranty)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - Imported from Japan', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - Imported from Germany', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - International Unit', 'item'],
    [canon, 'Canon EOS R6 Mark III Body', 'canon-r6-mark-iii-imported-from-korea'],
    [canon, 'Canon EOS R6 Mark III Body', 'canon-r6-mark-iii-japan-import'],
    [canon, 'Canon EOS R6 Mark III Body (International Model) 7084C002', 'canon-eos-r6-mark-iii'],
    [canon, 'Canon EOS R6 Mark III Body - International Version', 'item'],
    [canon, 'Canon EOS R6 Mark III Body', 'canon-r6-mark-iii-international-model'],
    [canon, 'Canon EOS R6 Mark III Mirrorless Camera (Import)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body Gray Market', 'item'],
    [canon, 'Canon EOS R6 Mark III Body (Intl Version)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body - Intl Model', 'item'],
    [canon, 'Canon EOS R6 Mark III Body (Asia)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body [Japan]', 'item'],
    [canon, 'Canon EOS R6 Mark III Body (International)', 'item'],
    [canon, 'Canon EOS R6 Mark III Body', 'canon-eos-r6-mark-iii-intl-version'],
    [scarlett, 'Focusrite Scarlett 2i2 4th Gen (International Version)', 'scarlett-2i2'],
    [scarlett, 'Focusrite Scarlett 2i2 4th Gen Grey Market Import', 'scarlett-2i2'],
  ] as const) {
    const label = `${card.id} ${title} ${path}`;
    const perplexity = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
      fetch: async () => Response.json({ results: [{ title, url: 'https://example.org/products/' + path, snippet: 'Price: $2299.00' }] }),
    });
    const pages = await perplexity(card, { prompt: '' });
    assert.deepEqual(pages.options, [], label);
    assert.ok(!pages.evidence.some(row => row.url?.includes('example.org')), label);
    const serper = createLiveComparison('stub', { provider: 'serper', retailers: new Map([['example', 'example.org']]),
      fetch: async url => Response.json(String(url).endsWith('/shopping')
        ? { shopping: [{ title, price: '$2299.00', source: 'example', link: 'https://example.org/products/' + path }] } : { organic: [] }),
    });
    assert.deepEqual((await serper(card, { prompt: '' })).options, [], label);
  }
});

test('a snippet that calls the unit international or grey market withholds its price, but an import fee note does not', async () => {
  const canon = cards.find(row => row.id === 'canon-r6-iii')!;
  const title = 'Canon EOS R6 Mark III Body';
  const url = 'https://example.org/products/canon-eos-r6-mark-iii';
  const lookup = (snippet: string) => createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
    fetch: async () => Response.json({ results: [{ title, url, snippet }] }) })(canon, { prompt: '' });
  for (const snippet of ['Price: $2299.00. International model; no US warranty.', 'Price: $2299.00. Intl version.',
    'Price: $2299.00. Grey-market unit.', 'Price: $2299.00. Gray market.', 'Price: $2299.00. No U.S. warranty.',
    'Price: $2299.00. Non-US version.', 'Price: $2299.00. Japan Import.', 'Price: $2299.00. No USA warranty.']) {
    const result = await lookup(snippet);
    assert.deepEqual(result.options, [], snippet);
    assert.doesNotMatch(JSON.stringify(result), /\$|2299/, snippet);
  }
  for (const snippet of ['Price: $2299.00. No import fees.', 'Price: $2299.00. Imported.', 'Price: $2299.00. USA model.']) {
    assert.deepEqual((await lookup(snippet)).options.map(row => row.priceCents), [229900], snippet);
  }
  assert.deepEqual((await lookup('Price: $2299.00')).options.map(row => row.title), [title]);
  const usa = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
    fetch: async () => Response.json({ results: [{ title: `${title} (USA)`, url, snippet: 'Price: $2299.00' }] }) });
  assert.deepEqual((await usa(canon, { prompt: '' })).options.map(row => row.priceCents), [229900]);
});

test('a rental, a lens kit, a memory card and an unavailable listing cannot set a camera body price', async () => {
  const card = cards.find(row => row.id === 'sony-a7-v')!;
  const body = 'Sony a7 V';
  for (const [title, path, snippet] of [
    [body + ' Rental', 'rental', 'Price $85'],
    [body + ' 28-70mm', 'item', 'Price $2999'],
    [body, 'sony-a7-v-28-70-mm', 'Price $2999'],
    [body, 'item', 'Memory card · Price $59.95'],
    [body, 'item', 'Price $2999 · Out-of-stock'],
    [body + ' Sold-Out', 'item', 'Price $2999'],
  ]) {
    const adapter = createLiveComparison('stub', { retailers: new Map([['example', 'example.org']]),
      fetch: async () => Response.json({ results: [{ title, url: 'https://example.org/products/' + path, snippet }] }),
    });
    const result = await adapter(card, { prompt: '' });
    assert.equal(result.options.length, 0, title + ' ' + path + ' ' + snippet);
  }
});
