const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const timestampFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
});
const outcomeLabels = {
  worked: 'Worked', failed: 'Rejected', expired: 'Expired', not_applicable: 'Not tried',
};
const testLabels = {
  green: 'Last test worked',
  yellow: 'Mixed or uncertain test results',
  red: 'Last test failed',
  untested: 'No checkout test on record',
};
const stateLabels = {
  empty: 'No offers returned',
  scoped_negative: 'No offers found in checked channels',
  untested: 'Store offers are untested',
  withheld: 'Offer details withheld',
  unresolved: 'Store could not be matched',
};
const lookupErrors = {
  invalid_request: 'This savings check could not start. Reload the page to try again.',
  access: 'Store checks require SimplyCodes access.',
  grant: 'Your access to this page has ended. Open your access link again.',
  rate_limited: 'SimplyCodes is limiting store checks.',
  unavailable: 'The store check is unavailable. You can still visit the retailer.',
};

const clickEvents = ['retailer_click', 'offer_click', 'deal_click', 'checkout_click'];

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

function timestamp(value, unavailable, prefix = '', wholeDay = value?.length === 10) {
  if (!value || !Number.isFinite(Date.parse(value))) return unavailable;
  const instant = new Date(value);
  const label = wholeDay ? dateFormat.format(instant) : `${timestampFormat.format(instant)} UTC`;
  return `${prefix}<time datetime="${escapeHtml(value)}">${label}</time>`;
}

const day = 86_400_000;

// A start or end date for an offer. A date, or a timestamp at midnight UTC, names a whole day.
function termDate(value, now, before, after) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) return '';
  const wholeDay = at % day === 0;
  const passed = now >= at + (wholeDay && after ? day : 0);
  const prefix = passed ? after : before;
  return prefix ? timestamp(value, '', prefix, wholeDay) : '';
}

