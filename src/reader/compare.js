const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = cents => usd.format(cents / 100);

function cents(input) {
  if (!/^[0-9]{1,9}(\.[0-9]{1,2})?$/.test(input)) return null;
  const [dollars, fraction = ''] = input.split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}

// Only shopper-confirmed quotes with all amounts for the selected coverage enter the ranking.
export function compareQuotes(quotes, withProtection) {
  const eligible = [];
  const notes = [];
  for (const [index, quote] of quotes.entries()) {
    if (!quote.seller && !quote.base && !quote.plan && quote.eligibility === 'pending') continue;
    const name = quote.seller || `Option ${index + 1}`;
    const base = cents(quote.base);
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
  let decision;
  if (!first) decision = 'Add a confirmed checkout quote to compare.';
  else if (!next) decision = `${first.name} is the only confirmed total at ${money(first.total)}.`;
  else if (first.total === next.total) {
    const tied = eligible.filter(item => item.total === first.total);
    decision = `${tied.map(item => item.name).join(' and ')} tie at ${money(first.total)}.`;
  } else {
    decision = `${first.name} has the lowest confirmed total at ${money(first.total)}. ${next.name} is ${money(next.total)} (${money(next.total - first.total)} more).`;
  }
  return [decision, ...notes].join('\n');
}

function initComparison(form) {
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
  form.addEventListener('input', () => { result.textContent = ''; });
  coverage.addEventListener('change', () => {
    for (const row of grid.children) setProtectionField(row);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const quotes = Array.from(grid.children, row => {
      const fields = row.elements;
      return { seller: fields.seller.value.trim(), base: fields.base.value, plan: fields.plan.value, eligibility: fields.eligibility.value };
    });
    result.textContent = compareQuotes(quotes, coverage.checked);
  });
  form.hidden = false;
}

if (typeof document !== 'undefined') initComparison(document.querySelector('#quote-comparison'));
