const currencies = ['USD', 'CAD', 'EUR', 'GBP'];
const amounts = { item: 'Item price', tax: 'Tax', shipping: 'Shipping', duty: 'Duty', fee: 'Fees', discount: 'Discount' };
const timings = { later: 'Paid later', same_transaction: 'At checkout' };
const stockLabels = { unknown: 'Unknown', ready: 'Ready for this method', online: 'Online listing only', sold_out: 'Sold out' };
const aliases = Array.from('ABCDEFGHIJKLMNOPQRST', letter => ({
  id: `store-${letter.toLowerCase()}`, name: `Store ${letter}`,
}));

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function title({ candidate, hardware }) {
  if (candidate.condition === 'new') return `${hardware.name} · New`;
  return `${candidate.seller?.unitId ?? 'Unit to verify'} · Open box · ${hardware.name}`;
}

function storesFor(candidate, stores) {
  const seller = candidate.seller;
  return seller ? [{ id: seller.storeId, name: seller.name }] : [...stores, ...aliases];
}

// Parse digits before doing arithmetic. A missing charge is never free.
function cents(value) {
  if (!value) return null;
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) throw new Error('Invalid amount');
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function readQuote(fields, { candidate }, id, now) {
  const date = name => fields.get(name) ? new Date(fields.get(name)).toISOString() : null;
  const quote = {
    id, candidateId: candidate.id, condition: candidate.condition,
    ...(candidate.seller?.unitId && { unitId: candidate.seller.unitId }),
    storeId: fields.get('storeId'), partNumber: fields.get('partNumber'), method: fields.get('method'),
    stock: fields.get('stock'), stockAt: date('stockAt'), observedAt: date('observedAt'), expiresAt: date('expiresAt'),
    currency: fields.get('quoteCurrency'),
    accessories: candidate.requiredAccessories.map((_, index) => cents(fields.get(`accessory${index}`))),
    appraisal: cents(fields.get('appraisal')), bonus: cents(fields.get('bonus')),
    redeem: fields.get('redeem'), bonusRedeem: fields.get('bonusRedeem'),
    stackingConfirmed: fields.has('stackingConfirmed'), confirmedAt: fields.has('confirmed') ? now : null,
  };
  for (const key of Object.keys(amounts)) quote[key] = cents(fields.get(key));
  if (fields.get('rate')) {
    quote.fx = { rate: fields.get('rate'), source: fields.get('source'), observedAt: date('rateAt') };
  }
  return quote;
}

function select(label, name, options, value) {
  const items = options.map(([id, text]) =>
    `<option value="${escape(id)}"${id === value ? ' selected' : ''}>${escape(text)}</option>`);
  return `<label>${escape(label)}<select name="${name}">${items.join('')}</select></label>`;
}

function moneyInput(label, name, value) {
  return `<label>${escape(label)}<input name="${name}" inputmode="decimal" pattern="[0-9]{1,7}([.][0-9]{1,2})?"
    title="Enter up to seven digits and two decimal places, such as 1200.50" value="${value == null ? '' : (value / 100).toFixed(2)}"></label>`;
}

function dateInput(label, name, iso) {
  const date = iso && new Date(iso);
  const local = date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return `<label>${label}<input type="datetime-local" name="${name}" value="${local}"></label>`;
}

