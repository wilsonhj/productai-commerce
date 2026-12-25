import { createStockTracker, stockKey } from './stock.js';
import { onFollow, sendClick } from './client.js';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = cents => usd.format(cents / 100);

const symbols = { USD: '$', GBP: '£', EUR: '€' };
// A group never starts with 0: "0,950" is not 950.
const pointDecimal = /^([0-9]{1,9}|[1-9][0-9]{0,2}(,[0-9]{3}){1,2})(\.[0-9]{1,2})?$/;
// A euro seller writes "1.999,00". A group of three after a separator is never a
// fraction, so "1.999" and "1,999" both mean 1999 and "9,90" can only mean 9.90.
const commaDecimal = /^([0-9]{1,9}|[1-9][0-9]{0,2}(\.[0-9]{3}){1,2})(,[0-9]{1,2})?$/;

// Accepts amounts written the way checkouts and this page print them: "2799.99",
// "2,799.99" or "$2,799.99", with the currency's own symbol before or after the
// number, its code after it ("2799.99 USD") or "US$" for dollars. Euro amounts may
// also use a decimal comma. Another currency's symbol or code, or anything else, is
// unknown, never zero.
function cents(input, currency = 'USD') {
  const symbol = symbols[currency];
  let amount = String(input ?? '').trim();
  if (symbol) amount = amount.replace(new RegExp(currency + '$', 'i'), '').trimEnd();
  if (currency === 'USD') amount = amount.replace(/^US(?=\$)/i, '');
  if (symbol && amount.startsWith(symbol)) amount = amount.slice(symbol.length).trimStart();
  else if (symbol && amount.endsWith(symbol)) amount = amount.slice(0, -symbol.length).trimEnd();
  let whole, fraction;
  if (pointDecimal.test(amount)) [whole, fraction = ''] = amount.replaceAll(',', '').split('.');
  else if (currency === 'EUR' && commaDecimal.test(amount)) [whole, fraction = ''] = amount.replaceAll('.', '').split(',');
  else return null;
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

const blank = value => !String(value ?? '').trim();
// Typed, but not in a form this page reads. It is reported as such, never as missing.
const unreadable = (value, currency) => !blank(value) && cents(value, currency) === null;

const currencyNames = { USD: 'US dollars', GBP: 'pounds', EUR: 'euros' };
const examples = { total: '219.00', plan: '29.00', line: '12.50' };
function howToType(example, currency = 'USD') {
  const comma = currency === 'EUR' ? ' or ' + example.replace('.', ',') : '';
  return `Type it as a number in ${currencyNames[currency] ?? currency}, such as ${example}${comma}.`;
}

const costs = { item: 'item price', shipping: 'shipping', tax: 'destination tax', fees: 'fees', duty: 'duty' };

function isImport(estimate) {
  return estimate.currency !== 'USD' || estimate.origin === 'import';
}

// A seller-currency subtotal is for planning only. Never convert it or copy it into the USD quote.
export function summarizeEstimate(estimate) {
  const missing = [];
  let sum = 0;
  let known = false;
  for (const [field, label] of Object.entries(costs)) {
    if (field === 'duty' && !isImport(estimate)) continue;
    const amount = cents(estimate[field], estimate.currency);
    if (amount === null || (field === 'item' && !amount)) missing.push(label);
    else {
      sum += amount;
      known = true;
    }
  }
  const subtotal = known ? new Intl.NumberFormat('en-US', {
    style: 'currency', currency: estimate.currency, currencyDisplay: 'code',
  }).format(sum / 100) : 'unknown';
  return { subtotal, missing };
}

// The lines of an import estimate that hold text this page cannot read. Each is also still missing.
export function unreadableCosts(estimate) {
  return Object.entries(costs)
    .filter(([field]) => unreadable(estimate[field], estimate.currency))
    .map(([, label]) => label);
}

function holdReason(quote) {
  const estimate = quote.estimate;
  if (estimate && isImport(estimate)) {
    if (quote.match) return 'enter a US price match as a separate offer';
    const { missing } = summarizeEstimate(estimate);
    if (missing.length) return 'check import costs including ' + missing.join(', ');
    if (!estimate.importConfirmed) return 'confirm import terms and the final USD charge';
  } else if (estimate && estimate.origin !== 'us') return 'check where the seller ships from';
  if (quote.match && !quote.approved) return 'confirm the US seller approved this price match';
}

// Only shopper-confirmed quotes with all amounts for the selected coverage enter the ranking.
export function compareQuotes(quotes, withProtection) {
  const sellerCounts = new Map();
  for (const quote of quotes) {
    const seller = quote.seller?.toLowerCase();
    if (seller) sellerCounts.set(seller, (sellerCounts.get(seller) ?? 0) + 1);
  }

  const eligible = [];
  const notes = [];
  let unread = 0;
  for (const [index, quote] of quotes.entries()) {
    // A plan typed before protection was switched off is hidden and does not count.
    const planEntered = withProtection && !blank(quote.plan);
    if (!quote.seller && blank(quote.base) && !planEntered && quote.eligibility === 'pending') continue;
    const option = `Option ${index + 1}`;
    const repeatedSeller = quote.seller && sellerCounts.get(quote.seller.toLowerCase()) > 1;
    const name = repeatedSeller ? `${quote.seller} (${option})` : quote.seller || option;
    // A zero checkout total is a slip, not a quote, and may not win. A zero plan is a real answer.
    const base = cents(quote.base) || null;
    const plan = withProtection ? cents(quote.plan) : 0;
    if (quote.estimate?.estimateOnly) {
      notes.push(`${name}: ${quote.estimate.estimateOnly} · estimate only.`);
      continue;
    }
    // A quote the shopper ruled out needs no amounts. Any other may be the cheapest one.
    if (quote.eligibility === 'pending' || quote.eligibility === 'confirmed') {
      const problems = [];
      const report = (label, example, currency) =>
        problems.push(`${name}: the ${label} could not be read. ${howToType(example, currency)}`);
      if (unreadable(quote.base)) report('checkout total', examples.total);
      if (planEntered && unreadable(quote.plan)) report('protection quote', examples.plan);
      if (quote.estimate && isImport(quote.estimate)) {
        for (const label of unreadableCosts(quote.estimate)) report(label, examples.line, quote.estimate.currency);
      }
      if (problems.length) unread++;
      notes.push(...problems);
    }
    const hold = holdReason(quote);
    if (quote.eligibility !== 'confirmed') {
      const reasons = { pending: 'confirm the item, availability and price', unavailable: 'unavailable by your deadline',
        different: 'different configuration or condition', excluded: 'ineligible price or match' };
      notes.push(`${name}: ${reasons[quote.eligibility] || reasons.pending}.`);
    } else if (hold) {
      notes.push(`${name}: ${hold}.`);
    } else if (!quote.seller || base === null || plan === null) {
      // An unreadable amount is already reported above, so only ask for what is absent.
      const missing = !quote.seller ? 'seller name' : base === null && !unreadable(quote.base) ? 'checkout total'
        : plan === null && !unreadable(quote.plan) ? 'protection quote' : '';
      if (missing) notes.push(`${name}: enter the ${missing}.`);
    } else {
      eligible.push({ name, total: base + plan });
    }
  }
  eligible.sort((a, b) => a.total - b.total);
  const [first, next] = eligible;
  // A total that includes a plan matches no retailer's checkout total, so the result says so.
  const total = withProtection ? 'confirmed total with extra protection' : 'confirmed total';
  let decision;
  if (!first) decision = 'Add a confirmed checkout quote to compare.';
  else if (!next) decision = `${first.name} is the only ${total} at ${money(first.total)}.`;
  else if (first.total === next.total) {
    const tied = eligible.filter(item => item.total === first.total);
    decision = `${tied.map(item => item.name).join(' and ')} tie at ${money(first.total)}${withProtection ? ' with extra protection' : ''}.`;
  } else {
    const second = eligible.filter(item => item.total === next.total).map(item => item.name);
    decision = `${first.name} has the lowest ${total} at ${money(first.total)}. ${second.join(' and ')} ${second.length > 1 ? 'are' : 'is'} ${money(next.total)} (${money(next.total - first.total)} more).`;
  }
  // The result may name no winner or only total while hiding that another entry was not read.
  if (unread) {
    const left = unread === 1 ? 'One entry could not be read and is left out.'
      : `${unread} entries could not be read and are left out.`;
    decision = `${left} ${decision}`;
  }
  return [decision, ...notes].join('\n');
}

// Retailer links on this page count as retailer clicks, as they do on the card.
export function bindRetailerClicks(root, cardId, agent) {
  onFollow(root, (event) => {
    const link = event.target?.closest?.('a[data-event]');
    if (link) sendClick(cardId, link.dataset.event, agent);
  });
}

// Once a result is showing it follows each committed change: a field the shopper has left, a new
// status, the protection choice. It does not follow keystrokes, so a half-typed amount such as the
// "2" of "2,799.99" is never ranked or announced.
export function bindResultUpdates(form, result, update) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    update();
  });
  form.addEventListener('change', () => {
    if (result.textContent) update();
  });
}