// Money from whole cents, with integer arithmetic only.
function dollars(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) return '';
  const whole = String(Math.trunc(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `$${whole}.${String(cents % 100).padStart(2, '0')}`;
}

// The provider's own terms for an offer. Never a price, a savings amount or a total.
function terms({ title, percentOff, minimumSpendCents, startsOn, endsOn }, now) {
  const items = [];
  if (Number.isFinite(percentOff) && percentOff > 0 && percentOff <= 100
    && !new RegExp(`(?<![\\d.])${String(percentOff).replace('.', '\\.')}\\s*%`).test(title)) {
    items.push(`${percentOff}% off`);
  }
  const minimum = dollars(minimumSpendCents);
  if (minimum) items.push(`Minimum order ${minimum}`);
  const starts = termDate(startsOn, now, 'Starts ', '');
  if (starts) items.push(starts);
  const ends = termDate(endsOn, now, 'Ends ', 'Ended ');
  if (ends) items.push(ends);
  return items.length ? `<ul class="offer-terms">${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '';
}

function newTabLink(url, text, event, label = text) {
  return `<a class="action action-offer" href="${escapeHtml(url)}" target="_blank" rel="noopener" data-event="${event}" aria-label="${escapeHtml(label)}" aria-describedby="offer-link-note">${text}</a>`;
}

function offerRow(offer, index, mode, now) {
  const title = escapeHtml(offer.title);
  const feedback = mode === 'live' && offer.feedbackToken ? `
    <details class="feedback">
      <summary>Share checkout outcome<span class="visually-hidden"> for ${title}</span></summary>
      <form method="post" data-offer-index="${index}">
        <fieldset>
          <legend>What happened at checkout?</legend>
          <div class="outcome-options">
            ${Object.entries(outcomeLabels).map(([value, label]) => `
              <label><input type="radio" name="outcome" value="${value}" required> ${label}</label>`).join('')}
          </div>
        </fieldset>
        <p class="feedback-confirmation" id="feedback-confirmation-${index}"></p>
        <button class="action action-retailer" type="submit" aria-describedby="feedback-confirmation-${index}">Send feedback</button>
        <p class="feedback-status" role="status"></p>
      </form>
    </details>` : '';

  return `<li class="offer">
    <div class="offer-main">
      <div>
        <h3>${title}</h3>
        <p class="offer-evidence"><span class="test-status ${escapeHtml(offer.testStatus)}">${testLabels[offer.testStatus]}</span>
          ${timestamp(offer.testedAt, 'Test date unavailable', 'Tested ')}</p>
        ${terms(offer, now)}
      </div>
      ${offer.destination
        ? newTabLink(offer.destination, 'View offer', 'offer_click', `View offer: ${offer.title}`)
        : '<p class="muted">Offer link unavailable</p>'}
    </div>
    ${feedback}
  </li>`;
}

// A store offer that needs no code. It has no test record and never takes feedback.
function dealRow(deal, now) {
  return `<li class="deal">
    <div class="offer-main">
      <div>
        <h4>${escapeHtml(deal.title)}</h4>
        ${terms(deal, now)}
      </div>
      ${deal.destination
        ? newTabLink(deal.destination, 'View offer', 'deal_click', `View offer: ${deal.title}`)
        : '<p class="muted">Offer link unavailable</p>'}
    </div>
  </li>`;
}

export function renderLookup(lookup, now = Date.now()) {
  const { mode, state, merchant, channels, caveats, capsule, evidenceAt, freshness, checkoutLink, offers } = lookup;
  const hasOffers = state === 'offers';
  const deals = (hasOffers || state === 'empty') && Array.isArray(lookup.deals) ? lookup.deals : [];
  const hasLinks = (hasOffers && (checkoutLink || offers.some((offer) => offer.destination)))
    || deals.some((deal) => deal.destination);
  const checked = typeof lookup.checkedAt === 'string' && lookup.checkedAt.length > 10
    ? timestamp(lookup.checkedAt, '', 'Checked ') : '';
  const evidence = timestamp(evidenceAt, 'Evidence date unavailable');
  const freshnessLabel = freshness === 'stale' ? 'Stale evidence' : freshness === 'unmeasured' ? 'Unmeasured evidence' : '';
  const separateCheckout = hasOffers && checkoutLink && checkoutLink !== offers[0]?.destination;
  const status = hasOffers
    ? `${offers.length} store ${offers.length === 1 ? 'offer' : 'offers'} found`
    : stateLabels[state];

  return {
    status,
    html: `<div class="lookup">
      <dl class="evidence">
        <div><dt>Store</dt><dd>${escapeHtml(merchant)}</dd></div>
        <div><dt>Source</dt><dd>SimplyCodes</dd></div>
        <div><dt>Store evidence</dt><dd>${evidence}
          ${freshnessLabel ? `<span class="freshness">${freshnessLabel}</span>` : ''}</dd></div>
      </dl>
      ${checked ? `<p class="checked-at">${checked}</p>` : ''}
      ${capsule ? `<p>${escapeHtml(capsule)}</p>` : ''}
      ${channels.length ? `<p><strong>Checked channels</strong> ${channels.map(escapeHtml).join(', ')}</p>` : ''}
      ${caveats.length ? `<ul class="caveats">${caveats.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
      ${hasOffers ? '<p class="scope">These are store-level offers. Confirm whether this product qualifies at checkout.</p>' : ''}
      ${hasLinks ? `<p class="muted" id="offer-link-note">Offer links open in a new tab.${mode === 'live' ? ' SimplyCodes may earn a commission.' : ''}</p>` : ''}
      ${separateCheckout ? newTabLink(checkoutLink, 'View store offers', 'checkout_click') : ''}
      ${hasOffers ? `<ol class="offer-list">${offers.map((offer, index) => offerRow(offer, index, mode, now)).join('')}</ol>` : ''}
      ${deals.length ? `<section class="deals" aria-labelledby="deals-heading">
        <h3 id="deals-heading">Other store offers</h3>
        <p class="muted">These offers are listed by SimplyCodes and have not been tested at checkout.</p>
        <ul class="deal-list">${deals.map((deal) => dealRow(deal, now)).join('')}</ul>
      </section>` : ''}
    </div>`,
  };
}

// Counts one link click. Best effort: it sends the card and event name only,
// and it never delays or blocks the navigation that follows.
export function sendClick(cardId, event, agent = globalThis.navigator) {
  if (!cardId || !clickEvents.includes(event)) return;
  try {
    agent?.sendBeacon?.('/api/events', new Blob([JSON.stringify({ cardId, event })], { type: 'application/json' }));
  } catch {
    // A click that cannot be counted still goes through.
  }
}

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { response, payload: await response.json() };
}

function bindFeedback(form, offer, onSending) {
  const choices = form.querySelector('fieldset');
  const confirmation = form.querySelector('.feedback-confirmation');
  const button = form.querySelector('button');
  const status = form.querySelector('[role="status"]');

  choices.addEventListener('change', (event) => {
    confirmation.textContent = `Report “${outcomeLabels[event.target.value]}” for “${offer.title}”.`;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const outcome = choices.querySelector('input:checked')?.value;
    if (button.hasAttribute('aria-disabled') || !Object.hasOwn(outcomeLabels, outcome)) return;

    button.setAttribute('aria-disabled', 'true');
    choices.disabled = true;
    confirmation.textContent = '';
    status.textContent = 'Sending feedback…';
    onSending(1);
    try {
      const { response, payload } = await post('/api/outcomes', { feedbackToken: offer.feedbackToken, outcome });
      if (response.ok && payload.status === 'recorded') {
        status.textContent = `Feedback recorded for ${offer.title} (${outcomeLabels[outcome]}).`;
      } else if (response.status === 403) {
        status.textContent = 'Sending feedback requires SimplyCodes access.';
      } else if (response.status === 404 || response.status === 409) {
        status.textContent = 'Feedback is no longer available for this offer.';
      } else {
        status.textContent = 'Could not confirm receipt.';
      }
    } catch {
      status.textContent = 'Could not confirm receipt.';
    } finally {
      onSending(-1);
    }
  });
}

