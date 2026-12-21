import type { Card, SourceMode } from '../contract.ts';
import { cards as catalog } from '../cards.ts';
import { escapeHtml } from './client.js';

const wordmark = '<a class="wordmark" href="/">Product<span>.ai</span></a>';

// Matches --canvas in each colour scheme, so the browser chrome blends with the masthead.
const themeColor = '<meta name="theme-color" content="#eef2f6" media="(prefers-color-scheme: light)">\n  ' +
  '<meta name="theme-color" content="#10151e" media="(prefers-color-scheme: dark)">';

// A generic two-input desktop audio interface, drawn in the page's colours. Decorative only.
const interfaceDrawing = `<svg class="interface-drawing" viewBox="0 64 520 200" focusable="false">
  <g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <path class="art-desk" d="M16 254h488"/>
    <path class="art-top" d="M58 108 80 80h360l22 28z"/>
    <rect class="art-body" x="40" y="106" width="440" height="128" rx="16"/>
    <path d="M58 240v12M462 240v12" stroke-width="6"/>
    <g class="art-socket">
      <circle cx="104" cy="170" r="30"/><circle cx="104" cy="170" r="19"/>
      <circle cx="104" cy="170" r="5" class="art-dot"/>
      <circle cx="176" cy="170" r="30"/><circle cx="176" cy="170" r="19"/>
      <circle cx="176" cy="170" r="5" class="art-dot"/>
    </g>
    <g class="art-knob">
      <path class="art-ring" d="M233 186a21 21 0 1 1 30 0M291 186a21 21 0 1 1 30 0"/>
      <circle cx="248" cy="171" r="13"/><path d="m248 171-6-9"/>
      <circle cx="306" cy="171" r="13"/><path d="m306 171 7-8"/>
    </g>
    <g class="art-meter">
      <rect x="346" y="134" width="10" height="8" rx="2"/><rect x="346" y="147" width="10" height="8" rx="2" class="art-lit"/>
      <rect x="346" y="160" width="10" height="8" rx="2" class="art-lit"/><rect x="346" y="173" width="10" height="8" rx="2" class="art-lit"/>
      <rect x="346" y="186" width="10" height="8" rx="2" class="art-lit"/><rect x="346" y="199" width="10" height="8" rx="2" class="art-lit"/>
      <rect x="361" y="134" width="10" height="8" rx="2"/><rect x="361" y="147" width="10" height="8" rx="2"/>
      <rect x="361" y="160" width="10" height="8" rx="2" class="art-lit"/><rect x="361" y="173" width="10" height="8" rx="2" class="art-lit"/>
      <rect x="361" y="186" width="10" height="8" rx="2" class="art-lit"/><rect x="361" y="199" width="10" height="8" rx="2" class="art-lit"/>
    </g>
    <g class="art-knob">
      <circle cx="420" cy="170" r="32"/><circle cx="420" cy="170" r="24"/><path d="M420 170v-17"/>
    </g>
    <path class="art-rule" d="M68 216h384" stroke-width="1.5" stroke-dasharray="2 7"/>
  </g>
</svg>`;

const cameraBodies = new Map([
  ['sony-a7-v', { model: 'ILCE-7M5/B', use: 'Follow fast action at up to 30 fps without viewfinder blackout.' }],
  ['canon-r6-iii', { model: '7084C002', use: 'Reframe 7K open-gate footage for vertical and widescreen edits.' }],
  ['nikon-z6-iii', { model: '1890', use: 'Record 6K/60p RAW video inside the camera.' }],
]);
const nord = 'nord-electro-7-hp';

function category(id: string) {
  if (cameraBodies.has(id)) return 'Full-frame camera · Body only';
  if (id === nord) return 'Stage keyboard · Hammer action';
  return 'Recording gear';
}

const matchPolicies = new Map([[nord, '<a href="https://www.guitarcenter.com/pages/low-price-guarantee" target="_blank" rel="noopener noreferrer">Guitar Center’s Low Price Guarantee (opens in a new tab)</a>']]);

