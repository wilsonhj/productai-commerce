import { rateExpiry } from './rate-window.js';

const day = 86_400_000;
const byId = id => document.getElementById(id);
const validCents = cents => Number.isSafeInteger(cents) && cents > 0 && cents < 1e12;
const money = (cents, currency) => new Intl.NumberFormat('en', {
  style: 'currency', currency, currencyDisplay: 'code',
}).format(cents / 100);

export function manualCents(text, currency) {
  if (typeof text !== 'string' || !/^[0-9]{1,10}(?:\.\d{1,2})?$/.test(text) || (currency === 'JPY' && text.includes('.'))) return;
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole + fraction.padEnd(2, '0'));
  if (validCents(cents)) return cents;
}

// Both direct feeds use hundredths, including for whole yen. Keep the rate
// as a decimal fraction until the final rounding in the home currency.
function decimal(text) {
  if (typeof text !== 'string' || !/^(?:\d{1,6}(?:\.\d{1,10})?|\.\d{1,10})$/.test(text) || Number(text) <= 0) return;
  const [whole, fraction = ''] = text.split('.');
  return { units: BigInt(whole + fraction), scale: 10n ** BigInt(fraction.length) };
}

export function convertPrice(foreignCents, homeCurrency, foreignRate, homeRate = '1') {
  const home = decimal(homeRate);
  const foreign = decimal(foreignRate);
  if (!validCents(foreignCents) || !home || !foreign) return;
  const step = homeCurrency === 'JPY' ? 100n : 1n;
  const numerator = BigInt(foreignCents) * home.units * foreign.scale;
  const denominator = foreign.units * home.scale * step;
  const result = Number((numerator + denominator / 2n) / denominator * step);
  if (validCents(result)) return result;
}

export function referenceRate(data, home, foreign, now = Date.now()) {
  const { asOf, rates } = data ?? {};
  const end = rateExpiry(asOf, now);
  if (!end || rates?.EUR !== 1) return;
  if (![rates[home], rates[foreign]].every(rate => Number.isFinite(rate) && decimal(String(rate)))) return;
  return { asOf, end, homeRate: String(rates[home]), foreignRate: String(rates[foreign]) };
}

export function currentPrices(candidates, now = Date.now()) {
  const prices = [];
  for (const { item, sellers, stale } of candidates.values()) {
    if (!sellers || stale) continue;
    const file = sellers.inventory;
    const inventory = file?.status === 'matched' ? file.rows : [];
    for (const row of [...sellers.listings, ...inventory]) {
      if (row.superseded || row.reason || row.stock !== 'in_stock' || row.currency !== item.currency
          || !validCents(row.priceCents) || (row.currency === 'JPY' && row.priceCents % 100)) continue;
      const checked = Date.parse(row.checkedAt);
      const fromFile = inventory.includes(row);
      const expiry = fromFile || row.expiresAt !== undefined ? Date.parse(row.expiresAt) : Infinity;
      const end = Math.min(checked + day, expiry);
      if (!(checked <= now && now < end)) continue;
      const seller = row.merchant ?? new URL(row.url).hostname;
      const model = [row.productName ?? item.name, item.partNumber, item.variant].filter(Boolean).join(' · ');
      const unit = row.unitId ? ' · Unit ' + row.unitId : '';
      const label = money(row.priceCents, item.currency) + ' · ' + item.market + ' · ' + seller;
      prices.push({ row, end, checked, label, model, unit, fromFile, market: item.market,
        currency: item.currency, cents: row.priceCents, condition: row.condition });
    }
  }
  return prices;
}

// Times are shown in this browser's zone, which the text has to name.
export const localTime = time => new Date(time).toLocaleString(undefined, { timeZoneName: 'short' });

function paragraph(text, muted = false) {
  const p = document.createElement('p');
  p.textContent = text;
  if (muted) p.className = 'muted';
  return p;
}

