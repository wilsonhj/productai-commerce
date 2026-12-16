// Server-rendered pages for a purchase case read from a local file: the decision first, one row per
// way to buy, the sources behind them, and a printable sheet for a price-match counter. The pages make
// no outside call and never show the case's postal code.
import { priceMatchFacts } from '../engine/brief.ts';
import { compareCase, takenAtCheckout } from '../engine/case.ts';
import type { Assessment, Path, PurchaseCase } from '../engine/case.ts';
import type { CaseFile, CaseStore } from '../cases.ts';
import type { StoreCheck } from '../contract.ts';
import { escapeHtml } from './client.js';

const wordmark = '<a class="wordmark" href="/">Product<span>.ai</span></a>';

/**
 * A text with every standalone occurrence of the postal code replaced. The code may be written with or
 * without separators between its characters (a space, hyphen, plus or their URL encodings), and may
 * follow a URL escape such as "%20", so a link address hides it too; case does not matter.
 */
function redact(value: string, postalCode: string | undefined): string {
  const characters = [...(postalCode ?? '').replace(/[\s-]/g, '')];
  if (characters.length < 3) return value;
  const pattern = characters.map(character => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:[\\s+-]|%2[0bd])*');
  return value.replace(new RegExp(`(?:(?<![A-Za-z0-9])|(?<=%[0-9a-f]{2}))${pattern}(?![A-Za-z0-9])`, 'gi'), '[postal code]');
}

// The case's free-text fields: what a shopper, a seller page or a provider wrote. Ids, dates, amounts,
// domains and fixed choices are not free text, so page links, dates and totals are never rewritten.
const freeText = new Set(['name', 'seller', 'rule', 'place', 'text', 'url', 'mpn', 'gtin', 'configuration', 'voltage']);
function withheldFrom(value: unknown, postalCode: string | undefined): unknown {
  if (Array.isArray(value)) return value.map(entry => withheldFrom(entry, postalCode));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    [key, typeof entry === 'string' && freeText.has(key) ? redact(entry, postalCode) : withheldFrom(entry, postalCode)]));
}
/** The case as the pages show it: the postal code withheld from every free-text field. */
function withheldCase(c: PurchaseCase): PurchaseCase {
  return withheldFrom(c, c.context.destination.postalCode) as PurchaseCase;
}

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

