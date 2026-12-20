import assert from 'node:assert/strict';
import test from 'node:test';
import { hasQualifiedPurchaseTerms } from '../src/price-context.ts';
import { cards } from '../src/cards.ts';
import { createLiveComparison } from '../src/comparison.ts';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

test('a rental is never a purchase, and demo stock is labelled in shopping results', async () => {
  for (const [country, currency] of [['GB', 'GBP'], ['US', 'USD']]) {
    const query = { text: 'ESP-900XL', country, currency };
    for (const label of ['Rental', 'for Rent', 'B-Stock', 'Demo unit', 'Ex-Display', 'Scratch and Dent']) {
      const title = 'ESP-900XL - ' + label;
      const link = 'https://shop.example/p/esp-900xl';
      const price = country === 'GB' ? '£50.00' : '$50.00';
      const fetch = async () => Response.json({ shopping: [{ title, link, price, source: 'Example' }],
        results: [{ title, url: link, content: 'Price: ' + price }] });
      const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
      if (label.includes('Rent')) {
        assert.deepEqual(leads, []);
        assert.deepEqual(await createWebOfferSource('example-only', { fetch }).find(query), []);
      } else assert.equal(leads[0]?.condition, 'open_box', label);
    }
  }
});

test('new-only product links reject demo paths and unpriced lookalikes with another model number', async () => {
  for (const [productName, title, slug] of [
    ['Scarlett 2i2', 'Scarlett 2i2', 'demo-scarlett-2i2'],
    ['Scarlett 2i2', 'Scarlett 2i2', 'scarlett-2i2-demo'],
    ['Scarlett 2i2', 'Scarlett 2i2', 'scarlett-2i2_demo'],
    ['Focusrite Scarlett 2i2 (4th Generation)', 'Universal Audio Volt 2 USB Audio Interface', 'volt-2'],
    ['Focusrite Scarlett 2i2 (4th Generation)', 'Scarlett 2i2', 'scarlett-2i2'],
    ['Widget Pro 500', 'Widget Pro 300', 'widget-pro-300'],
    ['Widget Pro 500', 'Widget Pro 500', 'widget-pro-500'],
  ]) {
    const fetch = async () => Response.json({ results: [{ title, url: 'https://shop.example/products/' + slug, snippet: 'Details' }] });
    const lookup = createLiveComparison('example-only', { provider: 'perplexity', fetch, retailers: new Map([['shop', 'shop.example']]) });
    const answer = await lookup({ ...cards[0], productName }, { prompt: 'New only' });
    assert.equal(answer.evidence.some(row => row.field === 'product_page'), slug === 'widget-pro-500' || slug === 'scarlett-2i2', slug);
  }
});

test('web prices respect demo and open-box labels without treating a video as demo stock', async () => {
  for (const label of ['- Demo', 'Openbox', 'Demo unit', 'B-Stock', 'Ex-Display', 'Scratch and Dent', 'Demo video available']) {
    const title = 'ESP-900XL ' + label;
    const url = 'https://shop.example/p/esp-900xl';
    const fetch = async () => Response.json({ results: [{ title, url, content: '$50.00', snippet: '$50.00' }],
      shopping: [{ title, link: url, source: 'Example', price: '$50.00' }] });
    for (const adapter of [createWebOfferSource, createPerplexityOfferSource, createShoppingOfferSource]) {
      const [lead] = await adapter('example-only', { fetch }).find({ text: 'ESP-900XL', country: 'US', currency: 'USD' });
      const video = label.includes('video');
      assert.equal(lead.condition, video ? 'unspecified' : 'open_box', label);
      assert.equal(lead.priceCents, video || adapter === createShoppingOfferSource ? 5000 : null, label);
    }
  }
});

