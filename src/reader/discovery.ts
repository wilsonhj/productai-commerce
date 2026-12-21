import { offerMarkets } from '../engine/offers.ts';
import { escapeHtml } from './client.js';

function priceSlot(side: string, title: string, markets: string) {
  return `<div class="price-slot" id="${side}-slot">
    <label>${title}
      <select id="${side}-offer">
        <option value="">Choose a price</option>
        <option value="manual">Enter a price manually</option>
      </select>
    </label>
    <div class="manual-price" id="${side}-manual" hidden>
      <label>Market<select id="${side}-market"><option value="">Choose market</option>${markets}</select></label>
      <label>Item price<input id="${side}-price" inputmode="decimal" maxlength="13" placeholder="0.00"></label>
      <label>Seller (optional)<input id="${side}-seller" maxlength="60"></label>
      <label>Condition<select id="${side}-condition">
        <option value="">Unknown</option><option>New</option><option>Open box</option>
        <option>Refurbished</option><option>Used</option>
      </select></label>
      <label>Model or edition (optional)<input id="${side}-model" maxlength="90"></label>
    </div>
    <div id="${side}-details" class="price-details"></div>
  </div>`;
}

export function renderDiscovery(provider: 'perplexity' | 'serper') {
  const regions = new Intl.DisplayNames('en', { type: 'region' });
  const markets = offerMarkets.map(({ market, currency }) =>
    `<option value="${market}" data-currency="${currency}">${escapeHtml(regions.of(market)!)} · ${currency}</option>`).join('');
  const label = provider === 'perplexity' ? 'Perplexity Search' : 'Serper Shopping';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Research any product | Product.ai</title>
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/reader/discovery.css">
  <link rel="stylesheet" href="/reader/cross-border.css">
  <link rel="stylesheet" href="/reader/landed-costs.css">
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
      <section id="cross-border" hidden aria-labelledby="cross-title">
        <h2 id="cross-title">Compare prices across markets</h2>
        <p>Choose two current, in-stock seller observations or enter your own prices. Search leads stay separate. Your entries stay in this tab.</p>
        <div class="price-pair">
          ${priceSlot('home', 'Home price', markets)}
          ${priceSlot('foreign', 'Second price', markets)}
        </div>
        <div id="rate-controls" hidden>
          <div class="rate-row">
            <label><span id="rate-direction"></span>
              <input id="exchange-rate" inputmode="decimal" maxlength="16" placeholder="Enter a rate" autocomplete="off">
            </label>
            <button id="get-rate" class="action action-retailer" type="button">Get reference rate</button>
          </div>
          <p class="muted">The button requests European Central Bank (ECB) rates without sending your selections. Your card rate may differ.</p>
          <p id="rate-source" role="status"></p>
        </div>
        <div id="price-difference" role="status"></div>
        <div id="landed-costs"></div>
      </section>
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
