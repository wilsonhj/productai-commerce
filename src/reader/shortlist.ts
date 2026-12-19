export function renderShortlist(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shortlist | Product.ai</title>
  <meta name="description" content="Compare exact product configurations with two local shopping examples.">
  <meta name="theme-color" content="#eef2f6" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#10151e" media="(prefers-color-scheme: dark)">
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/reader/shortlist.css">
  <link rel="stylesheet" href="/reader/shortlist-quotes.css">
  <script type="module" src="/reader/shortlist.js"></script>
</head>
<body>
  <div class="layout shortlist" data-shortlist>
    <header class="masthead">
      <a class="wordmark" href="/">Product<span>.ai</span></a>
      <span class="fixture-label">Example data</span>
    </header>
    <main>
      <section class="shortlist-intro" aria-labelledby="shortlist-title">
        <div>
          <h1 id="shortlist-title">Product shortlist</h1>
          <p class="shortlist-lead">Compare configurations and requirements, then review written seller quotes.</p>
        </div>
        <div class="shortlist-examples">
          <p id="shortlist-example-label" class="shortlist-label">Choose an example</p>
          <div role="group" aria-labelledby="shortlist-example-label">
            <button class="shortlist-example" type="button" data-example="cameras" aria-pressed="true" disabled>Cinema camera rig</button>
            <button class="shortlist-example" type="button" data-example="macbooks" aria-pressed="false" disabled>MacBook for AI</button>
          </div>
          <p class="shortlist-privacy">Changes stay in this tab. Comparing quotes sends them to your local server.</p>
        </div>
      </section>
      <noscript><p class="shortlist-panel">Turn on JavaScript to use the shortlist.</p></noscript>

      <div id="shortlist-workspace" class="shortlist-workspace" hidden>
        <section class="shortlist-panel shortlist-comparison" aria-labelledby="shortlist-compare-title">
          <div class="shortlist-panel-header">
            <h2 id="shortlist-compare-title">Compare configurations</h2>
            <div class="shortlist-toolbar">
              <div class="actions">
                <button class="action action-check" type="button" data-action="open-add">Add configurations</button>
                <button class="action action-retailer" type="button" data-action="clear">Clear shortlist</button>
              </div>
              <div class="shortlist-filters">
                <label class="shortlist-switch" for="shortlist-differences">
                  <input type="checkbox" id="shortlist-differences">Only differences
                </label>
                <a href="#shortlist-quotes" class="shortlist-text-button" id="shortlist-quote-link">Seller quotes</a>
                <a href="#shortlist-requirements-title" class="shortlist-text-button">Requirements</a>
              </div>
            </div>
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
        </section>
        <section class="shortlist-panel" id="shortlist-quotes" tabindex="-1" aria-labelledby="quotes-title" hidden>
          <h2 id="quotes-title">Seller quotes</h2>
          <p>Compare written offers for the same configuration and condition. Only “Compare quotes” sends entries to your local server. Nothing is ordered or reserved.</p>
          <div id="quote-controls"></div>
          <p id="quote-status" role="status"></p>
          <div id="quote-editor"></div>
          <div id="quote-results"></div>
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
