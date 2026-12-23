import assert from 'node:assert/strict';
import test from 'node:test';
import { createPerplexityOfferSource, createShoppingOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

// Items outside the catalog, through the case search sources. Each call returns the lead's price,
// null for a lead kept without one. The doubles answer locally.
const machine = 'Acme ESP-900XL espresso machine';
async function web(title: string, snippet = '$499.00', text = 'Acme ESP-900XL', partNumber = 'ESP-900XL') {
  const fetch = async () => Response.json({ results: [{ title, url: 'https://shop.example.com/p/x', snippet, content: snippet }] });
  const prices = [];
  for (const source of [createPerplexityOfferSource, createWebOfferSource]) {
    prices.push((await source('example-only', { fetch }).find({ text, partNumber, country: 'US', currency: 'USD' })).map(lead => lead.priceCents));
  }
  assert.deepEqual(prices[0], prices[1], title);
  return prices[0];
}
async function shopping(title: string) {
  const fetch = async () => Response.json({ shopping: [{ title, source: 'Shop', link: 'https://shop.example.com/p/x', price: '$499.00' }] });
  const leads = await createShoppingOfferSource('example-only', { fetch }).find({ text: 'Acme ESP-900XL', partNumber: 'ESP-900XL', country: 'US', currency: 'USD' });
  return leads.map(lead => lead.priceCents);
}

test('a title selling an accessory, parts, a box, a manual or a plan leaves a lead without a price', async () => {
  for (const title of [
    'Acme ESP-900XL descaling kit', 'Descaling kit for Acme ESP-900XL', 'Portafilter compatible with Acme ESP-900XL',
    'Acme ESP-900XL replacement gasket', 'Gasket fits ESP-900XL', 'Acme ESP-900XL manual (PDF)', 'Acme ESP-900XL user guide',
    'Acme ESP-900XL manual', 'Acme ESP-900XL for parts or repair', 'Acme ESP-900XL broken, parts only', 'Acme ESP-900XL (box only)',
    'Acme ESP-900XL empty box', 'Acme ESP-900XL cover', 'Acme ESP-900XL dust cover', 'Acme ESP-900XL case', 'Acme ESP-900XL skin decal',
    'Acme ESP-900XL extended warranty', 'Protection plan for Acme ESP-900XL', '3-Year Protection Plan for Acme ESP-900XL',
    'Acme ESP-900XL spare parts', 'Water tank for Acme ESP-900XL', 'Acme ESP-900XL replacement drip tray',
  ]) {
    assert.deepEqual(await web(title), [null], title);
    assert.deepEqual(await shopping(title), [null], title);
  }
});

test('a complete item keeps its price when its title mentions accessories, a warranty or a use', async () => {
  for (const title of [
    machine, machine + ' with user manual', machine + ' (manual included)', machine + ' + dust cover', machine + ' with descaling kit',
    machine + ' includes cleaning kit', machine + ' with replacement gasket', machine + ' - 5 Year Warranty', machine + ' with extended warranty',
    machine + ' new in box', 'Acme ESP-900XL manual espresso machine', machine + ' semi-automatic/manual', machine + ' for Home Baristas',
    machine + ' compatible with ESE pods', machine + ' complete with accessories and manual',
  ]) {
    assert.deepEqual(await web(title), [49900], title);
    assert.deepEqual(await shopping(title), [49900], title);
  }
});

test('ordinary titles that list contents, a guarantee or another word order keep their price', async () => {
  for (const [request, title] of [
    ['Acme ESP-900XL', 'Acme ESP-900XL Espresso Machine, Stainless Steel, Descaling Kit'],
    ['Acme ESP-900XL', 'Acme ESP-900XL Lifetime Replacement Guarantee'],
    ['Acme Racer 8', 'Racer 8 for Acme Console'],
    ['Acme Water Pitcher', 'Acme Water Pitcher with 2 Replacement Filters'],
    ['Acme Cordless V8', 'Acme Cordless V8 + Replacement Filter'],
  ]) {
    assert.deepEqual(await web(title, '$499.00', request, ''), [49900], title);
  }
});

test('a shopper asking for the accessory, manual or warranty keeps its price', async () => {
  for (const [request, title, snippet] of [
    ['Acme ESP-900XL dust cover', 'Acme ESP-900XL Dust Cover'], ['Acme ESP-900XL dust cover', 'Dust Cover for Acme ESP-900XL'],
    ['Acme water filter AF-20', 'Acme Replacement Water Filter AF-20'], ['DeWalt DCB205 battery', 'DeWalt DCB205 Replacement Battery for DCD791'],
    ['Acme ESP-900XL extended warranty', 'Acme ESP-900XL Extended Warranty'],
    ['Acme ESP-900XL extended warranty', '3-Year Protection Plan for Acme ESP-900XL'],
    ['Acme ESP-900XL extended warranty', 'Extended Warranty for Acme ESP-900XL', 'Extended Warranty: $499.00'],
    ['Acme ESP-900XL extended warranty', 'Acme ESP-900XL Protection Plan', 'Protection Plan: $499.00'],
    ['Acme ESP-900XL user manual', 'Acme ESP-900XL User Manual'], ['Acme ESP-900XL descaling kit', 'Descaling Kit for Acme ESP-900XL'],
    ['Acme 54mm portafilter', 'Portafilter for Acme 54mm espresso machines'], ['Acme gift card', 'Acme Gift Card', 'Gift card $499.00'],
  ]) {
    assert.deepEqual(await web(title, snippet, request, ''), [49900], title);
  }
});

test('an amount the snippet labels as something else does not price the item', async () => {
  for (const snippet of [
    'Related: ESP-800 $899.00', 'Related products: Acme ESP-800 $899.00', 'Similar items: ESP-500 $299.00', 'Tax: $12.00', 'Sales tax: $12.00',
    'Estimated tax $12.00', 'Gift card $200.00', 'Grinder sold separately $299.00', 'Pair it with a grinder for $299.00',
    'Also bought: Tamper $24.00', 'Customers also bought Tamper $24.00', 'You may also like the Milk Jug $19.00',
    'Frequently bought together: Scale $39.00', 'Pay $374.75 today', 'Pay $375.00 today, then 3 more payments.', 'Due today: $374.75',
  ]) {
    assert.deepEqual(await web(machine, snippet), [null], snippet);
  }
  for (const snippet of [
    'Price incl. tax: $499.00', 'Price includes tax: $499.00', '$499.00 before tax', '$499.00 plus tax', 'Accessories sold separately. $499.00',
    '$499.00 (grinder sold separately)', 'Related: see our guides. Price: $499.00', 'Pairs well with any grinder. $499.00', 'Buy today $499.00',
    'Includes a gift card offer. $499.00', 'Pay with PayPal. $499.00', 'Today only: $499.00', 'Pay $499.00 today',
  ]) {
    assert.deepEqual(await web(machine, snippet), [49900], snippet);
  }
});

test('a former price, by any of its labels or struck through, does not price the item', async () => {
  for (const snippet of [
    'Previously $999.00', 'Previously priced at $999.00', 'Originally $999.00', 'Originally priced at $999.00', 'Orig. $999', 'Orig $999.00',
    'Before $999.00', 'Price before: $999.00', 'Normally $999.00', 'Normal price $999.00', 'Previous price: $999.00', 'Formerly $999.00',
    'Retails for $999.00', 'Retail value $999.00', 'Valued at $999.00', 'Value: $999', 'Worth $999.00', '~~$999.00~~', '~~ $999.00 ~~',
    '<del>$999.00</del>', '<s>$999.00</s>',
  ]) {
    assert.deepEqual(await web(machine, snippet), [null], snippet);
  }
  for (const snippet of [
    'Order before 5pm $499.00 ships today', 'Before you buy, read the specs. $499.00', 'Great value $499.00', 'Excellent value. $499.00',
    'Originally designed in Italy. $499.00', 'Normally ships in 2 days. $499.00', '~~Sale~~ $499.00', '<span>$499.00</span>',
  ]) {
    assert.deepEqual(await web(machine, snippet), [49900], snippet);
  }
});
