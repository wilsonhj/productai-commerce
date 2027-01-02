import { liveCatalog } from '../shortlist/catalog.ts';
import { targets } from '../shortlist/check-targets.ts';
import { sellerId } from '../shortlist/stock.ts';
import { cards } from '../cards.ts';
import { photoFor } from './photos.ts';

function catalogData() {
  const stores = new Map<string, { name: string; pages: Record<string, string> }>();
  for (const card of cards) {
    for (const market of ['US', 'DE', 'GB']) {
      for (const target of targets(card, market)) {
        const name = new URL(target.url).hostname.replace(/^www\./, '');
        const id = sellerId(target.url);
        const store = stores.get(id) ?? { name, pages: {} as Record<string, string> };
        store.pages[card.id] = target.url;
        stores.set(id, store);
      }
    }
  }
  return JSON.stringify({
    groups: liveCatalog.map(({ id, title, defaultCandidateIds, create }) => ({ id, title, defaultCandidateIds, decision: create() })),
    photos: Object.fromEntries(cards.map(card => [card.id, photoFor(card)])),
    stores: [...stores].map(([id, store]) => ({ id, ...store })),
  }).replaceAll('<', '\\u003c');
}

export function renderShortlist(live = false, discovery = false): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shortlist | Product.ai</title>
  <meta name="description" content="Compare exact product configurations and review seller quotes.">
  <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)">
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/reader/shortlist.css">
  <link rel="stylesheet" href="/reader/shortlist-quotes.css">
  ${live ? '<link rel="stylesheet" href="/reader/shortlist-live.css">' : ''}
  <script type="module" src="/reader/shortlist.js"></script>
</head>
<body>
  <div class="layout shortlist" data-shortlist>
    <header class="masthead">
      <a class="wordmark" href="/">Product<span>.ai</span></a>
      ${discovery ? '<a class="source" href="/discover">Research any product or model</a>' : ''}
      ${live ? '' : '<span class="fixture-label">Example data</span>'}
    </header>
    <main>
      <section class="shortlist-intro" aria-labelledby="shortlist-title">
        <div>
          <p class="category">${live ? 'Local research' : 'Example comparison'}</p>
          <h1 id="shortlist-title" tabindex="-1">Product shortlist</h1>
          <p class="shortlist-lead">Select a feature to see its source. Pin a baseline to compare models, then review seller quotes.</p>
        </div>
        <div class="shortlist-examples">
          <p id="shortlist-example-label" class="shortlist-label">${live ? 'Choose a product group' : 'Choose an example'}</p>
          <div role="group" aria-labelledby="shortlist-example-label">
            ${live ? liveCatalog.map(({ id, title }, index) =>
              `<button class="shortlist-example" type="button" data-example="${id}" aria-pressed="${index === 0}" disabled>${title}</button>`).join('') : `
            <button class="shortlist-example" type="button" data-example="cameras" aria-pressed="true" disabled>Cinema camera rig</button>
            <button class="shortlist-example" type="button" data-example="macbooks" aria-pressed="false" disabled>MacBook for AI</button>`}
          </div>
          <p class="shortlist-privacy">${live ? 'Preview each seller check before sharing anything. Quotes stay on this computer.' : 'Changes stay in this tab. Comparing quotes sends them to your local server.'}</p>
        </div>
      </section>
      <noscript><p class="shortlist-panel">Turn on JavaScript to use the shortlist.</p></noscript>

      <p class="shortlist-panel" id="shortlist-handoff" hidden></p>
      <div id="shortlist-workspace" class="shortlist-workspace" hidden>
        <section class="shortlist-panel shortlist-comparison" aria-labelledby="shortlist-compare-title">
          <div class="shortlist-panel-header">
            <h2 id="shortlist-compare-title" tabindex="-1">Compare configurations</h2>
            <div class="shortlist-toolbar">
              <div class="actions">
                <button class="action action-check" type="button" data-action="open-add">Add configurations</button>
                <button class="action action-retailer" type="button" data-action="clear">Clear shortlist</button>
              </div>
              <div class="shortlist-filters">
                <label class="shortlist-switch" for="shortlist-differences">
                  <input type="checkbox" id="shortlist-differences">Only differences
                </label>
                ${live ? '<a href="#shortlist-research" id="research-link" class="shortlist-text-button">Check sellers</a>' : ''}
                <a href="#shortlist-quotes" class="shortlist-text-button" id="shortlist-quote-link">Seller quotes</a>
                <a href="#shortlist-requirements-title" class="shortlist-text-button">Requirements</a>
                <button type="button" class="shortlist-text-button" data-action="share">Copy link</button>
              </div>
            </div>
            <p id="shortlist-link-note" role="status"></p>
          </div>
          <div class="shortlist-stage">
            <div class="shortlist-peer" id="shortlist-peer-wrap" hidden>
              <label for="shortlist-peer">Compare with baseline</label>
              <select id="shortlist-peer"></select>
            </div>
            <div id="shortlist-comparison-content"></div>
          </div>
        </section>
        <section class="shortlist-panel shortlist-requirements" aria-labelledby="shortlist-requirements-title">
          <h2 id="shortlist-requirements-title" tabindex="-1">Your requirements</h2>
          <p>Choose which requirements to compare.</p>
          <div id="shortlist-requirements"></div>
          <a class="source" href="#shortlist-compare-title">Back to comparison</a>
        </section>
        ${live ? `<script id="reviewed-catalog" type="application/json">${catalogData()}</script>
          <section class="shortlist-panel" id="shortlist-research" aria-labelledby="research-heading" tabindex="-1" hidden></section>` : ''}
        <section class="shortlist-panel" id="shortlist-quotes" tabindex="-1" aria-labelledby="quotes-title" hidden>
          <h2 id="quotes-title">Seller quotes</h2>
          <p>Compare written offers for the same configuration and condition. Only “Compare quotes” sends entries to your local server. Nothing is ordered or reserved.</p>
          <div id="quote-controls"></div>
          <p id="quote-status" role="status"></p>
          <div id="quote-editor"></div>
          <div id="quote-results"></div>
          <a class="source" href="#shortlist-compare-title">Back to comparison</a>
        </section>
      </div>
      <p id="shortlist-status" class="shortlist-visually-hidden" role="status"></p>
    </main>
    <dialog class="shortlist-dialog" aria-labelledby="shortlist-dialog-title" id="shortlist-dialog">
      <div class="shortlist-dialog-head">
        <h2 id="shortlist-dialog-title"></h2>
        <button class="action action-retailer" type="button" data-action="close-dialog" autofocus>Close</button>
      </div>
      <div class="shortlist-dialog-body" id="shortlist-dialog-content"></div>
    </dialog>
  </div>
</body>
</html>`;
}
