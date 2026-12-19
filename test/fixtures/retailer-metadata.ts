export const html = (text: string) => new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8' } });
export const product = (sku: unknown, extra = {}) => ({
  '@type': 'Product', sku, offers: {
    '@type': 'Offer', price: '179.95', priceCurrency: 'USD', availability: 'https://schema.org/InStock', ...extra,
  },
});
export const ld = (data: unknown) => `<script nonce="one" type='application/ld+json'>${JSON.stringify(data)}</script>`;
export const nord = 'nord-electro-7-hp';
export const thomann = (currency: string) => `
  <meta content="634971" itemprop="sku" />
  <meta itemprop="priceCurrency" content="${currency}">
  <meta itemprop='price' content='2488.5'>
  <link href="https://schema.org/OutOfStock" itemprop="availability">`;
