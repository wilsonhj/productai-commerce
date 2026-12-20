const byId = id => document.getElementById(id);
const form = byId('research');
const plan = byId('plan');
const statusLine = byId('status');
const candidates = new Map();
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
  invalid: 'Check your product terms. Remove personal details, long numbers, links or special characters.',
  expired: 'This preview has expired. Preview the search again.',
  allowance_used: 'All ten searches have been used for this server run.',
  busy: 'Another search is running. Preview again when it finishes.',
  rate_limited: 'The provider has paused searches. Wait before previewing again.',
  limit_reached: 'The provider allowance is used up.',
  access: 'Search access was refused. Check the local provider setup.',
  unavailable: 'Search unavailable. Your existing comparisons are unchanged.',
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
}

function values() {
  return Object.fromEntries([...new FormData(form)].filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]));
}

async function run(message, action) {
  if (busy) return;
  busy = true;
  form.querySelector('fieldset').disabled = true;
  statusLine.textContent = message;
  try {
    await action();
  } catch (error) {
    statusLine.textContent = errors[error.message] ?? errors.unavailable;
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

function render() {
  const list = byId('candidates');
  list.replaceChildren();
  byId('results').hidden = !candidates.size;
  for (const [key, { item, leads, retrievedAt, provider }] of candidates) {
    const card = node('article');
    const details = [item.partNumber, item.variant, item.condition === 'any' ? 'Any condition' : item.condition];
    card.append(node('p', item.market + ' · ' + item.currency, 'category'), node('h3', item.name),
      node('p', details.filter(Boolean).join(' · ')),
      node('p', (provider === 'perplexity' ? 'Perplexity Search' : 'Serper Shopping') + ' · ' + new Date(retrievedAt).toLocaleString(), 'muted'));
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
      candidates.delete(key);
      render();
      statusLine.textContent = 'Removed from this tab.';
    };
    actions.append(edit, remove);
    card.append(actions);
    const rows = node('ul');
    for (const lead of leads) rows.append(leadRow(lead, item.currency));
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
  const key = JSON.stringify(input);
  if (candidates.size >= 3 && !candidates.has(key)) {
    statusLine.textContent = 'Remove a configuration before adding another.';
    return;
  }
  void run('Preparing local preview…', async () => {
    const preview = await post('preview', input);
    pending = { input, key, approval: preview.approval };
    byId('endpoint').textContent = preview.request.method + ' ' + preview.request.url;
    byId('fields').textContent = JSON.stringify(preview.request.fields, null, 2);
    byId('limits').textContent = 'Expires at ' + new Date(preview.expiresAt).toLocaleTimeString() + ' · Searches left before this request: ' + preview.remaining;
    plan.hidden = false;
    statusLine.textContent = 'Review the request before sending.';
    byId('send').focus();
    expiry = setTimeout(() => {
      clearPreview();
      statusLine.textContent = errors.expired;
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
  if (JSON.stringify(values()) !== key) {
    clearPreview();
    statusLine.textContent = errors.expired;
    return;
  }
  clearPreview(false);
  void run('Searching for listings…', async () => {
    const result = await post('search', { ...input, approval });
    if (!result.leads.length) {
      statusLine.textContent = 'No usable leads for this search. Check the model or try fewer terms. Earlier results are unchanged.';
      return;
    }
    candidates.set(key, result);
    render();
    statusLine.textContent = 'Search complete. Searches left: ' + result.remaining;
    byId('results-title').focus();
  });
};
