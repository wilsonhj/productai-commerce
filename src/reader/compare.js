import { onFollow, sendClick } from './client.js';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = cents => usd.format(cents / 100);

// Accepts amounts written the way checkouts and this page print them: "2799.99",
// "2,799.99" or "$2,799.99". Anything else is unknown, never zero.
function cents(input) {
  const amount = String(input ?? '').trim().replace(/^\$\s*/, '');
  if (!/^([0-9]{1,9}|[0-9]{1,3}(,[0-9]{3}){1,2})(\.[0-9]{1,2})?$/.test(amount)) return null;
  const [dollars, fraction = ''] = amount.replaceAll(',', '').split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}

const blank = value => !String(value ?? '').trim();

// Only shopper-confirmed quotes with all amounts for the selected coverage enter the ranking.
export function compareQuotes(quotes, withProtection) {
  const sellerCounts = new Map();
  for (const quote of quotes) {
    const seller = quote.seller?.toLowerCase();
    if (seller) sellerCounts.set(seller, (sellerCounts.get(seller) ?? 0) + 1);
  }

  const eligible = [];
  const notes = [];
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
    if (quote.eligibility !== 'confirmed') {
      const reasons = { pending: 'confirm the item, availability and price', unavailable: 'unavailable by your deadline',
        different: 'different configuration or condition', excluded: 'ineligible price or match' };
      notes.push(`${name}: ${reasons[quote.eligibility] || reasons.pending}.`);
    } else if (!quote.seller || base === null || plan === null) {
      const missing = !quote.seller ? 'seller name' : base === null ? 'checkout total' : 'protection quote';
      notes.push(`${name}: enter the ${missing}.`);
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

function initComparison(form) {
  bindRetailerClicks(form.closest('main') ?? document, form.dataset.cardId);
  const grid = form.querySelector('.quote-grid');
  const template = document.querySelector('#quote-row');
  const coverage = form.elements.protected;
  const result = form.querySelector('.quote-result');
  function setProtectionField(row) {
    row.querySelector('.plan-field').hidden = !coverage.checked;
    row.elements.plan.disabled = !coverage.checked;
  }
  function addRow() {
    const row = template.content.firstElementChild.cloneNode(true);
    row.querySelector('legend').textContent = `Option ${grid.children.length + 1}`;
    setProtectionField(row);
    grid.append(row);
    return row;
  }
  addRow();
  addRow();
  form.querySelector('.add-quote').addEventListener('click', () => addRow().querySelector('input').focus());
  coverage.addEventListener('change', () => {
    for (const row of grid.children) setProtectionField(row);
  });
  function updateResult() {
    const quotes = Array.from(grid.children, row => {
      const fields = row.elements;
      return { seller: fields.seller.value.trim(), base: fields.base.value, plan: fields.plan.value, eligibility: fields.eligibility.value };
    });
    const decision = compareQuotes(quotes, coverage.checked);
    if (result.textContent !== decision) result.textContent = decision;
  }
  bindResultUpdates(form, result, updateResult);
  form.hidden = false;
}

if (typeof document !== 'undefined') initComparison(document.querySelector('#quote-comparison'));
