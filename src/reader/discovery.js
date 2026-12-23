import { renderLandedCosts } from './landed-costs.js';
import { localTime, mountCrossBorder } from './cross-border.js';
import { reconcileSellers } from './discovery-stock.js';

const byId = id => document.getElementById(id);
const form = byId('research');
const plan = byId('plan');
const statusLine = byId('status');
const candidates = new Map();
const refreshComparison = mountCrossBorder(candidates, post, renderLandedCosts);
let pending;
let expiry;
let busy = false;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

const errors = {
  invalid: 'Check your product terms. Remove addresses, postal codes, phone numbers, personal details, links and symbols like ! or #. If it is a five-digit set or model number, try entering just that number in Part number.',
  expired: 'This preview has expired. Preview the search again.',
  allowance_used: 'All ten searches have been used for this server run.',
  busy: 'Another search is running. Preview again when it finishes.',
  rate_limited: 'The provider has paused searches. Wait before previewing again.',
  limit_reached: 'The provider allowance is used up.',
  access: 'Search access was refused. Check the local provider setup.',
  unavailable: 'Search unavailable. Check earlier results again.',
};

async function post(action, body) {
  const response = await fetch('/api/discovery/' + action, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function clearPreview(cancel = true) {
  clearTimeout(expiry);
  if (cancel && pending) void post('cancel', { approval: pending.approval }).catch(() => {});
  pending = undefined;
  plan.hidden = true;
  byId('fields').textContent = '';
  byId('seller-plan').replaceChildren();
}

function values() {
  const input = Object.fromEntries([...new FormData(form)].filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]));
  if (byId('check-sellers').checked) input.checkSellers = true;
  return input;
}

// The pressed button is disabled or gone, so keyboard focus moves to what happened. A shopper who has
// since started on something else, a price field further down, say, is left there.
function follow(target) {
  const at = document.activeElement;
  if (at === document.body || form.contains(at) || plan.contains(at)) target.focus();
}

function fail(message) {
  statusLine.textContent = message;
  follow(statusLine);
}

async function run(message, action) {
  if (busy) return;
  busy = true;
  form.querySelector('fieldset').disabled = true;
  statusLine.textContent = message;
  try {
    await action();
  } catch (error) {
    fail(errors[error.message] ?? errors.unavailable);
  } finally {
    form.querySelector('fieldset').disabled = false;
    busy = false;
  }
}

function leadRow(lead, currency) {
  const row = node('li');
  const link = node('a', lead.title);
  link.href = lead.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  row.append(link, node('p', new URL(link.href).hostname, 'muted'));
  const labels = [lead.condition === 'unspecified' ? 'Condition unknown' : lead.condition.replace('_', ' ')];
  if (lead.namesPartNumber) labels.push('Part number in title');
  row.append(node('p', labels.join(' · ')));
  if (lead.priceCents !== null) {
    const price = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' }).format(lead.priceCents / 100);
    row.append(node('strong', price + ' listed'));
  } else {
    row.append(node('p', lead.review.length ? lead.review.join(' · ') : 'Check price at source', 'muted'));
  }
  return row;
}

function sellerPreview(sellers) {
  const region = byId('seller-plan');
  region.replaceChildren();
  if (!sellers) {
    region.append(node('p', 'Search only. No seller checks selected.'));
    return;
  }
  if (!sellers.pages.length && !sellers.feed) {
    region.append(node('p', 'No direct seller check for this selection. Only the search above will run.'));
    return;
  }
  region.append(node('strong', 'Additional seller checks'));
  for (const page of sellers.pages) {
    region.append(node('p', page.productName + ' · SKU ' + page.sku), node('p', 'GET ' + page.url, 'muted'));
  }
  if (sellers.feed) region.append(node('p', 'Local inventory file for ' + sellers.feed + ' · No network request'));
}

function sellerRow(listing, source, stale) {
  const row = node('li', '', 'seller');
  const link = node('a', listing.merchant ?? new URL(listing.url).hostname);
  link.href = listing.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  row.append(link, node('p', [source, listing.sku, listing.unitId && 'Unit ' + listing.unitId].filter(Boolean).join(' · '), 'muted'));
  if (listing.productName) row.append(node('p', listing.productName));
  if (listing.reason) {
    row.append(node('p', 'Check stock and price with the seller.'));
    return row;
  }
  const observed = Date.parse(listing.checkedAt);
  const end = Math.min(observed + 86400000, listing.expiresAt ? Date.parse(listing.expiresAt) : Infinity);
  const stock = listing.stock === 'in_stock' ? 'In stock' : listing.stock === 'out_of_stock' ? 'Out of stock' : 'Stock unknown';
  const facts = node('p');
  if (stale || listing.superseded || !(Date.now() < end)) {
    facts.textContent = 'Earlier observation · Check again';
  } else {
    facts.dataset.expires = String(end);
    setTimeout(expireObservations, Math.max(1, end - Date.now() + 1));
    if (listing.priceCents !== null) {
      const price = new Intl.NumberFormat('en', { style: 'currency', currency: listing.currency, currencyDisplay: 'code' });
      facts.append(node('strong', price.format(listing.priceCents / 100)), ' · ');
    }
    facts.append(stock + ' · ' + (listing.condition ?? 'Confirm condition'));
    if (listing.priceCents === null && listing.stock === 'in_stock') facts.append(' · Check price at seller');
  }
  row.append(facts, node('p', 'Observed ' + localTime(observed), 'muted'));
  return row;
}