// A field commits on the pointer press, before the click lands. A shorter result at the end of
// the page would scroll the control away, so the result keeps its height until the click is in.
export function holdHeightDuringPress(page, element) {
  page.addEventListener('pointerdown', () => { element.style.minHeight = element.offsetHeight + 'px'; });
  // A touch that turns into a scroll is cancelled and never clicks.
  for (const release of ['click', 'pointercancel']) {
    page.addEventListener(release, () => { element.style.minHeight = ''; });
  }
}

function readEstimate(row) {
  if (!row.dataset.currency) return;
  const fields = row.elements;
  const amounts = Object.fromEntries(Object.keys(costs).map(name => [name, fields.namedItem(name).value]));
  return {
    ...amounts, currency: row.dataset.currency, estimateOnly: row.dataset.stockHold || row.dataset.estimateOnly,
    origin: fields.origin.value, importConfirmed: fields.importConfirmed.checked,
  };
}

// Only worksheets with a published match policy offer these controls.
function readMatch(fields) {
  return { match: fields.match?.checked, approved: fields.approved?.checked };
}

function resetApprovals(fields) {
  if (fields.approved) fields.approved.checked = false;
  if (fields.importConfirmed) fields.importConfirmed.checked = false;
}

// An edit to a copied listing or a proposed match withdraws a confirmation. A status
// the shopper chose to exclude the offer stays, as it does on any other quote.
export function statusAfterEdit(status, tracked) {
  return tracked && status === 'confirmed' ? 'pending' : status;
}

let amountErrors = 0;
// Marks a field whose text is not a readable amount and describes why beside it. The
// message is hidden from the label's name; the input points at it as its description.
function flagAmount(input, example, currency = 'USD') {
  const bad = unreadable(input.value, currency);
  const label = input.parentElement;
  let note = label.querySelector('.field-error');
  if (!bad) {
    note?.remove();
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    return;
  }
  if (!note) {
    note = researchElement(input.ownerDocument, 'span', 'field-error');
    note.id = 'amount-error-' + ++amountErrors;
    note.setAttribute('aria-hidden', 'true');
    label.append(note);
  }
  note.textContent = 'Could not read this amount. ' + howToType(example, currency);
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', note.id);
}

export function updateEstimate(row) {
  const estimate = readEstimate(row);
  const imported = isImport(estimate);
  const { subtotal, missing } = summarizeEstimate(estimate);
  row.querySelector('.subtotal').textContent = 'Known subtotal · ' + subtotal;
  row.querySelector('.missing').textContent = missing.length ? 'Still needed: ' + missing.join(', ') + '.' : 'Estimate only.';
  row.querySelector('.duty').hidden = !imported;
  row.querySelector('.import-checks').hidden = !imported;
  // An import cannot be price matched. Keep a match proposed before the Fulfillment
  // change, so its hold explains itself and the shopper can clear it.
  if (row.elements.match) row.querySelector('.match-fields').hidden = imported && !row.elements.match.checked;
}

const listedAmount = (currency, priceCents) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, currencyDisplay: 'code',
}).format(priceCents / 100);