function buyingGuide(id: string, available: Card[]) {
  if (id === nord) return `<aside class="buying-guide" aria-labelledby="guide-heading">
          <h2 id="guide-heading">Check the HP version</h2>
          <p>Look for “7 HP” or “7HP” and Kawai hammer action on the seller’s page. Both 73-key versions span six octaves.</p>
          <p>${matchPolicies.get(id)} requires the identical item in stock at an authorized US dealer. A foreign offer alone cannot establish eligibility. Keep the dated ad and ask the store to verify the match.</p>
        </aside>`;
  const camera = cameraBodies.get(id);
  if (!camera) return `<div class="hero-art" aria-hidden="true">${interfaceDrawing}</div>`;
  const alternatives = available.filter(card => cameraBodies.has(card.id) && card.id !== id);
  return `<aside class="buying-guide" aria-labelledby="guide-heading">
          <h2 id="guide-heading">Compare camera bodies</h2>
          <p>Look for model <strong>${camera.model}</strong> without a lens. If you switch systems, include the cost of replacing your lenses.</p>
          ${alternatives.map(other => `<p><a href="/cards/${encodeURIComponent(other.id)}">${escapeHtml(other.productName)}</a><br>${cameraBodies.get(other.id)!.use}</p>`).join('')}
        </aside>`;
}

function quoteGuide(id: string) {
  const camera = cameraBodies.get(id);
  if (camera) return `<p>Compare new body-only offers for <strong>${camera.model}</strong>. Keep lens kits, other models and used cameras separate. Confirm the seller and delivery date at checkout.</p>`;
  if (id !== nord) return '';
  return `<section class="buying-guide" aria-labelledby="quote-guide">
        <h2 id="quote-guide">Enter each Nord offer separately</h2>
        <ol>
          <li>Check the quote says Electro 7 HP with Kawai hammer action. Mark the waterfall version as a different configuration.</li>
          <li>Enter the seller’s total in USD. For an international offer, confirm shipping, taxes, duties and currency conversion fees. Leave the total blank until you know the final USD charge.</li>
          <li>Check ${matchPolicies.get(id)}. Show an authorized US dealer’s ad for the identical in-stock HP and its checkout price including shipping and handling. A foreign offer alone is insufficient.</li>
          <li>Add a separate Guitar Center row and select <strong>Proposed price match</strong>. Keep it at <strong>Needs confirmation</strong> until the store approves the price.</li>
        </ol>
      </section>`;
}