function expireObservations() {
  refreshComparison();
  for (const facts of document.querySelectorAll('[data-expires]')) {
    if (Date.now() >= Number(facts.dataset.expires)) {
      delete facts.dataset.expires;
      facts.textContent = 'Earlier observation · Check again';
    }
  }
}
document.addEventListener('visibilitychange', expireObservations);

function appendSellers(card, sellers, stale) {
  if (!sellers) return;
  const { listings, inventory } = sellers;
  if (!listings.length && !inventory) return;
  card.append(node('h4', 'Seller observations'));
  const rows = node('ul');
  for (const listing of listings) rows.append(sellerRow(listing, 'Seller page', stale));
  for (const listing of inventory?.rows ?? []) rows.append(sellerRow(listing, 'Inventory file', stale));
  card.append(rows);
  if (inventory && inventory.status !== 'matched') {
    card.append(node('p', inventory.status === 'unavailable' ? 'The local inventory file could not be read.' : 'No current exact inventory match.'));
  }
  card.append(node('p', 'Local market only. Verify condition, shipping, taxes and warranty before comparing totals.', 'muted'));
}

function render() {
  refreshComparison();
  const list = byId('candidates');
  list.replaceChildren();
  byId('results').hidden = !candidates.size;
  for (const [key, { item, leads, retrievedAt, provider, sellers, stale, searchError }] of candidates) {
    const card = node('article');
    const details = [item.partNumber, item.variant, item.condition === 'any' ? 'Any condition' : item.condition];
    const title = node('h3', item.name);
    title.tabIndex = -1;
    card.append(node('p', item.market + ' · ' + item.currency, 'category'), title,
      node('p', details.filter(Boolean).join(' · ')),
      node('p', (provider === 'perplexity' ? 'Perplexity Search' : 'Serper Shopping') + ' · ' + localTime(retrievedAt), 'muted'));
    const actions = node('div', '', 'actions');
    const edit = node('button', 'Use as starting point', 'action action-retailer');
    edit.onclick = () => {
      if (busy) return;
      clearPreview();
      for (const field of ['name', 'partNumber', 'variant', 'condition', 'market']) form.elements[field].value = item[field] ?? '';
      form.elements.name.focus();
      statusLine.textContent = 'Edit the fields and preview another search.';
    };
    const remove = node('button', 'Remove', 'action action-retailer');
    remove.onclick = () => {
      if (busy) return;
      const index = [...candidates.keys()].indexOf(key);
      candidates.delete(key);
      render();
      statusLine.textContent = 'Removed from this tab.';
      const next = byId('candidates').children[index];
      (next?.querySelector('h3') ?? (candidates.size ? byId('results-title') : form.elements.name)).focus();
    };
    actions.append(edit, remove);
    card.append(actions);
    appendSellers(card, sellers, stale);
    if (searchError) card.append(node('p', 'Search unavailable. Seller checks are shown separately.'));
    if (leads.length) card.append(node('h4', stale ? 'Earlier search links' : 'Search leads'));
    const rows = node('ul');
    for (const lead of leads) rows.append(leadRow(stale ? { ...lead, priceCents: null } : lead, item.currency));
    card.append(rows);
    list.append(card);
  }
}

form.addEventListener('input', () => {
  clearPreview();
  statusLine.textContent = '';
});
form.addEventListener('submit', event => {
  event.preventDefault();
  if (busy) return;
  clearPreview();
  const input = values();
  const { checkSellers, ...product } = input;
  const key = JSON.stringify(product);
  if (candidates.size >= 3 && !candidates.has(key)) {
    statusLine.textContent = 'Remove a configuration before adding another.';
    return;
  }
  void run('Preparing local preview…', async () => {
    const preview = await post('preview', input);
    pending = { input, key, approval: preview.approval };
    byId('endpoint').textContent = preview.request.method + ' ' + preview.request.url;
    byId('fields').textContent = JSON.stringify(preview.request.fields, null, 2);
    sellerPreview(preview.sellers);
    const expires = new Date(preview.expiresAt).toLocaleTimeString(undefined, { timeZoneName: 'short' });
    byId('limits').textContent = 'Expires at ' + expires + ' · Searches left before this request: ' + preview.remaining;
    plan.hidden = false;
    statusLine.textContent = 'Review the request before sending.';
    follow(byId('send'));
    expiry = setTimeout(() => {
      const inside = plan.contains(document.activeElement);
      clearPreview();
      statusLine.textContent = errors.expired;
      if (inside) statusLine.focus();
    }, Math.max(0, Date.parse(preview.expiresAt) - Date.now()));
  });
});
byId('cancel').onclick = () => {
  clearPreview();
  statusLine.textContent = 'Cancelled. Nothing was sent to the provider.';
  form.elements.name.focus();
};
byId('send').onclick = () => {
  if (!pending || busy) return;
  const { key, input, approval } = pending;
  if (JSON.stringify(values()) !== JSON.stringify(input)) {
    clearPreview();
    statusLine.textContent = errors.expired;
    return;
  }
  clearPreview(false);
  void run('Searching for listings…', async () => {
    if (candidates.has(key)) {
      candidates.get(key).stale = true;
      render();
    }
    const result = await post('search', { ...input, approval });
    if (!result.leads.length && !result.sellers?.listings.length && !result.sellers?.inventory) {
      fail('No usable leads for this search. Check the model or try fewer terms.');
      return;
    }
    candidates.set(key, result);
    reconcileSellers([...candidates.values()].map(candidate => candidate.sellers));
    render();
    statusLine.textContent = 'Search complete. Searches left: ' + result.remaining;
    follow(byId('results-title'));
  });
};