// Printed the way the retailer results print it, so the copy reads the same as its source.
export function listedText(currency, priceCents) {
  return priceCents > 0 ? 'Listed at ' + listedAmount(currency, priceCents) : 'Price unconfirmed';
}

// A newer retailer check of a copied listing replaces its evidence line, and its listed price
// when the check read one in the listing currency. An older, same-time or other-currency check
// changes nothing. previousCents is set only when a known listed price changed.
export function listingObservation(listing, observation) {
  if (!observation || observation.time <= listing.observedAt) return;
  if (observation.currency !== undefined && observation.currency !== listing.currency) return;
  const read = observation.currency === listing.currency && Number.isSafeInteger(observation.priceCents) && observation.priceCents > 0;
  const priceCents = read ? observation.priceCents : listing.priceCents;
  const changed = listing.priceCents > 0 && priceCents !== listing.priceCents;
  return {
    observedAt: observation.time, evidence: retailerEvidence(observation), priceCents,
    previousCents: changed ? listing.priceCents : undefined,
  };
}

// Whether an option already holds this listing. An estimate-only copy does not stand in for
// the same page listed in a way that can be ranked.
export function sameListing(row, listing) {
  const { listingUrl, currency, estimateOnly } = row.dataset;
  return URL.canParse(listing.url) && listingUrl === new URL(listing.url).href && currency === listing.currency
    && (!estimateOnly || estimateOnly === listing.estimateOnly);
}

function showListing(row, listing) {
  const doc = row.ownerDocument;
  const estimate = doc.querySelector('#listing-estimate').content.firstElementChild.cloneNode(true);
  const { seller, url, title, evidence, currency, price, priceCents, observedAt, estimateOnly, condition = '' } = listing;
  const source = researchLink(doc, url, 'View listing at ' + seller);
  if (!source) return;
  row.dataset.listingUrl = source.href;
  row.dataset.currency = currency;
  row.dataset.estimateOnly = estimateOnly;
  row.dataset.observedAt = Date.parse(observedAt);
  row.dataset.priceCents = priceCents;
  row.dataset.condition = condition;
  row.querySelector('legend').after(estimate);
  if (title && title !== estimate.querySelector('.model').textContent) {
    estimate.querySelector('.listing-title').textContent = title;
  }
  estimate.querySelector('.evidence').textContent = evidence;
  estimate.querySelector('.original').textContent = listedText(currency, priceCents);
  estimate.querySelector('.original').append(' · ', source);
  estimate.querySelector('.currency').textContent = currency;
  estimate.querySelector('.fx').hidden = currency === 'USD';
  const fields = row.elements;
  fields.seller.value = seller;
  fields.seller.readOnly = true;
  if (listing.exportFrom || currency !== 'USD') {
    fields.origin.value = 'import';
    fields.origin.disabled = true;
  }
  if (estimateOnly) {
    row.querySelector('.checkout').hidden = true;
    estimate.querySelector('.estimate-only').textContent = 'Estimate only · ' + estimateOnly;
    fields.importConfirmed.parentElement.hidden = true;
  }
  const item = fields.namedItem('item');
  item.value = price;
  updateEstimate(row);
  item.focus();
}

