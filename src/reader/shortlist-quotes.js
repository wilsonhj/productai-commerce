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

const symbols = { USD: '$', CAD: '$', GBP: '£', EUR: '€' };
// Thousands may be grouped, the currency's own symbol may lead or trail, and only a
// euro amount may use a decimal comma. A group never starts with 0: "0,950" is not 950.
const pointDecimal = /^([0-9]+|[1-9][0-9]{0,2}(,[0-9]{3})+)(\.[0-9]{1,2})?$/;
const commaDecimal = /^([0-9]+|[1-9][0-9]{0,2}(\.[0-9]{3})+)(,[0-9]{1,2})?$/;
const moneyField = /^(item|tax|shipping|duty|fee|discount|appraisal|bonus|accessory\d+)$/;

// Parse digits before doing arithmetic. Returns null for anything unreadable.
function amountCents(value, currency) {
  const symbol = symbols[currency];
  let amount = value.trim();
  if (amount.startsWith(symbol)) amount = amount.slice(symbol.length).trimStart();
  else if (amount.endsWith(symbol)) amount = amount.slice(0, -symbol.length).trimEnd();
  const parts = pointDecimal.test(amount) ? amount.replaceAll(',', '').split('.')
    : currency === 'EUR' && commaDecimal.test(amount) ? amount.replaceAll('.', '').split(',') : null;
  if (!parts || parts[0].length > 7) return null;
  return Number(parts[0]) * 100 + Number((parts[1] ?? '').padEnd(2, '0'));
}

// A missing charge is never free.
function cents(value, currency) {
  if (!value?.trim()) return null;
  const parsed = amountCents(value, currency);
  if (parsed === null) throw new Error('Invalid amount');
  return parsed;
}

/** Why an amount cannot be read in this currency, or '' when it can or is blank. */
export function amountError(value, currency) {
  if (!value.trim() || amountCents(value, currency) !== null) return '';
  if ((value.match(/[$£€]/g) ?? []).some(symbol => symbol !== symbols[currency])) {
    return `This quote is in ${currency}. Change Quote currency or remove the other symbol.`;
  }
  if (/(^|[^0-9.,])0[0-9]{0,2}[.,][0-9]{3}(?![0-9])/.test(value)) {
    return 'Thousands cannot start with 0. Write cents with two digits, such as 0.95.';
  }
  if (currency !== 'EUR' && /,[0-9]{1,2}(?![0-9])/.test(value)) {
    return `Use a point for cents in ${currency}, such as 19.50. A comma only separates thousands.`;
  }
  return 'Enter up to seven digits and two decimal places, such as 1,950.00.';
}

export function readQuote(fields, { candidate }, id, now) {
  const date = name => fields.get(name) ? new Date(fields.get(name)).toISOString() : null;
  const money = name => cents(fields.get(name), fields.get('quoteCurrency'));
  const quote = {
    id, candidateId: candidate.id, condition: candidate.condition,
    ...(candidate.seller?.unitId && { unitId: candidate.seller.unitId }),
    storeId: fields.get('storeId'), partNumber: fields.get('partNumber'), method: fields.get('method'),
    stock: fields.get('stock'), stockAt: date('stockAt'), observedAt: date('observedAt'), expiresAt: date('expiresAt'),
    currency: fields.get('quoteCurrency'),
    accessories: candidate.requiredAccessories.map((_, index) => money(`accessory${index}`)),
    appraisal: money('appraisal'), bonus: money('bonus'),
    redeem: fields.get('redeem'), bonusRedeem: fields.get('bonusRedeem'),
    stackingConfirmed: fields.has('stackingConfirmed'), confirmedAt: fields.has('confirmed') ? now : null,
  };
  for (const key of Object.keys(amounts)) quote[key] = money(key);
  if (fields.get('promisedBy')) quote.promisedBy = fields.get('promisedBy');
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
  return `<label>${escape(label)}<input name="${name}" inputmode="decimal" maxlength="20"
    title="Enter up to seven digits and two decimal places, such as 1,200.50" value="${value == null ? '' : (value / 100).toFixed(2)}"></label>`;
}

function dateInput(label, name, iso) {
  const date = iso && new Date(iso);
  const local = date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return `<label>${label}<input type="datetime-local" name="${name}" value="${local}"></label>`;
}

function dayInput(label, name, value = '') {
  return `<label>${label}<input type="date" name="${name}" max="9999-12-31" value="${escape(value)}"></label>`;
}