export function renderQuoteEditor(entry, currency, stores, quote = {}) {
  const { candidate, hardware } = entry;
  const fx = quote.currency && quote.currency !== currency;
  return `<form autocomplete="off">
    <h3 tabindex="-1">${quote.id ? 'Edit' : 'Add'} quote · ${escape(title(entry))}</h3>
    <p>${escape(hardware.configuration)} · ${escape(hardware.partNumber)}</p>
    <fieldset><legend>Seller and availability</legend>
      <p>Use one store label per location. Enter dates in your local time (${escape(Intl.DateTimeFormat().resolvedOptions().timeZone)}).</p>
      <div class="quote-grid">
        ${select('Store', 'storeId', storesFor(candidate, stores).map(s => [s.id, s.name]), quote.storeId)}
        ${select('Quoted part', 'partNumber', [['mismatch', 'Different or unverified'], [hardware.partNumber, hardware.partNumber]], quote.partNumber)}
        ${select('Fulfillment', 'method', [['delivery', 'Delivery'], ['pickup', 'Pickup']], quote.method)}
        ${select('Stock', 'stock', Object.entries(stockLabels), quote.stock)}
        ${dateInput('Quote observed', 'observedAt', quote.observedAt)}
        ${dateInput('Stock observed', 'stockAt', quote.stockAt)}
        ${dateInput('Terms expire', 'expiresAt', quote.expiresAt)}
      </div>
    </fieldset>
    <fieldset><legend>Costs and required accessories</legend>
      <p>Enter 0 for none. Leave unknown amounts blank. Include an expiry for a discount or bonus.</p>
      <div class="quote-grid">
        ${select('Quote currency', 'quoteCurrency', currencies.map(c => [c, c]), quote.currency ?? currency)}
        ${Object.entries(amounts).map(([name, label]) => moneyInput(label, name, quote[name])).join('')}
        ${candidate.requiredAccessories.map(({ name }, index) => moneyInput(name, `accessory${index}`, quote.accessories?.[index])).join('')}
      </div>
      <fieldset class="quote-grid" data-fx${fx ? '' : ' disabled hidden'}>
        <legend>Exchange rate</legend>
        <label>${currency} per quoted currency unit<input name="rate" inputmode="decimal" pattern="[0-9]{1,3}([.][0-9]{1,8})?"
          title="Enter a positive rate with up to eight decimal places" value="${escape(quote.fx?.rate ?? '')}"></label>
        ${select('Rate source', 'source', [['bank', 'Bank'], ['seller', 'Seller'], ['card', 'Card issuer']], quote.fx?.source)}
        ${dateInput('Rate observed', 'rateAt', quote.fx?.observedAt)}
      </fieldset>
    </fieldset>
    <fieldset><legend>Trade-in and credits</legend>
      <p>Appraisal is the value you give up. Only credits applied at checkout reduce what you pay today.</p>
      <div class="quote-grid">
        ${moneyInput('Trade-in appraisal', 'appraisal', quote.appraisal)}
        ${select('Appraisal timing', 'redeem', Object.entries(timings), quote.redeem)}
        ${moneyInput('Promotional bonus', 'bonus', quote.bonus)}
        ${select('Bonus timing', 'bonusRedeem', Object.entries(timings), quote.bonusRedeem)}
      </div>
      <label class="shortlist-switch"><input type="checkbox" name="stackingConfirmed">The seller allows this combination of trade-in, bonus and discount.</label>
    </fieldset>
    <label class="shortlist-switch quote-confirm"><input type="checkbox" name="confirmed">I verified the written terms, eligibility, exact item, condition, warranty, accessories, costs and stock for this store and method.</label>
    <p>Changes reset both confirmations. You can save incomplete quotes for review.</p>
    <div class="actions">
      <button class="action action-check" type="submit">Save quote</button>
      <button class="action action-retailer" type="button" data-quote="cancel">Cancel</button>
    </div>
  </form>`;
}

function money(cents, currency) {
  return cents == null ? 'Unknown' :
    (cents / 100).toLocaleString('en-US', { style: 'currency', currency, currencyDisplay: 'code' }).replace('\u00a0', ' ');
}

function time(iso) {
  if (!iso) return 'Unknown';
  const label = new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  });
  return `<time datetime="${escape(iso)}">${escape(label)}</time>`;
}

