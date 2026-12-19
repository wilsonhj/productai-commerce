import assert from 'node:assert/strict';
import test from 'node:test';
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
