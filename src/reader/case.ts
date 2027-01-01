// Server-rendered pages for a purchase case read from a local file: the decision first, one row per
// way to buy, the sources behind them, and a printable sheet for a price-match counter. The pages make
// no outside call and never show the case's postal code.
import { priceMatchFacts, recordedLines } from '../engine/brief.ts';
import { compareCase, canDiscussPriceMatch, pricedLines, takenAtCheckout } from '../engine/case.ts';
import type { Assessment, LineKind, Path, PurchaseCase } from '../engine/case.ts';
import { hasPostalCode, inspectSource, publicAddress } from '../engine/postal.ts';
import { displayField, inlineAddress, withheld, withheldCase } from '../engine/withhold.ts';
import type { CaseFile, CaseStore } from '../cases.ts';
import type { StoreCheck } from '../contract.ts';
import { escapeHtml } from './client.js';

const wordmark = '<a class="wordmark" href="/">Product<span>.ai</span></a>';

const exampleLabel = '<span class="fixture-label">Example data</span>';

function shell(title: string, body: string, extraClass = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Product.ai</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <div class="layout${extraClass}">
    <header class="masthead">${wordmark}<span class="case-label">Local case</span></header>
    <main class="case">
${body}
    </main>
  </div>
</body>
</html>`;
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

function day(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(time) ? null : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(time);
}

function stockAssessment(c: PurchaseCase, asOf: string): string {
  const when = c.context.asOf
    ? `as of ${day(asOf)} at ${new Date(asOf).toISOString().slice(11, 16)} UTC`
    : `at the end of ${day(asOf)} (UTC)`;
  return `Stock assessed <time datetime="${escapeHtml(asOf)}">${when}</time>. Recheck availability before buying.`;
}

/**
 * Said beside the decision once the purchase date is over. A decision time with an offset other
 * than UTC carries the shopper's zone. UTC, or no decision time, says nothing about where they
 * are, so wait until the date has ended everywhere, at UTC-12: the page never calls a date past
 * while the shopper may still be on it.
 */
function pastPurchase(c: PurchaseCase, now: number): string {
  const offset = /[+-](?!00:00)\d\d:\d\d$/.exec(c.context.asOf ?? '')?.[0] ?? '-12:00';
  if (!(now > Date.parse(`${c.context.purchaseOn}T23:59:59.999${offset}`))) return '';
  return `\n        <p><strong>The purchase date, ${escapeHtml(day(c.context.purchaseOn))}, has passed.</strong> Recheck totals and stock with each seller before buying.</p>`;
}

/** A list read as prose: "the fee", "the fee and tax", "the fee, plan and tax". */
function joined(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Compare browser-normalized addresses, including percent spellings of unreserved path characters. */
function sourceAddressKey(parsed: URL | null): string | undefined {
  return parsed ? publicAddress(parsed).replace(/%(?:25)*[0-9a-f]{2}/gi, escape => {
    // Nested escapes keep their depth. The hex digits of %250a and %250A are equivalent.
    if (escape.length > 3) return escape.toUpperCase();
    const character = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
    return /[a-z0-9._~-]/i.test(character) ? character : escape.toUpperCase();
  }) : undefined;
}

/** A file may have been written outside the MCP server. Never print or link its private URL parts. */
function sourceLink(c: PurchaseCase, url: string | null, label = ''): string {
  if (!url) return escapeHtml(label);
  const { postalCode } = c.context.destination;
  const parsed = URL.parse(url);
  const key = sourceAddressKey(parsed);
  const status = inspectSource(url, postalCode);
  const address = status === 'public' && parsed && /^https?:\/\/[^/?#@]+(?:\/|$)/i.test(url)
    && !parsed.username && !parsed.password && !/[?#]/.test(url) ? publicAddress(parsed) : null;

  // A note may quote the source with a differently spelled host, path or trailing punctuation.
  let hideNote = label === withheld;
  const replacement = address ?? '[link withheld]';
  // Exact copies first: the rewrite below maps an inserted address to itself, so nothing is replaced twice.
  const note = label.replaceAll(url, () => replacement).replace(inlineAddress, candidate => {
    if (inspectSource(candidate, postalCode) === 'private') hideNote = true;
    if (key && sourceAddressKey(URL.parse(candidate)) === key) return replacement;
    const core = candidate.replace(/[.,;:!?)}\]]+$/, '');
    return key && core !== candidate && sourceAddressKey(URL.parse(core)) === key
      ? replacement + candidate.slice(core.length) : candidate;
  });
  // Rewriting can join digits into the code (a dropped dot segment, an added escape): check the result too.
  if (hasPostalCode(note, postalCode)) hideNote = true;

  // A private source's note is printed only when nothing in it could be a copy of the address.
  const addressLike = /[/\\]|https?:|%[0-9a-f]{2}/i.test(label) || (parsed !== null && label.toLowerCase().includes(parsed.hostname));
  if (status === 'private') return !hideNote && label && note === label && !addressLike ? escapeHtml(label) + ' · ' + withheld : withheld;
  const shown = hideNote ? withheld : note;
  if (!address) return escapeHtml(shown);
  const linkText = hideNote || !shown ? address : shown;
  const link = `<a href="${escapeHtml(address)}" rel="noopener noreferrer">${escapeHtml(linkText)}</a>`;
  return hideNote ? withheld + ' · ' + link : link;
}

const sourceNames: Record<string, string> = {
  shopper: 'Shopper', page: 'Seller page', search: 'Search result', truth_graph: 'Axioms.ai Truth Graph', simplycodes: 'SimplyCodes', policy: 'Seller policy',
};
const channelNames: Record<Path['channel'], string> = { direct: 'Direct', education: 'Education price', price_match: 'Price match', import: 'Import' };
const conditionNames: Record<string, string> = { open_box: 'Open box', refurbished: 'Refurbished', used: 'Used', unspecified: 'Condition not stated' };

function wayToBuy(c: ReturnType<typeof withheldCase>, p: Path): string {
  const competitor = p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
  const way = p.channel === 'price_match' && competitor ? `Price match to ${competitor.seller}` : channelNames[p.channel];
  const condition = conditionNames[p.offered.variant.condition];
  // A listing's own identifier is shown only where it differs from the item's.
  const partNumber = c.distinctParts.has(p.id) ? `part number ${p.offered.mpn}` : '';
  return [way, condition, partNumber].filter(Boolean).join(', ');
}

function stockText(c: PurchaseCase, p: Path, assessment?: Assessment): string {
  const { method, place, evidence } = p.fulfilment;
  const stock = assessment?.stockUpdate?.stock ?? p.fulfilment.stock;
  const observed = day(assessment?.stockObservedAt ?? (evidence ? c.evidence[evidence]?.observedAt : null));
  const what = assessment?.stockIssue ? 'Stock unconfirmed'
    : stock === 'ready' ? (method === 'pickup' ? `Ready for pickup${place ? ` at ${place}` : ''}` : 'Ready to ship')
    : stock === 'orderable' ? (method === 'pickup' ? `Can be ordered for pickup${place ? ` at ${place}` : ''}` : 'Can be ordered for delivery')
    : stock === 'sold_out' ? 'Sold out' : 'Stock not checked';
  return observed && stock !== 'unknown' ? `${what}, observed ${observed}` : what;
}

// Credits paid later are labelled beside the total, outside the checkout instructions.
function checkoutEstimates(a: Assessment, p: Path): string {
  return joined(a.estimated.filter(kind => kind !== 'credit' ||
    p.lines.some(line => line.kind === 'credit' && line.status === 'estimated' && takenAtCheckout(line, p))));
}

function statusText(c: PurchaseCase, p: Path, a: Assessment, rank: number): string {
  if (a.ranked) return rank === 0 ? 'First choice' : rank === 1 ? 'Fallback' : `Ranked ${rank + 1}`;
  const withChecks = (label: string) => a.reasons.length > 1 && a.nextCheck ? label + '. ' + a.nextCheck : label;
  // One case per reason the engine gives, so a new reason fails to compile until it has wording.
  switch (a.reason) {
    case 'estimated': return `Until checkout confirms the ${checkoutEstimates(a, p)}`;
    case 'excluded': return withChecks(`Excluded on ${day(c.context.purchaseOn)} by its rule`);
    case 'sold_out': return withChecks('Sold out');
    case 'competitor_price':
    case 'unconfirmed_amount':
    case 'stale_stock':
    case 'future_stock':
    case 'unknown_stock': return a.nextCheck ?? 'Needs confirmation';
    case 'match_unavailable': return 'Price match unavailable. ' + a.nextCheck;
    case 'alternative': return withChecks('A different item or condition');
    case 'unresolved': return withChecks('Not yet shown to be the same item');
    case 'pending': return withChecks('Waiting for the seller to approve it');
    case 'unknown_eligibility': return withChecks('Eligibility not confirmed');
    case 'missing_line': return withChecks(`Missing: ${a.missing.join(', ')}`);
    case 'unsupported': return withChecks('Imports and other currencies are not compared yet');
    case null: return 'Not ranked';
    default: {
      const unreachable: never = a.reason;
      return unreachable;
    }
  }
}

/* An unknown rebate does not erase the known out-of-pocket amount at checkout. */
function creditText(a: Assessment, p: Path, currency: string): string {
  if (a.unconfirmed.includes('credit')) return 'Credit unconfirmed';
  const { lines } = pricedLines(p, 'credit');
  const checkout = lines.filter(line => takenAtCheckout(line, p));
  const elsewhere = lines.filter(line => line.redeem === 'same_transaction' && !takenAtCheckout(line, p));
  const later = lines.filter(line => line.redeem !== 'same_transaction');
  const parts: string[] = [];
  const describe = (group: Path['lines'], terms: string) => {
    if (!group.length) return;
    const amount = group.reduce((total, line) => total + (line.cents ?? 0), 0);
    const estimate = group.some(line => line.status === 'estimated') ? ', an estimate' : '';
    const unknown = group.some(line => line.cents == null);
    if (unknown) {
      const known = amount ? `${money(amount, currency)} credit${estimate}, and another credit whose amount is not yet known` : 'Credit amount not yet known';
      parts.push(group === later && group.length === lines.length ? known : `${known}, ${terms}`);
    } else if (amount) {
      parts.push(`${money(amount, currency)} credit, ${terms}${estimate}`);
    }
  };
  if (a.totalCents != null && a.outOfPocketCents != null) {
    const applied = a.totalCents - a.outOfPocketCents;
    const excess = checkout.reduce((total, l) => total + (l.cents ?? 0), 0) - applied;
    if (applied > 0) parts.push(`${money(a.outOfPocketCents, currency)} at checkout after a ${money(applied, currency)} credit taken in the same transaction`);
    if (excess > 0) parts.push(`the credit is ${money(excess, currency)} more than this total`);
  } else {
    describe(checkout, 'at checkout');
  }
  describe(elsewhere, 'redeemable at another seller');
  describe(later, 'paid later');
  return parts.join('; ');
}

const lineNames: Record<LineKind, string> = {
  item: 'Item', discount: 'Discount', shipping: 'Shipping', fee: 'Fee', duty: 'Duty', tax: 'Tax', plan: 'Protection plan', adaptation: 'Adaptation', credit: 'Credit',
};
const lineStatus = { confirmed: 'Confirmed', estimated: 'Estimate', unknown: 'Not known yet', unconfirmed: 'Needs confirmation' };
const sourceAnchor = (c: PurchaseCase, id: string) => `source-${Object.keys(c.evidence).indexOf(id) + 1}`;

/** Every amount recorded for one way to buy, with what backs it, closed until the shopper opens it. */
function costLines(c: PurchaseCase, p: Path, a: Assessment): string {
  const { currency, withProtection } = c.context;
  const source = (id: string) => {
    const e = c.evidence[id];
    return `<a href="#${sourceAnchor(c, id)}">${escapeHtml(sourceNames[e.source] ?? e.source)}, ${escapeHtml(day(e.observedAt) ?? 'undated')}</a>`;
  };
  const row = (name: string, amount: string, detail: string) => `<li><span>${name}</span> <strong>${escapeHtml(amount)}</strong> <span class="muted">${detail}</span></li>`;
  const recorded = recordedLines(c, p, a).map(line => {
    const amount = line.cents == null ? '—' : (line.kind === 'discount' ? '−' : '') + money(line.cents, currency);
    const notes = [
      lineStatus[line.status] + '.',
      line.kind === 'credit' ? 'Not taken off the total.' : line.kind === 'plan' && !withProtection ? 'Not counted in this case.' : '',
      line.observed ? `Seen as ${escapeHtml(money(line.observed.cents, line.observed.currency))} at ${line.observed.rate}.` : '',
      source(line.evidence),
    ];
    return row(lineNames[line.kind], amount, notes.filter(Boolean).join(' '));
  });
  const absent = a.missing.filter(kind => !p.lines.some(line => line.kind === kind)).map(kind => row(lineNames[kind], '—', 'Not recorded'));
  return `<details class="cost-lines"><summary>Cost lines for ${escapeHtml(p.seller)}</summary><ul>${[...recorded, ...absent].join('')}</ul></details>`;
}

function storeText(check: StoreCheck | null | undefined): string {
  if (check === undefined) return '';
  // A failed or missing check says nothing about codes, so it is never shown as zero.
  if (check === null) return 'SimplyCodes: no store record';
  const tested = day(check.lastTestedAt);
  const stale = check.stale ? ' (may be out of date)' : '';
  const tail = `${tested ? `, last tested ${tested}` : ''}${stale}`;
  // No claim either way, but its date and freshness are still the provider's to show.
  const noClaim = `SimplyCodes has no claim either way for this store${tail}`;
  // Each verdict keeps its own wording: a positive one stays positive whatever its count, as on the card.
  switch (check.verdict) {
    case 'UNTESTED': return noClaim;
    case 'VERIFIED_OK': return check.workingCount == null ? `SimplyCodes: codes listed as working${tail}`
      : `SimplyCodes: ${check.workingCount} working code${check.workingCount === 1 ? '' : 's'}${tail}`;
    // An out-of-date negative is no claim at all, as the checkout brief also says.
    case 'CONFIDENT_NO': return check.stale ? noClaim : `SimplyCodes: no working codes in its last checks${tail}`;
    default: {
      const unreachable: never = check.verdict;
      return unreachable;
    }
  }
}

function decisionText(c: PurchaseCase, result: ReturnType<typeof compareCase>): string[] {
  const currency = c.context.currency;
  const pathOf = (id: string) => c.paths.find(p => p.id === id)!;
  const seller = (id: string) => pathOf(id).seller;
  const lines: string[] = [];
  const [first, fallback] = result.ranked;
  if (first) {
    lines.push(`Buy from ${seller(first.path)} for ${money(first.totalCents as number, currency)}.`);
    let waits = '';
    if (fallback && result.savingCents != null) {
      lines.push(`Fallback: ${seller(fallback.path)} at ${money(fallback.totalCents as number, currency)}, ${money(result.savingCents, currency)} more.`);
    } else {
      // A held row can still have a confirmed cash total: every cash line confirmed, none estimated.
      const confirmed = result.unranked.filter(a => a.totalCents != null && !a.reasons.includes('estimated')
        && !a.unconfirmed.some(kind => kind !== 'credit'));
      lines.push(confirmed.length ? 'No other way to buy can be ranked yet, so there is no fallback.'
        : 'No other total is confirmed, so there is no fallback yet.');
    }
    // The cheaper offer most likely to change the first choice, and its check. Two totals, never a difference.
    const change = result.couldChange;
    if (change) {
      const amount = money(change.totalCents, currency);
      waits = (change.confirmed ? `${seller(change.path)} has a lower confirmed total, ${amount}, but is not ranked yet.`
        : `${seller(change.path)} could cost less: ${amount}, but that total is not confirmed.`) + ` ${change.nextCheck}`;
    }
    // The first choice's credit comes before any other row, so it cannot be read as that row's.
    const credit = creditText(first, pathOf(first.path), currency);
    if (credit) lines.push(`${credit}.`);
    if (waits) lines.push(waits);
    return lines;
  }
  const leader = result.provisional[0];
  if (leader) {
    lines.push('No total is confirmed yet.');
    lines.push(`${seller(leader.path)} leads at ${money(leader.totalCents as number, currency)} until checkout confirms the ${checkoutEstimates(leader, pathOf(leader.path))}.`);
    const credit = creditText(leader, pathOf(leader.path), currency);
    if (credit) lines.push(`${credit}.`);
    return lines;
  }
  lines.push('No way to buy can be ranked yet. Each row below says what is missing.');
  return lines;
}

export function renderCaseIndex(files: CaseFile[]): string {
  const rows = files.map(file => 'case' in file
    ? (`<li><a href="/cases/${encodeURIComponent(file.id)}">${escapeHtml(displayField(file.case.item.name, file.case.context.destination.postalCode))}</a> <span class="muted">${escapeHtml(day(file.case.context.purchaseOn) ?? '')}, ${file.case.paths.length} way${file.case.paths.length === 1 ? '' : 's'} to buy</span>${file.case.example ? ` ${exampleLabel}` : ''}</li>`)
    : `<li><a href="/cases/${encodeURIComponent(file.id)}">${escapeHtml(file.id)}.json</a> <span class="muted">cannot be read</span></li>`).join('\n');
  return shell('Purchase cases', `      <h1>Purchase cases</h1>
      <p class="muted">Case files in this computer's cases directory. These pages read them and make no outside call.</p>
      ${files.length ? `<ul class="case-list">\n${rows}\n</ul>` : '<p>No case files yet.</p>'}`);
}

export function renderCaseError(file: { id: string; error: string }): string {
  return shell('Case file cannot be read', `      <nav class="index-nav"><a class="index-link" href="/cases">All cases</a></nav>
      <h1>This case file cannot be read</h1>
      <p><code>${escapeHtml(file.id)}.json</code>: ${escapeHtml(file.error)}</p>`);
}

export function renderCase(id: string, original: PurchaseCase, now = Date.now()): string {
  // The comparison runs on the case as recorded; everything shown comes from the withheld copy.
  const result = compareCase(original);
  const c = withheldCase(original);
  const currency = c.context.currency;
  const all = [...result.ranked, ...result.unranked];
  const provisional = new Set(result.provisional.map(a => a.path));
  const stores = c.platform?.stores ?? {};
  // Any SimplyCodes answer kept in the case, a store check or a checkout lookup, brings the store-level scope sentence.
  const checked = c.paths.some(p => stores[p.domain] !== undefined) || Object.values(c.evidence).some(e => e.source === 'simplycodes');
  // Confirmed totals in rank order, then provisional ones in their order, then the rest as the file lists them.
  const order = [...result.ranked.map(a => a.path), ...result.provisional.map(a => a.path)];
  const position = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length + c.paths.findIndex(p => p.id === id));
  const rows = [...c.paths].sort((a, b) => position(a.id) - position(b.id)).map(p => {
    const a = all.find(entry => entry.path === p.id)!;
    const rank = result.ranked.findIndex(entry => entry.path === p.id);
    const amount = a.totalCents == null ? '—' : money(a.totalCents, currency);
    const total = a.totalCents != null && a.unconfirmed.some(kind => kind !== 'credit') ? amount + ' (unconfirmed)' : amount;
    const counter = p.channel === 'price_match' && canDiscussPriceMatch(a)
      ? `<a class="counter-link" href="/cases/${encodeURIComponent(id)}/counter/${encodeURIComponent(p.id)}">Price match sheet</a>` : '';
    const status = a.ranked ? 'ranked' : provisional.has(p.id) ? 'provisional' : 'held';
    return `        <tr class="${status}">
          <th scope="row">${escapeHtml(p.seller)}<span class="way">${escapeHtml(wayToBuy(c, p))}</span></th>
          <td class="total" data-label="Cash total">${escapeHtml(total)}<span class="credit">${escapeHtml(creditText(a, p, currency))}</span></td>
          <td data-label="Status">${escapeHtml(statusText(c, p, a, rank))}${counter}</td>
          <td data-label="Stock">${escapeHtml(stockText(c, p, a))}</td>
          <td data-label="Store codes">${escapeHtml(storeText(stores[p.domain]?.check))}</td>
        </tr>
        <tr class="${status} lines"><td colspan="5">${costLines(c, p, a)}</td></tr>`;
  }).join('\n');
  // A year can match the postal code. Keep the validated lookup date separate from the withheld note.
  const lookups = new Map(Object.values(c.platform?.lookups ?? {}).map(check => [check.evidence, check]));
  const sources = Object.values(c.evidence).map(e => {
    const check = e.source === 'simplycodes' && e.text !== original.evidence[e.id].text ? lookups.get(e.id) : undefined;
    const date = check?.checkedAt === e.observedAt ? day(check.evidenceAt) : null;
    const provider = date ? ` · SimplyCodes evidence dated ${escapeHtml(date)}.` : '';
    return `        <li id="${sourceAnchor(c, e.id)}"><span class="source-kind">${escapeHtml(sourceNames[e.source] ?? e.source)}</span>, ${escapeHtml(day(e.observedAt) ?? 'undated')}: ${sourceLink(c, e.url, e.text)}${provider}</li>`;
  }).join('\n');
  const variant = [c.item.mpn ? `Part number ${c.item.mpn}` : '', c.item.gtin ? `GTIN ${c.item.gtin}` : '',
    conditionNames[c.item.variant.condition] ?? 'New', c.item.variant.configuration ?? '', c.item.variant.voltage ?? '', c.item.variant.region ?? '']
    .filter(Boolean).join(' · ');
  const where = [c.context.destination.region, c.context.destination.country].filter(Boolean).join(', ');
  return shell(c.item.name, `      <nav class="index-nav"><a class="index-link" href="/cases">All cases</a></nav>
      ${c.example ? `<p>${exampleLabel}</p>` : ''}
      <h1>${escapeHtml(c.item.name)}</h1>
      <p class="muted">${escapeHtml(variant)}</p>
      <p class="muted">Buying on ${escapeHtml(day(c.context.purchaseOn) ?? c.context.purchaseOn)} for ${escapeHtml(where)}, in ${escapeHtml(currency)}, ${c.context.withProtection ? 'with' : 'without'} a protection plan.</p>
      <p class="muted">${stockAssessment(c, result.asOf)}</p>
      <section class="case-decision" aria-labelledby="decision-heading">
        <h2 id="decision-heading">Decision</h2>${pastPurchase(c, now)}
        ${decisionText(c, result).map(line => `<p>${escapeHtml(line)}</p>`).join('\n        ')}
        <p class="muted">Totals are cash due, including tax, shipping and fees. Credits are shown beside a total and never taken off it. A difference is stated only between two confirmed totals.</p>
      </section>
      <section aria-labelledby="paths-heading">
        <h2 id="paths-heading">Every way to buy</h2>
        <div class="case-table-wrap">
        <table class="case-table">
          <thead><tr><th scope="col">Seller and way to buy</th><th scope="col">Cash total</th><th scope="col">Status</th><th scope="col">Stock</th><th scope="col">Store codes</th></tr></thead>
          <tbody>
${rows}
          </tbody>
        </table>
        </div>
        ${checked ? '<p class="muted">Savings checks cover the store. Confirm whether this product qualifies at checkout.</p>' : ''}
      </section>
      <section aria-labelledby="sources-heading">
        <h2 id="sources-heading">Sources</h2>
        <ul class="case-sources">
${sources}
        </ul>
      </section>`);
}

/** Apply the same checks to a bookmarked sheet as to the link on the case page. */
export function renderCounter(id: string, original: PurchaseCase, pathId: string): string | undefined {
  const { asOf, ranked, unranked } = compareCase(original);
  const assessment = [...ranked, ...unranked].find(a => a.path === pathId);
  if (!assessment || !canDiscussPriceMatch(assessment)) return;
  const c = withheldCase(original);
  const p = c.paths.find(path => path.id === pathId);
  const facts = p && priceMatchFacts(c, p);
  if (!p || !facts) return undefined;
  const competitorPath = c.paths.find(path => path.id === p.matches)!;
  const currency = c.context.currency;
  const ask = facts.netItemCents == null ? `Match ${facts.competitor}: the competitor's price is not recorded yet`
    : facts.priceStatus === 'estimated' ? `Match ${facts.competitor} at ${money(facts.netItemCents, currency)}, an estimate: confirm the competitor's price before asking`
    : `Match ${facts.competitor} at ${money(facts.netItemCents, currency)}`;
  const priced = facts.discountCents && facts.itemCents != null
    ? `<p>Listed at ${escapeHtml(money(facts.itemCents, currency))}, less a ${escapeHtml(money(facts.discountCents, currency))} discount.</p>` : '';
  const excluded = (p.eligibility.excludedDates ?? []).map(range => `<li>Not matched ${escapeHtml(day(range.from) ?? range.from)} to ${escapeHtml(day(range.to) ?? range.to)}</li>`).join('');
  const policySources = p.eligibility.evidence ? Object.values(c.evidence).filter(e => e.id === p.eligibility.evidence) : [];
  const listing = (list: { source: string; url: string | null; observedAt: string }[]) => list.map(e => {
    const address = sourceLink(c, e.url);
    return `<li>${escapeHtml(sourceNames[e.source] ?? e.source)}, ${escapeHtml(day(e.observedAt) ?? 'undated')}${address ? `: ${address}` : ''}</li>`;
  }).join('');
  return shell(`Price match request: ${c.item.name}`, `      <nav class="index-nav no-print"><a class="index-link" href="/cases/${encodeURIComponent(id)}">Back to the case</a></nav>
      ${c.example ? `<p>${exampleLabel}</p>` : ''}
      <h1>Price match request</h1>
      <p class="muted">${stockAssessment(c, asOf)}</p>
      <p class="counter-ask">${escapeHtml(ask)}</p>
      <section aria-labelledby="item-heading">
        <h2 id="item-heading">The item</h2>
        <p>${escapeHtml(c.item.name)}</p>
        <p>${facts.mpn ? `Part number ${escapeHtml(facts.mpn)}` : 'No part number recorded for the competitor'} · ${escapeHtml(conditionNames[competitorPath.offered.variant.condition] ?? 'New')}</p>
      </section>
      <section aria-labelledby="competitor-heading">
        <h2 id="competitor-heading">The competitor</h2>
        <p>${escapeHtml(facts.competitor)} (${escapeHtml(displayField(facts.competitorDomain, c.context.destination.postalCode))})</p>
        ${priced}
        <p>${escapeHtml(stockText(c, competitorPath))}</p>
        <ul class="case-sources">${listing(facts.sources)}</ul>
      </section>
      <section aria-labelledby="policy-heading">
        <h2 id="policy-heading">${escapeHtml(p.seller)}'s rule</h2>
        <p>${escapeHtml(p.eligibility.rule ?? 'No rule recorded')}</p>
        ${p.eligibility.effectiveOn ? `<p class="muted">In effect from ${escapeHtml(day(p.eligibility.effectiveOn) ?? p.eligibility.effectiveOn)}.</p>` : ''}
        ${excluded ? `<ul>${excluded}</ul>` : ''}
        ${policySources.length ? `<ul class="case-sources">${listing(policySources)}</ul>` : ''}
      </section>
      <p class="muted">Purchase date ${escapeHtml(day(c.context.purchaseOn) ?? c.context.purchaseOn)}. The store decides whether to match; this sheet records what was observed and when.</p>`, ' counter-sheet');
}