function readSlot(side, prices) {
  const field = name => byId(side + '-' + name);
  const choice = field('offer').value;
  const details = field('details');
  field('manual').hidden = choice !== 'manual';
  details.replaceChildren();
  if (!choice) return;
  if (choice === 'manual') {
    const market = field('market').value;
    const currency = field('market').selectedOptions[0].dataset.currency;
    const input = field('price');
    input.placeholder = currency === 'JPY' ? 'Whole yen' : '0.00';
    const cents = manualCents(input.value.trim(), currency);
    if (input.value && !cents) {
      details.append(paragraph(currency === 'JPY' ? 'Enter a positive whole yen amount.' :
        'Enter a positive amount with up to two decimal places, without separators.'));
    }
    if (!market || !cents) return;
    const seller = field('seller').value.trim() || 'Manual price';
    const model = field('model').value.trim();
    const condition = field('condition').value.toLowerCase().replace(' ', '-');
    const label = market + ' · ' + seller + ' · ' + money(cents, currency);
    details.append(paragraph(label), paragraph('Entered by you · Stock and price unverified', true));
    return { market, currency, cents, label, model, condition, key: [side, market, seller, cents, model, condition] };
  }
  const price = prices.get(choice);
  if (!price) return;
  const { row, fromFile, model, unit, checked, end } = price;
  details.append(paragraph(price.label), paragraph(model),
    paragraph((fromFile ? 'Inventory file' : 'Seller page') + ' · SKU ' + row.sku + unit),
    paragraph('In stock · ' + (row.condition ?? 'Condition unknown')),
    paragraph('Observed ' + localTime(checked) + ' · Expires ' + localTime(end), true));
  return { ...price, key: choice };
}

function showDifference(out, home, foreign, converted) {
  const format = cents => money(cents, home.currency);
  const difference = converted - home.cents;
  const heading = document.createElement('strong');
  const equal = home.currency === foreign.currency ? 'Same item price' : 'Same item price after conversion';
  heading.textContent = difference === 0 ? equal :
    'Second item price is ' + format(Math.abs(difference)) + (difference > 0 ? ' higher' : ' lower');
  const checks = [];
  if (!home.condition || !foreign.condition) checks.push('Condition is unconfirmed.');
  else if (home.condition !== foreign.condition) checks.push('Conditions differ.');
  if (!home.model || !foreign.model) checks.push('Confirm the exact model and configuration.');
  else if (home.model !== foreign.model) checks.push('Model or configuration descriptions differ.');
  if (home.market !== foreign.market) checks.push('Regional editions can differ. Check language, compatibility and warranty.');
  out.append(heading, paragraph('Home ' + format(home.cents) + ' · Second ' +
    money(foreign.cents, foreign.currency) + (home.currency === foreign.currency ? '' : ' ≈ ' + format(converted))),
    paragraph(checks.join(' ') + ' Item prices alone cannot establish checkout cost or savings.', true));
}

