import assert from 'node:assert/strict';
import test from 'node:test';
import { createPerplexityOfferSource, createWebOfferSource } from '../src/engine/offers.ts';

for (const [provider, source] of [['Perplexity', createPerplexityOfferSource], ['Tavily', createWebOfferSource]] as const) {
  async function prices(country: 'US' | 'DE', snippets: string[]) {
    // The German suffix exercises the offline country classifier.
    const suffix = country === 'DE' ? '.example.de' : '.example';
    const results = snippets.map((snippet, i) => ({
      title: 'Example instrument', url: 'https://shop' + i + suffix + '/product', snippet, content: snippet,
    }));
    const leads = await source('example-only', { fetch: async () => Response.json({ results }) })
      .find({ text: 'Example instrument', country, currency: country === 'DE' ? 'EUR' : 'USD' });
    return leads.map(lead => lead.priceCents);
  }

  test(provider + ' detects currency codes across punctuation and beside digits', async () => {
    const extras = ['USD: 2,999', 'BRL 9,999', 'HKD1234', 'PLN 19999', 'Shipping USD: 19.95', '19.95 USD', 'USD = 199'];
    assert.deepEqual(await prices('US', extras.map(extra => '$2,599 · ' + extra)), extras.map(() => null));
    assert.deepEqual(await prices('DE', ['2.899,95 €\nExtra EUR: 5,99', '2.899,95 € · 5,99 EUR']), [null, null]);
  });

  test(provider + ' keeps model numbers and warranty counts out of prices', async () => {
    assert.deepEqual(await prices('DE', [
      'Nord Electro 7 899 €', 'Nord Electro 73 899 €', '€899 365 Tage Garantie', '€899 100% original',
      '2 899,95 EUR', '€2\u202f899', '€2\u00a0899', '2 899 €',
    ]), [null, null, 89900, 89900, 289995, 289900, 289900, null]);
    assert.deepEqual(await prices('US', ['$999 365 day warranty', '$999 100% genuine', '$999 365']), [99900, 99900, null]);
  });

  test(provider + ' distinguishes stock, return policies and sample rates from German price qualifiers', async () => {
    const labels = ['sofort ab Lager lieferbar', '30 Tage kostenlose Retoure', 'Sample Rate 48kHz',
      'Retourenware', 'Ratenzahlung', 'monatliche Raten', '3 Wochen', 'pro Rate'];
    assert.deepEqual(await prices('DE', labels.map(label => '2.899,95 € ' + label)),
      [289995, 289995, 289995, null, null, null, null, null]);
  });
}
