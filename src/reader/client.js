const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// A whole day is the same day everywhere, so it is shown in UTC, where the provider names it.
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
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
// What an answer without offers means for the shopper. The provider's own summary is written for
// software, so the reader words each kind of answer itself.
const stateNotes = {
  empty: 'SimplyCodes returned no code offers for this store.',
  scoped_negative: 'SimplyCodes found no code offers in the channels it checked. That does not mean no code exists.',
  untested: 'SimplyCodes has no claim either way about whether codes work at this store.',
  withheld: 'SimplyCodes did not release offer details for this store, so this says nothing about its codes.',
  unresolved: 'SimplyCodes could not match this store, so it has nothing to report about its codes.',
};
// An out-of-date negative is no claim at all.
const staleNegative = 'This record may be out of date, so it makes no claim either way about codes for this store.';
const freshnessLabels = { stale: 'May be out of date', unmeasured: 'Freshness not reported' };
const channelLabels = { shopper_extension: 'Browser extension', expert_verification: 'Expert review', scssl_catalog: 'SimplyCodes catalog' };
const caveatLabels = {
  unverified_codes: 'These codes have not been verified.',
  regional_storefront: 'SimplyCodes recorded this store under a regional page. Check that a code applies in your country.',
};
const lookupErrors = {
  invalid_request: 'This savings check could not start. Reload the page to try again.',
  access: 'Store checks require SimplyCodes access.',
  grant: 'Your access to this page has ended. Open your access link again.',
  rate_limited: 'SimplyCodes is limiting store checks.',
  too_many_requests: 'Too many requests from this page. Try again shortly.',
  pilot_budget_exhausted: 'This pilot has used its store checks for now. You can still visit the retailer.',
  unavailable: 'The store check is unavailable. You can still visit the retailer.',
};

const clickEvents = ['retailer_click', 'offer_click', 'deal_click', 'checkout_click'];

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

const day = 86_400_000;