test('domestic editions remain eligible while imports and rentals are never priced as US purchases', async () => {
  for (const [country, currency, price] of [['US', 'USD', '$50'], ['GB', 'GBP', '£50']]) {
    for (const label of ['UK Version', 'Rental']) {
      const title = 'ESP-900XL (' + label + ')';
      const url = 'https://shop.example/p/esp-900xl';
      const fetch = async () => Response.json({ results: [{ title, url, content: price, snippet: price }],
        shopping: [{ title, link: url, source: 'Example', price }] });
      for (const adapter of [createWebOfferSource, createPerplexityOfferSource, createShoppingOfferSource]) {
        const rows = await adapter('example-only', { fetch }).find({ text: 'ESP-900XL', country, currency });
        // A reserved host supplies no UK market signal for free-text pricing.
        const domesticPrice = adapter === createShoppingOfferSource ? 5000 : null;
        assert.deepEqual(rows.map(row => row.priceCents), country === 'GB' && label === 'UK Version' ? [domesticPrice] : []);
      }
    }
  }
  for (const detail of ['UK Version', 'Rental']) {
    const snippet = 'Price: $50. ' + detail;
    const fetch = async () => Response.json({ results: [{ title: 'ESP-900XL', url: 'https://shop.example/p', snippet, content: snippet }] });
    for (const adapter of [createWebOfferSource, createPerplexityOfferSource]) {
      const rows = await adapter('example-only', { fetch }).find({ text: 'ESP-900XL', country: 'US', currency: 'USD' });
      assert.deepEqual(rows.map(row => row.priceCents), [null]);
    }
  }
});

const sony = cards.find(card => card.id === 'sony-a7-v')!;
const shop = new Map([['shop', 'shop.example']]);
const productUrl = 'https://shop.example/products/sony-a7-v';

function searchRows(rows: { title: string; url: string; snippet: string; price?: string }[]) {
  return async () => Response.json({
    results: rows,
    shopping: rows.map(row => ({ ...row, source: 'Shop', link: row.url, price: row.price ?? '$2,499.00' })),
    organic: [],
  });
}

