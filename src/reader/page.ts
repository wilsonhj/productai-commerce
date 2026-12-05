import type { Card, SourceMode } from '../contract.ts';
import { escapeHtml } from './client.js';

// `index` adds a link back to the card list. Set it when the catalog holds several cards.
export function renderReader(card: Card, mode: SourceMode, options: { index?: boolean } = {}): string {
  const { id, productName, claim, sourceUrl, retailerUrl, merchant } = card;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(productName)} | Product.ai</title>
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/client.js"></script>
</head>
<body>
  <div class="layout" data-reader data-card-id="${escapeHtml(id)}" data-mode="${mode}">
    <header class="masthead">
      <span class="wordmark">Product<span>.ai</span></span>
      ${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}
    </header>

    <main>
      ${options.index ? '<nav class="index-nav" aria-label="Recommendations"><a class="index-link" href="/">All recommendations</a></nav>' : ''}
      <article class="recommendation" aria-labelledby="product-name">
        <div class="editorial">
          <p class="category">Recording gear</p>
          <h1 id="product-name">${escapeHtml(productName)}</h1>
          <h2>Why we picked it</h2>
          <p class="claim">${escapeHtml(claim)}</p>
          <a class="source" href="${escapeHtml(sourceUrl)}">Manufacturer specifications</a>
        </div>
        <div class="sound-panel" aria-hidden="true">
          <div class="sound-track"></div>
          <div class="sound-track"></div>
        </div>
      </article>

      <section class="savings" aria-labelledby="savings-heading">
        <div class="savings-header">
          <div>
            <h2 id="savings-heading">Store savings</h2>
            <p>${mode === 'fixture' ? 'Preview a store-level offer check.' : `Check offers at <strong>${escapeHtml(merchant)}</strong>.`}</p>
          </div>
          <div class="actions">
            <a class="action action-retailer" href="${escapeHtml(retailerUrl)}" data-event="retailer_click">Visit retailer</a>
            <button class="action action-check" id="check-offers" type="button" aria-controls="offer-results" disabled>Check store savings</button>
          </div>
        </div>
        <noscript><p class="status">Turn on JavaScript to check store offers.</p></noscript>
        <p class="status" id="check-status" role="status"></p>
        <div id="offer-results" aria-busy="false"></div>
      </section>
    </main>
  </div>
</body>
</html>`;
}

// Lists the cards when the catalog holds more than one.
export function renderIndex(cards: Card[], mode: SourceMode): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Recommendations | Product.ai</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <div class="layout">
    <header class="masthead">
      <span class="wordmark">Product<span>.ai</span></span>
      ${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}
    </header>
    <main>
      <h1 class="index-heading">Recommendations</h1>
      <ul class="card-list">
        ${cards.map((card) => `<li class="card-entry">
          <h2><a href="/cards/${encodeURIComponent(card.id)}">${escapeHtml(card.productName)}</a></h2>
          <p>${escapeHtml(card.claim)}</p>
        </li>`).join('')}
      </ul>
    </main>
  </div>
</body>
</html>`;
}