// `index` adds a link back to the card list. Set it when the catalog holds several cards.
export function renderReader(card: Card, mode: SourceMode, options: { catalog?: Card[]; index?: boolean; pilot?: boolean; claims?: boolean } = {}): string {
  const { id, productName, claim, sourceUrl, retailerUrl, merchant } = card;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(productName)} | Product.ai</title>
  <meta name="description" content="${escapeHtml(claim)}">
  ${themeColor}
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/client.js"></script>
</head>
<body>
  <div class="layout" data-reader data-card-id="${escapeHtml(id)}" data-mode="${mode}"${options.pilot ? ' data-pilot="true"' : ''}>
    <header class="masthead">
      ${wordmark}
      ${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}
    </header>

    <main>
      ${options.index ? '<nav class="index-nav" aria-label="Recommendations"><a class="index-link" href="/">All recommendations</a></nav>' : ''}
      <article class="recommendation" aria-labelledby="product-name">
        <div class="editorial">
          <p class="category">${category(id)}</p>
          <h1 id="product-name">${escapeHtml(productName)}</h1>
          <h2>Why we picked it</h2>
          <p class="claim">${escapeHtml(claim)}</p>
          <div class="actions recommendation-actions">
            <a class="action action-retailer" href="/cards/${encodeURIComponent(id)}/compare">Compare buying options</a>
            <a class="source" href="${escapeHtml(sourceUrl)}">Manufacturer specifications</a>
          </div>
        </div>
        ${buyingGuide(id, options.catalog ?? catalog)}
      </article>

      ${options.claims && mode === 'live' && !options.pilot ? `<section class="savings" aria-labelledby="claim-heading">
        <div class="savings-header">
          <div>
            <h2 id="claim-heading">Product claim</h2>
            <p id="claim-notice">This sends the statement under “Why we picked it” to Axioms for review.</p>
          </div>
          <button class="action action-retailer" id="check-claim" type="button" aria-describedby="claim-notice" aria-controls="claim-results" disabled>Check product claim</button>
        </div>
        <p class="status" id="claim-status" role="status"></p>
        <div id="claim-results"></div>
      </section>` : ''}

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
export function renderIndex(cards: Card[], mode: SourceMode, options: { shortlist?: boolean; discovery?: boolean } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Recommendations | Product.ai</title>
  <meta name="description" content="Compare recording gear, full-frame cameras and stage keyboards, then check offers and checkout totals.">
  ${themeColor}
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <div class="layout">
    <header class="masthead">
      ${wordmark}
      ${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}
    </header>
    <main>
      <div class="index-intro">
        <h1 class="index-heading">Recommendations</h1>
        <p>Choose a product to check its specifications, find store offers and compare checkout totals.</p>
        ${options.discovery ? '<div class="recommendation-actions"><a class="action action-check" href="/discover">Research any product or model</a></div>' : ''}
        ${options.shortlist ? `<a class="source" href="/shortlist">${mode === 'live' ? 'Compare products and check sellers' : 'Compare camera and MacBook configurations'}</a>` : ''}
      </div>
      <ul class="card-list">
        ${cards.map((card) => `<li class="card-entry">
          <span class="category">${category(card.id)}</span>
          <h2><a href="/cards/${encodeURIComponent(card.id)}">${escapeHtml(card.productName)}</a></h2>
          <p class="card-claim">${escapeHtml(card.claim)}</p>
          <p class="card-store">Check savings at ${escapeHtml(card.merchant)}</p>
        </li>`).join('')}
      </ul>
    </main>
  </div>
</body>
</html>`;
}

export function renderComparison(card: Card, mode: SourceMode, options: {
  automatic?: boolean;
  provider?: 'perplexity' | 'serper';
  advisor?: boolean;
  retailers?: boolean;
} = {}): string {
  const provider = options.provider === 'serper' ? 'Serper' : 'Perplexity Search';
  const product = escapeHtml(card.productName);
  const research = options.automatic ? `
      <section class="buying-research" aria-labelledby="buying-research-heading">
        <h2 id="buying-research-heading">Research buying options</h2>
        <p>Find listings and published retailer policies. Confirm the exact item, current stock, price and eligibility with the retailer.</p>
        ${mode === 'fixture' ? '<p><span class="fixture-label">Example data</span></p>' : ''}
        <noscript><p>Turn on JavaScript to research buying options.</p></noscript>
        <form id="automatic-comparison" data-card-id="${escapeHtml(card.id)}" data-mode="${mode}" hidden>
          <label>What matters to you?
            <textarea name="prompt" maxlength="600" rows="3" required${mode === 'live' ? ' aria-describedby="research-privacy"' : ''}>${escapeHtml(('Compare listings and alternatives for ' + card.productName + '.').slice(0, 600))}</textarea>
          </label>
          ${mode === 'live' ? `<p class="research-privacy muted" id="research-privacy">${provider} receives the model, any budget and condition filters, and your ZIP if provided for store policies. ${options.advisor ? 'Claude receives the priorities you enter. ' : ''}Leave out personal details. Camera and keyboard searches also check fixed retailer pages without sending your prompt or ZIP to those stores.</p>` : ''}
          <div class="research-actions">
            <label>US ZIP (optional)
              <input name="zip" type="text" inputmode="numeric" autocomplete="postal-code"${mode === 'live' ? ' aria-describedby="research-privacy"' : ''} pattern="[0-9]{5}" maxlength="5">
            </label>
            <button class="action action-check" type="submit">Find buying options</button>
          </div>
          <p class="research-status" role="status" aria-atomic="true"></p>
          <div class="research-results"></div>
        </form>
      </section>
      ${options.retailers && mode === 'live' ? `<section class="buying-research" aria-labelledby="retailer-heading">
        <h2 id="retailer-heading">Retailer prices and stock</h2>
        <p>Read public product pages where available. Open the seller links to confirm the model, delivery and checkout total. Prices in different currencies stay separate.</p>
        <button type="button" disabled id="check-retailers" class="action action-check" data-card-id="${escapeHtml(card.id)}" aria-controls="retailer-results">Check retailer pages</button>
        <p id="retailer-status" role="status"></p>
        <ul class="research-list" id="retailer-results"></ul>
      </section>` : ''}
      <h2>Compare your checkout quotes</h2>` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Compare buying options for ${product} | Product.ai</title>
  ${themeColor}
  <link rel="stylesheet" href="/style.css">
  <script type="module" src="/compare.js"></script>
</head>
<body>
  <div class="layout">
    <header class="masthead">${wordmark}${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}</header>
    <main class="comparison">
      <nav class="index-nav"><a class="index-link" href="/cards/${encodeURIComponent(card.id)}">Back to recommendation</a></nav>
      <h1>Compare buying options</h1>
      <h2>${product}</h2>
      ${research}
      ${quoteGuide(card.id)}
      <p>Enter checkout quotes for this exact configuration and condition. Include tax, shipping and required fees in each total. Your quotes stay in this tab.</p>
      <a class="source" href="${escapeHtml(card.retailerUrl)}" target="_blank" rel="noopener noreferrer" data-event="retailer_click">Check price at ${escapeHtml(card.merchant)} (opens in a new tab)</a>
      <noscript><p>Turn on JavaScript to compare quotes.</p></noscript>
      <form id="quote-comparison" data-card-id="${escapeHtml(card.id)}" hidden>
        <div class="quote-grid"></div>
        <button class="action action-retailer add-quote" type="button">Add a retailer</button>
        <label class="coverage"><input type="checkbox" name="protected"> Include extra protection</label>
        <button class="action action-check" type="submit">Compare quotes</button>
        <p class="quote-result" role="status"></p>
      </form>
      <template id="listing-estimate">
        <div class="estimate">
          <strong>Target · <span class="model">${product}</span></strong>
          <p class="listing-title"></p>
          <p class="evidence muted"></p>
          <p class="original"></p>
          <p class="estimate-only"></p>
          <label>Fulfillment<select name="origin">
            <option value="">Check with seller</option>
            <option value="us">Ships within the US</option>
            <option value="import">Import to the US</option>
          </select></label>
          <p>Estimate in <strong class="currency"></strong>. Use a decimal point, or a decimal comma for euros. Enter 0 for included charges.</p>
          <div class="costs">
            <label>Item price<input name="item" inputmode="decimal"></label>
            <label>Shipping<input name="shipping" inputmode="decimal"></label>
            <label>Destination tax<input name="tax" inputmode="decimal"></label>
            <label>Other fees<input name="fees" inputmode="decimal"></label>
            <label class="duty">Duty<input name="duty" inputmode="decimal"></label>
          </div>
          <div class="estimate-totals" role="status">
            <strong class="subtotal"></strong>
            <p class="missing"></p>
          </div>
          <div class="import-checks">
            <p>Verify US shipping eligibility, destination tax treatment (including VAT), duty, warranty and regional compatibility.</p>
            <p class="fx">Check the exchange rate and timestamp, plus conversion fees.</p>
            <label><input type="checkbox" name="importConfirmed"> I checked these import terms and the final USD charge.</label>
          </div>
          <button class="clear-estimate" type="button">Clear this option</button>
        </div>
      </template>
      <template id="quote-row">
        <fieldset class="quote">
          <legend></legend>
          <div class="checkout">
            <label>Retailer or seller<input name="seller" autocomplete="off" maxlength="100"></label>
            <label>Checkout total (USD)<input name="base" type="text" inputmode="decimal" placeholder="0.00" title="A dollar amount such as 2,799.99"></label>
            <label class="plan-field" hidden>Extra protection, including tax (USD)<input name="plan" type="text" inputmode="decimal" placeholder="Unknown" title="The extra amount added at checkout"></label>
            <label>Offer status<select name="eligibility">
              <option value="pending">Needs confirmation</option>
              <option value="confirmed">Exact item, available at this price</option>
              <option value="unavailable">Unavailable by my deadline</option>
              <option value="different">Different configuration or condition</option>
              <option value="excluded">Price or match ineligible</option>
            </select></label>
            ${matchPolicies.has(card.id) ? `<div class="match-fields">
              <label><input type="checkbox" name="match"> Proposed price match</label>
              <label hidden><input type="checkbox" name="approved"> The US seller approved this price match.</label>
            </div>` : ''}
          </div>
        </fieldset>
      </template>
    </main>
  </div>
</body>
</html>`;
}
