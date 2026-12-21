import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { createLiveComparison, preferences } from '../src/comparison.ts';
import { comparisonTargets, markets, regionalPrice } from '../src/comparison-search.ts';

const sony = cards.find(c => c.id === 'sony-a7-v')!;
const nord = cards.find(c => c.id === 'nord-electro-7-hp')!;
const cameras = 'Compare new Sony a7 V (ILCE-7M5) body only vs Canon EOS R6 Mark III and Nikon Z6 III body only. Compare prices, availability, returns and warranty in the US.';
const piano = 'Compare US and European sellers of the Nord Electro 7 HP 73 with Kawai hammer action only. Exclude the standard 73-key waterfall version. Check US shipping and whether Guitar Center will match a European price.';

type Row = { title: string; source: string; link: string; price: string };
function search(provider: 'perplexity' | 'serper', rows: (country: string, index: number) => Row[]) {
  const calls: { country: string; terms: string }[] = [];
  const compare = createLiveComparison('offline', { provider, retailers: new Map([['shop', 'shop.example']]),
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const country = body.country ?? body.gl.toUpperCase();
      calls.push({ country, terms: body.query ?? body.q });
      const shopping = rows(country, calls.length - 1);
      const results = shopping.map(({ title, link, price }) => ({ title, url: link, snippet: 'Price: ' + price }));
      return Response.json(provider === 'perplexity' ? { results } : { shopping, organic: [] });
    } });
  return { compare, calls };
}

const models = ['Sony a7 V', 'Canon EOS R6 Mark III', 'Nikon Z6 III'];
function body(index: number, label: string): Row {
  return { title: models[index] + ' Body ' + label, source: 'Shop', link: 'https://shop.example/products/body-' + index, price: '$2,000' };
}
function keyboard(country: string): Row {
  const title = 'Nord Electro 7 HP 73';
  if (country === 'US') return { title, source: 'Shop', link: 'https://shop.example/products/hp', price: '$3,999' };
  const market = markets[country as 'DE' | 'GB'];
  return { title, source: country === 'DE' ? 'Thomann' : 'Andertons', link: 'https://www.' + market.domain + market.path,
    price: country === 'DE' ? '2.979,50 €' : '£2,518.00' };
}

for (const provider of ['serper', 'perplexity'] as const) {
  test(provider + ' gives each named camera its own request and keeps new conditions and display limits', async () => {
    const { compare, calls } = search(provider, (_, i) => [
      body((i + 1) % 3, '(New)'), body(i, 'Used'), body(i, 'Lens Kit (New)'), body(i, '(New)'),
      { ...body(i, '(New)'), price: '$2,001', link: 'https://shop.example/p/another-' + i },
    ]);
    const result = await compare(sony, { prompt: cameras, zip: '01234' });
    assert.equal(calls.length, 3);
    calls.forEach(({ country, terms }, i) => {
      assert.equal(country, 'US');
      assert.ok(terms.startsWith(models[i] + ' body only new'));
      assert.doesNotMatch(terms, /Compare|availability|01234|warranty/);
    });
    assert.deepEqual(result.options.filter(row => row.relation === 'alternative').map(row => row.title),
      ['Canon EOS R6 Mark III Body (New)', 'Nikon Z6 III Body (New)']);
    assert.ok(result.options.some(row => row.relation === 'matching_title' && row.title.startsWith('Sony')));
    assert.ok(result.options.every(row => row.condition === 'new'));
    assert.match(result.notice, /policies separately/);
  });

  test(provider + ' scopes Nord comparisons to reviewed regional pages and native currencies', async () => {
    const { compare, calls } = search(provider, country => [keyboard(country)]);
    const result = await compare(nord, { prompt: piano, zip: '01234' });
    assert.deepEqual(calls.map(c => c.country), ['US', 'DE', 'GB']);
    for (const { terms } of calls) {
      assert.match(terms, /Nord Electro 7 HP 73 hammer action/);
      assert.doesNotMatch(terms, /01234|waterfall|match a European|shipping/);
    }
    assert.match(calls[1].terms, /site:thomann\.de/);
    assert.match(calls[2].terms, /site:andertons\.co\.uk/);
    assert.deepEqual(result.options.map(row => [row.country, row.currency, row.priceCents]),
      [['US', 'USD', 399900], ['DE', 'EUR', 297950], ['GB', 'GBP', 251800]]);
    assert.match(result.notice, /price-match eligibility/);

    const wrongVariants = search(provider, country => {
      const item = keyboard(country);
      return [{ ...item, title: 'Nord Electro 7 73 Waterfall' }, { ...item, title: 'Nord Electro 7 HP 61' },
        { ...item, link: 'https://untrusted.example/products/hp' }];
    });
    assert.deepEqual((await wrongVariants.compare(nord, { prompt: piano })).options, []);
  });

  test(provider + ' excludes cross-market amounts, wrong storefronts and foreign prices under USD budgets', async () => {
    for (const reason of ['currency', 'storefront', 'budget']) {
      const { compare } = search(provider, country => {
        const item = keyboard(country);
        if (reason === 'currency') item.price = '$1999';
        if (reason === 'storefront') item.link = new URL('/products/other', item.link).href;
        return [item];
      });
      const result = await compare(nord, { prompt: 'European sellers ' + (reason === 'budget' ? 'under $5000' : '') });
      assert.deepEqual(result.options, []);
      if (reason === 'storefront') assert.deepEqual(result.evidence, []);
      if (reason === 'currency' && provider === 'perplexity') assert.deepEqual(result.evidence.map(row => row.currency), ['EUR', 'GBP']);
    }
  });
}