test('member and trade-in terms withhold a price across shopping and web searches', async () => {
  const cases = [
    [sony.productName, 'Price: $2,499.00. Membership required.', null],
    [sony.productName, 'Price: $2,499.00 | Members only', null],
    [sony.productName + ' - Members Only', 'Price: $2,499.00.', null],
    [sony.productName, 'Member price | $2,499.00', null],
    [sony.productName, 'Price: $2,499.00. With membership.', null],
    [sony.productName, 'Price: $2,499.00. (Members)', null],
    [sony.productName, 'Member’s price | $2,499.00', null],
    [sony.productName, "Member's price. Price: $2,499.00.", null],
    [sony.productName + ' - Member’s rate', 'Price: $2,499.00.', null],
    [sony.productName, 'Price: $2,499.00. Exclusive to members.', null],
    [sony.productName, 'Price: $2,499.00. Only members are eligible to purchase.', null],
    [sony.productName, 'Price: $2,499.00. You must be a member in order to purchase.', null],
    [sony.productName, 'Price: $2,499.00. You must hold a membership to purchase.', null],
    [sony.productName, "Price: $2,499.00. You must be a member to unlock this price.", null],
    [sony.productName, "Price: $2,499.00. This price is available only if you're a member.", null],
    [sony.productName, "Price: $2,499.00. This price requires you to trade in your camera.", null],
    [sony.productName, "Price: $2,499.00. Used for just one wedding.", null],
    [sony.productName, "Price: $2,499.00. Used for two photo shoots.", null],
    [sony.productName, "Price: $2,499.00. Only used for a couple of photos.", null],
    [sony.productName, "Price: $2,499.00. Can be used for two photo shoots.", 249900],
    [sony.productName, 'Price: $2,499.00. Full payment required.', 249900],
    [sony.productName, 'Price: $2,499.00. Full payment is required. Membership required.', null],
    [sony.productName, "Price: $2,499.00. No financing required.", 249900],
    [sony.productName, "Price: $2,499.00. Financing is not required.", 249900],
    [sony.productName, "Price: $2,499.00. No financing required. Membership required.", null],
    [sony.productName, "Price: $2,499.00. No down payment required.", null],
    [sony.productName, 'Price: $2,499.00. You must be a member before you can purchase.', null],
    [sony.productName, 'Price: $2,499.00. Price is contingent on a trade-in.', null],
    [sony.productName, 'Price: $2,499.00. Trade-in is a requirement.', null],
    [sony.productName, 'Price: $2,499.00. Trade-in must be completed before purchase.', null],
    [sony.productName, 'Price: $2,499.00. Used for only one shoot.', null],
    [sony.productName, 'Price: $2,499.00. Used for a single day.', null],
    [sony.productName, 'Price: $2,499.00. This camera was used on stage by its previous owner.', null],
    [sony.productName, 'Price: $2,499.00. Never used for three shoots.', 249900],
    [sony.productName, 'Price: $2,499.00. Only members are eligible for free shipping.', 249900],
    [sony.productName, 'Price: $2,499.00. Only members can buy at this price.', null],
    [sony.productName, 'Price: $2,499.00. You must be a member to place an order.', null],
    [sony.productName, 'Price: $2,499.00. Membership is necessary for purchase.', null],
    [sony.productName, 'Price: $2,499.00. Sign in as a member to buy.', null],
    [sony.productName, 'Price: $2,499.00. You must be a member of our club to buy.', null],
    [sony.productName, 'Price: $2,499.00. Must have an active membership to purchase.', null],
    [sony.productName, 'Price: $2,499.00. Requires a device trade-in.', null],
    [sony.productName, 'Price: $2,499.00. This price requires trading in your old camera.', null],
    [sony.productName, 'Price: $2,499.00. Must trade in your old camera.', null],
    [sony.productName, 'Price: $2,499.00. Only with a valid trade-in.', null],
    [sony.productName, 'Price: $2,499.00. Price applies only if you trade in your camera.', null],
    [sony.productName, 'Price: $2,499.00. Trade in your old phone to get this price.', null],
    [sony.productName, 'Price: $2,499.00. Used for 3 shoots.', null],
    [sony.productName, 'Price: $2,499.00. Used by a professional photographer for two years.', null],
    [sony.productName, 'Price: $2,499.00. Demo item.', null],
    [sony.productName, 'Price: $2,499.00. Previously owned.', null],
    [sony.productName, 'Price: $2,499.00. Compatible with trade show equipment.', 249900],
    [sony.productName, 'Price: $2,499.00. No trade-in required.', 249900],
    [sony.productName, 'Price: $2,499.00. Only members can get free shipping.', 249900],
    [sony.productName, 'Price: $2,499.00. Can be used for 3 shoots.', 249900],
    [sony.productName, 'Price: $2,499.00. Restricted to members.', null],
    [sony.productName, 'Price: $2,499.00. Must be a member to purchase at this price.', null],
    [sony.productName, 'Price: $2,499.00. Free shipping restricted to members.', 249900],
    [sony.productName, 'Price: $2,499.00. Not restricted to members.', 249900],
    [sony.productName, 'Price: $2,499.00. Membership only.', null],
    [sony.productName, 'Price: $2,499.00. Exclusive member deal.', null],
    [sony.productName, 'Price: $2,499.00. Members get this deal.', null],
    [sony.productName, 'Price: $2,499.00. Member special.', null],
    [sony.productName, 'Price: $2,499.00. Members get free shipping.', 249900],
    [sony.productName, 'Price: $2,499.00. Exclusive price with paid membership.', null],
    [sony.productName, 'Member pays $2,499.00.', null],
    [sony.productName, 'Price: $2,499.00 with a store membership.', null],
    [sony.productName, 'Price: $2,499.00. Earn rewards with membership.', 249900],
    [sony.productName, 'Price: $2,499.00. Membership optional.', 249900],
    [sony.productName, 'Price: $2,499.00. Membership discounts on other products only.', 249900],
    [sony.productName, 'Price: $2,499.00. Free membership only for educators.', 249900],
    [sony.productName, 'Trade-in credit: $2,499.00', null],
    [sony.productName, '$2,499.00 after trade-in', null],
    [sony.productName, 'Price: $2,499.00. Free shipping for members.', 249900],
    [sony.productName, 'Price: $2,499.00, members receive free standard delivery.', 249900],
    [sony.productName, 'Price: $2,499.00. Membership required for free delivery.', 249900],
    [sony.productName, 'Price: $2,499.00. Optional membership available.', 249900],
    [sony.productName, 'Price: $2,499.00. Trade-in available.', 249900],
    [sony.productName, 'Price: $2,499.00. Trade-in credit available.', 249900],
    [sony.productName, 'Price: $2,499.00 with free shipping for members.', 249900],
  ] as const;
  for (const [title, snippet, price] of cases) {
    const fetch = searchRows([{ title, url: productUrl, snippet }]);
    for (const [provider, offerSource] of [['perplexity', createPerplexityOfferSource], ['serper', createShoppingOfferSource]] as const) {
      const comparison = await createLiveComparison('example-only', { fetch, provider, retailers: shop })(sony, { prompt: '' });
      const leads = await offerSource('example-only', { fetch }).find({ text: sony.productName, country: 'US', currency: 'USD' });
      assert.equal(comparison.options[0]?.priceCents ?? null, price, `${provider} comparison: ${title} ${snippet}`);
      assert.deepEqual(leads.map(lead => lead.priceCents), [price], `${provider} leads: ${title} ${snippet}`);
    }
  }
});