export function mountCrossBorder(candidates, post, renderLandedCosts) {
  const input = byId('exchange-rate');
  const button = byId('get-rate');
  const source = byId('rate-source');
  const out = byId('price-difference');
  const slots = ['home', 'foreign'];
  const identities = new WeakMap();
  let sequence = 0;
  let prices;
  let pair;
  let request = 0;
  let reference;
  let timer;

  function resetRate() {
    request++;
    clearTimeout(timer);
    button.removeAttribute('aria-disabled');
    source.textContent = '';
    reference = undefined;
  }

  function refresh() {
    // A replacement row gets its own ID, even if it occupies the same
    // position in the results. Never silently select a replacement price.
    prices = new Map();
    for (const price of currentPrices(candidates)) {
      if (!identities.has(price.row)) identities.set(price.row, 'seller-' + ++sequence);
      prices.set(identities.get(price.row), price);
    }
    for (const side of slots) {
      const select = byId(side + '-offer');
      const previous = select.value;
      select.options.length = 2;
      for (const [id, price] of prices) {
        select.add(new Option(price.label + ' · ' + price.model + price.unit, id));
      }
      select.value = previous === 'manual' || prices.has(previous) ? previous : '';
      if (previous && !select.value) select.dataset.retired = 'true';
    }
    update();
  }

  function update() {
    if ([...prices.values()].some(price => price.end <= Date.now())) return refresh();
    const [home, foreign] = slots.map(side => readSlot(side, prices));
    // One observation cannot be compared with itself: take a chosen price out of the other list.
    const chosen = slots.map(side => byId(side + '-offer').value);
    slots.forEach((side, index) => {
      for (const option of byId(side + '-offer').options) {
        option.disabled = option.value !== '' && option.value !== 'manual' && option.value === chosen[1 - index];
      }
    });
    byId('price-need').textContent = prices.size === 1 && chosen.includes('')
      ? 'Only one seller price is current, so it can fill one side. For the other, check another seller or choose \u201cEnter a price manually\u201d.' : '';
    const next = home && foreign && home.currency !== foreign.currency ? [home.currency, foreign.currency] : null;
    if (String(next) !== String(pair)) {
      resetRate();
      input.value = '';
      pair = next;
    }
    byId('rate-controls').hidden = !pair;
    out.replaceChildren();
    let comparison = null;
    let selectedPair;
    if (slots.some(side => byId(side + '-offer').dataset.retired)) {
      out.append(paragraph('A selected price is no longer current. Choose another price or check the seller again.'));
    } else if (home && foreign && home.row && home.row === foreign.row) {
      out.append(paragraph('Choose two different observations.'));
    } else if (home && foreign) {
      selectedPair = JSON.stringify([home.key, foreign.key]);
      let converted = foreign.cents;
      if (pair) {
        byId('rate-direction').textContent = foreign.currency + ' per 1 ' + home.currency;
        if (reference && Date.now() >= reference.end) {
          resetRate();
          input.value = '';
          source.textContent = 'Reference rate expired. Request another or enter your own.';
        }
        converted = reference ? convertPrice(foreign.cents, home.currency, reference.foreignRate, reference.homeRate)
          : convertPrice(foreign.cents, home.currency, input.value.trim());
        if (!converted && input.value) out.append(paragraph('Check the rate and amounts. Use a positive decimal rate with up to ten decimal places.'));
      }
      if (converted) {
        showDifference(out, home, foreign, converted);
        comparison = { homeCents: home.cents, foreignCents: foreign.cents, convertedCents: converted,
          homeCurrency: home.currency, foreignCurrency: foreign.currency,
          homeMarket: home.market, foreignMarket: foreign.market,
          homeLabel: home.label, foreignLabel: foreign.label, key: selectedPair };
      }
    }
    renderLandedCosts(byId('landed-costs'), comparison, selectedPair);
  }

  for (const side of slots) {
    // Never silently relabel an entered amount with another currency.
    const market = byId(side + '-market');
    market.oninput = () => {
      const currency = market.selectedOptions[0].dataset.currency;
      if (market.dataset.previous && market.dataset.previous !== currency) byId(side + '-price').value = '';
      market.dataset.previous = currency ?? '';
    };
    byId(side + '-slot').oninput = () => {
      delete byId(side + '-offer').dataset.retired;
      update();
    };
  }
  input.oninput = () => {
    resetRate();
    if (input.value) source.textContent = 'Manual rate';
    update();
  };
  button.onclick = async () => {
    update();
    if (!pair || button.hasAttribute('aria-disabled')) return;
    // Keep manual input intact until a valid replacement arrives. Never
    // reinterpret a rounded ECB display value as the shopper's own rate.
    if (reference) input.value = '';
    resetRate();
    update();
    const id = request;
    // Busy is aria-disabled: a disabled button would drop keyboard focus to the page body.
    button.setAttribute('aria-disabled', 'true');
    source.textContent = 'Getting reference rate…';
    const result = await post('rates', {}).catch(() => null);
    if (id !== request) return;
    button.removeAttribute('aria-disabled');
    reference = referenceRate(result, ...pair);
    if (reference) {
      const { foreignRate, homeRate, asOf, end } = reference;
      input.value = String(Number((Number(foreignRate) / Number(homeRate)).toFixed(10)));
      source.textContent = 'ECB reference · ' + asOf + ' · Indicative only';
      timer = setTimeout(update, Math.max(1, end - Date.now()));
    } else {
      const missing = result?.rates?.EUR === 1 && rateExpiry(result.asOf, Date.now())
        ? pair.filter(currency => !Object.hasOwn(result.rates, currency)) : [];
      const reason = missing.length ? 'ECB rate unavailable for ' + missing.join(' and ') + '.' : 'Reference rate unavailable.';
      source.textContent = reason + (input.value.trim() ? ' Manual rate retained.' : ' Enter your own rate.');
    }
    update();
  };
  byId('cross-border').hidden = false;
  refresh();
  return refresh;
}