test('a conflicting model title with the same regional URL withholds price and leaves the official link', async () => {
  for (const reverse of [false, true]) {
    const { compare } = search('perplexity', country => {
      const item = keyboard(country);
      const rows = [item, { ...item, title: 'Nord Electro 7 HP 61' }];
      return reverse ? rows.toReversed() : rows;
    });
    const result = await compare(nord, { prompt: 'German sellers only' });
    assert.deepEqual(result.options, []);
    assert.deepEqual(result.evidence.map(row => row.url), [keyboard('DE').link]);
    assert.match(result.evidence[0].text, /conflict/i);
  }
});

test('a failed search preserves other requested pages as clearly marked, unpriced leads', async () => {
  const { compare } = search('perplexity', (_, i) => {
    if (i === 1) throw new Error('unavailable');
    return [body(i, '')];
  });
  const result = await compare(sony, { prompt: cameras });
  assert.deepEqual(result.options, []);
  assert.match(result.notice, /Some live sources/);
  const pages = result.evidence.filter(row => row.field === 'product_page');
  assert.deepEqual(pages.map(row => row.relation), ['matching_title', 'alternative']);
  assert.match(pages[1].text, /Alternative.*Nikon.*Confirm it is new/);
});

test('catalog aliases, local requests and exclusions keep the search narrow', () => {
  assert.deepEqual(comparisonTargets(sony, 'A7V vs R6 III and Z6III, Z6 III').map(t => t.card.id),
    ['sony-a7-v', 'canon-r6-iii', 'nikon-z6-iii']);
  assert.equal(comparisonTargets(sony, 'Compare Sony. Exclude Nikon Z6 III.').length, 1);
  assert.deepEqual(comparisonTargets(sony, 'Sony a7 V and Nikon Z6 III only. I own a Canon R6 III.').map(t => t.card.id),
    ['sony-a7-v', 'nikon-z6-iii']);
  assert.deepEqual(comparisonTargets(nord, 'UK only').map(t => t.country), ['GB']);
  assert.deepEqual(comparisonTargets(nord, 'German sellers').map(t => t.country), ['DE']);
  assert.deepEqual(comparisonTargets(nord, 'Europe except the UK').map(t => t.country), ['DE']);
  assert.deepEqual(comparisonTargets(nord, 'No European offers').map(t => t.country), ['US']);
  for (const prompt of ['New York Sony a7 V', 'Prefer new Sony a7 V', 'Like new Sony a7 V']) {
    assert.ok(preferences({ prompt }).accepts(null, 'unspecified'));
  }
  for (const value of ['€', '€1,23€', '€2,500.00', '2.000,00 € monthly', 'from £2,000', '£2,500 / mo']) {
    assert.equal(regionalPrice(value, 'DE'), null);
    assert.equal(regionalPrice(value, 'GB'), null);
  }
});