test('shopping adapters validate rental and demo claims beyond the display title', async () => {
  for (const filler of ['', 'camera '.repeat(30)]) {
    for (const [label, inTitle, excluded] of [
      ['Rental only', true, true], ['Rental only', false, false],
      ['Demo unit', true, false], ['Demo unit', false, false],
    ] as const) {
      const title = inTitle ? `${sony.productName} (New) - ${filler}${label}` : `${sony.productName} (New)`;
      const snippet = inTitle ? '' : filler + label;
      const fetch = searchRows([{ title, url: productUrl, snippet }]);
      const lookup = createLiveComparison('example-only', { fetch, provider: 'serper', retailers: shop });
      const result = await lookup(sony, { prompt: 'New only' });
      assert.deepEqual(result.options, [], `${title} ${snippet}`);
      const unrestricted = await lookup(sony, { prompt: '' });
      assert.deepEqual(unrestricted.options.map(option => option.condition),
        inTitle && !excluded ? ['open_box'] : [], `${title} ${snippet}`);
      const leads = await createShoppingOfferSource('example-only', { fetch }).find({ text: sony.productName, country: 'US', currency: 'USD' });
      if (excluded) assert.deepEqual(leads, []);
      else if (inTitle) {
        assert.equal(leads[0]?.condition, 'open_box');
        assert.equal(leads[0]?.priceCents, 249900);
      } else assert.equal(leads[0]?.priceCents, null);
    }
  }
});

test('a conflicting observation for the same page holds the price regardless of result order', async () => {
  const title = `${sony.productName} (New)`;
  const priced = { title, url: productUrl, snippet: 'Price: $2,499.00.' };
  const priorUse = { ...priced, snippet: 'Price: $899.00. Used by the previous owner.' };
  const usedTitle = { ...priorUse, title: `Used ${sony.productName}`, snippet: 'Price: $899.00.' };
  for (const conflicting of [priorUse, usedTitle]) {
    for (const rows of [[priced, conflicting], [conflicting, priced]]) {
      const lookup = createLiveComparison('example-only', { fetch: searchRows(rows), retailers: shop });
      const result = await lookup(sony, { prompt: 'New only' });
      assert.deepEqual(result.options, []);
      const pages = result.evidence.filter(row => row.field === 'product_page');
      assert.deepEqual(pages.map(row => row.url), [productUrl]);
      assert.match(pages[0].text, /conflict/i);
    }
  }
});

const offerProviders = [['perplexity', createPerplexityOfferSource], ['serper', createShoppingOfferSource]] as const;
const retailOffer = { title: `${sony.productName} (New)`, url: productUrl, snippet: 'Price: $2,499.00.', price: '$2,499.00' };
const usedOffer = { ...retailOffer, title: `${sony.productName} (Used)`, snippet: 'Price: $899.00.', price: '$899.00' };
const differentPrice = { ...retailOffer, snippet: 'Price: $2,399.00.', price: '$2,399.00' };

