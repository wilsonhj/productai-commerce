import { supersedesStock } from './stock.js';

const providers = { search: 'Perplexity Search', claim: 'Axioms Truth Graph', retailers: 'Retailer page' };
const scopes = { policy: 'Pickup policy', product: 'Product discovery', claim: 'Manufacturer claim', online: 'Online inventory' };
const errors = {
  expired: 'This preview has changed or expired. Preview the requests again.',
  busy: 'A check is already in progress. Try again after it finishes.',
  allowance_used: 'The check allowance has been used. Continue with a written quote.',
};

// A seller page that gave no stock observation. None of these means the item is out of stock.
const misses = {
  not_loaded: 'Could not get a current copy of the seller page.',
  // Includes pages that state another status, such as a preorder.
  not_stated: 'The page loaded, but gave no in-stock or sold-out status this check can read.',
  unconfirmed: 'The page loaded, but stock could not be confirmed for this model.',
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
  const count = requests.filter(request => !request.reused).length;
  const notes = manual.map(note => `<p>${text(note)}</p>`).join('');
  if (!requests.length) return notes;
  const sent = count ? `Up to ${count} ${count === 1 ? 'request' : 'requests'} for this configuration.` : 'Nothing will be sent.';
  return `<h3>Review before ${count ? 'sending' : 'showing'}</h3>
    <p>${sent} Expires ${when(expiresAt)}.</p>
    <ol>${requests.map(request => `<li>
      <strong>${providers[request.provider]}</strong> · ${scopes[request.scope]}
      ${request.reused ? `<span>Saved answer from ${when(request.reused)}. Nothing is sent.</span>` : `
      <code>${text(request.method)} ${text(request.url)}</code>
      ${request.sku ? `<span>SKU ${text(request.sku)} · No shopper fields</span>` : ''}
      ${Object.entries(request.fields).map(([key, value]) =>
        `<div><strong>${text(key)}</strong> <span>${text(value)}</span></div>`).join('')}`}
    </li>`).join('')}</ol>
    ${requests.some(r => r.provider === 'claim' && !r.reused) ? '<p>One Axioms tool call may also connect and disconnect at the same host.</p>' : ''}
    ${notes}
    <div class="actions">
      <button type="button" class="action action-check" data-approve>${count ? 'Approve and check once' : 'Show the saved answer'}</button>
      <button type="button" class="action action-retailer" data-cancel>Cancel</button>
    </div>`;
}

const day = 86_400_000;
const observation = row => Date.parse(row.listing.observedAt ?? row.listing.checkedAt);

// Said of one statement, or of a whole answer that graded none for this reason.
const noRecord = 'Not graded: Axioms did not read a product record for this statement. This says nothing against it.';

function finding(item, now) {
  const conditions = [item.text, item.plainTruth, item.condition, item.qualifier, item.whatWouldChange].filter(Boolean);
  const expiry = Date.parse(item.reuseUntil);
  const expired = expiry <= now;
  const validity = !Number.isFinite(expiry) ? 'No reuse date supplied' :
    `${expired ? 'Expired' : 'Reuse until'} · ${when(item.reuseUntil)}`;
  const grade = item.needs === 'product_record' ? noRecord : text(item.state);
  return `<p><strong>${expired ? 'Recheck this claim' : grade}</strong> · ${conditions.map(text).join(' · ')}</p><small>${validity}</small>`;
}

function ungraded(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return '';
  const [subject, object] = count === 1 ? ['statement from this claim, so it is', 'it'] : ['statements from this claim, so they are', 'them'];
  return `<p>Axioms could not grade ${count} more ${subject} not listed. This says nothing for or against ${object}.</p>`;
}

export function renderEvidence(result, now = Date.now(), outdated = false) {
  const { provider, scope, claim, listing, leads } = result;
  let detail = '';
  if (listing) {
    const soldOut = listing.stock === 'out_of_stock';
    const stale = outdated || now - observation(result) >= day;
    const label = stale ? 'Stale · previously ' + (soldOut ? 'sold out' : 'in stock') :
      soldOut ? 'Listed sold out online' : 'Listed in stock online';
    detail = `<p>${label} · SKU ${text(result.sku)}</p>
      <p>Page evidence as of ${when(observation(result))}. The seller’s last inventory update is unknown. Call to confirm pickup.</p>`;
  } else if (claim?.claims) {
    detail = claim.claims.map(item => finding(item, now)).join('') + ungraded(claim.unresolved);
  } else if (claim?.needs === 'product_record') {
    detail = `<p>${noRecord}</p>`;
  } else if (leads) {
    detail = leads.length ? `<p>Leads to verify · ${leads.map(url => link(url)).join(' · ')}</p>` :
      '<p>No matching reviewed links. Check the seller directly.</p>';
  } else if (result.status === 'pending') {
    detail = `<p>Pending. Preview again after ${Number(claim.retryAfterSeconds)} seconds to request an update.</p>`;
  } else if (Object.hasOwn(misses, result.page)) {
    detail = `<p>${misses[result.page]} Check with the seller.</p>`;
  } else {
    const why = result.status === 'unavailable' ? 'the check could not be completed' : result.status.replaceAll('_', ' ');
    detail = `<p>Unverified · ${text(why)}. Check the source directly.</p>`;
  }
  return `<article><strong>${providers[provider]}</strong> · ${scopes[scope]}
    ${provider === 'retailers' ? ' · ' + link(result.url) : ''}
    ${detail}<small>${claim?.reused ? 'Previous answer reused · ' : ''}Checked by Commerce · ${when(result.retrievedAt)}</small></article>`;
}