test('Nord market requests accept dotted abbreviations and coordinated exclusions', () => {
  for (const [prompt, expected] of [
    ['Compare UK, DE, US', ['US', 'DE', 'GB']],
    ['UK and US sellers that ship anywhere in the US.', ['US', 'GB']],
    ['Find UK and US retailers shipping to Canada, Germany or Australia.', ['US', 'GB']],
    ['Find UK shops that ship to Canada and US retailers that ship to Germany.', ['US', 'GB']],
    ['Compare retailers in the UK and the US.', ['US', 'GB']],
    ['Check UK shops. Also check stores based in the US.', ['US', 'GB']],
    ['Canadian and US stores', ['US']],
    ['US only, excluding Europe', ['US']], ['Europe excluding the UK', ['DE']],
    ['Europe excl. UK', ['DE']], ['US and Europe excl UK', ['US', 'DE']],
    ['EU sellers only, shipped to the US', ['DE']], ['UK offers delivered to Germany', ['GB']],
    ['Show us UK only', ['GB']], ['Find us German sellers', ['DE']],
    ['Show US and UK offers', ['US', 'GB']], ['Compare us vs uk', ['US', 'GB']],
    ['EU sellers only, with shipping to the US', ['DE']], ['EU only, no US sellers or UK sellers', ['DE']],
    ['Exclude UK, US only', ['US']], ['Choose UK sellers delivering to Germany', ['GB']],
    ['U.S. vs Europe', ['US', 'DE', 'GB']], ['US vs U.K.', ['US', 'GB']],
    ['E.U. and U.S.A.', ['US', 'DE']], ['EU only, no US or UK', ['DE']],
    ['Europe except the U.S. and the U.K.', ['DE']], ['UK, exclude Germany, US', ['GB']],
    ['No U.S. offers, compare Germany and Britain', ['DE', 'GB']],
    ['No UK. US and Germany only', ['US', 'DE']],
  ] as const) {
    assert.deepEqual(comparisonTargets(nord, prompt).map(target => target.country), expected, prompt);
  }
});

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' follows inclusive and alternative-only camera requests across both lookups', async () => {
    const { withRetailerObservations } = await import('../src/research-retailers.ts');
    for (const [prompt, wanted] of [
      ['Compare not only Sony a7 V but also Nikon Z6 III.', [sony.id, 'nikon-z6-iii']],
      ['Please compare only Canon R6 Mark III and Nikon Z6 III.', ['canon-r6-iii', 'nikon-z6-iii']],
      ['Only compare prices for Canon R6 Mark III and Nikon Z6 III.', ['canon-r6-iii', 'nikon-z6-iii']],
      ['Only check price and availability for the Nikon Z6 III.', ['nikon-z6-iii']],
      ['Compare only the Canon R6 Mark III body and the Nikon Z6 III body.', ['canon-r6-iii', 'nikon-z6-iii']],
      ['Compare not just Sony a7 V but also Nikon Z6 III.', [sony.id, 'nikon-z6-iii']],
      ['Look for Nikon Z6 III only.', ['nikon-z6-iii']],
    ] as const) {
      const { compare, calls } = search(provider, () => [body(0, 'New'), body(1, 'New'), body(2, 'New')]);
      const ids: string[] = [];
      const lookup = withRetailerObservations(compare, async id => { ids.push(id); return []; });
      const result = await lookup(sony, { prompt });
      assert.deepEqual(ids, wanted, prompt);
      const names = wanted.map(id => cards.find(c => c.id === id)!.productName);
      assert.deepEqual(calls.filter(c => c.terms.includes('body only')).map(c => c.terms.split(' body only')[0]), names, prompt);
      assert.deepEqual(result.options.map(o => o.title), names.map(name => name + ' Body New'), prompt);
    }
  });

  test(provider + ' respects shopping exclusions before sending product, policy and seller requests', async () => {
    const { withRetailerObservations } = await import('../src/research-retailers.ts');
    for (const [prompt, wanted] of [
      ['UK pickup only', ['GB']],
      ['Only UK pickup', ['GB']],
      ['I live in the US, UK pickup only.', ['GB']],
      ['I live in the US, UK and German retailers only.', ['DE', 'GB']],
      ['Only stores in Germany shipping to the US.', ['DE']],
      ['UK shops shipping to a US address.', ['GB']],
      ['Only sellers shipping from the UK to my US address.', ['GB']],
      ['Check UK shops that ship to customers in the US.', ['GB']],
      ['Find UK retailers that ship anywhere in the US.', ['GB']],
      ['Find UK retailers that ship anywhere in the US and Canada.', ['GB']],
      ['Find Canadian retailers shipping to the UK, US or Australia.', []],
      ['Find UK shops that ship to the US and Germany.', ['GB']],
      ['German shops delivering to Canada, the UK, and the US.', ['DE']],
      ['Find Canadian retailers shipping to the UK, the US and Germany only.', []],
      ['UK stores that ship to the US and Canada. Also check German retailers.', ['DE', 'GB']],
      ['Find UK shops that deliver throughout the US only.', ['GB']],
      ['Find UK sellers that send orders to customers in the US.', ['GB']],
      ['Find UK shops that ship to the eastern US.', ['GB']],
      ['Find Canadian sellers who ship to the western US.', []],
      ['Find Canadian stores that deliver anywhere in the US.', []],
      ['Find German sellers that deliver throughout the US.', ['DE']],
      ['Check retailers in the UK able to ship across the US.', ['GB']],
      ['Check UK sellers with delivery to the lower 48 US states.', ['GB']],
      ["UK sellers, please. I'm a US customer.", ['GB']],
      ['I am a US buyer. Check UK shops.', ['GB']],
      ['My package will go somewhere in the US. Check UK shops.', ['GB']],
      ['Find British shops. Ship to a US address.', ['GB']],
      ['Show only listings from the UK. Shipping address is New York, US.', ['GB']],
      ['Only list sellers in the UK who deliver to Portland, OR, USA.', ['GB']],
      ['Only look at Canadian sellers who ship to Milwaukee, WI, USA.', []],
      ['Check German shops. Shipping address is New York, NY, U.S.A.', ['DE']],
      ['I am in New York, NY, USA. Find UK shops.', ['GB']],
      ['Find UK shops that ship to my home in Portland, Oregon, US.', ['GB']],
      ['Compare UK sellers for delivery to New York, NY (US).', ['GB']],
      ['Check Canadian stores that deliver to Seattle (USA).', []],
      ['Find UK shops that ship internationally (I am US-based).', ['GB']],
      ['UK shops shipping to Dover, DE, USA.', ['GB']],
      ['Check UK sellers shipping to St. Louis, MO, USA.', ['GB']],
      ['Delivery to Portland, OR, USA, UK only.', ['GB']],
      ['Shipping to Portland, OR, USA. Compare UK and German stores.', ['DE', 'GB']],
      ['US sellers? Only sellers shipping from the UK to my US address.', ['GB']],
      ['Only shops shipping from Canada to our US office.', []],
      ['Canadian sellers delivering to a customer in the U.S.', []],
      ['US sellers? Only sellers that offer pickup in England.', []],
      ['US sellers? Only listings from Canada.', []],
      ['US sellers? Only sellers based in the UK with US shipping.', ['GB']],
      ['Only US stores in New England.', ['US']],
      ['UK shops. My US address is for delivery.', ['GB']],
      ['Canadian sellers shipping to mainland USA.', []],
      ['Only sellers that ship to the US located in the UK.', ['GB']],
      ['Only shops in Scotland.', []],
      ['Only sellers shipping from the US to a UK address.', ['US']],
      ['Check German sellers with US delivery to California.', ['DE']],
      ['Search only UK pickup locations.', ['GB']],
      ['US sellers or UK sellers? UK pickup only.', ['GB']],
      ['Check German sellers. I live in California, USA.', ['DE']],
      ['I am a US resident. Compare German retailers.', ['DE']],
      ['Compare UK shops. My home is in the US.', ['GB']],
      ['Please check German sellers (I’m shopping from the US).', ['DE']],
      ['Only stores shipping from Germany to the US.', ['DE']],
      ['I want to check stores shipping from Germany to the US.', ['DE']],
      ['US sellers only, ship to Canada.', ['US']],
      ['No United States shipping or American retailers; use the UK.', ['GB']],
      ['Only Canadian sellers', []],
      ['Canadian online stores only', []],
      ['UK-based online stores only', ['GB']],
      ['UK musical instrument shops only', ['GB']],
      ['German online keyboard retailers only', ['DE']],
      ['Only UK-based merchants', ['GB']],
      ['Canadian audio stores only', []],
      ['Canadian online marketplaces only', []],
      ['UK online-only shops', ['GB']],
      ['Overseas online retailers only', []],
      ['UK online stores only', ['GB']],
      ['Only UK authorized retailers', ['GB']],
      ['Check UK music stores only', ['GB']],
      ['From a German online retailer', ['DE']],
      ['Only sellers in Switzerland shipping to the US.', []],
      ['Norwegian sellers only', []],
      ['Search only Brazilian pickup locations.', []],
      ['Indian retailers only', []],
      ['Stores in Singapore only, ship to the US', []],
      ['New Zealand only', []],
      ['American Samoa only', []],
      ['Only shops in Bangladesh', []],
      ['Stores shipping from Denmark to the US', []],
      ['Only non-US sellers', []],
      ['Only overseas sellers', []],
      ['Only international sellers', []],
      ['Only Asian sellers', []],
      ['Germany shipping to the US', ['DE']],
      ['Stores outside the US only', []],
      ['Search Europe. UK-based sellers only.', ['GB']],
      ['Check the US. UK-based instrument stores only.', ['GB']],
      ['German stores with shipping to Canada or the US.', ['DE']],
      ['US sellers? Only stores shipping from Germany to the US.', ['DE']],
      ['Check Canadian sellers for delivery to New York, USA.', []],
      ['Check German sellers. I live in Georgia, USA.', ['DE']],
      ['US stores only, delivery to Switzerland', ['US']],
      ['Only US stores in New Jersey', ['US']],
      ['Only shops in Canada, please', []],
      ['France only.', []],
      ['I live in the US. Check Canadian sellers.', []],
      ['US stores only. No sellers from Europe', ['US']],
      ['Do not check Germany or the UK', ['US']],
      ['US-only storefronts', ['US']],
      ['Please avoid any retailers based in Germany or the UK.', ['US']],
      ['Only use US retailers', ['US']],
      ['Compare German shops; shipping address: United States.', ['DE']],
      ['Compare Germany. UK sellers are off-limits.', ['DE']],
      ['Compare Germany. UK retailers are out-of-scope.', ['DE']],
      ['Compare Germany. Shipping destination = US.', ['DE']],
      ['Look for German sellers. I’m from the US.', ['DE']],
      ['I don’t know whether Germany or the UK has better prices. Please compare them.', ['DE', 'GB']],
      ['I do not know if Germany or the UK has better prices.', ['DE', 'GB']],
      ['Look for German sellers. I am based in the US.', ['DE']],
      ['Compare German shops; my delivery address is in the US.', ['DE']],
      ['I’m not sure whether Germany or the UK has better prices. Please compare them.', ['DE', 'GB']],
      ['UK sellers must not be included. Compare Germany.', ['DE']],
      ['Check not only Germany but also the UK.', ['DE', 'GB']],
      ['I only want US sellers.', ['US']],
      ['No shops located in Germany or the UK.', ['US']],
      ['Ignore the UK and Germany.', ['US']],
      ['Look for German sellers with shipping available to the US.', ['DE']],
      ['Check Germany and the UK, but the UK stores should be excluded.', ['DE']],
      ['Only buy in the United States.', ['US']],
      ['Only domestic sellers', ['US']],
      ['German stores exclusively. Check US delivery.', ['DE']],
      ['Germany only. US only.', []],
      ['German sellers only, shipment to the US is required.', ['DE']],
      ['Germany only. Must offer US shipping.', ['DE']],
      ['Check Germany and the UK. Germany only, please.', ['DE']],
      ['Check only US sellers. Please skip any listings from Germany and the UK.', ['US']],
      ['Germany only. US shipping required', ['DE']],
      ['US only. Do not show Germany or UK', ['US']],
      ['Germany only (US shipping required)', ['DE']],
      ['Germany only, US delivery', ['DE']],
      ['No US or EU or UK stores', []],
    ] as const) {
      const { compare, calls } = search(provider, () => []);
      const read: string[] = [];
      const exports: boolean[] = [];
      const lookup = withRetailerObservations(compare, async (_id, scope) => {
        exports.push(scope.includeExports);
        read.push(...scope.countries);
        return [];
      });
      await lookup(nord, { prompt, zip: '01234' });
      assert.deepEqual(read, wanted, prompt);
      assert.ok(!exports.includes(true), prompt);
      assert.deepEqual([...new Set(calls.map(q => q.country))], wanted, prompt);
      if (!wanted.some(m => m === 'US')) assert.ok(calls.every(q => !q.terms.includes('01234')), prompt);
    }
    const { compare, calls } = search(provider, () => [body(0, 'New'), body(1, 'New'), body(2, 'New')]);
    const ids: string[] = [];
    const lookup = withRetailerObservations(compare, async id => { ids.push(id); return []; });
    const cameraPrompts = [
      'Compare Sony a7 V only. No need to check Nikon Z6 III or Canon EOS R6 Mark III.',
      'Ignore the Nikon Z6 III and Canon EOS R6 Mark III; check Sony a7 V.',
      'Sony a7 V only; I already own the Nikon Z6 III and Canon EOS R6 Mark III.',
      'I only want Sony a7 V. I had a Nikon Z6 III before.',
      'Sony a7 V only, exclude Canon R6 Mark III and Nikon Z6 III',
      "Sony a7 V, don't include Canon R6 Mark III or Nikon Z6 III",
    ];
    for (const prompt of cameraPrompts) {
      const result = await lookup(sony, { prompt });
      assert.deepEqual(result.options.map(o => o.title), [body(0, 'New').title], prompt);
    }
    assert.deepEqual(ids, cameraPrompts.map(() => sony.id));
    const count = calls.length;
    for (const prompt of ['Germany only. Do not check any US sellers.', 'UK pickup only', 'Only Canadian sellers',
      'UK shops shipping to a US address.', 'Only sellers shipping from Canada to my US address.']) {
      await lookup(sony, { prompt, zip: '01234' });
    }
    assert.equal(calls.length, count);
    assert.equal(ids.length, cameraPrompts.length);
    assert.ok(calls.every(q => !/nikon|canon/i.test(q.terms)));
  });
}