function initComparison(form, stock) {
  bindRetailerClicks(form.closest('main') ?? document, form.dataset.cardId);
  const grid = form.querySelector('.quote-grid');
  const template = document.querySelector('#quote-row');
  const coverage = form.elements.protected;
  const result = form.querySelector('.quote-result');
  // Shown only in print, so a saved or printed ranking says when it was made.
  const comparedAt = form.querySelector('.compared-at');
  function setProtectionField(row) {
    row.querySelector('.plan-field').hidden = !coverage.checked;
    row.elements.plan.disabled = !coverage.checked;
  }
  function numberRow(row, index) {
    row.querySelector('legend').textContent = `Option ${index + 1}`;
    const remove = row.querySelector('.remove-quote');
    if (remove) remove.textContent = `Remove option ${index + 1}`;
  }
  function addRow(replace) {
    const row = template.content.firstElementChild.cloneNode(true);
    const index = replace ? Array.from(grid.children).indexOf(replace) : grid.children.length;
    // The two starting options stay. Any option added after them can be removed.
    if (index >= 2) {
      const remove = researchElement(row.ownerDocument, 'button', 'remove-quote');
      remove.setAttribute('type', 'button');
      row.append(remove);
    }
    numberRow(row, index);
    setProtectionField(row);
    if (replace) replace.replaceWith(row);
    else grid.append(row);
    return row;
  }
  addRow();
  addRow();
  form.querySelector('.add-quote').addEventListener('click', () => addRow().querySelector('input').focus());
  coverage.addEventListener('change', () => {
    for (const row of grid.children) setProtectionField(row);
  });
  // A stock reply may arrive between keystrokes. Reuse the last committed text
  // while applying the new availability and confirmation state immediately.
  const committed = new WeakMap();
  function updateResult({ keepCommitted = false } = {}) {
    const quotes = Array.from(grid.children, row => {
      const fields = row.elements;
      if (!keepCommitted) committed.set(row, {
        seller: fields.seller.value.trim(), base: fields.base.value, plan: fields.plan.value,
      });
      return {
        ...committed.get(row), eligibility: fields.eligibility.value,
        estimate: readEstimate(row), ...readMatch(fields),
      };
    });
    const decision = compareQuotes(quotes, coverage.checked);
    if (result.textContent !== decision) result.textContent = decision;
    comparedAt.textContent = 'Compared ' + observationTime.format(new Date()) + '.';
  }
  form.closest('main').addEventListener('compare-listing', event => {
    const held = Array.from(grid.children).find(row => sameListing(row, event.detail));
    if (held) {
      // The same page listed with a newer date or price brings the option up to date.
      const { observedAt, priceCents, evidence, currency, condition } = event.detail;
      const time = Date.parse(observedAt);
      if (time) follow(held, { time, currency, priceCents }, { evidence, condition });
      if (result.textContent) updateResult({ keepCommitted: true });
      return held.querySelector('[name="item"]').focus();
    }
    const empty = Array.from(grid.children).find(row => {
      const fields = row.elements;
      return !row.dataset.currency && !fields.seller.value && !fields.base.value && !fields.plan.value
        && fields.eligibility.value === 'pending' && !readMatch(fields).match;
    });
    const row = empty || addRow();
    showListing(row, event.detail);
    // A sold-out observation is reversible. Only the listing type is permanent.
    applyObservation(row);
    applyStock(row, true);
    if (result.textContent) updateResult();
  });
  grid.addEventListener('click', event => {
    const row = event.target.closest('.quote');
    if (event.target.matches('.clear-estimate')) addRow(row).elements.seller.focus();
    else if (event.target.matches('.remove-quote')) {
      row.remove();
      Array.from(grid.children, numberRow);
      form.querySelector('.add-quote').focus();
    } else return;
    if (result.textContent) updateResult();
  });
  grid.addEventListener('input', event => {
    const row = event.target.closest('.quote');
    const fields = row.elements;
    const name = event.target.name;
    // A correction clears its mark at once. A new mark waits until the amount is committed.
    if (event.target.getAttribute('aria-invalid')) {
      const currency = Object.hasOwn(costs, name) ? row.dataset.currency : 'USD';
      if (!unreadable(event.target.value, currency)) flagAmount(event.target, examples.total, currency);
    }
    if (['seller', 'base', 'origin', 'match'].includes(name) || Object.hasOwn(costs, name)) {
      resetApprovals(fields);
      const status = fields.eligibility.value;
      fields.eligibility.value = statusAfterEdit(status, row.dataset.currency || readMatch(fields).match || name === 'match');
      // An edit followed by undo may never fire change. Withdraw the prior quote immediately.
      if (fields.eligibility.value !== status && result.textContent) updateResult({ keepCommitted: true });
    }
  });
  grid.addEventListener('change', event => {
    const row = event.target.closest('.quote');
    if (row.dataset.currency) updateEstimate(row);
    const fields = row.elements;
    if (fields.approved) fields.approved.parentElement.hidden = !fields.match.checked;
    if (event.target === fields.eligibility && fields.eligibility.value === 'confirmed'
        && row.dataset.listingUrl && !row.dataset.estimateOnly && !row.dataset.stockHold) {
      row.querySelector('.estimate-only').textContent = '';
      row.querySelector('.price-change').textContent = '';
    }
  });
  // Unreadable amounts are marked only here: a message that appeared on leaving a field would
  // move the control being clicked. Enter can also submit before the change event.
  form.addEventListener('submit', () => {
    for (const row of grid.children) {
      flagAmount(row.elements.base, examples.total);
      flagAmount(row.elements.plan, examples.plan);
      if (!row.dataset.currency) continue;
      updateEstimate(row);
      for (const name of Object.keys(costs)) flagAmount(row.elements.namedItem(name), examples.line, row.dataset.currency);
    }
  });
  bindResultUpdates(form, result, updateResult);
  holdHeightDuringPress(form.ownerDocument, result);
  form.hidden = false;

  function applyObservation(row) {
    if (row.dataset.listingUrl) follow(row, stock.latest(row.dataset.listingUrl));
  }

  // A copied listing follows the newest retailer check or search result of its page. A
  // different listed price or condition withdraws a confirmation, which was given against the earlier one.
  function follow(row, seen, { evidence, condition } = {}) {
    const { currency } = row.dataset;
    const listing = { observedAt: Number(row.dataset.observedAt), currency, priceCents: Number(row.dataset.priceCents) || 0 };
    const update = listingObservation(listing, seen);
    if (!update) return;
    row.dataset.observedAt = update.observedAt;
    row.querySelector('.evidence').textContent = evidence ?? update.evidence;
    const fields = row.elements;
    const changes = [];
    if (condition && condition !== row.dataset.condition) {
      changes.push(row.dataset.condition ? `Listed condition changed from ${row.dataset.condition} to ${condition}.`
        : `Listed condition is now ${condition}.`);
      row.dataset.condition = condition;
    }
    if (update.priceCents !== listing.priceCents) {
      row.dataset.priceCents = update.priceCents;
      row.querySelector('.original').firstChild.textContent = listedText(currency, update.priceCents);
      // Only a prefilled or blank price follows the listing. An amount the shopper typed stays.
      const item = fields.namedItem('item');
      const prefilled = listing.priceCents ? cents(item.value, currency) === listing.priceCents : blank(item.value);
      if (prefilled) item.value = (update.priceCents / 100).toFixed(2);
      updateEstimate(row);
      if (update.previousCents !== undefined) {
        changes.push('Listed price changed from ' + listedAmount(currency, update.previousCents) + ' to '
          + listedAmount(currency, update.priceCents) + '.');
      }
    }
    if (!changes.length) return;
    row.querySelector('.price-change').textContent = changes.join(' ')
      + (row.dataset.estimateOnly ? '' : ' Confirm the quote again before comparing.');
    fields.eligibility.value = statusAfterEdit(fields.eligibility.value, true);
    resetApprovals(fields);
  }

  // A shopper can still copy an earlier search result after a retailer recheck.
  // Keep the latest known stock for this page, including URLs with no quote yet.
  function applyStock(row, initial = false) {
    if (!row.dataset.listingUrl || row.dataset.estimateOnly) return;
    const hold = stock.soldOut(row.dataset.listingUrl);
    if (hold === Boolean(row.dataset.stockHold)) return;
    row.dataset.stockHold = hold ? 'last known status is out of stock' : '';
    const fields = row.elements;
    fields.eligibility.value = 'pending';
    fields.eligibility.disabled = hold;
    // Leave existing quotes visible for editing. A row first added while sold
    // out exposes its checkout fields once a newer observation clears the hold.
    if (initial || !hold) {
      row.querySelector('.checkout').hidden = hold;
      fields.importConfirmed.parentElement.hidden = hold;
    }
    resetApprovals(fields);
    row.querySelector('.estimate-only').textContent = hold
      ? 'Last known status is out of stock. This quote is on hold.'
      : 'Stock is available again. Confirm the quote again before comparing.';
  }
  return function refreshStock(observations) {
    stock.update(observations);
    // A direct check can contradict a recommendation that is already visible.
    const picks = form.closest('main').querySelector('.research-picks');
    if (picks) {
      for (const link of picks.querySelectorAll('a')) {
        if (stock.soldOut(link.href)) link.closest('li').remove();
      }
      if (!picks.childElementCount) picks.closest('.research-decision').remove();
    }
    for (const label of form.closest('main').querySelectorAll('.listing-stock')) {
      label.textContent = stockLabel(label.parentElement.querySelector('a').href, stock.soldOut);
    }
    for (const row of grid.children) {
      applyObservation(row);
      applyStock(row);
    }
    if (result.textContent) updateResult({ keepCommitted: true });
  };
}

const researchDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const observationTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const researchFields = {
  availability: 'Availability', online_availability: 'Online availability', pickup: 'Pickup and store stock',
  delivery: 'Delivery', condition: 'Condition', returns: 'Returns', warranty: 'Warranty', deals: 'Deals', tax: 'Tax',
};
const listingConditions = { new: 'New', open_box: 'Open box', used: 'Used', refurbished: 'Refurbished' };
const statedConditions = { ...listingConditions, damaged: 'Damaged' };

// Server and provider text only ever becomes text, never markup.
function researchElement(document, tag, className, text) {
  return Object.assign(document.createElement(tag), className && { className }, (text ?? null) !== null && { textContent: text });
}

const paragraph = (document, text, className) => researchElement(document, 'p', className, text);
const joinFacts = (...facts) => facts.filter(Boolean).join(' · ');

// Adds the parts that apply. A refused link or an unknown date arrives here as nothing.
function fill(parent, ...parts) {
  parent.append(...parts.filter(Boolean));
  return parent;
}

const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const privateSuffixes = ['local', 'internal', 'localhost', 'invalid'];

// A dotted name that public DNS could hold. IP addresses and single names fail on the last label.
function publicHost(hostname) {
  const labels = hostname.split('.');
  const suffix = labels.at(-1);
  return labels.length > 1 && hostname.length <= 253 && labels.every(label => hostLabel.test(label))
    && /^[a-z]{2,63}$/.test(suffix) && !privateSuffixes.includes(suffix);
}

// Listing addresses come from search results. Anything but a plain public https page gets no link.
// The parser drops tabs and turns backslashes into slashes, so the original string is checked first.
function researchLink(document, value, label) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\\p{Cc}]/u.test(value) || !URL.canParse(value)) return null;
  const { hostname, username, password, port } = new URL(value);
  if (username || password || port || !publicHost(hostname)) return null;
  const google = hostname === 'google.com' || hostname === 'www.google.com';
  const link = researchElement(document, 'a', 'source', label ?? (google ? 'Open Google Shopping result' : 'Open retailer listing'));
  link.setAttribute('href', value);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

// The date on a live listing is when the server ran the search, not when the retailer last set the
// price. An example listing was never observed anywhere, so it carries a label and no date.
function researchDateText(date, mode) {
  if (mode === 'fixture') return 'Example listing';
  return typeof date === 'string' && Number.isFinite(Date.parse(date)) ? 'Searched ' + researchDate.format(new Date(date)) : '';
}

function listedPrice(row) {
  if (!['USD', 'GBP', 'EUR'].includes(row.currency) || !Number.isSafeInteger(row.priceCents) || row.priceCents <= 0) {
    return 'Listed price unavailable';
  }
  const price = row.currency === 'USD' ? money(row.priceCents)
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: row.currency, currencyDisplay: 'code' }).format(row.priceCents / 100);
  return price + ' listed';
}

const supportedCurrency = currency => ['USD', 'GBP', 'EUR'].includes(currency);
const observed = row => (Number.isSafeInteger(row.priceCents) && row.priceCents > 0)
  || row.stock === 'in_stock' || row.stock === 'out_of_stock';

function listingSource(row, mode, retailer) {
  if (mode === 'fixture') return 'Example data';
  if (retailer && !observed(row)) return 'Seller link';
  const date = retailer ? row.checkedAt : row.observedAt;
  if (typeof date !== 'string' || !Number.isFinite(Date.parse(date))) return retailer ? 'Seller link' : 'Search result';
  if (!retailer && !date.includes('T')) return researchDateText(date, mode);
  return (retailer ? 'Checked ' : 'Searched ') + observationTime.format(new Date(date));
}

// Keep the listing in this tab. Only a link that passed researchLink gets this action.
function offerEstimate(item, row, { mode, stock = 'Stock unconfirmed', condition, retailer = false }) {
  if (!row.merchant || !supportedCurrency(row.currency)) return;
  const button = researchElement(item.ownerDocument, 'button', 'action action-retailer compare-listing', 'Compare this listing');
  button.setAttribute('type', 'button');
  button.setAttribute('aria-label', 'Compare this listing from ' + row.merchant);
  button.onclick = () => {
    const estimateOnly = mode === 'fixture' ? 'example listing' : row.field === 'product_page'
      ? 'unverified product page' : row.relation === 'alternative' ? 'alternative model' : '';
    const stated = row.declaredCondition ?? row.condition;
    const detail = {
      seller: row.merchant, url: row.url, title: row.title, currency: row.currency, estimateOnly, exportFrom: row.exportFrom,
      price: Number.isSafeInteger(row.priceCents) && row.priceCents > 0 ? (row.priceCents / 100).toFixed(2) : '',
      priceCents: Number.isSafeInteger(row.priceCents) && row.priceCents > 0 ? row.priceCents : 0,
      observedAt: mode === 'fixture' ? undefined : retailer ? row.checkedAt : row.observedAt,
      evidence: [listingSource(row, mode, retailer), stock, condition].filter(Boolean).join(' · '),
      condition: Object.hasOwn(statedConditions, stated) ? statedConditions[stated] : '',
    };
    button.dispatchEvent(new CustomEvent('compare-listing', { bubbles: true, detail }));
  };
  item.append(button);
}

