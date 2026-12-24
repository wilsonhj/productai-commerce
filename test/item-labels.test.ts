import assert from 'node:assert/strict';
import test from 'node:test';
import { products } from '../src/cards.ts';
import { conflictingVariant } from '../src/models.ts';
import { excludesSalesTax, hasQualifiedPurchaseTerms } from '../src/price-context.ts';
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
    'Protection Plans for Acme ESP-900XL', 'Warranty Plans for Acme ESP-900XL', 'Extended Warranties for Acme ESP-900XL',
    'Acme ESP-900XL spare parts', 'Water tank for Acme ESP-900XL', 'Acme ESP-900XL replacement drip tray',
  ]) {
    assert.deepEqual(await web(title), [null], title);
    assert.deepEqual(await shopping(title), [null], title);
  }
});

test('a listing for another model of the same line does not price the requested one', async () => {
  const priced = async (request: string, title: string) => (await web(title, '$499.00', request, ''))[0];
  for (const [request, others, same] of [
    ['iPhone 16', ['Apple iPhone 16 Pro Max 256GB Unlocked', 'Apple iPhone 16 Plus 128GB'], ['Apple iPhone 16 128GB Unlocked', 'Apple iPhone 16 (128GB, Black)']],
    ['iPhone 16 Pro', ['Apple iPhone 16 Pro Max 256GB'], ['Apple iPhone 16 Pro 256GB']],
    ['Nintendo Switch console', ['Nintendo Switch 2 Console', 'Nintendo Switch Lite Console'], ['Nintendo Switch Console with Joy-Con', 'Nintendo Switch OLED Console',
      'Nintendo Switch Console with Nintendo Switch Pro Controller', 'Nintendo Switch Console + Nintendo Switch Pro Controller', 'Nintendo Switch + Pro Controller']],
    // What a bundle adds does not name the item, and does not hide its own name.
    ['iPhone 16', ['Apple iPhone 16 Pro + Case', 'Apple iPhone 16 Pro Max with Charger', 'New and Sealed Apple iPhone 16 Plus'], ['Apple iPhone 16 with Charger', 'Apple iPhone 16 - Super Retina XDR Display']],
    ['RTX 4080', ['ASUS GeForce RTX 4080 Super 16GB'], []],
    ['Canon EOS R6 body', ['Canon EOS R6 Mark II Camera Body', 'Canon EOS R6 V Body'], ['Canon EOS R6 Mirrorless Camera Body']],
    ['Sony A7', ['Sony A7 IV Camera'], ['Sony A7 Mirrorless Camera']], ['RTX 4070', ['ASUS GeForce RTX 4070 Ti Super 16GB'], ['ASUS GeForce RTX 4070 12GB']],
    ['Galaxy S25', ['Samsung Galaxy S25 Ultra 256GB', 'Samsung Galaxy S25 FE'], ['Samsung Galaxy S25 256GB']],
    ['AirPods Pro', ['Apple AirPods Pro 3'], ['Apple AirPods Pro with MagSafe']],
    // A size, a count or a mount after the name is not another model.
    ['Instant Pot Duo', ['Instant Pot Duo Plus 6 Quart'], ['Instant Pot Duo 6 Quart', 'Instant Pot Duo 7-in-1 Pressure Cooker', 'Instant Pot Duo 5.7 L', 'Instant Pot Duo 5,7L Cooker']],
    ['Lodge Cast Iron Skillet', [], ['Lodge Cast Iron Skillet 8" Black', 'Lodge Cast Iron Skillet 8” Black']], ['Coleman Sundome Tent', [], ['Coleman Sundome Tent 4-6 Person']],
    ['Acme Wrench', ['Acme Wrench 3'], ['Acme Wrench 3/8" Drive']], ['TCL QM8 TV', ['TCL QM8 Pro TV'], ['TCL QM8 Mini LED TV', 'TCL QM8 Ultra HD TV']],
    // "Mark II", "Mk II", "MkII" and "II" are one generation.
    ['Canon EOS R6 Mark II', ['Canon EOS R6 Mark III Body', 'Canon EOS R6 Mk3 Body'], ['Canon EOS R6 Mk II Camera Body', 'Canon EOS R6 MkII Body', 'Canon EOS R6 II Body', 'Canon EOS R6 Mark 2 Body']],
    ['Canon EOS R6 II', ['Canon EOS R6 Mark III Body'], ['Canon EOS R6 Mark II Body']],
    ['Ninja Foodi', [], ['Ninja Foodi 6.5-Quart Air Fryer', 'Ninja Foodi 2-Basket Air Fryer']],
    ['DeWalt 20 drill', [], ['DeWalt 20 V Drill']], ['DeWalt DCD791 20V drill', [], ['DeWalt DCD791 20V MAX Drill']], ['Sony 24-70 GM lens', [], ['Sony FE 24-70 GM Lens']], ['Nike Max 90', [], ['Nike Air Max 90']],
    ['Acme Mixer', [], ['Acme Mixer 5 Qt', 'Acme Mixer 3-Speed']],
  ] as const) {
    for (const title of others) assert.equal(await priced(request, title), null, request + ' <- ' + title);
    for (const title of same) assert.equal(await priced(request, title), 49900, request + ' <- ' + title);
  }
  // A title that states the requested part number is the item, whatever the rest of its name.
  assert.deepEqual(await web('Acme ESP-900XL Pro'), [49900]);
});