test('a requested market limits actual outbound seller hosts and keeps postal data out of foreign requests', async () => {
  const { withRetailerObservations } = await import('../src/research-retailers.ts');
  const { retailerSnapshots } = await import('../src/retailer-snapshots.ts');
  for (const [prompt, wanted] of [
    ['Search only UK pickup locations.', ['www.andertons.co.uk']],
    ['UK shops shipping to a US address.', ['www.andertons.co.uk']],
    ['Only sellers shipping from the UK to my US address.', ['www.andertons.co.uk']],
    ['Only sellers shipping from Canada to my US address.', []],
    ['Only Canadian sellers', []],
    ['Canadian online stores only', []],
    ['UK online stores only', ['www.andertons.co.uk']],
    ['UK-based online stores only', ['www.andertons.co.uk']],
    ['German online keyboard retailers only', ['www.thomann.de']],
    ['Overseas online retailers only', []],
    ['Canadian online marketplaces only', []],
    ['UK online-only shops', ['www.andertons.co.uk']],
    ['Only UK authorized retailers', ['www.andertons.co.uk']],
    ['Check UK music stores only', ['www.andertons.co.uk']],
    ['From a German online retailer', ['www.thomann.de']],
    ['Find Canadian retailers shipping to the UK, US or Australia.', []],
    ['Find UK shops that ship to the US and Germany.', ['www.andertons.co.uk']],
    ['Only shops in Bangladesh', []],
    ['Germany only (US shipping required)', ['www.thomann.de']],
    ['US only, no imports', ['www.guitarcenter.com']],
    ['Do not check Germany or the UK', ['www.guitarcenter.com']],
    ['US and Germany, excluding UK', ['www.guitarcenter.com', 'www.thomann.de', 'www.thomannmusic.com']],
    ['No US or EU or UK stores', []],
  ] as const) {
    const { compare, calls } = search('perplexity', () => []);
    const hosts: string[] = [];
    const lookup = withRetailerObservations(compare, (id, scope) => retailerSnapshots(id, async url => {
      hosts.push(new URL(String(url)).hostname);
      return new Response(null, { status: 503 });
    }, undefined, scope));
    await lookup(nord, { prompt, zip: '01234' });
    assert.deepEqual(hosts.sort(), [...wanted].sort(), prompt);
    assert.ok(calls.every(q => q.country === 'US' || !q.terms.includes('01234')), prompt);
  }
});