/**
 * The page for a request under /cases, or undefined when there is none, which the server answers with 404:
 * the list at /cases, a case at /cases/<id> (422 when its file is not a valid case) and a price-match
 * sheet at /cases/<id>/counter/<path id>. An id that is not plain or not percent-decodable finds nothing.
 */
export async function renderCaseRequest(caseFiles: CaseStore, path: string, now = Date.now()): Promise<{ status: number; html: string } | undefined> {
  const match = /^\/cases(?:\/([^/]+)(?:\/counter\/([^/]+))?)?$/.exec(path);
  if (!match) return undefined;
  if (match[1] === undefined) return { status: 200, html: renderCaseIndex(await caseFiles.list()) };
  let id: string, pathId: string | undefined;
  try {
    id = decodeURIComponent(match[1]);
    pathId = match[2] === undefined ? undefined : decodeURIComponent(match[2]);
  } catch {
    return undefined;
  }
  const file = await caseFiles.read(id);
  if (!file) return undefined;
  if ('error' in file) return { status: 422, html: renderCaseError(file) };
  if (pathId === undefined) return { status: 200, html: renderCase(file.id, file.case, now) };
  const sheet = renderCounter(file.id, file.case, pathId);
  return sheet === undefined ? undefined : { status: 200, html: sheet };
}
