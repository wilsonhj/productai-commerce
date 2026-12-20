// All prices, including whole yen, arrive in hundredths from the comparison.
const shared = [
  ['shipping', 'Shipping'],
  ['tax', 'Tax / VAT'],
  ['other', 'Handling and other fees'],
];

function domestic(pair) {
  return pair.homeMarket && pair.homeMarket === pair.foreignMarket;
}

function fieldsFor(pair) {
  const fields = [...shared];
  if (!domestic(pair)) fields.push(['duty', 'Import duty']);
  if (pair.homeCurrency !== pair.foreignCurrency) fields.push(['fx', 'Card FX fee (%)']);
  return fields;
}

function readAmount(raw, whole) {
  if (raw == null || raw === '') return null;
  const pattern = whole ? /^\d{1,10}$/ : /^\d{1,10}(?:\.\d{1,2})?$/;
  if (!pattern.test(raw)) return NaN;
  const [units, fraction = ''] = raw.split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}

// Multiply before rounding. With ten-digit prices this product can exceed
// safe integer precision. Round half up once, to the home currency unit.
function cardFee(cents, basisPoints, yen) {
  const step = yen ? 100n : 1n;
  const divisor = 10000n * step;
  return Number(((BigInt(cents) * BigInt(basisPoints) + divisor / 2n) / divisor) * step);
}

export function estimateLandedCosts(pair, values) {
  const yen = pair.homeCurrency === 'JPY';
  const missing = [];
  const invalid = [];
  let fee = null;

  function total(side, base) {
    let sum = base;
    let complete = true;
    for (const [id] of side === 'local' ? shared : fieldsFor(pair)) {
      const key = side + '-' + id;
      const amount = readAmount(values[key], yen && id !== 'fx');
      if (amount === null || !Number.isFinite(amount) || (id === 'fx' && amount > 10000)) {
        (amount === null ? missing : invalid).push(key);
        complete = false;
      } else if (id === 'fx') {
        fee = cardFee(base, amount, yen);
        sum += fee;
      } else {
        sum += amount;
      }
    }
    return complete ? sum : null;
  }

  const local = total('local', pair.homeCents);
  const imported = total('import', pair.convertedCents);
  const complete = local !== null && imported !== null;
  return {
    local, imported, fee, missing, invalid,
    difference: complete ? imported - local : null,
    breakEven: complete ? local - pair.convertedCents : null,
  };
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const control = element('button', label, 'action action-retailer');
  control.type = 'button';
  control.onclick = action;
  return control;
}

const panels = new WeakMap();