// Review of #21: a country word, nationality adjective or unit in an ordinary
// prompt cancelled the search or moved a US shopper to another storefront.
const scarlett = cards.find(c => c.id === 'scarlett-2i2')!;
const incidental = [
  [sony, 'Sony a7 V with a 128 GB card, best price'],
  [scarlett, 'Interface for recording Spanish guitar and vocals'],
  [sony, 'I live in New Mexico and want a Sony a7 V'],
  [nord, 'Does it have 1 GB of sample memory? Best price'],
  [sony, 'Planning a trip to Japan, want a Sony a7 V'],
  [scarlett, 'Compare Spanish guitar prices at US retailers'],
  [nord, 'I am UK-based and want US music stores only'],
  [sony, 'I am a photographer in Georgia, best price on a Sony a7 V'],
  [scarlett, 'Recording wild turkey calls in the field'],
  [scarlett, 'For my son Jordan, best price'],
  [scarlett, 'Interface for recording French horn'],
  [scarlett, 'Interface for recording Irish folk'],
  [scarlett, 'Good for recording a china cymbal?'],
  [scarlett, 'Does it have a de-esser?'],
  [nord, 'Will it work with my laptop with 8 GB of RAM?'],
  [scarlett, 'Compare Spanish guitar interfaces'],
  [scarlett, 'I only want Spanish guitar strings'],
  [scarlett, 'I don’t want an American-style mic'],
] as const;

