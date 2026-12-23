import assert from 'node:assert/strict';
import test from 'node:test';
import { hasQualifiedPurchaseTerms } from '../src/price-context.ts';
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

// An amount without VAT or GST understates the shelf price wherever consumer prices include it.
test('an amount marked as excluding sales tax does not price the item where shelf prices include it', async () => {
  const at = async (country: string, currency: string, host: string, snippet: string, title = machine) => {
    const link = 'https://shop.' + host + '/p/x';
    const fetch = async () => Response.json({ results: [{ title, url: link, snippet }], shopping: [{ title, source: 'Shop', link, price: symbol[currency] + '499.00', snippet }] });
    const query = { text: 'Acme ESP-900XL', partNumber: 'ESP-900XL', country, currency };
    const leads = await createPerplexityOfferSource('example-only', { fetch }).find(query);
    const listed = await createShoppingOfferSource('example-only', { fetch }).find(query);
    return [leads[0]?.priceCents, listed[0]?.priceCents];
  };
  const symbol: Record<string, string> = { GBP: '£', EUR: '€', AUD: '$', USD: '$', CAD: '$' };
  const gb = ['GB', 'GBP', 'co.uk'] as const, de = ['DE', 'EUR', 'de'] as const, au = ['AU', 'AUD', 'com.au'] as const;
  for (const [market, snippet] of [
    ...['£499.00 ex VAT', '£499.00 ex. VAT', '£499.00 excl VAT', '£499.00 (excl. VAT)', '£499.00 exc VAT', '£499.00 excluding VAT', 'Ex VAT: £499.00',
      'Price excl. VAT: £499.00', '£499.00 plus VAT', '£499.00 + VAT', '£499.00 before VAT', '£499.00. VAT excluded.', 'All prices exclude VAT. £499.00']
      .map(snippet => [gb, snippet] as const),
    ...['499,00 € zzgl. MwSt.', '499,00 € zzgl. 19% MwSt.', '499,00 € zzgl. gesetzl. MwSt.', '499,00 € netto', 'netto 499,00 €', 'Nettopreis: 499,00 €',
      '499,00 € exkl. MwSt.', '499,00 € ohne MwSt.', '499,00 €. Alle Preise zzgl. MwSt.', '499,00 € HT', '499,00 € + IVA', '499,00 € sin IVA', '499,00 € excl. btw']
      .map(snippet => [de, snippet] as const),
    ...['$499.00 ex GST', '$499.00 excl. GST', '$499.00 plus GST', 'Ex GST $499.00'].map(snippet => [au, snippet] as const),
  ]) {
    assert.deepEqual(await at(...market, snippet), [null, null], snippet);
  }
  assert.deepEqual(await at(...gb, '£499.00', machine + ' (ex VAT)'), [null, null]);
  for (const [market, snippet] of [
    [gb, '£499.00 inc VAT'], [gb, '£499.00 incl. VAT'], [de, '499,00 € inkl. MwSt.'], [de, '499,00 € inkl. MwSt., zzgl. Versand'],
    [de, '499,00 €. Gewicht netto 5 kg.'], [au, '$499.00 inc GST'],
  ] as const) {
    assert.deepEqual((await at(...market, snippet))[0], 49900, snippet);
  }
  // North American shelf prices leave tax off, so saying so changes nothing.
  for (const [country, currency, host] of [['US', 'USD', 'com'], ['CA', 'CAD', 'ca']] as const) {
    for (const snippet of ['$499.00 plus tax', '$499.00 before tax', '$499.00 before GST']) {
      assert.deepEqual(await at(country, currency, host, snippet), [49900, 49900], snippet);
    }
  }
});