// A check covers one product page. A link that picks a variant with its query may be a different unit.
const stockLabel = (url, soldOut) => !new URL(url).search && soldOut(url) ? 'Listed out of stock at the last check' : '';

// A heading over its cards, or over one line that says why there are none.
function researchGroup(document, title, cards, empty) {
  const content = cards.length ? fill(researchElement(document, 'ul', 'research-list'), ...cards) : paragraph(document, empty, 'muted');
  return fill(researchElement(document, 'section', 'research-group'), researchElement(document, 'h3', '', title), content);
}

function listingGroup(document, title, rows, mode, soldOut) {
  return researchGroup(document, title, rows.map(row => listingCard(document, row, mode, soldOut)), 'No listings found in this group.');
}

function listingCard(document, row, mode, soldOut) {
  const condition = Object.hasOwn(listingConditions, row.condition) ? listingConditions[row.condition] : 'Condition unconfirmed';
  const dated = researchDateText(row.observedAt, mode);
  const link = listingLink(document, row, mode);
  const card = fill(researchElement(document, 'li', 'research-listing'),
    researchElement(document, 'h4', '', row.title),
    paragraph(document, joinFacts(row.merchant, listedPrice(row), condition)),
    dated && paragraph(document, dated, 'muted'),
    link && paragraph(document, stockLabel(row.url, soldOut), 'listing-stock'),
    link);
  if (link) offerEstimate(card, row, { mode, condition });
  return card;
}

function listingLink(document, row, mode) {
  return researchLink(document, row.url, mode === 'fixture' ? 'Open example listing' : undefined);
}

function evidenceGroup(document, evidence, mode, pages = false) {
  let cards;
  if (pages) cards = evidence.map(fact => pageCard(document, fact, mode));
  else {
    const sellers = new Map();
    for (const fact of evidence) {
      if (!sellers.has(fact.merchant)) sellers.set(fact.merchant, []);
      sellers.get(fact.merchant).push(fact);
    }
    cards = Array.from(sellers, ([merchant, facts]) => sellerCard(document, merchant, facts, mode));
  }
  return researchGroup(document, pages ? 'Check current prices' : 'Retailer evidence', cards,
    'Retailer-specific details need confirmation.');
}

function pageCard(document, fact, mode) {
  const item = researchElement(document, 'li', 'research-listing');
  item.append(researchElement(document, 'h4', '', fact.merchant),
    researchElement(document, 'p', 'muted', 'Price and stock unconfirmed'),
    researchElement(document, 'p', '', fact.text));
  const anchor = researchLink(document, fact.url, 'Open product page');
  if (anchor) {
    item.append(anchor);
    offerEstimate(item, {
      merchant: fact.merchant, url: fact.url, field: fact.field, title: fact.text, observedAt: fact.observedAt,
      currency: fact.currency ?? 'USD', relation: fact.relation,
    }, { mode });
  }
  return item;
}

const researchField = field => Object.hasOwn(researchFields, field) ? researchFields[field] : 'Retailer information';

// One card per seller. Each published or linked statement keeps its own status and source;
// the rest is one line naming what still needs confirming, with the advice folded under it.
function sellerCard(document, merchant, facts, mode) {
  const card = researchElement(document, 'li', 'research-listing');
  card.append(researchElement(document, 'h4', '', merchant));
  const open = [];
  for (const fact of facts) {
    const anchor = researchLink(document, fact.url, mode === 'fixture' ? 'Example retailer source' : 'Retailer source');
    if (fact.status !== 'published' && !anchor) {
      open.push(fact);
      continue;
    }
    const block = researchElement(document, 'div', 'seller-fact');
    block.append(researchElement(document, 'h5', '', researchField(fact.field)),
      // No retailer published the example text, so example data may not carry that heading.
      researchElement(document, 'p', 'muted', fact.status !== 'published' ? 'Needs confirmation'
        : mode === 'fixture' ? 'Example policy text' : 'Published by retailer'),
      researchElement(document, 'p', '', fact.text));
    if (anchor) block.append(anchor);
    card.append(block);
  }
  if (!open.length) return card;
  const block = researchElement(document, 'div', 'seller-fact');
  const line = researchElement(document, 'p');
  line.append(researchElement(document, 'span', 'muted', 'Needs confirmation'),
    researchElement(document, 'span', '', ': ' + open.map(fact => researchField(fact.field).toLowerCase()).join(', ') + '.'));
  const details = researchElement(document, 'details');
  const advice = researchElement(document, 'ul');
  for (const fact of open) advice.append(researchElement(document, 'li', '', fact.text));
  details.append(researchElement(document, 'summary', '', 'What to check'), advice);
  block.append(line, details);
  card.append(block);
  return card;
}

// Built from typed values only, never the shopper's words, so a misread request is not silent.
const conditionNames = { new: 'new', open_box: 'open box', refurbished: 'refurbished', used: 'used' };
function readingNote({ requiredConditions, excludedConditions, conflictingConditions, budgetCents }) {
  const named = kinds => new Intl.ListFormat('en-US', { type: 'disjunction' })
    .format((Array.isArray(kinds) ? kinds : []).filter(kind => Object.hasOwn(conditionNames, kind)).map(kind => conditionNames[kind]));
  const [required, excluded, conflicting] = [requiredConditions, excludedConditions, conflictingConditions].map(named);
  const read = [required ? required + ' only' : excluded && 'no ' + excluded,
    Number.isSafeInteger(budgetCents) && 'up to ' + money(budgetCents)].filter(Boolean);
  const note = [read.length && `Read from your request: ${read.join(', ')}.`,
    conflicting && `Your request both asks for and rules out ${conflicting}, so listings are not filtered on it.`].filter(Boolean).join(' ');
  return note || 'No condition or price limit was read from your request. Add words such as “new only” or “under $2,000” to filter.';
}