test('an accessory named right after a catalog camera, keyboard or interface does not price it', async () => {
  const priced = async (request: string, title: string) => (await web(title, '$99.00', request, ''))[0] ?? null;
  for (const item of ['Nikon Z6 III', 'Nord Electro 7 HP', 'Focusrite Scarlett 2i2 4th Gen']) {
    for (const extra of ['Power Supply', 'AC Power Adapter', 'Remote Control', 'Battery', 'Battery Charger', 'Strap', 'Lens Filter', 'USB-C Cable', 'Stand', 'Stands (Pair)']) {
      assert.equal(await priced(item, item + ' ' + extra), null, item + ' ' + extra);
    }
    assert.equal(await priced(item, item), 9900, item);
  }
  for (const title of ['Focusrite Scarlett 2i2 4th Gen USB Audio Interface', 'Focusrite Scarlett 2i2 4th Gen with USB-C Cable', 'Focusrite Scarlett 2i2 4th Gen (USB Cable Included)']) {
    assert.equal(await priced('Focusrite Scarlett 2i2 4th Gen', title), 9900, title);
  }
});

test('an accessory the title says is not included, or is included, does not hide the item', async () => {
  const priced = async (request: string, title: string) => (await web(title, '$499.00', request, ''))[0] ?? null;
  for (const [request, title] of [
    ['Acme ESP-900XL mixer', 'Acme ESP-900XL mixer cover (not included)'],
    ['Breville Barista Express BES870XL', 'Breville BES870XL drip tray (not included)'],
  ]) assert.equal(await priced(request, title), 49900, title);
  for (const [request, title] of [
    ['Nord Electro 7 HP', 'Nord Electro 7 HP Stand (Keyboard Not Included)'], ['iPhone 16', 'iPhone 16 Case - Included Screen Protector'],
    ['iPhone 16', 'iPhone 16 Case (Phone Not Included)'],
  ]) assert.equal(await priced(request, title), null, title);
  // A seller page is matched by the catalog product's own name.
  const nord = products.find(product => product.id === 'nord-electro-7-hp')!;
  const other = (name: string) => conflictingVariant(nord, name, 'in_stock');
  assert.equal(other('Nord Electro 7 HP - Stand (not included)'), false);
  assert.equal(other('Nord Electro 7 HP Stand'), true);
  assert.equal(other('Nord Electro 7 HP Stand (Keyboard Not Included)'), true);
});