/** A list read as prose: "the fee", "the fee and tax", "the fee, plan and tax". */
function joined(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Only an http or https address becomes a link. One that held the postal code is shown as its label alone. */
function link(url: string | null, label: string): string {
  if (!url || !/^https?:\/\//i.test(url) || url.includes('[postal code]')) return escapeHtml(label);
  return `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

const sourceNames: Record<string, string> = {
  shopper: 'Shopper', page: 'Seller page', search: 'Search result', truth_graph: 'Axioms.ai Truth Graph', simplycodes: 'SimplyCodes', policy: 'Seller policy',
};
const channelNames: Record<Path['channel'], string> = { direct: 'Direct', education: 'Education price', price_match: 'Price match', import: 'Import' };
const conditionNames: Record<string, string> = { open_box: 'Open box', refurbished: 'Refurbished', used: 'Used', unspecified: 'Condition not stated' };

function wayToBuy(c: PurchaseCase, p: Path): string {
  const competitor = p.matches ? c.paths.find(other => other.id === p.matches) : undefined;
  const way = p.channel === 'price_match' && competitor ? `Price match to ${competitor.seller}` : channelNames[p.channel];
  const condition = conditionNames[p.offered.variant.condition];
  // A listing's own identifier is shown only where it differs from the item's.
  const partNumber = p.offered.mpn && p.offered.mpn !== c.item.mpn ? `part number ${p.offered.mpn}` : '';
  return [way, condition, partNumber].filter(Boolean).join(', ');
}

function stockText(c: PurchaseCase, p: Path): string {
  const { stock, method, place } = p.fulfilment;
  const observed = day(p.fulfilment.evidence ? c.evidence[p.fulfilment.evidence]?.observedAt : null);
  const what = stock === 'ready' ? (method === 'pickup' ? `Ready for pickup${place ? ` at ${place}` : ''}` : 'Ready to ship')
    : stock === 'orderable' ? (method === 'pickup' ? `Can be ordered for pickup${place ? ` at ${place}` : ''}` : 'Can be ordered for delivery')
    : stock === 'sold_out' ? 'Sold out' : 'Stock not checked';
  return observed && stock !== 'unknown' ? `${what}, observed ${observed}` : what;
}

function statusText(c: PurchaseCase, a: Assessment, rank: number): string {
  if (a.ranked) return rank === 0 ? 'First choice' : rank === 1 ? 'Fallback' : `Ranked ${rank + 1}`;
  // One case per reason the engine gives, so a new reason fails to compile until it has wording.
  switch (a.reason) {
    case 'estimated': return `Until checkout confirms the ${joined(a.estimated)}`;
    case 'excluded': return `Excluded on ${day(c.context.purchaseOn)} by its rule`;
    case 'sold_out': return 'Sold out';
    case 'alternative': return 'A different item or condition';
    case 'unresolved': return 'Not yet shown to be the same item';
    case 'pending': return 'Waiting for the seller to approve it';
    case 'unknown_eligibility': return 'Eligibility not confirmed';
    case 'missing_line': return `Missing: ${a.missing.join(', ')}`;
    case 'unsupported': return 'Imports and other currencies are not compared yet';
    case null: return 'Not ranked';
    default: {
      const unreachable: never = a.reason;
      return unreachable;
    }
  }
}

/** The part of a path's credit taken at checkout and the part paid later, when both are known. */
function creditText(a: Assessment, p: Path, currency: string): string {
  // An unknown credit amount makes the engine's credit total unknown: name it, and still show any confirmed credit.
  if (a.creditCents == null) {
    const known = p.lines.filter(l => l.kind === 'credit' && l.cents != null).reduce((sum, l) => sum + (l.cents as number), 0);
    if (!p.lines.some(l => l.kind === 'credit')) return '';
    return known > 0 ? `${money(known, currency)} credit, and another credit whose amount is not yet known` : 'Credit amount not yet known';
  }
  if (!a.creditCents) return '';
  // A known left-to-pay amount means every credit taken at checkout is confirmed, so an estimate is one paid later.
  const estimate = p.lines.some(l => l.kind === 'credit' && l.status === 'estimated') ? ', an estimate' : '';
  if (a.totalCents == null) return `${money(a.creditCents, currency)} credit${estimate}`;
  if (a.outOfPocketCents == null) return `${money(a.creditCents, currency)} credit, not yet confirmed`;
  // Which credits are taken at checkout and which are paid later comes from each line's own terms, as in the engine.
  const credits = p.lines.filter(l => l.kind === 'credit');
  const takenHere = (l: Path['lines'][number]) => takenAtCheckout(l, p);
  const amount = (lines: Path['lines']) => lines.reduce((total, l) => total + (l.cents ?? 0), 0);
  const applied = a.totalCents - a.outOfPocketCents;
  const excess = amount(credits.filter(takenHere)) - applied;
  const laterLines = credits.filter(l => !takenHere(l));
  const later = amount(laterLines);
  const parts = [
    applied > 0 ? `${money(a.outOfPocketCents, currency)} at checkout after a ${money(applied, currency)} credit taken in the same transaction` : '',
    // A credit larger than the total is not money paid later unless a line says so.
    excess > 0 ? `the credit is ${money(excess, currency)} more than this total` : '',
    later > 0 ? `${money(later, currency)} credit, paid later${laterLines.some(l => l.status === 'estimated') ? ', an estimate' : ''}` : '',
  ].filter(Boolean);
  return parts.join('; ');
}

function storeText(check: StoreCheck | null | undefined): string {
  if (check === undefined) return '';
  // A failed or missing check says nothing about codes, so it is never shown as zero.
  if (check === null) return 'SimplyCodes: no store record';
  const tested = day(check.lastTestedAt);
  const stale = check.stale ? ' (may be out of date)' : '';
  const tail = `${tested ? `, last tested ${tested}` : ''}${stale}`;
  // Each verdict keeps its own wording: a positive one stays positive whatever its count, as on the card.
  switch (check.verdict) {
    // No claim either way, but its date and freshness are still the provider's to show.
    case 'UNTESTED': return `SimplyCodes has no claim either way for this store${tail}`;
    case 'VERIFIED_OK': return check.workingCount == null ? `SimplyCodes: codes listed as working${tail}`
      : `SimplyCodes: ${check.workingCount} working code${check.workingCount === 1 ? '' : 's'}${tail}`;
    case 'CONFIDENT_NO': return `SimplyCodes: no working codes in its last checks${tail}`;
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
    if (fallback && result.savingCents != null) {
      lines.push(`Fallback: ${seller(fallback.path)} at ${money(fallback.totalCents as number, currency)}, ${money(result.savingCents, currency)} more.`);
    } else {
      lines.push('No other total is confirmed, so there is no fallback yet.');
    }
    const credit = creditText(first, pathOf(first.path), currency);
    if (credit) lines.push(`${credit}.`);
    return lines;
  }
  const leader = result.provisional[0];
  if (leader) {
    lines.push('No total is confirmed yet.');
    lines.push(`${seller(leader.path)} leads at ${money(leader.totalCents as number, currency)} until checkout confirms the ${joined(leader.estimated)}.`);
    const credit = creditText(leader, pathOf(leader.path), currency);
    if (credit) lines.push(`${credit}.`);
    return lines;
  }
  lines.push('No way to buy can be ranked yet. Each row below says what is missing.');
  return lines;
}

export function renderCaseIndex(files: CaseFile[]): string {
  const rows = files.map(file => 'case' in file
    ? (`<li><a href="/cases/${encodeURIComponent(file.id)}">${escapeHtml(redact(file.case.item.name, file.case.context.destination.postalCode))}</a> <span class="muted">${escapeHtml(day(file.case.context.purchaseOn) ?? '')}, ${file.case.paths.length} way${file.case.paths.length === 1 ? '' : 's'} to buy</span>${file.case.example ? ` ${exampleLabel}` : ''}</li>`)
    : `<li>${escapeHtml(file.id)}.json <span class="muted">cannot be read</span></li>`).join('\n');
  return shell('Purchase cases', `      <h1>Purchase cases</h1>
      <p class="muted">Case files in this computer's cases directory. These pages read them and make no outside call.</p>
      ${files.length ? `<ul class="case-list">\n${rows}\n</ul>` : '<p>No case files yet.</p>'}`);
}

export function renderCaseError(file: { id: string; error: string }): string {
  return shell('Case file cannot be read', `      <nav class="index-nav"><a class="index-link" href="/cases">All cases</a></nav>
      <h1>This case file cannot be read</h1>
      <p><code>${escapeHtml(file.id)}.json</code>: ${escapeHtml(file.error)}</p>`);
}

export function renderCase(id: string, original: PurchaseCase): string {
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
    const counter = p.channel === 'price_match' && p.matches && a.reason !== 'excluded'
      ? `<a class="counter-link" href="/cases/${encodeURIComponent(id)}/counter/${encodeURIComponent(p.id)}">Price match sheet</a>` : '';
    return `        <tr class="${a.ranked ? 'ranked' : provisional.has(p.id) ? 'provisional' : 'held'}">
          <th scope="row">${escapeHtml(p.seller)}<span class="way">${escapeHtml(wayToBuy(c, p))}</span></th>
          <td class="total" data-label="Cash total">${a.totalCents == null ? '—' : escapeHtml(money(a.totalCents, currency))}<span class="credit">${escapeHtml(creditText(a, p, currency))}</span></td>
          <td data-label="Status">${escapeHtml(statusText(c, a, rank))}${counter}</td>
          <td data-label="Stock">${escapeHtml(stockText(c, p))}</td>
          <td data-label="Store codes">${escapeHtml(storeText(stores[p.domain]?.check))}</td>
        </tr>`;
  }).join('\n');
  const sources = Object.values(c.evidence).map(e => `        <li><span class="source-kind">${escapeHtml(sourceNames[e.source] ?? e.source)}</span>, ${escapeHtml(day(e.observedAt) ?? 'undated')}: ${link(e.url, e.text.slice(0, 300))}</li>`).join('\n');
  const variant = [c.item.mpn ? `Part number ${c.item.mpn}` : '', c.item.gtin ? `GTIN ${c.item.gtin}` : '',
    conditionNames[c.item.variant.condition] ?? 'New', c.item.variant.configuration ?? '', c.item.variant.voltage ?? '', c.item.variant.region ?? '']
    .filter(Boolean).join(' · ');
  const where = [c.context.destination.region, c.context.destination.country].filter(Boolean).join(', ');
  return shell(c.item.name, `      <nav class="index-nav"><a class="index-link" href="/cases">All cases</a></nav>
      ${c.example ? `<p>${exampleLabel}</p>` : ''}
      <h1>${escapeHtml(c.item.name)}</h1>
      <p class="muted">${escapeHtml(variant)}</p>
      <p class="muted">Buying on ${escapeHtml(day(c.context.purchaseOn) ?? c.context.purchaseOn)} for ${escapeHtml(where)}, in ${escapeHtml(currency)}, ${c.context.withProtection ? 'with' : 'without'} a protection plan.</p>
      <section class="case-decision" aria-labelledby="decision-heading">
        <h2 id="decision-heading">Decision</h2>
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

/** A printable sheet for one price-match path, or undefined when the path is not a price match to a recorded path. */
export function renderCounter(id: string, original: PurchaseCase, pathId: string): string | undefined {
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
  const listing = (list: { source: string; url: string | null; observedAt: string; text?: string }[]) => list.map(e =>
    `<li>${escapeHtml(sourceNames[e.source] ?? e.source)}, ${escapeHtml(day(e.observedAt) ?? 'undated')}${e.url ? `: ${link(e.url, e.url)}` : ''}</li>`).join('');
  return shell(`Price match request: ${c.item.name}`, `      <nav class="index-nav no-print"><a class="index-link" href="/cases/${encodeURIComponent(id)}">Back to the case</a></nav>
      ${c.example ? `<p>${exampleLabel}</p>` : ''}
      <h1>Price match request</h1>
      <p class="counter-ask">${escapeHtml(ask)}</p>
      <section aria-labelledby="item-heading">
        <h2 id="item-heading">The item</h2>
        <p>${escapeHtml(c.item.name)}</p>
        <p>${facts.mpn ? `Part number ${escapeHtml(facts.mpn)}` : 'No part number recorded for the competitor'} · ${escapeHtml(conditionNames[competitorPath.offered.variant.condition] ?? 'New')}</p>
      </section>
      <section aria-labelledby="competitor-heading">
        <h2 id="competitor-heading">The competitor</h2>
        <p>${escapeHtml(facts.competitor)} (${escapeHtml(facts.competitorDomain)})</p>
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
export async function renderCaseRequest(caseFiles: CaseStore, path: string): Promise<{ status: number; html: string } | undefined> {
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
  if (pathId === undefined) return { status: 200, html: renderCase(file.id, file.case) };
  const sheet = renderCounter(file.id, file.case, pathId);
  return sheet === undefined ? undefined : { status: 200, html: sheet };
}