// The advisor chooses among the listings in the same answer, so a pick that names no listing here,
// or one since seen sold out, is dropped. A summary with no pick left would recommend nothing.
function recommendation(document, { decision, options, mode }, soldOut) {
  if (!decision?.summary || !Array.isArray(decision.picks)) return;
  const picks = decision.picks.flatMap(pick => {
    const row = pick?.reason && options.find(({ id }) => id && id === pick.id);
    return row && !soldOut(row.url) ? [pickedListing(document, row, pick.reason, mode)] : [];
  });
  if (!picks.length) return;
  return fill(researchElement(document, 'section', 'research-decision'),
    researchElement(document, 'h3', '', 'AI recommendation'),
    paragraph(document, decision.summary),
    decision.model && paragraph(document, decision.model, 'muted'),
    fill(researchElement(document, 'ol', 'research-picks'), ...picks));
}

function pickedListing(document, row, reason, mode) {
  return fill(researchElement(document, 'li'),
    researchElement(document, 'strong', '', row.title),
    paragraph(document, joinFacts(row.merchant, listedPrice(row))),
    paragraph(document, reason),
    listingLink(document, row, mode));
}

function renderResearch(results, answer, soldOut) {
  const document = results.ownerDocument;
  const rows = answer.options;
  if (answer.notice) results.append(paragraph(document, answer.notice, 'research-notice muted'));
  const byModel = new Map();
  for (const row of answer.retailerObservations ?? []) {
    if (!byModel.has(row.title)) byModel.set(row.title, []);
    byModel.get(row.title).push(row);
  }
  for (const [title, observations] of byModel) {
    const list = researchElement(document, 'ul', 'research-list');
    renderRetailers(list, observations);
    const label = observations[0].relation === 'alternative' ? 'Alternative' : 'Retailer pages';
    results.append(researchElement(document, 'h3', '', label + ' · ' + title), list);
  }
  const decision = recommendation(document, answer, soldOut);
  if (decision) results.append(decision);
  const pages = answer.evidence.filter(row => row.field === 'product_page');
  if (rows.length || (!pages.length && !byModel.size)) {
    results.append(listingGroup(document, 'Possible same-item listings', rows.filter(row => row.relation === 'matching_title'), answer.mode, soldOut),
      listingGroup(document, 'Alternatives', rows.filter(row => row.relation === 'alternative'), answer.mode, soldOut));
  }
  if (pages.length) results.append(evidenceGroup(document, pages, answer.mode, true));
  results.append(evidenceGroup(document, answer.evidence.filter(row => row.field !== 'product_page'), answer.mode));
}

const objectRows = value => Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row));
function stockRows(value) {
  return objectRows(value) && value.every(row => typeof row.url === 'string' && stockKey(row.url)
    && (row.exportFrom === undefined || (typeof row.exportFrom === 'string' && /^[A-Z]{2}$/.test(row.exportFrom)))
    && ['in_stock', 'out_of_stock', 'unknown'].includes(row.stock)
    && typeof row.checkedAt === 'string' && Number.isFinite(Date.parse(row.checkedAt)));
}

function priceRows(value) {
  return stockRows(value) && value.every(row => supportedCurrency(row.currency)
    && Number.isSafeInteger(row.priceCents) && row.priceCents > 0);
}

// The request body for what the shopper typed, or nothing when it cannot be sent.
function researchBody(form) {
  const [prompt, zip] = ['prompt', 'zip'].map(name => form.elements[name].value.trim());
  const sendable = prompt && prompt.length <= 600 && /^([0-9]{5})?$/.test(zip);
  // A blank ZIP is undefined, which JSON leaves out.
  return sendable ? JSON.stringify({ cardId: form.dataset.cardId, prompt, zip: zip || undefined }) : undefined;
}

function readableAnswer(answer, mode) {
  const absentOr = (check, rows) => rows === undefined || check(rows);
  return answer?.mode === mode && objectRows(answer.options) && objectRows(answer.evidence)
    && absentOr(stockRows, answer.retailerObservations)
    && absentOr(priceRows, answer.priceUpdates)
    && absentOr(stockRows, answer.stockUpdates);
}

function refusal(status, error) {
  if (status !== 429) return 'Research is unavailable.';
  if (error === 'allowance_used') return 'This server has used its research runs until it restarts.';
  return 'Another research request is running or the page is sending too many. Try again in a moment.';
}

// Gives a readable answer, or the problem to report. An unreachable server rejects.
async function fetchResearch(request, body, mode) {
  const response = await request('/api/comparison', {
    signal: AbortSignal.timeout(60_000), method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  });
  // A body that is not JSON is an unreadable answer, not an unreachable server.
  const answer = await response.json().catch(() => null);
  if (!response.ok) return { problem: refusal(response.status, answer?.error) };
  return readableAnswer(answer, mode) ? { answer } : { problem: 'The research response could not be read.' };
}

export function initAutomaticComparison(form, request = globalThis.fetch, refreshStock = () => {}, soldOut = () => false) {
  const [status, results, button] = ['.research-status', '.research-results', '[type="submit"]'].map(part => form.querySelector(part));
  let displayedRequest;
  // The reading line describes the listings on screen, so it stays in the status for as long as they do.
  let reading;
  function say(text) {
    status.textContent = text;
    if (reading) status.append(researchElement(status.ownerDocument, 'span', 'research-reading', reading));
  }
  function clearResults() {
    displayedRequest = reading = undefined;
    results.replaceChildren();
  }
  function showInvalidInput() {
    clearResults();
    say('Enter a research request and, if helpful, a five-digit US ZIP.');
  }
  // Busy is aria-disabled: a disabled button would drop keyboard focus to the page body.
  const isBusy = () => button.hasAttribute('aria-disabled');
  function setBusy(busy) {
    if (busy) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
    results.setAttribute('aria-busy', String(busy));
  }

  function showAnswer(answer, body) {
    const nextResults = results.ownerDocument.createElement('div');
    // The tracker keeps the first observation at a timestamp. Give it prices before stock-only rows.
    // Filtered prices refresh copied quotes without adding listings to the research results.
    const updates = [answer.retailerObservations, answer.priceUpdates, answer.stockUpdates].flatMap(rows => rows ?? []);
    if (answer.mode === 'live' && updates.length) refreshStock(updates);
    // Research may have waited for advice while a newer direct check completed.
    renderResearch(nextResults, answer, soldOut);
    results.replaceChildren(...nextResults.children);
    displayedRequest = body;
    // Inside the status, so it is announced, and shown even when no listing passed.
    reading = answer.interpretation && readingNote(answer.interpretation);
    say(answer.mode === 'fixture' ? 'Example research results ready.' : 'Research results ready.');
  }

  async function runResearch(body) {
    const repeated = body === displayedRequest;
    if (!repeated) clearResults();
    const previousNote = repeated ? ' Showing results from your previous search.' : '';
    const report = problem => say(`${problem} You can still compare your checkout quotes below.${previousNote}`);
    setBusy(true);
    say('Looking up listings and retailer information…' + previousNote);
    try {
      const { answer, problem } = await fetchResearch(request, body, form.dataset.mode);
      if (problem) report(problem);
      else showAnswer(answer, body);
    } catch {
      report('Research could not be reached.');
    } finally {
      setBusy(false);
    }
  }

  // Native validation fires on each invalid field, before submit, and does not bubble.
  form.addEventListener('invalid', () => {
    if (!isBusy()) showInvalidInput();
  }, true);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (isBusy()) return;
    const body = researchBody(form);
    return body ? runResearch(body) : showInvalidInput();
  });
  form.hidden = false;
}