// Ordinary wording close to the refused labels. A rule that blanks these takes more from a shopper than it saves.
test('wording near a refused label keeps the price', async () => {
  for (const [country, currency, host, snippet] of [
    ['US', 'USD', 'com', 'Over 1k sold $499.00'], ['US', 'USD', 'com', '10K+ sold $499.00'],
    ['US', 'USD', 'com', '$499.00. Replaces the discontinued ESP-800.'], ['US', 'USD', 'com', '$499.00. Successor to the discontinued ESP-800.'],
    ['DE', 'EUR', 'de', 'Preis inkl. 19% MwSt.: 499,00 €'], ['DE', 'EUR', 'de', 'inkl. gesetzl. MwSt.: 499,00 €'],
    ['DE', 'EUR', 'de', '499,00 € · HT-A7000 kompatibel'], ['DE', 'EUR', 'de', 'Fast ausverkauft! 499,00 €'],
    ['GB', 'GBP', 'co.uk', 'Price including 20% VAT: £499.00'],
  ] as const) {
    const fetch = async () => Response.json({ results: [{ title: machine, url: 'https://shop.example.' + host + '/p/x', snippet }] });
    const leads = await createPerplexityOfferSource('example-only', { fetch }).find({ text: 'Acme ESP-900XL', partNumber: 'ESP-900XL', country, currency });
    assert.deepEqual(leads.map(lead => lead.priceCents), [49900], snippet);
  }
  // A listed price that states both amounts is the one shoppers pay.
  const fetch = async () => Response.json({ shopping: [{ title: machine, source: 'Shop', link: 'https://shop.example.co.uk/p/x', price: '£499.00', snippet: '£499.00 inc VAT (£415.83 ex VAT)' }] });
  const listed = await createShoppingOfferSource('example-only', { fetch }).find({ text: 'Acme ESP-900XL', partNumber: 'ESP-900XL', country: 'GB', currency: 'GBP' });
  assert.deepEqual(listed.map(lead => lead.priceCents), [49900]);
});

test('other ways of saying ended, former, held or credited do not price the item', async () => {
  for (const snippet of [
    'Sold on eBay for $499.00', 'This listing has ended. $499.00', 'We no longer carry this product. $499.00', 'Notify me when back in stock. $499.00',
    'Notify me when available $499.00', 'Price when reviewed: $499.00', 'Launched at $499.00', 'Launch price $499.00', '$499.00 at launch in 2021',
    'Expected price: $499.00', 'Last known price: $499.00', 'Average price $499.00', 'Reserve for $100.00', 'Add installation for $99.00',
    'Store credit: $50.00', 'Cashback $50.00', 'Trade in and get $150.00', '$599.00 before discount',
  ]) {
    assert.deepEqual(await web(machine, snippet), [null], snippet);
  }
  for (const snippet of ['Derzeit nicht auf Lager. $499.00', 'Nicht mehr auf Lager. $499.00']) {
    assert.deepEqual(await web(machine, snippet), [null], snippet);
  }
  for (const part of ['Portafilter', 'Water Tank', 'Drip Tray', 'Power Cord', 'Gasket', 'Carrying Bag', 'Stand', 'Accessories']) {
    assert.deepEqual(await web('Acme ESP-900XL ' + part), [null], part);
  }
});

// Each of these once took from a fifth of a second to four seconds a listing: commas, dashes or digit groups searched again
// from every position, and dots or spaces that two patterns could share. Each bound is many times the time they
// take now and a small part of what they took then.
test('hostile listing text at the length limit does not stall a search', async () => {
  const long = (head: string, atom: string) => (head + atom.repeat(8192)).slice(0, 8192);
  const rows = Array.from({ length: 4 }, (_, i) => ({ source: 'Shop', link: `https://shop.example.de/p/${i}`, price: '499,00 €',
    title: long('Acme Widget ', 'and lens cap | '), snippet: '499,00 €' }));
  const fetch = async () => Response.json({ shopping: rows });
  let started = performance.now();
  await createShoppingOfferSource('example-only', { fetch }).find({ text: 'Acme Widget', country: 'DE', currency: 'EUR' });
  assert.ok(performance.now() - started < 3000, 'title of mentions');
  for (const snippet of [long('499,00 € ', '-'), long('€1', '.'), long('€1', ','), long('499,00 € ', '1\u00a0')]) {
    const results = Array.from({ length: 10 }, (_, i) => ({ title: 'Acme Widget', url: `https://shop.example.de/p/${i}`, snippet }));
    const web = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
    started = performance.now();
    await web.find({ text: 'Acme Widget', country: 'DE', currency: 'EUR' });
    assert.ok(performance.now() - started < 800, snippet.slice(0, 16));
  }
  started = performance.now();
  hasQualifiedPurchaseTerms('price' + ' '.repeat(32768) + 'x');
  assert.ok(performance.now() - started < 500, 'spaces after a price word');
});