test('a part named right after the item, or after its model code alone, does not price the item', async () => {
  const priced = async (request: string, title: string) => (await web(title, '$499.00', request, ''))[0];
  for (const [request, parts, items] of [
    ['Breville Barista Express BES870XL',
      ['Breville Barista Express BES870XL steam wand', 'Breville BES870XL drip tray', 'Breville BES870XL grinder burr set',
        'Breville BES870XL Steam Wand, Stainless', 'Breville BES870XL Espresso Machine, Replacement Drip Tray',
        'Breville BES870XL, BES860XL, BES810 Espresso Machine Replacement Portafilter',
        'Breville Barista Express BES870XL filter basket', 'Breville Barista Express BES870XL accessories kit'],
      ['Breville BES870XL Espresso Machine', 'Breville BES870XL Espresso Machine with steam wand', 'Breville BES870XL with knock box']],
    ['Sony WH-1000XM5',
      ['Sony WH-1000XM5 ear pads', 'Sony WH-1000XM5 earpad cushions', 'Sony WH-1000XM5 Ear Pads, Black'],
      ['Sony WH-1000XM5 Wireless Headphones', 'Sony WH-1000XM5 Headphones + ear pads', 'Sony WH-1000XM5 with charging cable']],
    ['LEGO Titanic 10294',
      ['LEGO Titanic 10294 display case', 'LEGO Titanic 10294 LED light kit', 'LEGO Titanic 10294 instructions', 'LEGO Titanic 10294 display stand'],
      ['LEGO Titanic 10294 building kit', 'LEGO Titanic 10294 Building Set', 'LEGO Titanic 10294 with display stand']],
    ['Dyson V15 Detect', ['Dyson V15 Detect wall dock', 'Dyson V15 Detect attachments', 'Dyson V15 Detect roller head'],
      ['Dyson V15 Detect Absolute', 'Dyson V15 Detect Cordless Vacuum, wall dock']],
    ['LEGO Titanic 10294 building kit', ['LEGO Titanic 10294 LED Light Kit'], ['LEGO Titanic 10294 Building Kit']],
    // The word is the product for some requests, so it cannot decide alone.
    ['KitchenAid Pasta Roller', [], ['KitchenAid Pasta Roller Attachment']], ['Anker PowerLine III', [], ['Anker PowerLine III Charging Cable']],
    ['Corsair ST100', [], ['Corsair ST100 Headphone Stand']], ['SpinFit CP100', [], ['SpinFit CP100 Ear Tips']],
    ['Pelican Air 1535AIR', [], ['Pelican 1535AIR Case']], ['Hercules Auto Grip GS414B', [], ['Hercules GS414B Stand']],
    ['Rimowa Original Cabin 21-inch', [], ['Rimowa 21-inch Case']],
    ['Anker 737', [], ['Anker 737 Charger']], ['Yuasa YTX14', [], ['Yuasa YTX14 Battery']],
    // A request for the kit is met by a title that qualifies it or words it slightly differently.
    ['LEGO Titanic 10294 light kit', [], ['LEGO Titanic 10294 LED Light Kit', 'LEGO Titanic 10294 Genuine Light Kit', 'LEGO Titanic 10294 Lighting Kit']],
    ['Breville BES870XL accessory kit', [], ['Breville BES870XL Official Accessory Kit', 'Breville BES870XL Accessories Kit']],
    ['LEGO Titanic 10294 display case', [], ['LEGO Titanic 10294 Display Case']], ['Sony WH-1000XM5 ear pads', [], ['Sony WH-1000XM5 Ear Pads']],
  ] as [string, string[], string[]][]) {
    for (const title of parts) assert.equal(await priced(request, title), null, title);
    for (const title of items) assert.equal(await priced(request, title), 49900, title);
  }
});