function evidence(quote, result) {
  const age = result.stockAgeMs == null || result.stockAgeMs < 0 ? '' : ` · ${Math.floor(result.stockAgeMs / 60000)} min old at comparison`;
  const { fx } = quote;
  const sources = result.sources.map(source => `${escape(source.source)} · ${time(source.observedAt)}`);
  return `<div class="quote-evidence">
    <p>Written quote · ${time(quote.observedAt)}${quote.expiresAt ? ' · Expires ' + time(quote.expiresAt) : ''}</p>
    <p>Stock · ${stockLabels[quote.stock]} · ${time(quote.stockAt)}${age}</p>
    ${fx ? `<p>Rate · 1 ${escape(quote.currency)} × ${escape(fx.rate)} · ${escape(fx.source)} · ${time(fx.observedAt)}</p>` : ''}
    ${quote.confirmedAt ? `<p>Shopper confirmation · ${time(quote.confirmedAt)}</p>` : ''}
    ${sources.length ? `<p>Evidence · ${[...new Set(sources)].join(' / ')}</p>` : ''}
  </div>`;
}

function brief(quote, result, currency) {
  const lines = result.lines.map(({ label, cents, originalCents }) => {
    const timing = label === 'Trade-in appraisal' ? quote.redeem : label === 'Promotional bonus' ? quote.bonusRedeem : null;
    const original = quote.currency === currency ? '' : `<small>${money(originalCents, quote.currency)}</small>`;
    return `<div><dt>${escape(label)}${timing ? ' · ' + timings[timing] : ''}</dt>
      <dd>${original}${label === 'Discount' && cents ? '−' : ''}${money(cents, currency)}</dd></div>`;
  });
  return `<details class="quote-brief" name="brief">
    <summary>Checkout brief</summary>
    <p>Recheck before ${time(result.validUntil)}. You handle checkout directly with the seller.</p>
    <dl>${lines.join('')}</dl>
    <p>Cash total includes discounts. Trade-in credits appear separately. Only credits applied at checkout reduce today’s payment.</p>
    ${evidence(quote, result)}
    <ol>
      <li>Match the part, unit, included items, warranty and required accessories.</li>
      <li>Confirm availability, location and fulfillment date with the seller.</li>
      <li>Review return terms, discount eligibility, trade-in value, credit timing and final charges.</li>
    </ol>
    <button type="button" class="action action-retailer" data-quote="print">Print checklist</button>
  </details>`;
}

function outcome(quote, result, group, currency) {
  if (!result) return `<p>${quote.confirmedAt ? 'Terms confirmed' : 'Needs confirmation'} · Item price ${money(quote.item, quote.currency)}</p>`;
  if (!result.ranked) return `<strong class="quote-hold">On hold · Item price ${money(quote.item, quote.currency)}</strong>
    <ul>${result.holds.map(hold => `<li>${escape(hold)}</li>`).join('')}</ul>${evidence(quote, result)}`;
  const rank = group.first === quote.id ? 'First choice' : group.fallback === quote.id ? 'Fallback' : 'Confirmed';
  return `<strong class="quote-rank">${rank}</strong>
    <dl class="quote-totals">
      <div><dt>Cash total</dt><dd>${money(result.totalCents, currency)}</dd></div>
      <div><dt>Due today</dt><dd>${money(result.outOfPocketCents, currency)}</dd></div>
      <div><dt>Credit later</dt><dd>${money(result.deferredCents, currency)}</dd></div>
    </dl>
    ${group.first === quote.id && group.savingCents > 0 ? `<p>Saving vs. fallback · ${money(group.savingCents, currency)}</p>` : ''}
    ${brief(quote, result, currency)}`;
}

export function renderQuoteResults(entries, quotes, response, stores = []) {
  return entries.map(entry => {
    const { candidate, hardware } = entry;
    const saved = quotes.filter(q => q.candidateId === candidate.id);
    if (!saved.length) return '';
    const group = response?.cases.find(item => item.candidateId === candidate.id);
    return `<section class="quote-group">
      <h3>${escape(title(entry))}</h3>
      <p>${escape(hardware.partNumber)} · Case ${escape(candidate.caseId)}${response ? ' · Compared ' + time(response.asOf) : ''}</p>
      ${saved.map(quote => {
        const seller = storesFor(candidate, stores).find(s => s.id === quote.storeId);
        const result = group?.quotes.find(item => item.id === quote.id);
        return `<article class="quote-row">
          <div>
            <h4>${escape(seller.name)} · ${quote.method === 'pickup' ? 'Pickup' : 'Delivery'} · Quote ${escape(quote.id.slice(1))}</h4>
            ${outcome(quote, result, group, response?.currency)}
          </div>
          <div class="actions">
            <button type="button" class="shortlist-text-button" data-quote="edit" data-key="${escape(quote.id)}">Edit quote</button>
            <button type="button" class="shortlist-text-button" data-quote="delete" data-key="${escape(quote.id)}">Delete quote</button>
          </div>
        </article>`;
      }).join('')}
    </section>`;
  }).join('');
}