for (const [provider, offerSource] of offerProviders) {
  test(`${provider} browser comparison withholds conflicting prices before the new-only filter`, async () => {
    for (const url of [productUrl, productUrl + '/']) {
      for (const conflicting of [{ ...usedOffer, url }, { ...differentPrice, url }, { ...usedOffer, title: retailOffer.title, url,
        snippet: 'Price: $899.00. Used by the previous owner.' }]) {
        for (const rows of [[retailOffer, conflicting], [conflicting, retailOffer]]) {
          const result = await createLiveComparison('example-only', { fetch: searchRows(rows), provider, retailers: shop })(sony, { prompt: 'New only' });
          assert.deepEqual(result.options, [], url);
          if (provider === 'perplexity') {
            const pages = result.evidence.filter(row => row.field === 'product_page');
            assert.deepEqual(pages.map(row => row.url), [conflicting.price === differentPrice.price ? rows[0].url : productUrl]);
            assert.match(pages[0].text, /conflict/i);
          }
        }
      }
    }
    const fetch = searchRows([retailOffer, { ...usedOffer, url: productUrl + '-used' }]);
    const positive = await createLiveComparison('example-only', { fetch, provider, retailers: shop })(sony, { prompt: 'New only' });
    assert.deepEqual(positive.options.map(row => [row.url, row.priceCents]), [[productUrl, 249900]]);
  });

  test(`${provider} case search keeps one unpriced lead for conflicting observations in both orders`, async () => {
    const query = { text: sony.productName, country: 'US', currency: 'USD' };
    for (const url of [productUrl, productUrl + '/']) {
      for (const offer of [usedOffer, differentPrice]) {
        const conflicting = { ...offer, url };
        for (const rows of [[retailOffer, conflicting], [conflicting, retailOffer]]) {
          const leads = await offerSource('example-only', { fetch: searchRows(rows) }).find(query);
          assert.deepEqual(leads.map(row => [row.priceCents, row.condition]), [[null, 'unspecified']], url);
          assert.equal(leads[0].url, rows[0].url);
        }
      }
    }
    const control = { ...retailOffer, url: productUrl + '/?variant=body' };
    const differentVariant = { ...usedOffer, url: productUrl + '/?variant=used-body' };
    const fetch = searchRows([control, { ...control, url: productUrl + '?variant=body' }, differentVariant]);
    const leads = await offerSource('example-only', { fetch }).find(query);
    assert.deepEqual(leads.map(row => [row.url, row.priceCents]), provider === 'serper'
      ? [[control.url, 249900], [differentVariant.url, 89900]] : [[control.url, 249900]]);
  });
}

test('Serper browser comparison preserves product selectors in original URLs', async () => {
  const control = { ...retailOffer, url: productUrl + '/?variant=body' };
  const differentVariant = { ...usedOffer, url: productUrl + '/?variant=used-body' };
  const fetch = searchRows([control, differentVariant]);
  const result = await createLiveComparison('example-only', { fetch, provider: 'serper', retailers: shop })(sony, { prompt: '' });
  assert.deepEqual(result.options.map(row => [row.url, row.priceCents]), [[control.url, 249900], [differentVariant.url, 89900]]);
});

for (const [provider] of offerProviders) {
  test(`${provider} reconciles one page across separately focused camera searches`, async () => {
    const opaque = 'https://shop.example/products/camera';
    const nikon = { title: 'Nikon Z6 III Body', snippet: 'Price: $1,500.00.', price: '$1,500.00' };
    for (const mode of ['overlap', 'distinct', 'misrouted'] as const) {
      const terms: string[] = [];
      const lookup = createLiveComparison('example-only', { provider, retailers: shop, fetch: async (address, init) => {
        if (String(address).endsWith('/search') && provider === 'serper') return Response.json({ organic: [] });
        const body = JSON.parse(String(init?.body));
        const query = body.q ?? body.query;
        const camera = /^Sony a7 V/i.test(query) ? retailOffer : /^Nikon Z6 III/i.test(query) ? nikon : undefined;
        if (!camera) return Response.json({ results: [] });
        terms.push(query);
        const url = mode === 'overlap' || camera === retailOffer ? opaque : opaque + '-nikon';
        if (mode === 'misrouted') return searchRows(camera === retailOffer
          ? [{ ...retailOffer, url }, { ...nikon, url: opaque + '-nikon' }] : [])();
        return searchRows([{ ...camera, url }])();
      } });
      const result = await lookup(sony, { prompt: 'Compare Sony a7 V and Nikon Z6 III' });
      assert.deepEqual(terms.map(query => query.split(' body only')[0]), ['Sony a7 V', 'Nikon Z6 III']);
      const expected = mode === 'overlap' ? [] : mode === 'misrouted' ? [[opaque, 249900]]
        : [[opaque, 249900], [opaque + '-nikon', 150000]];
      assert.deepEqual(result.options.map(row => [row.url, row.priceCents]), expected, mode);
    }
  });
}