test('a complete item keeps its price when its title mentions accessories, a warranty or a use', async () => {
  for (const title of [
    machine, machine + ' with user manual', machine + ' (manual included)', machine + ' + dust cover', machine + ' with descaling kit',
    machine + ' includes cleaning kit', machine + ' with replacement gasket', machine + ' - 5 Year Warranty', machine + ' with extended warranty',
    machine + ' new in box', 'Acme ESP-900XL manual espresso machine', machine + ' semi-automatic/manual', machine + ' for Home Baristas',
    machine + ' compatible with ESE pods', machine + ' complete with accessories and manual',
    machine + ' - Protection Plans Available', machine + ' - Care Plans Offered', machine + ' - Warranty Plans Available', machine + ' - Warranty Extensions Available',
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
  assert.ok(excludesSalesTax('MX', machine, '$9,999.00 + IVA'));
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

test('a stock notice that follows a delivery offer still withholds the price', async () => {
  for (const notice of ['Free delivery Currently unavailable.', 'Free shipping on all orders currently unavailable',
    'Fast delivery Currently unavailable', 'FREE delivery Temporarily unavailable', 'Delivery: item currently unavailable']) {
    assert.deepEqual(await read('US', speaker, speaker + ' Speaker', '$328.00 ' + notice), [null], notice);
  }
  for (const [country, notice] of [['FR', 'Livraison gratuite Indisponible'], ['DE', 'Kostenlose Lieferung Nicht verfügbar'],
    ['IT', 'Spedizione gratuita Non disponibile']] as const) {
    assert.deepEqual(await read(country, speaker, speaker, '328,00 € ' + notice), [null], notice);
  }
  for (const service of ['In-Store Pickup Currently Unavailable', 'Store pickup: Currently unavailable', 'Delivery to your area is currently unavailable']) {
    assert.deepEqual(await read('US', speaker, speaker + ' Speaker', '$328.00. ' + service), [32800], service);
  }
});

const euros = { US: ['USD', 'com'], GB: ['GBP', 'co.uk'], DE: ['EUR', 'de'], FR: ['EUR', 'fr'], IT: ['EUR', 'it'], ES: ['EUR', 'es'], NL: ['EUR', 'nl'] } as const;
async function read(country: keyof typeof euros, request: string, title: string, snippet: string) {
  const [currency, host] = euros[country];
  const fetch = async () => Response.json({ results: [{ title, url: `https://shop.example.${host}/p/x`, snippet }] });
  const leads = await createPerplexityOfferSource('example-only', { fetch }).find({ text: request, country, currency });
  return leads.map(lead => lead.priceCents);
}
const speaker = 'Acme Sound 5';

// Words beside a price that are about a service, an extra or a tax, not about the item being sold or withdrawn.
test('a service that is not offered, an extra that is included and a stated tax leave the price', async () => {
  const usd: [string, number][] = [
    ['Item is sold new in box. $328.00', 32800], ['This item is sold brand new and sealed. $328.00', 32800], ['This item is sold without battery. $328.00', 32800],
    ['Item is sold individually. $328.00', 32800], ['Store pickup temporarily unavailable. $328.00 with free delivery.', 32800],
    ['Gift wrap is no longer available. $328.00, ships today.', 32800], ['Same-day delivery is currently unavailable. $328.00', 32800],
    ['Free delivery and installation - $1,149.00. In stock.', 114900], ['Includes free installation: $1,299.00', 129900],
    ['Free delivery & installation, $479.00 today.', 47900], ['Free wall mount installation | $1,796.99', 179699], ['Earn cash back, $328.00', 32800],
    ['Battery and charger sold separately, $99.00 at checkout.', 9900], ['Bare tool - battery sold separately - $99.00', 9900],
    ['Disc drive sold separately - $749.99', 74999], ['Pairs well with any interface, $399.00', 39900], ['Goes well with a sub - $199.99 each', 19999],
    ['Unbeatable value: $328.00', 32800], ['Outstanding value: $328.00', 32800], ['Order before $328.00', 32800], ['Pay $328.49 now and save on shipping', 32849],
  ];
  for (const [snippet, cents] of usd) assert.deepEqual(await read('US', speaker, speaker + ' Speaker', snippet), [cents], snippet);
  for (const [country, snippet] of [
    ['DE', 'Preis inklusive MwSt: 499,00 €'], ['DE', 'Preis inkl. gesetzlicher MwSt.: 499,00 €'], ['DE', 'Preis inkl. der MwSt.: 499,00 €'],
    ['DE', '499,00 €. Online verfügbar. Abholung im Markt nicht verfügbar.'], ['DE', '499,00 € inkl. MwSt. Express-Lieferung nicht verfügbar.'],
    ['FR', '499,00 €. En stock en ligne. Retrait magasin indisponible.'], ['IT', '499,00 €. Ritiro in negozio non disponibile.'],
    ['ES', '499,00 €. Recogida en tienda no disponible.'], ['NL', '€ 499,00. Op voorraad. Ophalen in de winkel niet beschikbaar.'],
    ['DE', '499,00 € - Netto Online-Shop'], ['DE', 'Jetzt für 499,00 € Netto Marken-Discount'], ['NL', 'Netto prijs € 499,00 na korting, incl. btw.'],
    ['ES', 'Día sin IVA: 499,00 €'], ['DE', '499,00 € - Nahezu ausverkauft, jetzt bestellen'], ['FR', '499,00 €. Stock bientôt épuisé !'],
  ] as const) assert.deepEqual(await read(country, speaker, speaker, snippet), [49900], snippet);
  for (const title of [speaker + ' + VAT Invoice', speaker + ' Speaker / Care Plan Eligible']) {
    assert.deepEqual(await read('GB', speaker, title, '£499.00 in stock'), [49900], title);
  }
  // A shopping result states its price apart from the snippet, where "+" after an amount is already refused.
  const fetch = async () => Response.json({ shopping: [{ title: speaker, source: 'Shop', link: 'https://shop.example.co.uk/p/x', price: '£499.00', snippet: '£499.00 + VAT receipt supplied' }] });
  const listed = await createShoppingOfferSource('example-only', { fetch }).find({ text: speaker, country: 'GB', currency: 'GBP' });
  assert.deepEqual(listed.map(lead => lead.priceCents), [49900]);
  // The catalog drops a plan listing altogether, so a plan merely on offer must not.
  for (const title of ['Sony a7 V Body / Care Plan Eligible', 'Sony a7 V Body - Protection Plan Available', 'Sony a7 V Body - Warranty Extension Offer']) {
    assert.deepEqual(await read('US', 'Sony a7 V', title, '$499.00'), [49900], title);
  }
  // Still nothing to buy, or still another item's amount.
  for (const snippet of ['This item is sold. $328.00', 'Item sold out. $328.00', 'This item is currently unavailable. $328.00',
    'Delivery is free but this item is no longer available. $328.00', 'Grinder sold separately $299.00', 'Grinder sold separately for $299.00',
    'Pair it with a grinder for $299.00', 'Add installation for $99.00', 'Pay $374.75 today', 'Before $599.00', 'Cash back: $50.00']) {
    assert.deepEqual(await read('US', speaker, speaker, snippet), [null], snippet);
  }
});

test('a box without the item, a part for a model named alone and a dead unit do not price it', async () => {
  for (const [request, title] of [
    ['Sony a7 V', 'Sony a7 V original box and inserts only (no camera)'], ['Sony a7 V', 'Sony a7 V box, manual and strap only'],
    ['Sony a7 V', 'Sony a7 V Box and Instructions, No Camera'], ['Sony a7 V', 'Sony a7 V Body - Untested, does not turn on'],
    ['Sony a7 V', 'Sony a7 V OVP Leerkarton'], ['Sony a7 V', 'Sony a7 V boîte vide'], ['Sony a7 V', 'Sony a7 V solo scatola'], ['Sony a7 V', 'Sony a7 V caja vacía'],
    ['Acme Sound AS-500X5', 'Battery for AS-500X5 Speaker'], ['Acme DCD791B', 'Acme 20V MAX Battery for DCD791B'],
  ]) {
    assert.ok((await read('US', request, title, '$25.00. Free shipping.')).every(cents => cents === null), title);
  }
  for (const [request, title] of [
    ['Acme AS-500X5', 'Wireless Speaker for Travel - Acme AS-500X5'], ['Acme C920 1080p', 'Acme C920 HD Webcam for 1080p video'],
    ['Acme Webcam 1080p', 'HD Webcam for 1080p Streaming - Acme'], ['Acme DCD791B', 'Acme DCD791B Drill - Great for Acme 20V MAX users'],
  ]) {
    assert.deepEqual(await read('US', request, title, '$499.00'), [49900], title);
  }
});

test('returned and pre-loved units, amounts that were never asked, downloads, replicas and multiples do not price one new item', async () => {
  for (const snippet of ['Gift with purchase (value $30.00)', 'Gift value $30.00', 'Price history: low $199.00', 'Price history $199.00',
    'Price drop alert: target $199.00', 'Price alert target price $199.00']) {
    assert.deepEqual(await read('US', speaker, speaker, snippet), [null], snippet);
  }
  for (const title of [speaker + ' (Returned)', speaker + ', pre-loved', speaker + ' PDF Download', speaker + ' Replica', 'Spares: ' + speaker,
    speaker + ' (2-pack)', 'Lot of 3 ' + speaker]) {
    assert.ok((await read('US', speaker, title, '$499.00')).every(cents => cents === null), title);
  }
  for (const [request, title] of [
    [speaker, 'Buy at Target: ' + speaker], [speaker, speaker + ' - Easy Returns'], [speaker, speaker + ' Toolbox for parts, bits and fasteners'],
    ['Acme AA 24', 'Acme AA batteries (24-pack)'], ['Acme X5 user manual', 'Acme X5 User Manual PDF Download'], ['Acme Home Replica Jersey', 'Acme Home Replica Jersey'],
    ['Acme Home', 'Acme Home Replica Jersey'], ['Acme Tag 4-pack', 'Acme Tag (4-pack)'], ['Acme Brick Lot of 3', 'Acme Brick Lot of 3'],
  ]) {
    assert.deepEqual(await read('US', request, title, '$499.00'), [49900], title);
  }
  const fetch = async () => Response.json({ results: [{ title: speaker + ' (Returned)', url: 'https://shop.example.com/p/x', snippet: '$499.00' }] });
  const [lead] = await createPerplexityOfferSource('example-only', { fetch }).find({ text: speaker, country: 'US', currency: 'USD' });
  assert.equal(lead.condition, 'used');
});

test('a decomposed spelling reads like the composed one', async () => {
  for (const [title, snippet] of [[speaker, '499,00 €. Épuisé'], [speaker + ' boîte vide', '499,00 €'], [speaker, '499,00 €. Nicht verfügbar']]) {
    assert.deepEqual(await read('FR', speaker, title.normalize('NFD'), snippet.normalize('NFD')), [null], title + ' ' + snippet);
  }
});

// Each of these once took from a fifth of a second to four seconds a listing: commas, dashes or digit groups searched again
// from every position, and dots or spaces that two patterns could share. Each bound is many times the time they
// take now and a small part of what they took then.
test('hostile listing text at the length limit does not stall a search', async () => {
  // Processor time, so other work on the machine cannot fail this.
  const spent = () => process.cpuUsage().user / 1000;
  const long = (head: string, atom: string) => (head + atom.repeat(8192)).slice(0, 8192);
  const rows = Array.from({ length: 4 }, (_, i) => ({ source: 'Shop', link: `https://shop.example.de/p/${i}`, price: '499,00 €',
    title: long('Acme Widget ', 'and lens cap | '), snippet: '499,00 €' }));
  const fetch = async () => Response.json({ shopping: rows });
  let started = spent();
  await createShoppingOfferSource('example-only', { fetch }).find({ text: 'Acme Widget', country: 'DE', currency: 'EUR' });
  assert.ok(spent() - started < 3000, 'title of mentions');
  for (const snippet of [long('499,00 € ', '-'), long('€1', '.'), long('€1', ','), long('499,00 € ', '1\u00a0')]) {
    const results = Array.from({ length: 10 }, (_, i) => ({ title: 'Acme Widget', url: `https://shop.example.de/p/${i}`, snippet }));
    const web = createPerplexityOfferSource('example-only', { fetch: async () => Response.json({ results }) });
    started = spent();
    await web.find({ text: 'Acme Widget', country: 'DE', currency: 'EUR' });
    assert.ok(spent() - started < 800, snippet.slice(0, 16));
  }
  started = spent();
  hasQualifiedPurchaseTerms('price' + ' '.repeat(32768) + 'x');
  assert.ok(spent() - started < 500, 'spaces after a price word');
});