// Keep one dated observation per source. A failed refresh never changes its age.
export function updateEvidence(previous, rows) {
  const sources = new Map(previous.map(item => [item.id, item]));
  for (const row of rows) {
    const id = row.scope + ':' + row.url;
    const prior = sources.get(id)?.last;
    const newer = row.listing && supersedesStock(observation(row), row.listing.stock,
      prior && { time: observation(prior), stock: prior.listing.stock });
    const last = newer ? row : prior;
    sources.set(id, { id, row, last });
  }
  return [...sources.values()];
}

export function renderHistory(items, now = Date.now()) {
  return items.map(({ row, last, stale }) => {
    if (!last) return renderEvidence(row, now);
    if (row.listing && observation(row) === observation(last)) return renderEvidence(last, now, stale);
    const note = last.listing.stock === 'out_of_stock' ? 'sold out' : 'in stock';
    const warning = `<p>Stale · formerly ${note} as of ${when(observation(last))}. Recheck with this seller.</p>`;
    return renderEvidence({ ...row, listing: undefined, status: row.listing ? 'older observation' : row.status }, now) + warning;
  }).join('');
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

const choices = { condition: ['new', 'open-box'], market: ['US', 'DE', 'GB', 'CA'], fulfillment: ['shipping', 'pickup'] };

/**
 * What a guide's link asks for, from its public model ID and optional choices. Null without a model. Nothing
 * else in the address is read, and a choice this page does not offer becomes the default and is reported.
 */
export function readHandoff(search, groups) {
  const query = new URLSearchParams(search);
  const models = query.getAll('model');
  if (!models.length) return null;
  const [cardId] = models;
  const group = models.length === 1 && groups.find(({ decision }) => decision.candidates.some(c => c.hardwareGroupId === cardId));
  if (!group) return { unknown: true };
  let adjusted = false;
  const pick = name => {
    const values = query.getAll(name);
    if (values.length === 1 && choices[name].includes(values[0])) return values[0];
    if (values.length) adjusted = true;
    return choices[name][0];
  };
  return { groupId: group.id, cardId, condition: pick('condition'), market: pick('market'), intent: pick('fulfillment'), adjusted };
}

const markup = `
  <h2 id="research-heading">Check sellers</h2>
  <p>Choose one shortlisted configuration and a seller market. Preview exactly what each provider will receive.</p>
  <p data-guide hidden></p>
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

export function initResearch(root, quotes, stores) {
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

  let refreshTimer;
  function displayHistory() {
    clearTimeout(refreshTimer);
    const items = history.get(key()) ?? [];
    const now = Date.now();
    results.innerHTML = renderHistory(items, now);
    const deadlines = items.flatMap(({ row }) => row.listing ? [observation(row) + day] :
      row.claim?.claims?.map(item => Date.parse(item.reuseUntil)) ?? []);
    const next = Math.min(...deadlines.filter(at => at > now));
    if (Number.isFinite(next)) refreshTimer = setTimeout(displayHistory, Math.min(next - now, day));
  }

  // A newer approval can reach this tab before an older HTTP reply. A late
  // observation may remain in history but it cannot clear that stale flag.
  const stockRuns = new Map();
  function suspend(scope, sellerIds) {
    if (sellerIds.length) stockRuns.set(scope, (stockRuns.get(scope) ?? 0) + 1);
    const [id] = scope.split('/');
    const finish = quotes.beginStockCheck(id, sellerIds);
    const pages = stores.filter(store => sellerIds.includes(store.id)).map(store => store.pages[id]);
    const prior = history.get(scope) ?? [];
    history.set(scope, prior.map(item => item.row.scope === 'online' && pages.includes(item.row.url)
      ? { ...item, stale: true } : item));
    displayHistory();
    return finish;
  }

  // Tabs share the reader's server-side sellout history. Send only public
  // catalog identifiers, never a quote, a ZIP, an approval or a provider reply.
  const channel = new BroadcastChannel('commerce-shortlist-stock');
  const otherChecks = new Map();
  channel.onmessage = ({ data }) => {
    if (data?.ended) return otherChecks.get(data.ended)?.();
    if (typeof data?.scope !== 'string' || !Array.isArray(data.sellers) || !data.run) return;
    const finish = suspend(data.scope, data.sellers);
    // A closing tab may never announce completion. Retire the old result
    // permanently, but allow another server comparison after the deadline.
    const release = () => {
      clearTimeout(timeout);
      otherChecks.delete(data.run);
      finish(new Map());
    };
    const timeout = setTimeout(release, 30_000);
    otherChecks.set(data.run, release);
  };

  function reset() {
    ++version;
    clearTimeout(timer);
    if (pending) void post('cancel', { approval: pending.request.approval }).catch(() => {});
    pending = null;
    preview.replaceChildren();
    status.textContent = '';
    submit.disabled = false;
  }

  let selection;
  function configure(event) {
    reset();
    const item = current()?.candidate;
    const pickup = intent.value === 'pickup';
    retailer.disabled = pickup || item?.condition !== 'new';
    if (retailer.disabled) retailer.checked = false;
    const canShare = pickup && market.value === 'US' && search.checked;
    root.querySelector('[data-pickup]').hidden = !canShare;
    // Postal consent belongs to one configuration and market. Never retain
    // a location-specific lead after a reset, even in an inactive panel.
    if (!canShare || selection !== key()) share.checked = false;
    if (selection !== key() || !canShare || event?.target === share || event?.target === zip) {
      for (const [scope, items] of history) {
        history.set(scope, items.filter(({ row }) => row.scope !== 'policy'));
      }
    }
    selection = key();
    zip.disabled = !canShare || !share.checked;
    zip.parentElement.hidden = zip.disabled;
    if (zip.disabled) zip.value = '';
    const source = item?.observations.find(o => o.requirementId === 'claim')?.evidence?.url;
    root.querySelector('[data-source]').innerHTML = link(source, 'Manufacturer source') +
      (item?.condition === 'open-box' ? ' · Research only until a specific store unit is identified.' : '');
    displayHistory();
  }

  function sync(next) {
    if (next.length === entries.length && entries.every((entry, i) => entry === next[i])) return;
    const previous = candidate.value;
    entries = next;
    root.hidden = !next.length;
    document.querySelector('#research-link').hidden = root.hidden;
    for (const saved of history.keys()) {
      if (!entries.some(e => saved.startsWith(e.candidate.id + '/'))) {
        history.set(saved, history.get(saved).filter(item => item.row.scope === 'online'));
      }
    }
    candidate.replaceChildren(...entries.map(({ candidate: c, hardware }) =>
      new Option(hardware.name + (c.condition === 'new' ? ' · New' : ' · Open box'), c.id)));
    if (next.some(e => e.candidate.id === previous)) candidate.value = previous;
    configure();
  }

  /** Select what a guide's link asked for. Like any other choice here, it sends nothing. */
  function choose(id, { cardId, adjusted, ...wanted }) {
    candidate.value = id;
    market.value = wanted.market;
    intent.value = wanted.intent;
    configure();
    const guide = root.querySelector('[data-guide]');
    guide.innerHTML = `<a class="source" href="/cards/${encodeURIComponent(cardId)}">Back to the ${text(current().hardware.name)} guide</a>` +
      (adjusted ? '<br>Some choices in this link aren’t available here. Check the condition, market and fulfillment below.' : '');
    guide.hidden = false;
    root.scrollIntoView();
    root.focus({ preventScroll: true });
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
      const pages = data.requests.filter(row => row.provider === 'retailers' && row.scope === 'online').map(row => row.url);
      pending = { request: { ...request, approval: data.approval }, pages };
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
      const { request, pages } = pending;
      const id = candidate.value;
      const scope = key();
      const sellers = stores.filter(store => pages.includes(store.pages[request.cardId]));
      const sellouts = new Map();
      const sellerIds = sellers.map(store => store.id);
      const finish = suspend(scope, sellerIds);
      const stockRun = stockRuns.get(scope);
      const run = sellerIds.length ? crypto.randomUUID() : null;
      if (run) channel.postMessage({ run, scope, sellers: sellerIds });
      pending = null;
      clearTimeout(timer);
      preview.replaceChildren();
      submit.disabled = true;
      status.textContent = 'Checking the approved sources…';
      status.focus();
      try {
        const answer = await post('check', request);
        if (answer.version !== request.version || answer.cardId !== request.cardId) throw new Error('Invalid check');
        // A late sellout still suspends the original matching quote. Only
        // the currently selected scope can update the visible evidence.
        const rows = answer.results;
        for (const row of rows) {
          if (row.listing?.stock !== 'out_of_stock') continue;
          const seller = sellers.find(store => store.pages[request.cardId] === row.url);
          if (seller) sellouts.set(seller.id, observation(row));
        }
        if (request.version !== version || id !== candidate.value) return;
        submit.disabled = false;
        const evidence = updateEvidence(history.get(scope), rows);
        if (stockRun !== stockRuns.get(scope)) {
          for (const item of evidence) {
            if (item.row.scope === 'online' && pages.includes(item.row.url)) item.stale = true;
          }
        }
        history.set(scope, evidence);
        displayHistory();
        status.textContent = 'Check complete. Verify any price and availability directly with the seller.';
      } catch (error) {
        fail(error, request.version);
      } finally {
        if (run) channel.postMessage({ ended: run });
        finish(sellouts);
      }
    }
  });
  return { sync, choose };
}