export function renderLandedCosts(root, pair, selectedPair) {
  const previous = panels.get(root);
  // Keep the shopper's inputs during a rate refresh, but never show an old
  // estimate or retain amounts once either price is changed or withdrawn.
  if (!pair) {
    if (!selectedPair || selectedPair !== previous?.key) panels.delete(root);
    root.replaceChildren();
    root.hidden = true;
    return;
  }
  if (!root.hidden && previous?.key === pair.key && previous.converted === pair.convertedCents) return;
  root.replaceChildren();
  root.hidden = false;

  const { homeCurrency, homeCents, foreignCents, foreignCurrency, convertedCents } = pair;
  const second = domestic(pair) ? 'Second' : 'Import';
  const formatter = new Intl.NumberFormat('en', { style: 'currency', currency: homeCurrency, currencyDisplay: 'code' });
  const money = cents => formatter.format(cents / 100);
  // Only a change in conversion for these same offers can retain inputs.
  const signature = JSON.stringify([pair.key, pair.homeMarket, pair.foreignMarket, homeCurrency, homeCents, foreignCurrency, foreignCents]);
  const inputs = {};
  panels.set(root, { signature, inputs, key: pair.key, converted: convertedCents });

  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const text of ['Cost · ' + homeCurrency, 'Local', second]) {
    const cell = element('th', text);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  function row(label) {
    const line = body.insertRow();
    const name = element('th', label);
    name.scope = 'row';
    line.append(name);
    return line;
  }

  const offers = row('Item');
  const item = (price, label) => {
    offers.insertCell().append(element('strong', money(price)), element('div', label, 'muted'));
  };
  item(homeCents, pair.homeLabel);
  item(convertedCents, pair.foreignLabel);
  const fee = element('div', '', 'muted');
  for (const [id, label] of fieldsFor(pair)) {
    const line = row(label);
    for (const side of ['local', 'import']) {
      const cell = line.insertCell();
      if (side === 'local' && (id === 'duty' || id === 'fx')) {
        cell.textContent = '—';
        continue;
      }
      const key = side + '-' + id;
      const input = element('input');
      const units = id === 'fx' ? '' : ' in ' + homeCurrency;
      input.setAttribute('aria-label', (id === 'duty' ? '' : side === 'local' ? 'Local ' : second + ' ') + label + units);
      input.setAttribute('aria-describedby', 'landed-help');
      input.name = key;
      input.autocomplete = 'off';
      input.inputMode = homeCurrency === 'JPY' && id !== 'fx' ? 'numeric' : 'decimal';
      input.placeholder = 'Unknown';
      if (previous?.signature === signature) input.value = previous.inputs[key].value;
      input.oninput = update;
      inputs[key] = input;
      cell.append(input);
      if (id === 'fx') cell.append(fee);
    }
  }
  const totals = row('Estimated total');
  const local = totals.insertCell();
  const imported = totals.insertCell();
  const result = element('div', '', 'landed-result');
  result.setAttribute('role', 'status');

  function update() {
    const values = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
    const estimate = estimateLandedCosts(pair, values);
    const { invalid, missing, difference, breakEven } = estimate;
    for (const [key, input] of Object.entries(inputs)) {
      input.setAttribute('aria-invalid', String(invalid.includes(key)));
    }
    fee.textContent = estimate.fee === null ? '' : money(estimate.fee);
    local.textContent = estimate.local === null ? 'Incomplete' : money(estimate.local);
    imported.textContent = estimate.imported === null ? 'Incomplete' : money(estimate.imported);
    if (invalid.length) {
      const format = homeCurrency === 'JPY' ? 'Enter whole yen' : 'Enter amounts with up to two decimal places';
      result.textContent = 'Check the highlighted charges. ' + format +
        '. Use up to 10 digits before the decimal point and no signs or commas.' +
        (invalid.includes('import-fx') ? ' Enter a fee from 0 to 100% with up to two decimal places.' : '');
    } else if (missing.length) {
      result.textContent = missing.length === 1 ? '1 charge still unknown.' : missing.length + ' charges still unknown.';
    } else {
      const differenceText = difference === 0 ? 'The estimates match.' :
        'The ' + second.toLowerCase() + ' estimate is ' + money(Math.abs(difference)) + (difference < 0 ? ' lower.' : ' higher.');
      const threshold = breakEven < 0 ? 'The second item alone exceeds the local estimate.' :
        'The estimates break even when all extra charges on the second item total ' + money(breakEven) + '.';
      result.replaceChildren(element('strong', differenceText), element('div', threshold));
    }
  }

  const actions = element('div', '', 'actions');
  actions.append(button('Set blank charges to zero', () => {
    for (const input of Object.values(inputs)) if (input.value === '') input.value = '0';
    update();
  }), button('Clear charges', () => {
    for (const input of Object.values(inputs)) input.value = '';
    update();
  }));
  const help = element('p', 'Enter extra charges in ' + homeCurrency + ' for delivery to the same address. ' +
    'Use 0 for free or included charges. Leave unknowns blank. These estimates stay in this tab.');
  help.id = 'landed-help';
  root.append(element('h3', 'Estimate landed costs'), help);
  if (homeCurrency !== foreignCurrency) {
    root.append(element('p', 'The FX fee applies only to the converted item price. Enter 0% if the rate includes it. ' +
      'Include any card fees on shipping or tax under other fees.', 'muted'));
  }
  root.append(table, actions, result, element('p', 'Verify stock, market version, menu language, warranty coverage, ' +
    'return shipping and delivery dates with the seller. Confirm taxes, any duties and the final price before ordering.', 'muted'));
  update();
}
