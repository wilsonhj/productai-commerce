const providers = { search: 'Perplexity Search', claim: 'Axioms Truth Graph', retailers: 'Retailer page' };
const scopes = { policy: 'Pickup policy', product: 'Product discovery', claim: 'Manufacturer claim', online: 'Online inventory' };
const errors = {
  expired: 'This preview has changed or expired. Preview the requests again.',
  busy: 'A check is already in progress. Try again after it finishes.',
  allowance_used: 'The check allowance has been used. Continue with a written quote.',
};

function text(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function link(url, label) {
  const target = URL.parse(url);
  if (!target || target.protocol !== 'https:' || target.username || target.password) return '';
  return `<a href="${text(url)}" target="_blank" rel="noreferrer noopener">${text(label ?? target.hostname)}</a>`;
}

function when(date) {
  return text(new Date(date).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' }));
}

export function renderPreview({ requests, manual, expiresAt }) {
  const count = requests.length;
  const notes = manual.map(note => `<p>${text(note)}</p>`).join('');
  if (!count) return notes;
  return `<h3>Review before sending</h3>
    <p>Up to ${count} ${count === 1 ? 'request' : 'requests'} for this configuration. Expires ${when(expiresAt)}.</p>
    <ol>${requests.map(request => `<li>
      <strong>${providers[request.provider]}</strong> · ${scopes[request.scope]}
      <code>${text(request.method)} ${text(request.url)}</code>
      ${request.sku ? `<span>SKU ${text(request.sku)} · No shopper fields</span>` : ''}
      ${Object.entries(request.fields).map(([key, value]) =>
        `<div><strong>${text(key)}</strong> <span>${text(value)}</span></div>`).join('')}
    </li>`).join('')}</ol>
    ${requests.some(r => r.provider === 'claim') ? '<p>One Axioms tool call may also connect and disconnect at the same host.</p>' : ''}
    ${notes}
    <div class="actions">
      <button type="button" class="action action-check" data-approve>Approve and check once</button>
      <button type="button" class="action action-retailer" data-cancel>Cancel</button>
    </div>`;
}

function finding(item) {
  const conditions = [item.text, item.plainTruth, item.condition, item.qualifier, item.whatWouldChange].filter(Boolean);
  const expiry = Date.parse(item.reuseUntil);
  const validity = !Number.isFinite(expiry) ? 'No reuse date supplied' :
    `${expiry <= Date.now() ? 'Expired' : 'Reuse until'} · ${when(item.reuseUntil)}`;
  return `<p><strong>${text(item.state)}</strong> · ${conditions.map(text).join(' · ')}</p><small>${validity}</small>`;
}

export function renderEvidence(result) {
  const { provider, scope, claim, listing, leads } = result;
  let detail = '';
  if (listing) {
    detail = `<p>${listing.stock === 'in_stock' ? 'Listed in stock online' : 'Listed sold out online'} · SKU ${text(result.sku)}</p>
      <p>Page checked ${when(listing.checkedAt)}. The seller’s last update time is unknown. Call to confirm pickup.</p>`;
  } else if (claim?.claims) {
    detail = claim.claims.map(finding).join('');
  } else if (leads) {
    detail = leads.length ? `<p>Leads to verify · ${leads.map(url => link(url)).join(' · ')}</p>` :
      '<p>No matching reviewed links. Check the seller directly.</p>';
  } else if (result.status === 'pending') {
    detail = `<p>Pending. Preview again after ${Number(claim.retryAfterSeconds)} seconds to request an update.</p>`;
  } else {
    detail = `<p>Unverified · ${text(result.status.replaceAll('_', ' '))}. Check the source directly.</p>`;
  }
  return `<article><strong>${providers[provider]}</strong> · ${scopes[scope]}
    ${provider === 'retailers' ? ' · ' + link(result.url) : ''}
    ${detail}<small>Checked by Commerce · ${when(result.retrievedAt)}</small></article>`;
}

async function post(action, body) {
  const response = await fetch('/api/shortlist/' + action, {
    method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const markup = `
  <h2 id="research-heading">Check sellers</h2>
  <p>Choose one shortlisted configuration and a seller market. Preview exactly what each provider will receive.</p>
  <form autocomplete="off">
    <div class="quote-grid">
      <label>Configuration to check<select name="candidate" required></select></label>
      <label>Seller market<select name="market">
        <option value="US">United States</option><option value="DE">Germany</option>
        <option value="GB">United Kingdom</option><option value="CA">Canada</option>
      </select></label>
      <label>Fulfillment to check<select name="intent"><option value="shipping">Shipping</option><option value="pickup">Store pickup</option></select></label>
    </div>
    <fieldset>
      <legend>Sources</legend>
      <label><input type="checkbox" name="providers" value="search" checked> Perplexity Search</label>
      <label><input type="checkbox" name="providers" value="retailers" checked> Retailer stock</label>
      <label><input type="checkbox" name="providers" value="claim"> Axioms product claim</label>
    </fieldset>
    <div data-pickup hidden>
      <label><input type="checkbox" name="share"> Include a ZIP in the pickup policy search only</label>
      <label hidden>US ZIP <input type="text" name="zip" pattern="[0-9]{5}" maxlength="5" inputmode="numeric" required disabled></label>
    </div>
    <p data-source></p>
    <button type="submit" class="action action-retailer">Preview requests</button>
  </form>
  <p role="status" tabindex="-1"></p>
  <div data-preview tabindex="-1"></div>
  <div data-results></div>`;

export function initResearch(root, quotes) {
  root.innerHTML = markup;
  const form = root.querySelector('form');
  const { candidate, market, intent, share, zip } = form.elements;
  const preview = root.querySelector('[data-preview]');
  const status = root.querySelector('[role=status]');
  const results = root.querySelector('[data-results]');
  const submit = form.querySelector('button');
  const retailer = form.querySelector('[value=retailers]');
  const search = form.querySelector('[value=search]');
  const history = new Map();
  let entries = [];
  let version = 0;
  let pending;
  let timer;
  const current = () => entries.find(entry => entry.candidate.id === candidate.value);
  const key = () => [candidate.value, market.value, intent.value].join('/');

  function reset() {
    ++version;
    clearTimeout(timer);
    if (pending) void post('cancel', { approval: pending.approval }).catch(() => {});
    pending = null;
    preview.replaceChildren();
    status.textContent = '';
    results.replaceChildren();
    submit.disabled = false;
  }

  function configure() {
    reset();
    const item = current()?.candidate;
    const pickup = intent.value === 'pickup';
    retailer.disabled = pickup || item?.condition !== 'new';
    if (retailer.disabled) retailer.checked = false;
    const canShare = pickup && market.value === 'US' && search.checked;
    root.querySelector('[data-pickup]').hidden = !canShare;
    if (!canShare) share.checked = false;
    zip.disabled = !canShare || !share.checked;
    zip.parentElement.hidden = zip.disabled;
    if (zip.disabled) zip.value = '';
    const source = item?.observations.find(o => o.requirementId === 'claim')?.evidence?.url;
    root.querySelector('[data-source]').innerHTML = link(source, 'Manufacturer source') +
      (item?.condition === 'open-box' ? ' · Research only until a specific store unit is identified.' : '');
    const old = history.get(key());
    if (old) results.innerHTML = old;
  }

  function sync(next) {
    if (next.length === entries.length && entries.every((entry, i) => entry === next[i])) return;
    const previous = candidate.value;
    entries = next;
    root.hidden = !next.length;
    document.querySelector('#research-link').hidden = root.hidden;
    for (const saved of history.keys()) {
      if (!entries.some(e => saved.startsWith(e.candidate.id + '/'))) history.delete(saved);
    }
    candidate.replaceChildren(...entries.map(({ candidate: c, hardware }) =>
      new Option(hardware.name + (c.condition === 'new' ? ' · New' : ' · Open box'), c.id)));
    if (next.some(e => e.candidate.id === previous)) candidate.value = previous;
    configure();
  }

  function fail(error, revision) {
    if (revision !== version) return;
    submit.disabled = false;
    status.textContent = errors[error.message] ?? 'This check could not finish. Keep your written quotes and verify directly.';
    status.focus();
  }

  form.addEventListener('input', configure);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    reset();
    const { hardwareGroupId, condition } = current().candidate;
    const providers = new FormData(form).getAll('providers');
    if (!providers.length) {
      status.textContent = 'Select at least one source.';
      return;
    }
    const request = { cardId: hardwareGroupId, version, market: market.value, condition, intent: intent.value,
      providers, ...(!zip.disabled && { zip: zip.value }) };
    submit.disabled = true;
    status.textContent = 'Preparing your preview on this computer…';
    try {
      const data = await post('preview', request);
      if (request.version !== version) {
        if (data.approval) void post('cancel', { approval: data.approval }).catch(() => {});
        return;
      }
      submit.disabled = false;
      status.textContent = 'No provider contacted.';
      preview.innerHTML = renderPreview(data);
      preview.focus();
      if (!data.approval) return;
      pending = { ...request, approval: data.approval };
      timer = setTimeout(() => {
        reset();
        status.textContent = errors.expired;
      }, Math.max(0, Date.parse(data.expiresAt) - Date.now()));
    } catch (error) { fail(error, request.version); }
  });

  preview.addEventListener('click', async event => {
    if (event.target.matches('[data-cancel]')) {
      reset();
      submit.focus();
    } else if (event.target.matches('[data-approve]') && pending) {
      const request = pending;
      const id = candidate.value;
      pending = null;
      clearTimeout(timer);
      preview.replaceChildren();
      submit.disabled = true;
      status.textContent = 'Checking the approved sources…';
      status.focus();
      try {
        const answer = await post('check', request);
        if (request.version !== version || answer.version !== version || id !== candidate.value ||
            answer.cardId !== request.cardId) return;
        submit.disabled = false;
        const rows = answer.results;
        for (const row of rows) {
          if (row.listing?.stock !== 'out_of_stock') continue;
          const storeId = new URL(row.url).hostname.replace(/^www\./, '').replaceAll('.', '-');
          quotes.invalidate(id, q => q.storeId === storeId && q.method === 'delivery' &&
            Date.parse(q.stockAt) <= Date.parse(row.listing.checkedAt));
        }
        const stale = rows.some(row => ['unavailable', 'timeout', 'rate_limited'].includes(row.status));
        const prior = stale && history.get(key());
        const output = rows.map(renderEvidence).join('');
        results.innerHTML = output + (prior ? '<details><summary>Earlier results · stale, verify again</summary>' + prior + '</details>' : '');
        if (!stale || !prior) history.set(key(), output);
        status.textContent = 'Check complete. Verify any price and availability directly with the seller.';
      } catch (error) { fail(error, request.version); }
    }
  });
  return { sync };
}