export function renderQuoteEditor(entry, currency, stores, quote = {}, neededBy) {
  const { candidate, hardware } = entry;
  const fx = quote.currency && quote.currency !== currency;
  return `<form autocomplete="off">
    <h3 tabindex="-1">${quote.id ? 'Edit' : 'Add'} quote · ${escape(title(entry))}</h3>
    <p>${escape(hardware.configuration)} · ${escape(hardware.partNumber)}</p>
    <fieldset><legend>Seller and availability</legend>
      <p>Use one store label per location. Enter observation and expiry times in your local time (${escape(Intl.DateTimeFormat().resolvedOptions().timeZone)}).</p>
      <p>Use UTC calendar dates for delivery or pickup. ${neededBy ? `Needed by ${escape(neededBy)}.` : 'No deadline set.'}</p>
      <div class="quote-grid">
        ${select('Store', 'storeId', storesFor(candidate, stores).map(s => [s.id, s.name]), quote.storeId)}
        ${select('Quoted part', 'partNumber', [['mismatch', 'Different or unverified'], [hardware.partNumber, hardware.partNumber]], quote.partNumber)}
        ${select('Fulfillment', 'method', [['delivery', 'Delivery'], ['pickup', 'Pickup']], quote.method)}
        ${select('Stock', 'stock', Object.entries(stockLabels), quote.stock)}
        ${dateInput('Quote observed', 'observedAt', quote.observedAt)}
        ${dateInput('Stock observed', 'stockAt', quote.stockAt)}
        ${dateInput('Terms expire', 'expiresAt', quote.expiresAt)}
        ${dayInput('Promised by', 'promisedBy', quote.promisedBy)}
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
    <label class="shortlist-switch quote-confirm"><input type="checkbox" name="confirmed">I verified the written terms, eligibility, exact item, condition, warranty, accessories, costs, stock and timing for this store and method.</label>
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

function evidence(quote, result, neededBy) {
  const age = result.stockAgeMs == null || result.stockAgeMs < 0 ? '' : ` · ${Math.floor(result.stockAgeMs / 60000)} min old at comparison`;
  const { fx } = quote;
  const sources = result.sources.map(source => `${escape(source.source)} · ${time(source.observedAt)}`);
  return `<div class="quote-evidence">
    ${quote.promisedBy || neededBy ? `<p>${quote.promisedBy ? 'Promised by ' + escape(quote.promisedBy) : 'No promised date'}${neededBy ? ' · Needed by ' + escape(neededBy) : ''} (UTC)</p>` : ''}
    <p>Written quote · ${time(quote.observedAt)}${quote.expiresAt ? ' · Expires ' + time(quote.expiresAt) : ''}</p>
    <p>Stock · ${stockLabels[quote.stock]} · ${time(quote.stockAt)}${age}</p>
    ${fx ? `<p>Rate · 1 ${escape(quote.currency)} × ${escape(fx.rate)} · ${escape(fx.source)} · ${time(fx.observedAt)}</p>` : ''}
    ${quote.confirmedAt ? `<p>Shopper confirmation · ${time(quote.confirmedAt)}</p>` : ''}
    ${sources.length ? `<p>Evidence · ${[...new Set(sources)].join(' / ')}</p>` : ''}
  </div>`;
}

function brief(quote, result, { currency, neededBy }) {
  const lines = result.lines.map(({ label, cents, originalCents, kind, redeem }) => {
    const original = quote.currency === currency ? '' : `<small>${money(originalCents, quote.currency)}</small>`;
    return `<div><dt>${escape(label)}${kind === 'credit' ? ' · ' + timings[redeem] : ''}</dt>
      <dd>${original}${kind === 'discount' && cents ? '−' : ''}${money(cents, currency)}</dd></div>`;
  });
  return `<details class="quote-brief" name="brief">
    <summary>Checkout brief</summary>
    <p>Recheck before ${time(result.validUntil)}. You handle checkout directly with the seller.</p>
    <dl>${lines.join('')}</dl>
    <p>Cash total includes discounts. Trade-in credits appear separately. Only credits applied at checkout reduce today’s payment.</p>
    ${evidence(quote, result, neededBy)}
    <ol>
      <li>Match the part, unit, included items, warranty and required accessories.</li>
      <li>Confirm availability, location and fulfillment date with the seller.</li>
      <li>Review return terms, discount eligibility, trade-in value, credit timing and final charges.</li>
    </ol>
    <button type="button" class="action action-retailer" data-quote="print">Print checklist</button>
  </details>`;
}

function outcome(quote, result, group, response, newTotal) {
  if (!result) return `<p>${quote.confirmedAt ? 'Terms confirmed' : 'Needs confirmation'} · Item price ${money(quote.item, quote.currency)}</p>`;
  if (!result.ranked) return `<strong class="quote-hold">On hold · Item price ${money(quote.item, quote.currency)}</strong>
    <ul>${result.holds.map(hold => `<li>${escape(hold)}</li>`).join('')}</ul>${evidence(quote, result, response.neededBy)}`;
  const { currency } = response;
  const rank = group.first === quote.id ? 'First choice' : group.fallback === quote.id ? 'Fallback' : 'Confirmed';
  return `<strong class="quote-rank">${rank}</strong>
    <dl class="quote-totals">
      <div><dt>Cash total</dt><dd>${money(result.totalCents, currency)}</dd></div>
      <div><dt>Due today</dt><dd>${money(result.outOfPocketCents, currency)}</dd></div>
      <div><dt>Credit later</dt><dd>${money(result.deferredCents, currency)}</dd></div>
    </dl>
    ${group.first === quote.id && group.savingCents > 0 ? `<p>Saving vs. fallback · ${money(group.savingCents, currency)}</p>` : ''}
    ${newTotal != null && result.totalCents > newTotal ? `<p><strong class="quote-hold">Open-box premium</strong> · The same hardware costs ${money(newTotal, currency)} new.</p>` : ''}
    ${brief(quote, result, response)}`;
}

export function renderQuoteResults(entries, quotes, response, stores = []) {
  // Only annotate the cash comparison. Seller rankings stay inside their own case.
  const newTotals = new Map();
  for (const { candidate } of entries) {
    if (candidate.condition !== 'new') continue;
    const group = response?.cases.find(item => item.candidateId === candidate.id);
    const first = group?.quotes.find(row => row.ranked && row.id === group.first);
    if (first) newTotals.set(candidate.hardwareGroupId, first.totalCents);
  }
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
        const page = candidate.condition === 'new' && seller.pages?.[candidate.hardwareGroupId];
        return `<article class="quote-row">
          <div>
            <h4>${escape(seller.name)} · ${quote.method === 'pickup' ? 'Pickup' : 'Delivery'} · Quote ${escape(quote.id.slice(1))}</h4>
            ${page ? `<a href="${escape(page)}" target="_blank" rel="noreferrer noopener">Review on ${escape(seller.name)}</a>` : ''}
            ${outcome(quote, result, group, response, candidate.condition === 'open-box' ? newTotals.get(candidate.hardwareGroupId) : null)}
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

// Removing a newer report later must not restore an approval it superseded.
function revokeSuperseded(quotes, now) {
  for (const q of quotes) {
    if (q.stock !== 'ready' || !q.stockAt) continue;
    const observed = Date.parse(q.stockAt);
    const superseded = quotes.some(other => {
      if (other === q || other.candidateId !== q.candidateId || other.unitId !== q.unitId ||
          other.storeId !== q.storeId || other.method !== q.method || other.partNumber !== q.partNumber) return false;
      const revision = Date.parse(other.observedAt);
      if (revision <= now && revision > Date.parse(q.observedAt)) return true;
      const stock = Date.parse(other.stockAt);
      if (stock > now) return false;
      if (other.stock === 'sold_out') return stock >= observed;
      return other.stock === 'ready' && stock > observed && stock > Date.parse(q.confirmedAt);
    });
    if (superseded) revoke(q);
  }
}

export function saveQuote(quotes, updated, now = Date.now()) {
  revokeSuperseded(quotes, now);
  const saved = quotes.filter(q => q.id !== updated.id);
  saved.push(updated);
  revokeSuperseded(saved, now);
  return saved;
}

export function initQuotes(root, { stores = [], live = false } = {}) {
  const controls = root.querySelector('#quote-controls');
  const editor = root.querySelector('#quote-editor');
  const results = root.querySelector('#quote-results');
  const status = root.querySelector('#quote-status');
  const books = new Map();
  const stockChecks = new Set();
  let book;
  let entries;
  let editing;
  let version = 0;
  let nextId = 1;
  let timer;

  const checkingStock = () => [...stockChecks].some(matches => book.quotes.some(matches));
  const canCompare = () => book.quotes.length > 0 && book.quotes.length <= 20 && !checkingStock();
  const waiting = 'Checking delivery stock. Compare quotes again when the check finishes.';

  function clearComparison(message) {
    ++version;
    clearTimeout(timer);
    status.textContent = checkingStock() ? waiting : message;
    results.innerHTML = renderQuoteResults(entries, book.quotes, null, stores);
  }

  function reset(message = '') {
    clearComparison(message);
    editing = null;
    editor.replaceChildren();
    controls.hidden = results.hidden = false;
    const { quotes, currency, shelved: { length: kept } } = book;
    // A running stock check explains itself in the status line.
    const why = !quotes.length ? 'Add a quote to compare.'
      : quotes.length > 20 ? `Compare takes up to 20 quotes. Delete ${quotes.length - 20} to compare.` : '';
    controls.innerHTML = entries.length ? `
      ${select('Configuration', 'candidateId', entries.map(entry => [entry.candidate.id, title(entry)]), book.selected)}
      ${select('Compare in', 'currency', currencies.map(c => [c, c]), currency)}
      ${dayInput('Needed by (optional, UTC)', 'neededBy', book.neededBy)}
      <button type="button" data-quote="add" class="action action-retailer"${quotes.length >= 20 ? ' disabled' : ''}>Add quote</button>
      <button type="button" data-quote="compare" class="action action-check"${why ? ' aria-describedby="quote-why"' : ''}${canCompare() ? '' : ' disabled'}>Compare quotes</button>
      ${why ? `<p id="quote-why">${why}</p>` : ''}` : '';
    if (kept) {
      controls.innerHTML += `<p class="quote-kept"><span>${kept === 1
        ? '1 saved quote is kept in this tab for a removed configuration. It returns when you add that configuration again.'
        : `${kept} saved quotes are kept in this tab for removed configurations. They return when you add those configurations again.`}</span>
        <button type="button" data-quote="delete-kept" class="shortlist-text-button">Delete kept quotes</button></p>`;
    }
  }

  // The visible mobile pair is only a view. Keep quotes for every selected configuration.
  // Quotes of a removed one are shelved in this tab, outside every comparison, count and
  // limit, until it is added again. Returns how many moved, so the change can be announced.
  function sync(exampleId, selected) {
    if (book?.exampleId === exampleId && entries.length === selected.length &&
        entries.every((entry, i) => entry === selected[i])) return { shelved: 0, restored: 0 };
    entries = selected;
    if (!books.has(exampleId)) books.set(exampleId, { exampleId, quotes: [], shelved: [], currency: 'USD' });
    book = books.get(exampleId);
    const ids = new Set(entries.map(entry => entry.candidate.id));
    const listed = quote => ids.has(quote.candidateId);
    const restored = book.shelved.filter(listed);
    const shelved = book.quotes.filter(quote => !listed(quote));
    book.quotes = [...book.quotes.filter(listed), ...restored];
    book.shelved = [...book.shelved.filter(quote => !listed(quote)), ...shelved];
    root.hidden = !entries.length && !book.shelved.length;
    reset();
    return { shelved: shelved.length, restored: restored.length };
  }

  /** Offer this configuration first when a quote is added. */
  function choose(id) {
    book.selected = id;
    controls.querySelector('[name=candidateId]').value = id;
  }

  // A comparison ranks the whole book. Retire it before dispatch and block a
  // replacement even if the shopper edits a quote or switches views mid-check.
  function beginStockCheck(candidateId, storeIds) {
    const matches = q => q.candidateId === candidateId && q.method === 'delivery' && storeIds.includes(q.storeId);
    stockChecks.add(matches);
    if (book.quotes.some(matches)) {
      clearComparison(waiting);
      controls.querySelector('[data-quote=compare]').disabled = true;
    }
    return sellouts => {
      stockChecks.delete(matches);
      const superseded = q => matches(q) && Date.parse(q.stockAt) <= sellouts.get(q.storeId);
      let changed = false;
      for (const decision of books.values()) {
        for (const quote of [...decision.quotes, ...decision.shelved]) {
          if (!superseded(quote)) continue;
          revoke(quote);
          if (decision === book && decision.quotes.includes(quote)) changed = true;
        }
      }
      if (editing?.entry.candidate.id === candidateId) {
        const form = editor.querySelector('form');
        if (superseded({ candidateId, ...Object.fromEntries(new FormData(form)) })) {
          clearApproval(form);
          changed = true;
        }
      }
      if (!book.quotes.some(matches) && !changed) return;
      clearComparison(changed
        ? 'Seller information changed. Review the affected quote and confirm the terms again.'
        : 'Compare quotes again to check delivery stock against the latest seller information.');
      controls.querySelector('[data-quote=compare]').disabled = !canCompare();
    };
  }

  function edit(quote) {
    const candidateId = quote?.candidateId ?? controls.querySelector('[name=candidateId]').value;
    const entry = entries.find(item => item.candidate.id === candidateId);
    reset();
    editing = { entry, quote };
    controls.hidden = results.hidden = true;
    editor.innerHTML = renderQuoteEditor(entry, book.currency, stores, quote, book.neededBy);
    editor.querySelector('h3').focus();
  }

  async function compare() {
    if (checkingStock()) return;
    revokeSuperseded(book.quotes, Date.now());
    reset('Comparing quotes…');
    const current = version;
    const button = controls.querySelector('[data-quote=compare]');
    button.disabled = true;
    try {
      const request = {
        exampleId: book.exampleId, currency: book.currency, quotes: structuredClone(book.quotes),
        ...(book.neededBy && { neededBy: book.neededBy }),
      };
      const response = await fetch('/api/shortlist/quotes', {
        method: 'POST', mode: 'same-origin', credentials: live ? 'same-origin' : 'omit', redirect: 'error',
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
      if (version === current) button.disabled = false;
    }
  }

  function clearApproval(form) {
    form.elements.confirmed.checked = false;
    form.elements.stackingConfirmed.checked = false;
  }

  status.tabIndex = -1;
  controls.addEventListener('input', ({ target }) => {
    if (target.name !== 'neededBy') return;
    book.neededBy = target.value;
    [...book.quotes, ...book.shelved].forEach(revoke);
    if (!book.quotes.length) return;
    clearComparison('Deadline changed. Edit quotes to confirm fulfillment dates and terms again.');
    controls.querySelector('[data-quote=compare]').disabled = !canCompare();
  });

  controls.addEventListener('change', ({ target }) => {
    if (target.name === 'currency') {
      book.currency = target.value;
      for (const quote of [...book.quotes, ...book.shelved]) {
        revoke(quote);
        delete quote.fx;
      }
      if (!book.quotes.length) return;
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
    // Another currency reads the same text differently, so judge amounts again on save.
    if (target.name === 'quoteCurrency') {
      for (const field of form.elements) if (moneyField.test(field.name)) field.setCustomValidity('');
    }
  });

  editor.addEventListener('submit', event => {
    event.preventDefault();
    const { entry, quote } = editing;
    const form = event.target;
    const input = new FormData(form);
    for (const [name, value] of input) {
      // namedItem: elements.item is the collection's own method, not the price field.
      if (moneyField.test(name)) form.elements.namedItem(name).setCustomValidity(amountError(value, input.get('quoteCurrency')));
    }
    if (!form.reportValidity()) return;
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
    const over = book.quotes.length - 20;
    reset('Quote saved in this tab. ' + (over > 0 ? `Delete ${over} to compare.` : 'Compare to review totals and outstanding checks.'));
    // A disabled button cannot take focus, so stay on the saved row instead.
    (canCompare() ? controls.querySelector('[data-quote=compare]')
      : results.querySelector(`[data-quote="edit"][data-key="${saved.id}"]`)).focus();
  });

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-quote]');
    if (!button) return;
    const action = button.dataset.quote;
    const quote = book.quotes.find(q => q.id === button.dataset.key);
    if (['add', 'compare', 'edit'].includes(action) && !controls.querySelector('[name=neededBy]').reportValidity()) return;
    if (action === 'add' || action === 'edit') edit(quote);
    if (action === 'delete' || action === 'cancel') {
      if (quote) {
        revokeSuperseded(book.quotes, Date.now());
        book.quotes = book.quotes.filter(q => q !== quote);
      }
      reset(quote ? 'Quote deleted.' : '');
      controls.querySelector('[name=candidateId]').focus();
    }
    if (action === 'delete-kept') {
      const { length } = book.shelved;
      book.shelved = [];
      // Only the line goes: a comparison on screen never included these.
      controls.querySelector('.quote-kept').remove();
      status.textContent = length === 1 ? '1 kept quote deleted.' : `${length} kept quotes deleted.`;
      (entries.length ? controls.querySelector('[name=candidateId]') : status).focus();
    }
    if (action === 'compare') compare();
    if (action === 'print') window.print();
  });
  return { sync, choose, beginStockCheck };
}
