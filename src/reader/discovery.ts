import { offerMarkets } from '../engine/offers.ts';
import { escapeHtml } from './client.js';

export function renderDiscovery(provider: 'perplexity' | 'serper') {
  const regions = new Intl.DisplayNames('en', { type: 'region' });
  const markets = offerMarkets.map(({ market, currency }) =>
    `<option value="${market}">${escapeHtml(regions.of(market)!)} · ${currency}</option>`).join('');
  const label = provider === 'perplexity' ? 'Perplexity Search' : 'Serper Shopping';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Research any product | Product.ai</title>
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/reader/discovery.css">
  <script type="module" src="/reader/discovery.js"></script>
</head>
<body>
  <div class="layout">
    <header class="masthead">
      <a class="wordmark" href="/">Product<span>.ai</span></a>
      <a href="/">Back to recommendations</a>
    </header>
    <main>
      <p class="category">Live research · ${label}</p>
      <h1>Research any product</h1>
      <p>Search one configuration at a time. Keep up to three side by side in this tab.</p>
      <noscript>Turn on JavaScript to preview a search.</noscript>
      <form id="research" autocomplete="off">
        <fieldset>
          <label>Product or model
            <input name="name" required maxlength="90" placeholder="e.g. Sony A7 V">
          </label>
          <label>Part number (optional)
            <input name="partNumber" maxlength="40" placeholder="Exact manufacturer code">
          </label>
          <label>Configuration (optional)
            <input name="variant" maxlength="60" placeholder="e.g. body only, black">
          </label>
          <label>Market<select name="market">${markets}</select></label>
          <label>Condition<select name="condition">
            <option value="any">Any condition</option>
            <option value="new">New</option>
            <option value="open-box">Open box</option>
            <option value="refurbished">Refurbished</option>
            <option value="used">Used</option>
          </select></label>
          <button class="action action-check" type="submit">Preview search</button>
          <label class="check-sellers"><input type="checkbox" id="check-sellers" checked> Include seller price and stock checks when available</label>
        </fieldset>
        <p class="muted">Enter product terms only. Leave out addresses, personal details, URLs and quotes. The preview stays local.</p>
        <section id="plan" hidden aria-labelledby="plan-title">
          <h2 id="plan-title">Review one search</h2>
          <p>Only the fields below go to ${label}. Seller checks use fixed product links and receive no search text.</p>
          <p id="endpoint"></p>
          <pre id="fields"></pre>
          <div id="seller-plan"></div>
          <p id="limits"></p>
          <div class="actions">
            <button type="button" id="send" class="action action-check">Approve and search</button>
            <button type="button" id="cancel" class="action action-retailer">Cancel</button>
          </div>
        </section>
      </form>
      <p id="status" role="status"></p>
      <section id="results" hidden aria-labelledby="results-title">
        <h2 id="results-title" tabindex="-1">Compare configurations</h2>
        <p>Results stay in provider order. Listing prices can change. Check the model, configuration, condition, stock and full checkout total with the seller. Links open in a new tab.</p>
        <div id="candidates"></div>
      </section>
    </main>
  </div>
</body>
</html>`;
}