test('ordinary prompt words, units and adjectives keep the US storefront', () => {
  for (const [card, prompt] of incidental) {
    assert.deepEqual(comparisonTargets(card, prompt).map(t => [t.card.id, t.country]), [[card.id, 'US']], prompt);
  }
});

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' prices ordinary prompts that mention a country, adjective or unit in the US market', async () => {
    for (const [card, prompt] of incidental) {
      const { compare, calls } = search(provider, () => [
        { title: card.productName, source: 'Shop', link: 'https://shop.example/products/item', price: '$1,999.00' }]);
      const result = await compare(card, { prompt });
      assert.ok(calls.length > 0, prompt);
      assert.deepEqual([...new Set(calls.map(c => c.country))], ['US'], prompt);
      assert.equal(result.options.length, 1, prompt);
      assert.equal(result.options[0].priceCents, 199900, prompt);
    }
  });
}

test('an explicit storefront phrase still selects or limits the market', () => {
  for (const [card, prompt, expected] of [
    [nord, 'UK store only', ['GB']],
    [nord, 'Only UK online retailers', ['GB']],
    [nord, 'Only UK-based merchants', ['GB']],
    [nord, 'Only Canadian audio stores', []],
    [nord, 'Overseas online retailers only', []],
    [nord, 'UK authorised music stores only', ['GB']],
    [nord, 'Only from UK merchants', ['GB']],
    [nord, 'Canadian online sellers only', []],
    [sony, 'Japanese online camera stores only', []],
    [nord, 'From a German retailer', ['DE']],
    [nord, 'Check amazon.de', ['DE']],
    [nord, 'In the UK only', ['GB']],
    [nord, 'Ship from Germany', ['DE']],
    [nord, 'Recording Spanish guitar. Spanish stores only.', []],
    [nord, '128 GB card. UK sellers only.', ['GB']],
    [sony, 'Ship from Japan', []],
    [sony, 'Sony a7 V from a Japanese retailer', []],
    [sony, 'Only stores in New Mexico', ['US']],
    [scarlett, 'French horn recording; French stores only', []],
    [nord, 'UK', ['GB']],
    [nord, 'Is it cheaper in the UK?', ['GB']],
    [nord, 'Where is it cheapest, UK or Germany?', ['DE', 'GB']],
    [nord, 'Cheapest in Europe?', ['DE', 'GB']],
    [nord, 'I want to buy it in Germany', ['DE']],
    [nord, 'Show me German deals', ['DE']],
  ] as const) {
    assert.deepEqual(comparisonTargets(card, prompt).map(t => t.country), expected, prompt);
  }
});

