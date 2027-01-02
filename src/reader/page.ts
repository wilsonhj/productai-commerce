import type { Card, SourceMode } from '../contract.ts';
import { cards as catalog } from '../cards.ts';
import { photoFor } from './photos.ts';
import { escapeHtml } from './client.js';

// Each placement already names the model in adjacent text.
function productPhoto(card: Card) {
  const src = photoFor(card);
  return src ? `<div class="product-photo"><img src="${src}" alt="" decoding="async"></div>` : '';
}

const wordmark = '<a class="wordmark" href="/">Product<span>.ai</span></a>';

// Matches --canvas in each colour scheme, so the browser chrome blends with the masthead.
const themeColor = '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">\n  ' +
  '<meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)">';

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
  if (!camera) return '';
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
// `sellers` adds a link to the live seller check for this model. Set it only where that check runs.
export function renderReader(card: Card, mode: SourceMode, options: { catalog?: Card[]; index?: boolean; pilot?: boolean; claims?: boolean; sellers?: boolean } = {}): string {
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
            <a class="action action-check" href="/cards/${encodeURIComponent(id)}/compare">Compare buying options</a>
            ${options.sellers ? `<a class="action action-retailer" href="/shortlist?model=${encodeURIComponent(id)}#shortlist-research" aria-describedby="sellers-note">Compare sellers</a>` : ''}
            <a class="source" href="${escapeHtml(sourceUrl)}">Manufacturer specifications</a>
          </div>
          ${options.sellers ? '<p class="muted" id="sellers-note">Compare sellers finds listings, new or open box, and checks stock at reviewed stores. You approve each request before it’s sent.</p>' : ''}
        </div>
        ${productPhoto(card)}
      </article>

      ${options.claims && mode === 'live' && !options.pilot ? `<section class="savings" aria-labelledby="claim-heading">
        <div class="savings-header">
          <div class="claim-intro">
            <h2 id="claim-heading">Product claim</h2>
            <p id="claim-notice">Choosing the button sends this statement and manufacturer link to Axioms for review:</p>
            <p class="claim-sent" id="claim-sent">${escapeHtml(claim)} <a href="${escapeHtml(sourceUrl)}">${escapeHtml(sourceUrl)}</a></p>
          </div>
          <button class="action action-retailer" id="check-claim" type="button" aria-describedby="claim-notice claim-sent" aria-controls="claim-results" disabled>Check product claim</button>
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
      ${buyingGuide(id, options.catalog ?? catalog)}
    </main>
  </div>
</body>
</html>`;
}

// Lists the cards when the catalog holds more than one.
export function renderIndex(cards: Card[], mode: SourceMode, options: { shortlist?: boolean; discovery?: boolean; claims?: boolean } = {}): string {
  const featured = cards.find(card => card.id === 'nikon-z6-iii' && photoFor(card));
  const categories = new Map<string, number>();
  cards.forEach(({ id }, i) => {
    const name = category(id).split(' · ')[0];
    if (!categories.has(name)) categories.set(name, i);
  });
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
  <header class="layout masthead">
    ${wordmark}
    ${mode === 'live' && options.claims ? '<span class="claim-credit">Claim checks by Axioms.ai</span>' : ''}
    ${mode === 'fixture' ? '<span class="fixture-label">Example data</span>' : ''}
    <nav class="catalog-nav" aria-label="Product categories">
      ${Array.from(categories, ([name, i]) => `<a href="#pick-${i}">${name}</a>`).join('')}
    </nav>
    ${options.discovery ? '<a href="#recommendations" class="browse-link">Browse products</a>' : ''}
  </header>
  <main class="catalog">
    <section class="intro" aria-labelledby="intro-title">
      <div class="intro-copy">
        <p class="eyebrow">Buying tools</p>
        <p id="intro-title">Which offer is worth taking?</p>
        <p>Check the exact model, look for store offers and compare what you’ll pay at checkout.</p>
        <div class="actions">
          ${options.discovery ? '<a class="action" href="/discover">Research any product or model</a>' : '<a class="action" href="#recommendations">Browse products</a>'}
          ${options.shortlist ? `<a class="action" href="/shortlist">${mode === 'live' ? 'Compare products and check sellers' : 'Compare camera and MacBook configurations'}</a>` : ''}
        </div>
      </div>
      ${featured ? `<figure class="studio">
        <img src="${photoFor(featured)}" alt="Nikon Z6 III camera body" fetchpriority="high">
        <figcaption><span>Nikon Z6 III</span>Switching systems? Include the cost of replacing your lenses.</figcaption>
      </figure>` : ''}
    </section>
    <div class="layout" id="recommendations">
      <h1 class="index-heading">Recommendations</h1>
      <ul class="card-list">
        ${cards.map((card, i) => `<li class="card-entry" id="pick-${i}">
          ${productPhoto(card)}
          <span class="category">${category(card.id)}</span>
          <h2><a href="/cards/${encodeURIComponent(card.id)}">${escapeHtml(card.productName)}</a></h2>
          <p class="card-claim">${escapeHtml(card.claim)}</p>
          <p class="card-store">Check savings at ${escapeHtml(card.merchant)}</p>
        </li>`).join('')}
      </ul>
    </div>
  </main>
</body>
</html>`;
}

// The longest research request the server accepts.
const promptLimit = 600;

// The form stays hidden until compare.js can handle it. Print keeps only .research-results, a direct child of the form.
function researchSection(card: Card, mode: SourceMode, provider: string, advisor = false) {
  const live = mode === 'live';
  const describedBy = live ? ' aria-describedby="research-privacy"' : '';
  const prompt = `Find listings and alternatives for ${card.productName}.`.slice(0, promptLimit);
  return `<section aria-labelledby="buying-research-heading" class="buying-research">
        <h2 id="buying-research-heading">Research buying options</h2>
        <p>Look up listings and the policies retailers publish. Before you buy, ask the retailer to confirm the exact item, its stock and price, and whether you are eligible.</p>
        ${live ? '' : '<span class="fixture-label">Example data</span>'}
        <noscript><p>This search runs in your browser and needs JavaScript. Without it, use the retailer link below.</p></noscript>
        <form id="automatic-comparison" data-card-id="${escapeHtml(card.id)}" data-mode="${mode}" hidden>
          <label for="research-prompt">What matters to you?</label>
          <textarea id="research-prompt" name="prompt" required maxlength="${promptLimit}" rows="3"${describedBy}>${escapeHtml(prompt)}</textarea>
          ${live ? `<p class="research-privacy muted" id="research-privacy">${provider} receives the model, any budget and condition filters, and your ZIP if provided for store policies. ${advisor ? 'Claude receives the priorities you enter. ' : ''}Leave out personal details. Camera and keyboard searches also check fixed retailer pages without sending your prompt or ZIP to those stores.</p>` : ''}
          <div class="research-actions">
            <label>US ZIP (optional)
              <input name="zip" type="text" inputmode="numeric" autocomplete="postal-code"${describedBy} pattern="[0-9]{5}" maxlength="5">
            </label>
            <button type="submit" class="action action-check">Find buying options</button>
          </div>
          <p role="status" aria-atomic="true" class="research-status"></p>
          <div class="research-results"></div>
        </form>
      </section>`;
}

export function renderComparison(card: Card, mode: SourceMode, options: {
  automatic?: boolean;
  provider?: 'perplexity' | 'serper';
  advisor?: boolean;
  retailers?: boolean;
} = {}): string {
  const provider = options.provider === 'serper' ? 'Serper' : 'Perplexity Search';
  const product = escapeHtml(card.productName);
  const research = options.automatic ? `${researchSection(card, mode, provider, options.advisor)}
      ${options.retailers && mode === 'live' ? `<section class="buying-research" aria-labelledby="retailer-heading">
        <h2 id="retailer-heading">Retailer prices and stock</h2>
        <p>Read public product pages where available. Open the seller links to confirm the model, delivery and checkout total. Prices in different currencies stay separate.</p>
        <button type="button" disabled id="check-retailers" class="action action-check" data-card-id="${escapeHtml(card.id)}" aria-controls="retailer-results">Check retailer pages</button>
        <p id="retailer-status" role="status"></p>
        <ul class="research-list" id="retailer-results"></ul>
      </section>` : ''}
      <h2 class="quote-heading">Compare your checkout quotes</h2>` : '';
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
      <div class="worksheet-intro">
        <div>
          <h1>Compare buying options</h1>
          <h2>${product}</h2>
          ${mode === 'fixture' ? '<p class="print-only">Example data</p>' : ''}
        </div>
        ${productPhoto(card)}
      </div>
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
        <p class="compared-at"></p>
      </form>
      <template id="listing-estimate">
        <div class="estimate">
          <strong>Target · <span class="model">${product}</span></strong>
          <p class="listing-title"></p>
          <p class="evidence muted"></p>
          <p class="original"></p>
          <p class="price-change" role="status"></p>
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
            <label>Retailer or seller<input name="seller" autocomplete="off" maxlength="100" placeholder=" "></label>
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