function unlockAfter(seconds, unlock) {
  const deadline = Date.now() + seconds * 1000;
  function tick() {
    const remaining = deadline - Date.now();
    if (remaining > 0) {
      setTimeout(tick, Math.min(remaining, 2_147_483_647));
    } else {
      unlock();
    }
  }
  tick();
}

// Offer-shaped rows shown while a store check is pending. Decorative only: hidden
// from assistive technology, with no text and nothing that takes focus.
export function renderPlaceholders(count = 3) {
  const row = `<li class="offer placeholder">
      <div class="offer-main">
        <div class="placeholder-text">
          <span class="placeholder-bar placeholder-title"></span>
          <span class="placeholder-bar placeholder-line"></span>
          <span class="placeholder-bar placeholder-line placeholder-short"></span>
        </div>
        <span class="placeholder-bar placeholder-action"></span>
      </div>
    </li>`;
  return `<ol class="offer-list placeholder-list" aria-hidden="true">${row.repeat(count)}</ol>`;
}

function prefersReducedMotion() {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

// Brings fresh results on screen only when none of them is visible. Focus stays where it is.
function revealResults(results) {
  const { top, bottom } = results.getBoundingClientRect();
  if (top < innerHeight && bottom > 0) return;
  results.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

function initReader(reader) {
  const check = reader.querySelector('#check-offers');
  const status = reader.querySelector('#check-status');
  const results = reader.querySelector('#offer-results');
  let feedbackPending = 0;

  // Both labels share one grid cell, so the button keeps the width of the longer one.
  const idleLabel = document.createElement('span');
  idleLabel.className = 'check-idle';
  idleLabel.textContent = check.textContent.trim();
  const busyLabel = document.createElement('span');
  busyLabel.className = 'check-busy';
  const spinner = document.createElement('span');
  spinner.className = 'check-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  busyLabel.append(spinner, 'Checking…');
  const labels = document.createElement('span');
  labels.className = 'check-labels';
  labels.append(idleLabel, busyLabel);
  check.replaceChildren(labels);

  function setCheckBusy(busy) {
    if (busy) check.dataset.busy = 'true';
    else delete check.dataset.busy;
  }

  reader.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('[data-event]') : null;
    if (link) sendClick(reader.dataset.cardId, link.dataset.event);
  });

  function setCheckEnabled(enabled) {
    if (enabled) check.removeAttribute('aria-disabled');
    else check.setAttribute('aria-disabled', 'true');
  }

  check.addEventListener('click', async () => {
    if (check.hasAttribute('aria-disabled')) return;
    setCheckEnabled(false);
    setCheckBusy(true);
    results.setAttribute('aria-busy', 'true');
    results.innerHTML = renderPlaceholders();
    status.textContent = 'Checking store savings…';
    let delay = 0;

    try {
      const { response, payload } = await post('/api/offers/check', { cardId: reader.dataset.cardId });
      if (payload.mode !== reader.dataset.mode) throw new Error('Response mode mismatch');
      if (!response.ok) {
        if (payload.error === 'rate_limited' && Number.isSafeInteger(payload.retryAfterSeconds) && payload.retryAfterSeconds > 0) {
          delay = payload.retryAfterSeconds;
        }
        // 401 comes only from the hosted-mode gate; the provider's own refusal is 403.
        const code = response.status === 401 ? 'grant' : payload.error;
        const error = Object.hasOwn(lookupErrors, code) ? lookupErrors[code] : lookupErrors.unavailable;
        status.textContent = delay ? `${error} Try again in ${delay} ${delay === 1 ? 'second' : 'seconds'}.` : error;
        return;
      }

      const rendered = renderLookup(payload);
      if (!rendered.status) throw new Error('Unknown lookup state');
      results.innerHTML = rendered.html;
      status.textContent = `${rendered.status}.`;
      revealResults(results);
      results.querySelectorAll('form[data-offer-index]').forEach((form) => {
        bindFeedback(form, payload.offers[Number(form.dataset.offerIndex)], (change) => {
          feedbackPending += change;
          setCheckEnabled(feedbackPending === 0);
        });
      });
    } catch {
      results.replaceChildren();
      status.textContent = lookupErrors.unavailable;
    } finally {
      // Every outcome that did not render results leaves the area empty.
      results.querySelector('.placeholder-list')?.remove();
      results.setAttribute('aria-busy', 'false');
      setCheckBusy(false);
      if (delay) {
        unlockAfter(delay, () => {
          setCheckEnabled(true);
          status.textContent = 'You can check store savings again.';
        });
      } else {
        setCheckEnabled(true);
      }
    }
  });
  check.disabled = false;
}

if (typeof document !== 'undefined') initReader(document.querySelector('[data-reader]'));