test('Serper browser and case search group tracking URLs without discarding product selectors', async () => {
  for (const suffix of ['?utm_source=search', '/?utm_medium=cpc&gclid=abcdefgh', '']) {
    const alias = suffix.startsWith('?') ? productUrl : productUrl.replace('shop.example', 'www.shop.example');
    const conflicting = { ...retailOffer, url: alias + suffix, price: usedOffer.price,
      snippet: 'Price: $899.00. Used by the previous owner.' };
    for (const rows of [[retailOffer, conflicting], [conflicting, retailOffer]]) {
      const fetch = searchRows(rows);
      const result = await createLiveComparison('example-only', { provider: 'serper', fetch, retailers: shop })(sony, { prompt: 'New only' });
      assert.deepEqual(result.options, [], conflicting.url);
      const query = { text: sony.productName, country: 'US', currency: 'USD' };
      const leads = await createShoppingOfferSource('example-only', { fetch }).find(query);
      assert.deepEqual(leads.map(row => [row.url, row.priceCents]), [[rows[0].url, null]]);
    }
  }
  const body = { ...retailOffer, url: productUrl + '?variant=body&utm_source=search' };
  const usedBody = { ...usedOffer, url: productUrl + '?variant=used-body' };
  const fetch = searchRows([body, usedBody]);
  const result = await createLiveComparison('example-only', { provider: 'serper', fetch, retailers: shop })(sony, { prompt: 'New only' });
  assert.deepEqual(result.options.map(row => [row.url, row.priceCents]), [[body.url, 249900]]);
  const leads = await createShoppingOfferSource('example-only', { fetch }).find({ text: sony.productName, country: 'US', currency: 'USD' });
  assert.deepEqual(leads.map(row => [row.url, row.priceCents]), [[body.url, 249900], [usedBody.url, 89900]]);
});

test('an older generation in a URL cannot take the requested model’s manual link', async () => {
  const [card] = cards;
  const wrongModel = { title: 'Focusrite Scarlett 2i2', url: 'https://shop.example/products/scarlett-2i2-gen-3', snippet: 'See current price.' };
  const actual = { ...wrongModel, title: card.productName, url: 'https://shop.example/products/current' };
  const lookup = createLiveComparison('example-only', { fetch: searchRows([wrongModel, actual]), retailers: shop });
  const result = await lookup(card, { prompt: '' });
  assert.deepEqual(result.evidence.filter(row => row.field === 'product_page').map(row => row.url), [actual.url]);
});

test('US listings reject foreign editions, missing manufacturer warranty, and unambiguous Nikon ZR conflicts', async () => {
  for (const [title, url, expected] of [
    [sony.productName + ' (British Version)', productUrl, []],
    [sony.productName + ' - German Version', productUrl, []],
    [sony.productName + ' Imported Camera - No U.S. Manufacturer Warranty', productUrl, []],
    [sony.productName + ' (US Version - US Manufacturer Warranty)', productUrl, [249900]],
    [sony.productName, 'https://shop.example/products/nikon-zr', []],
    ['Nikon Z6 III Body and Nikon ZR', 'https://shop.example/products/nikon-z6-iii', []],
  ] as const) {
    const fetch = searchRows([{ title, url, snippet: 'Price: $2,499.00.' }]);
    for (const provider of ['perplexity', 'serper'] as const) {
      const result = await createLiveComparison('example-only', { fetch, provider, retailers: shop })(sony, { prompt: '' });
      assert.deepEqual(result.options.map(row => row.priceCents), [...expected], `${provider}: ${title} (${url})`);
    }
  }
});

test('a purchase can require membership even without an explicit member price label', () => {
  for (const text of [
    'Must be a member to buy.', 'You must be a paid member to get this price.', 'Restricted to members.',
    'Not sold to non-members.', 'Members: $149.99', '$149.99 (loyalty members)', '$149.99 (requires a paid subscription)',
  ]) assert.ok(hasQualifiedPurchaseTerms(text), text);
  for (const text of [
    'Free delivery restricted to members.', 'You must be a member to get free shipping.', 'Not restricted to members.',
    'Trusted by faculty members: $149.99', 'No paid subscription required.', 'A band member must be present.',
  ]) assert.equal(hasQualifiedPurchaseTerms(text), false, text);
});