const declaredConditions = new Map([
  ['used', 'Listed as used'], ['refurbished', 'Listed as refurbished'],
  ['open_box', 'Listed as open box'], ['damaged', 'Listed as damaged'],
]);

const retailerReasons = new Map([
  ['manual', 'Check this listing manually.'],
  ['unavailable', 'Could not reach the listing. Open it directly or try again later.'],
  ['ambiguous', 'Could not verify a single offer for this model. Check the seller’s page.'],
]);

function retailerStock(row) {
  const availability = row.stock === 'in_stock' ? 'Listed in stock' : row.stock === 'out_of_stock' ? 'Listed out of stock' : 'Stock unconfirmed';
  return row.exportFrom ? availability + ' · Import from ' + row.exportFrom : availability;
}

// The evidence line a retailer check gives a copied listing: when it was checked and what it said.
function retailerEvidence(row) {
  return listingSource(row, 'live', true) + ' · ' + retailerStock(row);
}

// Prices here are observations only. Never fill a checkout quote or confirm eligibility.
export function renderRetailers(list, rows) {
  const doc = list.ownerDocument;
  const items = [];
  // Bring observations above manual links without ranking different currencies.
  for (const row of [...rows].sort((a, b) => Number(observed(b)) - Number(observed(a)))) {
    const link = researchLink(doc, row.url, 'View at ' + row.merchant);
    if (!link || !supportedCurrency(row.currency)) continue;
    const stock = retailerStock(row);
    const priced = Number.isSafeInteger(row.priceCents) && row.priceCents > 0;
    // Research kept this page although it showed no current price. It is a link, never an estimate.
    const linkOnly = !priced && !!row.relation && !row.reason;
    const price = priced ? listedAmount(row.currency, row.priceCents)
      : linkOnly ? 'Price unconfirmed at seller (' + row.currency + ')'
        : row.relation ? 'Check price at seller (' + row.currency + ')' : 'Check price at seller';
    const item = researchElement(doc, 'li', 'research-listing');
    item.append(link, researchElement(doc, 'p', '', price + ' · ' + stock));
    const reason = retailerReasons.get(row.reason);
    if (reason && !observed(row)) item.append(researchElement(doc, 'p', 'muted', reason));
    if (observed(row) && Number.isFinite(Date.parse(row.checkedAt))) {
      item.append(researchElement(doc, 'p', 'muted', listingSource(row, 'live', true)));
    }
    const declared = declaredConditions.get(row.declaredCondition);
    if (row.relation || declared) item.append(researchElement(doc, 'p', 'muted',
      row.condition === 'new' ? 'Listed as new' : declared ?? 'Condition unconfirmed'));
    if (!linkOnly) offerEstimate(item, row, { retailer: true, stock, condition: declared });
    items.push(item);
  }
  list.replaceChildren(...items);
}

export function bindRetailers(button, status, list, request = globalThis.fetch, refreshStock = () => {}) {
  button.disabled = false;
  button.addEventListener('click', async () => {
    if (button.hasAttribute('aria-disabled')) return;
    button.setAttribute('aria-disabled', 'true');
    list.replaceChildren();
    status.textContent = 'Checking retailer pages…';
    try {
      const response = await request('/api/retailers/check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cardId: button.dataset.cardId }),
      });
      // A 429 from a proxy may carry no JSON. Only an explicit allowance error means the runs are used up.
      const result = await response.json().catch(() => null);
      if (response.status === 429) {
        status.textContent = result?.error === 'allowance_used' ? 'The retailer check allowance has been used.'
          : 'Another retailer check is running or the page is sending too many. Try again in a moment.';
        return;
      }
      if (!response.ok || result?.mode !== 'live' || !stockRows(result.retailers)) throw new Error('Retailer check failed');
      renderRetailers(list, result.retailers);
      refreshStock(result.retailers);
      status.textContent = result.retailers.some(observed)
        ? 'Store listings can change. Verify the final price and delivery with each retailer.'
        : 'No price or stock could be read from these pages. Check the seller pages directly.';
    } catch {
      status.textContent = 'Retailer checks are unavailable. You can still compare quotes below.';
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });
}

// The server leaves out the parts that are switched off, so each one is optional.
function startPage(page) {
  const [worksheet, checkButton, researchForm] = ['quote-comparison', 'check-retailers', 'automatic-comparison']
    .map(id => page.getElementById(id));
  const stock = createStockTracker();
  // Without a worksheet there are no quotes to refresh, only stock to remember.
  const refreshStock = worksheet ? initComparison(worksheet, stock) : stock.update;
  if (checkButton) {
    bindRetailers(checkButton, page.getElementById('retailer-status'), page.getElementById('retailer-results'), globalThis.fetch, refreshStock);
  }
  if (researchForm) initAutomaticComparison(researchForm, globalThis.fetch, refreshStock, stock.soldOut);
}

if (globalThis.document) startPage(document);
