import assert from 'node:assert/strict';
import test from 'node:test';
import { createPerplexityOfferSource, createWebOfferSource, type OfferQuery } from '../src/engine/offers.ts';

const sony = { text: 'Sony a7 V body only ILCE-7M5', partNumber: 'ILCE-7M5', country: 'US', currency: 'USD' };
const nord = { text: 'Nord Electro 7 HP 73 hammer action', country: 'US', currency: 'USD' };
const germany = { ...nord, country: 'DE', currency: 'EUR' };

for (const provider of ['perplexity', 'tavily']) {
  const search = provider === 'perplexity' ? createPerplexityOfferSource : createWebOfferSource;
  async function find(query: OfferQuery, snippets: string[], titles?: string[]) {
    // The offline country classifier needs the actual destination suffix outside the US.
    const suffix = query.country === 'US' ? '.example' : '.example.' + query.country.toLowerCase();
    const results = snippets.map((snippet, i) => ({
      title: titles?.[i] ?? query.text, url: 'https://shop' + i + suffix + '/product',
      snippet, content: snippet,
    }));
    return search('example-only', { fetch: async () => Response.json({ results }) }).find(query);
  }

  test(provider + ' directs one request to online sellers for the selected product and destination', async () => {
    for (const scenario of [sony, nord, germany]) {
      const requests: any[] = [];
      const source = search('example-only', { fetch: async (_, init) => {
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({ results: [] });
      } });
      await source.find(scenario);
      assert.equal(requests.length, 1);
      const [body] = requests;
      assert.ok(body.query.startsWith(scenario.text));
      assert.match(body.query, scenario === germany ? /Deutschland online kaufen Preis EUR/ : /buy online price united states USD/);
      const sellers: string[] = body[provider === 'perplexity' ? 'search_domain_filter' : 'include_domains'];
      assert.ok(sellers.includes(scenario === sony ? 'procam.com' : scenario === germany ? 'thomann.de' : 'guitarcenter.com'));
      assert.ok(sellers.every(domain => domain.endsWith(scenario === germany ? '.de' : '.com')));
    }
  });

  test(provider + ' drops a wrong variant, unrelated item and wrong market before limiting results', async () => {
    // The .uk suffix deliberately exercises the country check. No host is contacted.
    const results = [
      ['Nord Electro 7 HP 73', 'foreign.example.co.uk', 'electro-7-hp'],
      ['Nord Electro 7 73 Waterfall', 'shop.example', 'electro-7-waterfall'],
      ['Nord Electro 7 HP 73 Stand', 'shop.example', 'keyboard-stand'],
      ['Nord Electro 7HP 73-Key', 'shop.example', 'electro-7-hp'],
    ].map(([title, host, slug]) => ({ title, url: 'https://' + host + '/products/' + slug,
      snippet: 'USD 3,800.00', content: 'USD 3,800.00' }));
    const leads = await search('example-only', { fetch: async () => Response.json({ results }) }).find(nord);
    assert.deepEqual(leads.map(lead => [lead.domain, lead.priceCents, lead.condition]), [['shop.example', 380000, 'unspecified']]);
    const camera = await find(sony, ['ILCE-7M5 $99', 'ILCE-7M5 $99', 'ILCE-7M5 $2,550.00', 'ILCE-7M5K $2,900'],
      ['Sony a7 IV', 'Sony a7 V Lens Kit', 'Sony a7 V Mirrorless Camera', 'Sony a7 V']);
    assert.deepEqual(camera.map(lead => [lead.priceCents, lead.namesPartNumber]), [[255000, false]]);
  });

  test(provider + ' never prices a fragment beside a malformed separator', async () => {
    for (const query of [sony, germany, { text: 'Example camera', country: 'GB', currency: 'GBP' }]) {
      const symbol = query === sony ? '$' : query === germany ? '€' : '£';
      for (const mark of [symbol, query.currency + ' ']) {
        for (const forms of [
          ['2, 899.00', '2 ,899.00', '2. 899,00', '2’899,99', "2'899.99", '2_899.00', '2ʼ899.00'],
          ['2 89', '2 899 99', '2٬899', '2·899', '2‧899', '2，899', '2\u200b899'],
        ]) {
          const prefixes = forms.map(number => mark + number);
          assert.deepEqual((await find(query, prefixes)).map(l => l.priceCents), forms.map(() => null));
          if (query === germany) {
            const suffixes = forms.map(number => number + ' ' + mark.trim());
            assert.deepEqual((await find(query, suffixes)).map(l => l.priceCents), forms.map(() => null));
          }
        }
      }
    }
  });

  test(provider + ' reads complete euro amounts and leaves ambiguous or qualified amounts out', async () => {
    const plain = ['2.899,95 € inkl. MwSt.', '€2.899,95', '2 899,95 EUR', 'EUR 2899,95', '2.899 €', '2.899,95 € zzgl. Versandkosten'];
    assert.deepEqual((await find(germany, plain)).map(l => l.priceCents), [289995, 289995, 289995, 289995, 289900, 289995]);
    for (const snippets of [
      ['ab 2.899 €', 'UVP 2.899 €', '2.899 € gebraucht', '79,00 €/Monat', 'Versandkosten: 5,99 €', '2.899 € Rabatt'],
      ['2.899,95 € oder 99,00 €', '2.899,95 € or $2000', '2.899 € CAD', '2.899 € / 50 EUR', '2.999,2 €', '2 99 €', '2.999,00.00 €', '2.899 € 3 Wochen'],
      ['Delivery fees: 19,95 €', 'Member price 1.999 €', 'Demo unit 2.899 €', 'Used 99 €', 'Price | 2.899 € |', 'Preis | 2.899 EUR |'],
    ]) {
      assert.deepEqual((await find(germany, snippets)).map(l => l.priceCents), snippets.map(() => null));
    }
    const ambiguous = ['USD 50 monthly', 'Shipping costs USD 15', 'USD 99 and $2,550', '$2,550 ' + 'x'.repeat(2100) + ' $299'];
    assert.deepEqual((await find(sony, ambiguous)).map(l => l.priceCents), ambiguous.map(() => null));
  });
}
