// All prices, including whole yen, arrive in hundredths from the comparison.
const shared = [
  ['shipping', 'Shipping'],
  ['tax', 'Tax / VAT'],
  ['other', 'Handling and other fees'],
];
const percentages = new Set(['fx', 'vat']);

// Market labels alone say nothing about dispatch or customs clearance.
const customsUnion = new Set(['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'LU', 'NL', 'PT']);

function domestic(pair) {
  return pair.homeMarket && pair.homeMarket === pair.foreignMarket;
}

function euShipment(pair) {
  return !domestic(pair) && customsUnion.has(pair.homeMarket) && customsUnion.has(pair.foreignMarket);
}

function fieldsFor(pair) {
  const fields = [...shared];
  if (!domestic(pair)) fields.push(['duty', 'Import duty']);
  if (pair.homeCurrency !== pair.foreignCurrency) fields.push(['fx', 'Card FX fee (%)']);
  // A foreign sticker price can include that market's VAT or consumption tax, which an export sale may remove.
  if (!domestic(pair)) fields.push(['vat', 'VAT in foreign price (%)']);
  return fields;
}

// Reads what a shopper types or pastes: surrounding spaces are ignored, a percentage may end in %, and a
// decimal comma is accepted only where it cannot be a thousands separator (one or two digits after it).
function readAmount(raw, whole, percent) {
  let text = String(raw ?? '').trim();
  if (percent) text = text.replace(/\s*%$/, '');
  if (text === '') return raw == null || String(raw).trim() === '' ? null : NaN;
  if (!whole && /^\d{1,10},\d{1,2}$/.test(text)) text = text.replace(',', '.');
  const pattern = whole ? /^\d{1,10}$/ : /^\d{1,10}(?:\.\d{1,2})?$/;
  if (!pattern.test(text)) return NaN;
  const [units, fraction = ''] = text.split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}

// Multiply before rounding. With ten-digit prices this product can exceed
// safe integer precision. Round half up once, to the home currency unit.
function cardFee(cents, basisPoints, yen) {
  const step = yen ? 100n : 1n;
  const divisor = 10000n * step;
  return Number(((BigInt(cents) * BigInt(basisPoints) + divisor / 2n) / divisor) * step);
}

// The item price before the foreign market's VAT, rounded half up once to the home currency unit.
function withoutVat(cents, basisPoints, yen) {
  const step = yen ? 100n : 1n;
  const divisor = (10000n + BigInt(basisPoints)) * step;
  return Number(((BigInt(cents) * 10000n * 2n + divisor) / (divisor * 2n)) * step);
}

export function estimateLandedCosts(pair, values) {
  const yen = pair.homeCurrency === 'JPY';
  const missing = [];
  const invalid = [];
  const fields = fieldsFor(pair);
  let fee = null;
  let exportItem = pair.convertedCents;

  function read(key, id) {
    const amount = readAmount(values[key], yen && !percentages.has(id), percentages.has(id));
    if (amount === null || !Number.isFinite(amount) || (percentages.has(id) && amount > 10000)) {
      (amount === null ? missing : invalid).push(key);
      return null;
    }
    return amount;
  }

  function total(side, base) {
    let sum = base;
    let complete = true;
    for (const [id] of side === 'local' ? shared : fields) {
      if (id === 'fx' || id === 'vat') continue;
      if (id === 'duty' && euShipment(pair) && values['eu-circulation'] === true) continue;
      const amount = read(side + '-' + id, id);
      if (amount === null) complete = false;
      else sum += amount;
    }
    return complete ? sum : null;
  }

  const local = total('local', pair.homeCents);
  // VAT comes off the item first, so the card fee and break-even use the price the seller would charge for export.
  let importBase = pair.convertedCents;
  let importComplete = true;
  if (fields.some(([id]) => id === 'vat')) {
    const vat = read('import-vat', 'vat');
    if (vat === null) importComplete = false;
    else exportItem = importBase = withoutVat(pair.convertedCents, vat, yen);
  }
  let imported = total('import', importBase);
  if (fields.some(([id]) => id === 'fx')) {
    const rate = read('import-fx', 'fx');
    if (rate === null) importComplete = false;
    else {
      fee = cardFee(importBase, rate, yen);
      if (imported !== null) imported += fee;
    }
  }
  if (!importComplete) imported = null;
  const complete = local !== null && imported !== null;
  return {
    local, imported, fee, missing, invalid, exportItem: importComplete ? exportItem : null,
    difference: complete ? imported - local : null,
    breakEven: complete ? local - exportItem : null,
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
  const beforeVat = element('div', '', 'muted');
  for (const [id, label] of fieldsFor(pair)) {
    const line = row(label);
    for (const side of ['local', 'import']) {
      const cell = line.insertCell();
      if (side === 'local' && (id === 'duty' || percentages.has(id))) {
        cell.textContent = '—';
        continue;
      }
      const key = side + '-' + id;
      const input = element('input');
      const units = percentages.has(id) ? '' : ' in ' + homeCurrency;
      input.setAttribute('aria-label', (id === 'duty' ? '' : side === 'local' ? 'Local ' : second + ' ') + label + units);
      input.setAttribute('aria-describedby', 'landed-help');
      input.name = key;
      input.autocomplete = 'off';
      input.inputMode = homeCurrency === 'JPY' && !percentages.has(id) ? 'numeric' : 'decimal';
      input.placeholder = 'Unknown';
      if (previous?.signature === signature) input.value = previous.inputs[key].value;
      input.oninput = update;
      inputs[key] = input;
      cell.append(input);
      if (id === 'fx') cell.append(fee);
      if (id === 'vat') cell.append(beforeVat);
    }
  }
  const totals = row('Estimated total');
  const local = totals.insertCell();
  const imported = totals.insertCell();
  const result = element('div', '', 'landed-result');
  result.setAttribute('role', 'status');

  let circulation;
  if (euShipment(pair)) {
    circulation = element('input');
    circulation.type = 'checkbox';
    circulation.name = 'eu-circulation';
    circulation.checked = false;
    const duty = inputs['import-duty'];
    duty.disabled = false;
    let enteredDuty;
    circulation.oninput = () => {
      if (circulation.checked) enteredDuty = duty.value;
      duty.disabled = circulation.checked;
      duty.value = circulation.checked ? '0' : enteredDuty;
      update();
    };
  }

  function update() {
    const values = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
    if (circulation) values['eu-circulation'] = circulation.checked;
    const estimate = estimateLandedCosts(pair, values);
    const { invalid, missing, difference, breakEven } = estimate;
    for (const [key, input] of Object.entries(inputs)) {
      input.setAttribute('aria-invalid', String(invalid.includes(key)));
    }
    fee.textContent = estimate.fee === null ? '' : money(estimate.fee);
    beforeVat.textContent = estimate.exportItem === null || estimate.exportItem === convertedCents ? ''
      : 'Item before VAT: ' + money(estimate.exportItem);
    local.textContent = estimate.local === null ? 'Incomplete' : money(estimate.local);
    imported.textContent = estimate.imported === null ? 'Incomplete' : money(estimate.imported);
    if (invalid.length) {
      const amounts = invalid.some(key => !percentages.has(key.split('-')[1]));
      const rates = invalid.some(key => percentages.has(key.split('-')[1]));
      const format = homeCurrency === 'JPY' ? 'Enter whole yen' : 'Enter amounts with up to two decimal places';
      result.textContent = 'Check the highlighted charges.' +
        (amounts ? ' ' + format + ', up to 10 digits, with no signs or thousands separators.' : '') +
        (rates ? ' Enter percentages from 0 to 100 with up to two decimal places.' : '');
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
    for (const input of Object.values(inputs)) if (!input.disabled && input.value.trim() === '') input.value = '0';
    update();
  }), button('Clear charges', () => {
    if (circulation) {
      circulation.checked = false;
      inputs['import-duty'].disabled = false;
    }
    for (const input of Object.values(inputs)) input.value = '';
    update();
  }));
  const help = element('p', 'Enter extra charges in ' + homeCurrency + ' for delivery to the same address. ' +
    'Do not add tax already included in the price. Use 0 for free or included charges. ' +
    'Leave unknowns blank. These estimates stay in this tab.');
  help.id = 'landed-help';
  root.append(element('h3', 'Estimate landed costs'), help);
  if (homeCurrency !== foreignCurrency) {
    root.append(element('p', 'The FX fee applies only to the converted item price. Enter 0% if the rate includes it. ' +
      'Include any card fees on shipping or tax under other fees.', 'muted'));
  }
  if (!domestic(pair)) {
    root.append(element('p', 'Sticker prices abroad often include that market’s VAT or consumption tax. ' +
      'Enter the rate only if the seller confirms removal for export. Enter 0% if the seller keeps the tax ' +
      'or the price excludes it.', 'muted'));
  }
  if (circulation) {
    const label = element('label', '', 'eu-shipment');
    label.append(circulation, element('span', 'I confirmed shipment within the EU customs union ' +
      'and free circulation of the goods. Apply zero import duty.'));
    root.append(label);
  }
  // A new rate converts the item again, but tax, duty and fees entered for the old value stay as typed.
  if (previous?.signature === signature && previous.converted !== convertedCents
    && Object.values(inputs).some(input => input.value.trim() !== '')) {
    root.append(element('p', 'The rate changed. Recheck tax, duty and fees that depend on the item value.', 'landed-note muted'));
  }
  root.append(table, actions, result, element('p', 'Verify stock, market version, menu language, warranty coverage, ' +
    'return shipping and delivery dates with the seller. Confirm taxes, any duties and the final price before ordering.', 'muted'));
  update();
}