// The shopper's clock: the current instant and the time zone times are shown in.
// An undefined zone is the browser's own.
function clockFor(now, timeZone) {
  const exact = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZoneName: 'short', timeZone,
  });
  const calendar = new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: 'numeric', day: 'numeric', timeZone,
  });
  // The local calendar day of an instant, as a count of days.
  const dayNumber = (instant) => {
    const parts = Object.fromEntries(calendar.formatToParts(instant).map(({ type, value }) => [type, value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / day;
  };
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  return { now, exact: (instant) => exact.format(instant), time: (instant) => time.format(instant), dayNumber };
}

function timestamp(value, unavailable, clock, prefix = '', wholeDay = value?.length === 10) {
  if (!value || !Number.isFinite(Date.parse(value))) return unavailable;
  const instant = new Date(value);
  const label = wholeDay ? dateFormat.format(instant) : clock.exact(instant);
  return `${prefix}<time datetime="${escapeHtml(value)}">${label}</time>`;
}

// When an offer was last tested. Within the last week it reads as a day relative to today.
function testedAt(value, clock) {
  const exact = timestamp(value, 'Test date unavailable', clock, 'Tested ');
  if (!value || value.length === 10 || !Number.isFinite(Date.parse(value))) return exact;
  const instant = new Date(value);
  const days = clock.dayNumber(new Date(clock.now)) - clock.dayNumber(instant);
  if (instant.getTime() > clock.now || days < 0 || days > 6) return exact;
  // Today and yesterday carry the time of day, so two offers tested on one day can be told apart.
  const relative = days > 1 ? `${days} days ago` : `${days ? 'yesterday' : 'today'} at ${clock.time(instant)}`;
  return `Tested <time datetime="${escapeHtml(value)}" title="${clock.exact(instant)}">${relative}</time>`;
}

// Whether a start or end date names a whole day: a date, or a timestamp at midnight UTC.
function termDay(value) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? { at, wholeDay: at % day === 0 } : null;
}

// Whether an offer's end date has passed. An end date covers its whole day.
function hasEnded(endsOn, now) {
  const end = termDay(endsOn);
  return Boolean(end) && now >= end.at + (end.wholeDay ? day : 0);
}

// A start or end date for an offer.
function termDate(value, clock, before, after) {
  const term = termDay(value);
  if (!term) return '';
  const passed = clock.now >= term.at + (term.wholeDay && after ? day : 0);
  const prefix = passed ? after : before;
  return prefix ? timestamp(value, '', clock, prefix, term.wholeDay) : '';
}

// Money from whole cents, with integer arithmetic only.
function dollars(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) return '';
  const whole = String(Math.trunc(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `$${whole}.${String(cents % 100).padStart(2, '0')}`;
}

// A matching dollar value must also read as an order threshold in the title.
function statesMinimum(title, cents) {
  const whole = String(Math.trunc(cents / 100));
  const fraction = String(cents % 100).padStart(2, '0');
  const digits = fraction === '00' ? `${whole}(?:\\.00)?` : `${whole}\\.${fraction}`;
  const amount = `\\$\\s*${digits}(?!\\d|\\.\\d)`;
  const purchase = '\\b(?:orders?|purchases?)\\s+';
  const minimum = '\\b(?:minimum(?:\\s+(?:order|purchase|spend))?(?:\\s+of)?|spend)(?:\\s*:\\s*|\\s+)';
  const threshold = new RegExp([
    `(?:${purchase}(?:over|above|at least)\\s+|${minimum})${amount}(?!\\s+off\\b)`,
    `${purchase}of\\s+${amount}\\s+(?:or more|and up)\\b`,
    `${amount}\\s+minimum\\s+(?:order|purchase|spend)\\b`,
  ].join('|'), 'i');
  return threshold.test(title.replace(/(\d),(?=\d{3})/g, '$1'));
}

// The provider's own terms for an offer. Never a price, a savings amount or a total.
function terms({ title, percentOff, minimumSpendCents, startsOn, endsOn }, clock) {
  const items = [];
  if (Number.isFinite(percentOff) && percentOff > 0 && percentOff <= 100
    && !new RegExp(`(?<![\\d.])${String(percentOff).replace('.', '\\.')}\\s*%`).test(title)) {
    items.push(`${percentOff}% off`);
  }
  const minimum = dollars(minimumSpendCents);
  if (minimum && !statesMinimum(title, minimumSpendCents)) items.push(`Minimum order ${minimum}`);
  const starts = termDate(startsOn, clock, 'Starts ', '');
  if (starts) items.push(starts);
  const ends = termDate(endsOn, clock, 'Ends ', 'Ended ');
  if (ends) items.push(ends);
  return items.length ? `<ul class="offer-terms">${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '';
}

function newTabLink(url, text, event, label = text) {
  return `<a class="action action-offer" href="${escapeHtml(url)}" target="_blank" rel="noopener" data-event="${event}" aria-label="${escapeHtml(label)}" aria-describedby="offer-link-note">${text}</a>`;
}

function onSimplyCodes(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && (hostname === 'simplycodes.com' || hostname.endsWith('.simplycodes.com'));
  } catch {
    return false;
  }
}

// A provider channel identifier as words a shopper reads.
function channelLabel(channel) {
  if (Object.hasOwn(channelLabels, channel)) return channelLabels[channel];
  const words = channel.replaceAll('_', ' ');
  return escapeHtml(words.charAt(0).toUpperCase() + words.slice(1));
}

const endedLabel = '<span class="ended-label">Ended</span>';
const countOffers = (count, label) => `${count} ${label}${count === 1 ? '' : 's'}`;

function offerRow(offer, index, mode, clock) {
  const title = escapeHtml(offer.title);
  const ended = hasEnded(offer.endsOn, clock.now);
  const feedback = mode === 'live' && offer.feedbackToken ? `
    <details class="feedback">
      <summary>Share checkout outcome<span class="visually-hidden"> for ${title}</span></summary>
      <form method="post" data-offer-index="${index}">
        <p class="feedback-prompt" hidden>Back from the store? Tell us whether it worked.</p>
        <fieldset>
          <legend>What happened at checkout?</legend>
          <div class="outcome-options">
            ${Object.entries(outcomeLabels).map(([value, label]) => `
              <label><input type="radio" name="outcome" value="${value}" required> ${label}</label>`).join('')}
          </div>
        </fieldset>
        <p class="feedback-confirmation" id="feedback-confirmation-${index}"></p>
        <button class="action action-retailer" type="submit" aria-describedby="feedback-confirmation-${index}">Send feedback</button>
      </form>
    </details>
    <p class="feedback-status" role="status" tabindex="-1"></p>` : '';

  const simplyCodes = offer.destination && onSimplyCodes(offer.destination);
  const viewLabel = offer.linkKind === 'store_page' ? 'View store offers' : 'View offer';
  const linkText = offer.linkKind === 'reveal_code' && simplyCodes
    ? 'Get code at SimplyCodes' : `${viewLabel}${simplyCodes ? ' at SimplyCodes' : ''}`;

  return `<li class="offer${ended ? ' offer-ended' : ''}">
    <div class="offer-main">
      <div>
        <p class="offer-evidence"><span class="test-status ${escapeHtml(offer.testStatus)}">${testLabels[offer.testStatus]}</span>
          ${ended ? endedLabel : ''}
          <span class="tested-at">${testedAt(offer.testedAt, clock)}</span></p>
        <h3>${title}</h3>
        ${terms(offer, clock)}
      </div>
      ${offer.destination
        ? newTabLink(offer.destination, linkText, 'offer_click', `${linkText}: ${offer.title}`)
        : '<p class="muted">Offer link unavailable</p>'}
    </div>
    ${feedback}
  </li>`;
}

// A store offer that needs no code. It has no test record and never takes feedback.
function dealRow(deal, clock) {
  const ended = hasEnded(deal.endsOn, clock.now);
  const text = deal.destination && onSimplyCodes(deal.destination) ? 'View at SimplyCodes' : 'View offer';
  return `<li class="deal${ended ? ' offer-ended' : ''}">
    <div class="offer-main">
      <div>
        <p class="offer-evidence"><span class="test-status untested">Not tested</span>
          ${ended ? endedLabel : ''}</p>
        <h4>${escapeHtml(deal.title)}</h4>
        ${terms(deal, clock)}
      </div>
      ${deal.destination
        ? newTabLink(deal.destination, text, 'deal_click', `${text}: ${deal.title}`)
        : '<p class="muted">Offer link unavailable</p>'}
    </div>
  </li>`;
}

// One line above the offers: how many current offers passed their last checkout test.
// Ended offers are set apart and named as ended, so the line never contradicts a row
// whose last test worked. It states test results only, never a saving.
function testSummary(offers, now) {
  const current = offers.filter((offer) => !hasEnded(offer.endsOn, now));
  const ended = offers.length - current.length;
  const total = current.length;
  if (!total) {
    return ended === 1 ? 'This offer has ended.' : `${ended === 2 ? 'Both' : `All ${ended}`} offers have ended.`;
  }
  const passed = current.filter((offer) => offer.testStatus === 'green').length;
  const kind = ended ? 'current offer' : 'offer';
  const one = ended ? 'The one current offer' : 'This offer';
  let line;
  if (total === 1) {
    const lastResult = {
      green: 'passed its last checkout test.',
      red: 'failed its last checkout test.',
      yellow: 'has mixed or uncertain checkout test results.',
      untested: 'has no checkout test on record.',
    };
    line = `${one} ${lastResult[current[0].testStatus]}`;
  } else if (!passed) {
    line = `None of the ${total} ${kind}s shows a passing result on its latest checkout test.`;
  } else if (passed < total) {
    line = `${passed} of ${total} ${kind}s passed their last checkout test.`;
  } else {
    line = `${total === 2 ? 'Both' : `All ${total}`} ${kind}s passed their last checkout test.`;
  }
  return ended ? `${line} ${ended === 1 ? '1 offer has' : `${ended} offers have`} ended.` : line;
}

function renderScope(mode) {
  const source = mode === 'fixture' ? 'SimplyCodes demonstration with example data' : 'Savings provider: SimplyCodes';
  return `<p class="scope"><strong>${source}</strong><br>Savings checks cover the store. Confirm whether this product qualifies at checkout.</p>`;
}

// The provider's store verification record, in its own terms. Never a rate, price or saving.
const storeFindings = {
  VERIFIED_OK: 'Codes listed as working',
  CONFIDENT_NO: 'Codes tested and not working',
  UNTESTED: 'No passing checkout test on record',
};

function renderStoreCheck(store, mode, clock) {
  if (!store || typeof store !== 'object' || !Object.hasOwn(storeFindings, store.verdict)) return '';
  const count = store.workingCount;
  // An out-of-date negative is no claim at all, as the case page and the checkout brief also say.
  const finding = store.verdict === 'CONFIDENT_NO' && store.stale === true ? 'No claim either way about codes for this store'
    : store.verdict === 'VERIFIED_OK' && Number.isSafeInteger(count) && count >= 0
      ? `${count} ${count === 1 ? 'code' : 'codes'} listed as working` : storeFindings[store.verdict];
  const tested = timestamp(typeof store.lastTestedAt === 'string' ? store.lastTestedAt : null,
    'Test date unavailable', clock, 'Last tested ', true);
  const source = mode === 'fixture' ? 'Example store check' : 'Store check by SimplyCodes';
  const stale = store.stale === true ? ' · May be out of date' : '';
  return `<p class="store-check"><strong>${source}:</strong> ${escapeHtml(finding)} · ${tested}${stale}</p>`;
}

function retryDelay(seconds) {
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
}

export function renderLookupError(mode, code, { pilot = false, retryAfterSeconds } = {}) {
  let status = Object.hasOwn(lookupErrors, code) ? lookupErrors[code] : lookupErrors.unavailable;
  const delay = code === 'rate_limited' || code === 'too_many_requests' ? retryDelay(retryAfterSeconds) : 0;
  if (code === 'grant' && pilot) {
    status = 'Your access to this page has ended. Reload this page and enter the passphrase again.';
  } else if (code === 'rate_limited' && delay) {
    status += ` Try again in ${delay} ${delay === 1 ? 'second' : 'seconds'}.`;
  }
  return { status, delay, html: `<div class="lookup">${renderScope(mode)}</div>` };
}

export function renderLookup(lookup, now = Date.now(), timeZone = undefined) {
  const { mode, state, merchant, channels, caveats, evidenceAt, freshness, checkoutLink, offers } = lookup;
  const clock = clockFor(now, timeZone);
  const hasOffers = state === 'offers';
  const deals = (hasOffers || state === 'empty' || state === 'untested') && Array.isArray(lookup.deals) ? lookup.deals : [];
  const hasDeals = deals.length > 0;
  const hasLinks = (hasOffers && (checkoutLink || offers.some((offer) => offer.destination)))
    || deals.some((deal) => deal.destination);
  const checked = typeof lookup.checkedAt === 'string' && lookup.checkedAt.length > 10
    ? timestamp(lookup.checkedAt, '', clock, 'Checked ') : '';
  const evidence = timestamp(evidenceAt, 'Evidence date unavailable', clock);
  const freshnessLabel = Object.hasOwn(freshnessLabels, freshness) ? freshnessLabels[freshness] : '';
  const separateCheckout = hasOffers && checkoutLink && checkoutLink !== offers[0]?.destination;
  const counts = [];
  if (hasOffers) counts.push(countOffers(offers.length, hasDeals ? 'code offer' : 'store offer'));
  if (hasDeals) counts.push(countOffers(deals.length, 'code-free store offer'));
  const found = counts.length ? `${counts.join(' and ')} found` : '';
  // With deals to show, an untested store still says that its codes are untested.
  const outOfDateNegative = freshness === 'stale' && (state === 'empty' || state === 'scoped_negative');
  const result = !found ? (outOfDateNegative ? 'No current claim about codes for this store' : stateLabels[state]) : state === 'untested' ? `Store codes are untested; ${found}` : found;
  const reused = lookup.reused === true;
  const note = outOfDateNegative ? staleNegative
    : Object.hasOwn(stateNotes, state) ? stateNotes[state] : '';
  // Shown above the offers, because it explains why they have no links.
  const codesWithheld = caveats.includes('codes_withheld');
  const caveatNotes = [...new Set(caveats.filter((item) => item !== 'codes_withheld').map((item) => Object.hasOwn(caveatLabels, item)
    ? caveatLabels[item] : 'Additional evidence details are unavailable.'))];

  const checkedAt = checked ? `<p class="checked-at">${checked}</p>` : '';

  return {
    status: reused && result ? `Previous answer reused. ${result}` : result,
    html: `<div class="lookup">
      ${renderScope(mode)}
      ${renderStoreCheck(lookup.store, mode, clock)}
      ${reused ? checkedAt : ''}
      ${hasOffers && offers.length ? `<p class="summary">${testSummary(offers, now)}</p>` : ''}
      ${(hasOffers || hasDeals) && freshness === 'stale' ? '<p class="stale-warning">Offer evidence may be out of date.</p>' : ''}
      ${hasLinks ? `<p class="muted link-note" id="offer-link-note">Offer links open in a new tab.${mode === 'live' ? ' SimplyCodes may earn a commission.' : ''}</p>` : ''}
      ${codesWithheld && (hasOffers || hasDeals) ? '<p class="muted">Codes are not shown here. Look up the store on SimplyCodes.</p>' : ''}
      ${separateCheckout ? newTabLink(checkoutLink, 'View store offers', 'checkout_click') : ''}
      ${hasOffers ? `<ol class="offer-list">${offers.map((offer, index) => offerRow(offer, index, mode, clock)).join('')}</ol>` : ''}
      ${hasDeals ? `<section class="deals" aria-labelledby="deals-heading">
        <h3 id="deals-heading">${hasOffers ? 'Other store offers' : 'Code-free store offers'}</h3>
        <p class="muted">${mode === 'fixture' ? 'These example offers have not been tested at checkout.' : 'These offers are listed by SimplyCodes and have not been tested at checkout.'}</p>
        <ul class="deal-list">${deals.map((deal) => dealRow(deal, clock)).join('')}</ul>
      </section>` : ''}
      <details class="about"${hasOffers ? '' : ' open'}>
        <summary>About this check</summary>
        <dl class="evidence">
          <div><dt>Store</dt><dd>${escapeHtml(merchant)}</dd></div>
          <div><dt>Source</dt><dd>${mode === 'fixture' ? 'Local example data for a SimplyCodes check' : 'SimplyCodes'}</dd></div>
          <div><dt>Last verified</dt><dd>${evidence}
            ${freshnessLabel ? `<span class="freshness">${freshnessLabel}</span>` : ''}</dd></div>
        </dl>
        ${reused ? '' : checkedAt}
        ${note ? `<p>${note}</p>` : ''}
        ${channels.length ? `<p><strong>Checked through</strong> ${channels.map(channelLabel).join(', ')}</p>` : ''}
        ${caveatNotes.length ? `<ul class="caveats">${caveatNotes.map((note) => `<li>${note}</li>`).join('')}</ul>` : ''}
      </details>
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

export function bindFeedback(form, offer, onSending, pilot = false) {
  const choices = form.querySelector('fieldset');
  const confirmation = form.querySelector('.feedback-confirmation');
  const button = form.querySelector('button');
  const details = form.parentElement;
  const status = details.nextElementSibling;

  const confirmOutcome = (outcome) => `Report “${outcomeLabels[outcome]}” for “${offer.title}”.`;
  choices.addEventListener('change', (event) => {
    confirmation.textContent = confirmOutcome(event.target.value);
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
    function allowRetry() {
      confirmation.textContent = confirmOutcome(outcome);
      choices.disabled = false;
      button.removeAttribute('aria-disabled');
    }
    try {
      const { response, payload } = await post('/api/outcomes', { feedbackToken: offer.feedbackToken, outcome });
      if (response.ok && payload?.status === 'recorded') {
        status.textContent = `Feedback recorded for ${offer.title} (${outcomeLabels[outcome]}).`;
      } else if (response.status === 401 && payload?.error === 'access') {
        // The hosted gate rejects the request before it reaches the feedback handler.
        status.textContent = pilot
          ? 'Your access to this page has ended. Open this site in a new tab and enter the passphrase again, then return here and select Send feedback again.'
          : 'Your access to this page has ended. Open your original access link in a new tab, then return here and select Send feedback again.';
        allowRetry();
      } else if (response.status === 429 && payload?.error === 'too_many_requests') {
        status.textContent = lookupErrors.too_many_requests;
        unlockAfter(retryDelay(payload.retryAfterSeconds), allowRetry);
      } else if (response.status === 429 && payload?.status === 'not_sent') {
        status.textContent = 'Your report was not sent. This pilot has used its allowance.';
        if (details.contains(form.ownerDocument.activeElement)) status.focus();
        details.remove();
      } else if (response.status === 403 && payload?.status === 'access') {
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

// Runs when a link is followed: an ordinary click, or a middle click, which opens the
// link in a new tab and arrives as auxclick instead of click.
export function onFollow(target, follow) {
  target.addEventListener('click', follow);
  target.addEventListener('auxclick', (event) => { if (event.button === 1) follow(event); });
}

export function bindReturnPrompt(results) {
  // After a shopper follows an offer link and comes back to this tab, open that offer's
  // feedback form and ask what happened. Nothing is sent until they choose and confirm.
  let visited = null;
  onFollow(results, (event) => {
    const link = event.target?.closest?.('a[data-event]');
    if (link) visited = link.closest('.offer')?.querySelector('details.feedback') ?? null;
  });
  const doc = results.ownerDocument;
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible' || !visited?.isConnected) return;
    const section = visited;
    visited = null;
    // Leave it alone once feedback for this offer is being sent or has been sent.
    if (section.querySelector('button[aria-disabled], fieldset:disabled')) return;
    section.querySelector('.feedback-prompt').hidden = false;
    section.open = true;
    section.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  });
}

const claimGrades = {
  verified: 'Axioms marked this statement as verified.',
  failed_check: 'This statement failed the Axioms check.',
  not_checkable: 'Axioms could not check this statement.',
  checked_not_settled: 'Axioms checked this statement and found no conclusive answer.',
  not_covered: 'Axioms does not cover this statement.',
};
// A statement Axioms skipped because it had not read the product record. It is not a coverage limit.
export const noProductRecord = 'Axioms did not read a product record for this statement, so it gave no grade. This says nothing against it; check the manufacturer’s specifications.';
const claimNotices = {
  not_covered: 'Axioms does not cover this claim.',
  refused: 'Axioms declined this check.',
  check_failed: 'Axioms could not complete this check.',
  budget_deferred: 'Axioms deferred this check. Try again later.',
  access: 'This account cannot check claims with Axioms.',
  busy: 'A claim check is in progress. Try again shortly.',
  allowance_used: 'This server has used its claim checks for now.',
  rate_limited: 'Axioms is limiting claim checks.',
  unavailable: 'The claim check is unavailable.',
};

function ungradedNote(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return '';
  const [subject, object] = count === 1 ? ['statement from this claim, so it is', 'it'] : ['statements from this claim, so they are', 'them'];
  return `<p class="muted">Axioms could not grade ${count} more ${subject} not listed. This says nothing for or against ${object}.</p>`;
}

export function renderClaimFindings(claims, unresolved = 0) {
  if (!Array.isArray(claims) || !claims.length) throw new Error('Missing findings');
  const clock = clockFor(Date.now());
  const findings = claims.map(claim => {
    if (!Object.hasOwn(claimGrades, claim.state) || !claim.text || !Number.isFinite(Date.parse(claim.reuseUntil))) {
      throw new Error('Invalid finding');
    }
    const notes = [
      ['Condition', claim.condition], ['Qualification', claim.qualifier],
      ['Explanation', claim.plainTruth], ['What could change the finding', claim.whatWouldChange],
    ].filter(([, value]) => value).map(([label, value]) => `<p><strong>${label}</strong> — ${escapeHtml(value)}</p>`);
    const timing = Date.parse(claim.reuseUntil) <= clock.now
      ? 'This finding may be out of date. Axioms allowed reuse until ' : 'Axioms allows reuse until ';
    const grade = claim.needs === 'product_record' ? noProductRecord : claimGrades[claim.state];
    return `<li><p>${escapeHtml(claim.text)}</p><strong>${grade}</strong>${notes.join('')}
      <p class="muted">${timestamp(claim.reuseUntil, '', clock, timing)}</p></li>`;
  });
  return `<ol class="offer-list">${findings.join('')}</ol>${ungradedNote(unresolved)}`;
}

export function bindClaimCheck(reader) {
  const button = reader.querySelector('#check-claim');
  if (!button) return;
  const status = reader.querySelector('#claim-status');
  const results = reader.querySelector('#claim-results');
  button.disabled = false;
  button.addEventListener('click', async () => {
    // Busy is aria-disabled: a disabled button would drop keyboard focus to the page body.
    if (button.hasAttribute('aria-disabled')) return;
    button.setAttribute('aria-disabled', 'true');
    results.innerHTML = '';
    status.textContent = 'Checking with Axioms…';
    let delay = 0;
    let exhausted = false;
    try {
      const { response, payload } = await post('/api/claims/check', { cardId: reader.dataset.cardId });
      if (payload?.mode !== 'live') throw new Error('Invalid mode');
      const state = response.ok ? payload.status : payload.error;
      if (state === 'graded' && response.ok) {
        results.innerHTML = renderClaimFindings(payload.claims, payload.unresolved);
        const assessed = payload.reused
          ? `Previous answer reused, checked ${clockFor(Date.now()).exact(Date.parse(payload.checkedAt))}. Axioms was not asked again.`
          : 'Axioms assessed the statements below.';
        status.textContent = `${assessed} Check the conditions before relying on each finding.`;
      } else if (state === 'pending' || state === 'rate_limited') {
        delay = retryDelay(payload.retryAfterSeconds);
        const message = state === 'pending' ? 'Axioms is still reviewing this claim.' : claimNotices.rate_limited;
        status.textContent = `${message} Check again in ${delay} ${delay === 1 ? 'second' : 'seconds'}.`;
      } else if (state === 'not_covered' && payload.needs === 'product_record') {
        status.textContent = noProductRecord;
      } else {
        status.textContent = Object.hasOwn(claimNotices, state) ? claimNotices[state] : claimNotices.unavailable;
      }
      exhausted = state === 'allowance_used';
      button.textContent = state === 'pending' ? 'Check pending result' : 'Check product claim';
    } catch {
      status.textContent = claimNotices.unavailable;
    } finally {
      if (!exhausted) unlockAfter(delay, () => {
        button.removeAttribute('aria-disabled');
        if (delay) status.textContent = 'You can check with Axioms again.';
      });
    }
  });
}

function initReader(reader) {
  bindClaimCheck(reader);
  const check = reader.querySelector('#check-offers');
  const status = reader.querySelector('#check-status');
  const results = reader.querySelector('#offer-results');
  const { mode, cardId } = reader.dataset;
  const pilot = reader.dataset.pilot === 'true';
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

  bindReturnPrompt(results);

  onFollow(reader, (event) => {
    const link = event.target instanceof Element ? event.target.closest('[data-event]') : null;
    if (link) sendClick(cardId, link.dataset.event);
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
    results.innerHTML = `<div class="lookup">${renderScope(mode)}${renderPlaceholders()}</div>`;
    status.textContent = 'Checking store savings…';
    let delay = 0;

    function showLookupError(code, retryAfterSeconds) {
      const error = renderLookupError(mode, code, { pilot, retryAfterSeconds });
      results.innerHTML = error.html;
      status.textContent = error.status;
      delay = error.delay;
    }
    try {
      const { response, payload } = await post('/api/offers/check', { cardId });
      if (payload?.mode !== mode) throw new Error('Response mode mismatch');
      if (!response.ok) {
        // 401 comes only from the hosted-mode gate; the provider's own refusal is 403.
        showLookupError(response.status === 401 ? 'grant' : payload.error, payload.retryAfterSeconds);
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
        }, pilot);
      });
    } catch {
      showLookupError('unavailable');
    } finally {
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

const readerRoot = typeof document !== 'undefined' ? document.querySelector('[data-reader]') : null;
if (readerRoot) initReader(readerRoot);