test('"the new <camera>" means newly released, while an explicit new-condition request still filters', () => {
  for (const prompt of ['Is the new Sony a7 V worth it?', 'I want the new Sony a7 V', 'Is this new Sony a7 V any good?',
    'New Sony a7 V release: best price?']) {
    const wanted = preferences({ prompt });
    assert.ok(wanted.accepts(199900, 'unspecified'), prompt);
    assert.ok(!wanted.unconfirmedNew('unspecified'), prompt);
  }
  for (const prompt of ['I want a new Sony a7 V', 'Compare new Sony a7 V body only', 'Sony a7 V, new only',
    'Only new Sony a7 V', 'Is the new Sony a7 V worth it? New only.']) {
    const wanted = preferences({ prompt });
    assert.ok(!wanted.accepts(199900, 'unspecified'), prompt);
    assert.ok(wanted.unconfirmedNew('unspecified'), prompt);
    assert.ok(wanted.accepts(199900, 'new'), prompt);
  }
});

for (const provider of ['perplexity', 'serper'] as const) {
  test(provider + ' keeps prices for "Is the new Sony a7 V worth it?"', async () => {
    const { compare } = search(provider, () => [
      { title: sony.productName, source: 'Shop', link: 'https://shop.example/products/item', price: '$1,999.00' }]);
    const result = await compare(sony, { prompt: 'Is the new Sony a7 V worth it?' });
    assert.deepEqual(result.options.map(o => [o.relation, o.priceCents]), [['matching_title', 199900]]);
  });
}

test('a storefront phrase may name the kind of seller between the market and the seller noun', () => {
  const nord = cards.find(card => card.id === 'nord-electro-7-hp')!;
  for (const prompt of ['UK online stores only', 'UK authorized retailers only', 'UK official online dealers only']) {
    assert.deepEqual(comparisonTargets(nord, prompt).map(t => t.country), ['GB'], prompt);
  }
  // An unsupported market stays manual rather than falling back to the US storefront.
  assert.deepEqual(comparisonTargets(nord, 'Compare Canadian online retailers'), []);
  // A country word that is not a seller request still keeps the US storefront.
  assert.deepEqual(comparisonTargets(nord, 'Interface for recording Spanish guitar and vocals').map(t => t.country), ['US']);
});