function revoke(quote) {
  quote.confirmedAt = null;
  quote.stackingConfirmed = false;
}

// Removing a sellout later must not restore a previous approval.
export function saveQuote(quotes, updated) {
  const saved = quotes.filter(q => q.id !== updated.id);
  saved.push(updated);
  for (const q of saved) {
    if (q.stock !== 'ready' || !q.stockAt) continue;
    const superseded = saved.some(other => other.stock === 'sold_out' && other.stockAt &&
      other.candidateId === q.candidateId && other.storeId === q.storeId &&
      other.method === q.method && other.partNumber === q.partNumber && other.stockAt >= q.stockAt);
    if (superseded) revoke(q);
  }
  return saved;
}

export function initQuotes(root, { stores = [], prepare = request => request } = {}) {
  const controls = root.querySelector('#quote-controls');
  const editor = root.querySelector('#quote-editor');
  const results = root.querySelector('#quote-results');
  const status = root.querySelector('#quote-status');
  const books = new Map();
  let book;
  let entries;
  let editing;
  let version = 0;
  let nextId = 1;
  let timer;

  function reset(message = '') {
    ++version;
    clearTimeout(timer);
    editing = null;
    editor.replaceChildren();
    status.textContent = message;
    controls.hidden = results.hidden = false;
    const { quotes, currency } = book;
    controls.innerHTML = entries.length ? `
      ${select('Configuration', 'candidateId', entries.map(entry => [entry.candidate.id, title(entry)]), book.selected)}
      ${select('Compare in', 'currency', currencies.map(c => [c, c]), currency)}
      <button type="button" data-quote="add" class="action action-retailer"${quotes.length >= 20 ? ' disabled' : ''}>Add quote</button>
      <button type="button" data-quote="compare" class="action action-check"${quotes.length ? '' : ' disabled'}>Compare quotes</button>` : '';
    results.innerHTML = renderQuoteResults(entries, quotes, null, stores);
  }

  // The visible mobile pair is only a view. Keep quotes for every selected configuration.
  function sync(exampleId, selected) {
    if (book?.exampleId === exampleId && entries.length === selected.length &&
        entries.every((entry, i) => entry === selected[i])) return;
    entries = selected;
    if (!books.has(exampleId)) books.set(exampleId, { exampleId, quotes: [], currency: 'USD' });
    book = books.get(exampleId);
    book.quotes = book.quotes.filter(q => entries.some(entry => entry.candidate.id === q.candidateId));
    root.hidden = !entries.length;
    reset();
  }

  function invalidate(candidateId, matches = () => true) {
    const affected = book.quotes.filter(q => q.candidateId === candidateId && matches(q));
    for (const quote of affected) revoke(quote);
    const message = 'Seller information changed. Review the affected quote and confirm the terms again.';
    if (editing) {
      if (editing.entry.candidate.id === candidateId) {
        clearApproval(editor.querySelector('form'));
        status.textContent = message;
      }
    } else if (affected.length) reset(message);
  }

  function edit(quote) {
    const candidateId = quote?.candidateId ?? controls.querySelector('[name=candidateId]').value;
    const entry = entries.find(item => item.candidate.id === candidateId);
    reset();
    editing = { entry, quote };
    controls.hidden = results.hidden = true;
    editor.innerHTML = renderQuoteEditor(entry, book.currency, stores, quote);
    editor.querySelector('h3').focus();
  }

  async function compare() {
    reset('Comparing quotes…');
    const current = version;
    const button = controls.querySelector('[data-quote=compare]');
    button.disabled = true;
    try {
      const request = prepare({ exampleId: book.exampleId, currency: book.currency, quotes: structuredClone(book.quotes) });
      const response = await fetch('/api/shortlist/quotes', {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      });
      if (!response.ok) throw new Error('Unavailable');
      const report = await response.json();
      if (version !== current) return;
      if (report.exampleId !== book.exampleId || report.currency !== book.currency) throw new Error('Unexpected comparison');
      results.innerHTML = renderQuoteResults(entries, book.quotes, report, stores);
      status.textContent = 'Compared by cash total within each configuration. Check product fit separately.';
      status.focus();
      const ranked = report.cases.flatMap(group => group.quotes.filter(q => q.ranked));
      if (ranked.length) {
        const until = Math.min(...ranked.map(q => Date.parse(q.validUntil)));
        const expire = () => {
          if (version !== current) return;
          const expired = ranked.filter(q => Date.parse(q.validUntil) <= Date.now());
          for (const quote of book.quotes) {
            if (expired.some(q => q.id === quote.id)) revoke(quote);
          }
          reset('A stock check or offer expired. Review the affected terms and compare again.');
        };
        if (!(until > Date.now())) expire();
        else timer = setTimeout(expire, until - Date.now());
      }
    } catch {
      if (version !== current) return;
      reset('Could not compare. Your quotes are still here. Review the amounts and dates, then try again.');
      status.focus();
    } finally {
      button.disabled = false;
    }
  }

  function clearApproval(form) {
    form.elements.confirmed.checked = false;
    form.elements.stackingConfirmed.checked = false;
  }

  status.tabIndex = -1;
  controls.addEventListener('change', ({ target }) => {
    if (target.name === 'currency') {
      book.currency = target.value;
      if (!book.quotes.length) return;
      for (const quote of book.quotes) {
        revoke(quote);
        delete quote.fx;
      }
      reset('Comparison currency changed. Edit quotes to review rates and confirm the terms again.');
      controls.querySelector('[name=currency]').focus();
    }
    if (target.name === 'candidateId') book.selected = target.value;
  });

  editor.addEventListener('input', ({ target }) => {
    const form = target.form;
    if (target.name !== 'confirmed') form.elements.confirmed.checked = false;
    if (target.type !== 'checkbox') clearApproval(form);
    if (target.name === 'quoteCurrency') {
      const fx = form.querySelector('[data-fx]');
      fx.disabled = fx.hidden = target.value === book.currency;
      form.elements.rate.value = form.elements.rateAt.value = '';
      form.elements.rate.setCustomValidity('');
    }
    target.setCustomValidity('');
    form.elements.discount.setCustomValidity('');
  });

  editor.addEventListener('submit', event => {
    event.preventDefault();
    const { entry, quote } = editing;
    const form = event.target;
    const input = new FormData(form);
    const saved = readQuote(input, entry, quote?.id ?? `q${nextId}`, new Date().toISOString());
    if (saved.fx && Number(saved.fx.rate) <= 0) {
      form.elements.rate.setCustomValidity('Enter a positive exchange rate.');
    }
    if (saved.item != null && saved.discount > saved.item) {
      form.elements.discount.setCustomValidity('Discount cannot exceed the item price.');
    }
    if (!form.reportValidity()) return;
    book.quotes = saveQuote(book.quotes, saved);
    if (!quote) nextId++;
    reset('Quote saved in this tab. Compare to review totals and outstanding checks.');
    controls.querySelector('[data-quote=compare]').focus();
  });

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-quote]');
    if (!button) return;
    const action = button.dataset.quote;
    const quote = book.quotes.find(q => q.id === button.dataset.key);
    if (action === 'add' || action === 'edit') edit(quote);
    if (action === 'delete' || action === 'cancel') {
      if (quote) book.quotes = book.quotes.filter(q => q !== quote);
      reset(quote ? 'Quote deleted.' : '');
      controls.querySelector('[name=candidateId]').focus();
    }
    if (action === 'compare') compare();
    if (action === 'print') window.print();
  });
  return { sync, invalidate };
}
