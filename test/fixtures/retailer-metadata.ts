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

export const scopedPiano = (currency: string) => `
  <body itemscope itemtype="https://schema.org/WebPage">
    <div itemscope itemtype="https://schema.org/Product">
      <div itemscope itemtype="https://schema.org/BreadcrumbList"><span itemprop="name">Keys</span></div>
      <h1 itemprop="name">Clavia Nord Electro 7 HP</h1>
      <meta itemprop="sku" content="634971">
      <div itemprop="brand" itemscope itemtype="https://schema.org/Brand">
        <meta itemprop="name" content="Clavia Nord">
      </div>
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
        <meta itemprop="priceCurrency" content="${currency}">
        <meta itemprop="price" content="2249">
        <link itemprop="availability" href="https://schema.org/OutOfStock">
      </div>
    </div>
  </body>`;
