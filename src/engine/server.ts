import { personalDetail } from './privacy.ts';
import { catalogObservations, type ReadCatalog } from './catalog-observations.ts';
// The local MCP server over the purchase case. The five core case tools make no outside call.
// The explicit-action tools do, only when called: store checks, policy search, offer search, category
// guidance, the capped code check and outcome reports.
// See docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md.
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { DealsError } from '../contract.ts';
import type { Outcome, ProviderLookup, StoreCheck } from '../contract.ts';
import { permitLinks } from '../deals/result.ts';
import type { MerchantLookup } from '../deals/result.ts';
import { caseStore, isCaseId, SavedCopyChanged, SavedCopyUnreadable } from '../cases.ts';
import { BriefError, channelList, checkoutBrief, codeSummary, pathOf, regionalStoreNote, storeScope } from './brief.ts';
import { purchaseCaseInfo } from '../mcp-info.ts';
import { compareCase, domainProblem, listingRelation, purchaseDateOver, recordPath } from './case.ts';
import type { CodeCheckRecord, Eligibility, Evidence, Path, PurchaseCase, StoreRecord } from './case.ts';
import { validateCase } from './load.ts';
import { OfferError } from './offers.ts';
import type { OfferSource } from './offers.ts';
import { PolicyError, sellerHost } from './policy.ts';
import { hasPostalCode, inspectSource, publicAddress } from './postal.ts';
import { privateId, serverId, sharedCase, withheld } from './withhold.ts';
import type { PolicySource } from './policy.ts';
import { choice, contextSchema, day, eligibilitySchema, evidenceList, itemSchema, list, maxLink, mismatch, obj, pathSchema, stockTime, str } from './schema.ts';
import type { Schema } from './schema.ts';
import { checkIdPattern, claimReason, shelfSlug, TruthError } from './truth.ts';
import type { ClaimAnswer, ShelfAnswer, TruthSource } from './truth.ts';

// Keep the existing import available to clients of this module.
export { checkoutBrief };

class ToolError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const invalid = (message: string) => new ToolError('invalid_input', message);

/** A stored link keeps its origin and path only: no query, no fragment, no credentials. */
function storedUrl(url: string | null): string | null {
  if (url === null) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw invalid('evidence url is not a URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('evidence url must be http or https');
  const stored = parsed.origin + parsed.pathname;
  // The path is stored percent-encoded, which can grow a link past what a case file holds; refuse it as input.
  if (stored.length > maxLink) throw invalid('evidence url is longer than ' + maxLink + ' characters once encoded');
  return stored;
}

function checkProductLink(parsed: URL, postalCode?: string): void {
  let retained = parsed.host + parsed.pathname;
  // Recheck dot segments after decoding, just as the case pages do. Queries and fragments stay local.
  if (inspectSource(publicAddress(parsed), postalCode) !== 'public') throw invalid('Use a public product link without personal details.');
  // Reject ambiguous or deeply nested encodings before checking other private details.
  try {
    for (let n = 0; n < 3 && retained.includes('%'); n++) retained = decodeURIComponent(retained);
  } catch {
    throw invalid('The product link has an invalid encoding.');
  }
  // A numeric product id in its own path segment is common. Check for the postal code before masking it.
  const words = retained.replace(/^www\./i, '').replace(/\/\d{7,}(?=\.p$|\/|$)/g, '/sku').replace(/[-_/]/g, ' ');
  if (retained.includes('%') || personalDetail(words, undefined)) {
    throw invalid('Use a public product link without personal details.');
  }
}

/**
 * The claim as it would be sent: trimmed, with each link kept to its origin and path. A link starts
 * at "http:" or "https:" and a slash or backslash, even glued to the word before it, since a URL
 * parser reads all of those as a link; it runs to the next space. Sentence punctuation after it, and
 * a closing bracket it never opened, are put back after the rebuilt link; everything from the query
 * on is dropped. `insecure` when a link is not a plain https link, so the claim must not be sent.
 */
function publicClaimText(claim: string, postalCode?: string): { text: string; insecure: boolean } {
  let insecure = false;
  const text = claim.trim().replace(/https?:[/\\]\S*/gi, found => {
    let core = found, trailing = '';
    for (;;) {
      const last = core.at(-1) ?? '';
      const unopened = last === ')' && core.split('(').length < core.split(')').length;
      if (!/[.,;:!?'"]/.test(last) && !unopened) break;
      trailing = last + trailing;
      core = core.slice(0, -1);
    }
    let parsed: URL;
    try { parsed = new URL(core); } catch { insecure = true; return found; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) insecure = true;
    checkProductLink(parsed, postalCode);
    return publicAddress(parsed) + trailing;
  });
  return { text, insecure };
}
/** Evidence text is capped at 500 characters; a cut is marked so it never reads as the whole text. */
const clipped = (text: string) => (text.length > 500 ? text.slice(0, 499) + '…' : text);
const providerDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
function providerDate(at: string | null | undefined): string | null {
  const time = at == null ? Number.NaN : Date.parse(at);
  return Number.isNaN(time) ? null : providerDay.format(time);
}

/** Keep the dated result and scope within the case's 500-character limit per evidence entry. */
function checkoutEvidence(host: string, check: CodeCheckRecord, offers: ProviderLookup['offers'], summary: string): Evidence[] {
  const { evidence, checkedAt, channels } = check;
  const record = (id: string, text: string): Evidence => ({ id, source: 'simplycodes', url: null, observedAt: checkedAt, text });
  const observed = providerDate(check.evidenceAt);
  const date = observed ? `SimplyCodes evidence dated ${observed}.` : 'SimplyCodes gave no evidence date.';
  const stale = check.freshness === 'stale';
  const scoped = check.state === 'scoped_negative' && !stale && channels.length > 0;
  const finding = scoped ? `No offers in the channels listed below. That does not mean no code exists.${check.regional ? ` ${regionalStoreNote}` : ''}` : summary;
  const entries = [record(evidence, `SimplyCodes checkout lookup for ${host}. ${finding} ${date}`)];
  // The complete list of up to ten 40-character names fits in a separate entry.
  if (scoped) entries.push(record(`${evidence}:scope`, `Channels checked: ${channelList(channels)}.`));
  // Preserve only typed terms and test facts in provider order. Free-form titles can contain codes.
  const status = { green: 'Last test worked', yellow: 'Mixed or uncertain test results', red: 'Last test failed', untested: 'No checkout test on record' };
  offers.forEach((offer, i) => {
    const tested = providerDate(offer.testedAt);
    const terms = [
      offer.percentOff == null ? '' : `${offer.percentOff}% off`,
      offer.minimumSpendCents == null ? '' : `Minimum spend ${offer.minimumSpendCents} cents`,
      offer.endsOn ? `Ends ${offer.endsOn}` : '',
      status[offer.testStatus],
      tested ? `Last tested ${tested}` : 'Test date unavailable',
      stale ? 'This record may be out of date' : '',
    ].filter(Boolean);
    entries.push(record(`${evidence}:offer:${i + 1}`, `Offer ${i + 1} at ${host}. ${terms.join('. ')}.`));
  });
  return entries;
}
/** A graded claim as one line of evidence: the grade, its limits and its reuse date first, then the claim, then the finding. */
function claimText(claim: { state: string; condition: string | null; qualifier: string | null; text: string; plainTruth: string | null; reuseUntil: string }): string {
  const until = providerDate(claim.reuseUntil);
  const limits = [until && `reuse until ${until}`, claim.condition, claim.qualifier].filter(Boolean).join('; ');
  return `${claim.state}${limits ? ` (${limits})` : ''}: ${claim.text}${claim.plainTruth ? ` Finding: ${claim.plainTruth}` : ''}`;
}
const safeId = /^[\w.:-]{1,120}$/;
const truthName = 'Axioms.ai Truth Graph';

const caseId = str('The id case_open returned'), pathId = str('The id of a recorded path');
const tools = [
  { name: 'case_open', description: 'Open a purchase case for one item and one buying context. Returns the case id. Makes no outside call.',
    inputSchema: obj({ item: itemSchema, context: contextSchema }) },
  { name: 'case_record_offer', description: 'Record or replace one way to buy the item (a path) with its cost lines, and the evidence those lines cite. Every cents amount is in integer hundredths of the currency unit, for every currency including JPY: $1,499.00 is 149900 and ¥149,800 is 14980000. An unknown amount is null, never zero.',
    inputSchema: obj({ caseId, path: pathSchema, evidence: evidenceList }) },
  { name: 'case_check_eligibility', description: 'Set the eligibility rule for one path, such as a price-match policy with its excluded dates, and say whether the path is now ranked.',
    inputSchema: obj({ caseId, pathId, eligibility: eligibilitySchema, evidence: evidenceList }) },
  { name: 'case_compare', description: 'Rank the paths the shopper can act on by confirmed cash total, and give the reason each other path is not ranked.',
    inputSchema: obj({ caseId }) },
  { name: 'case_checkout_brief', description: 'For the path the shopper chose: the total to expect, the sources behind it, and for a price match the facts and sources to show at the counter. Places no order.',
    inputSchema: obj({ caseId, pathId }) },
  { name: 'case_check_stores', description: 'Outside call, only on the shopper\'s explicit request: ask SimplyCodes for its store check on the sellers of up to six named paths, one seller at a time. Sends no checkout lookup and returns no codes. Stops at the first rate limit and names the sellers left unchecked. A store check covers the store, not this product.',
    inputSchema: obj({ caseId, pathIds: { type: 'array', items: pathId, minItems: 1, maxItems: 6 } }) },
  { name: 'case_find_policy', description: 'Outside call, only on the shopper\'s explicit request: one web search for one seller\'s own policy page on one topic. Keeps up to three pages from the seller\'s own site as dated evidence that an eligibility rule can cite. It finds pages; it does not decide whether a rule applies.',
    inputSchema: obj({ caseId, pathId, topic: choice('price_match', 'returns', 'warranty') }) },
  { name: 'case_consult', description: 'Outside call, only on the shopper\'s explicit request: ask the Axioms.ai Truth Graph which category trade-offs bear on the decision. Give short product terms (attributes and what is being weighed), never personal details. The first call sends nothing and returns the exact question text; show it to the shopper, then call again with that text as "approved". Laws are category background, not facts about this product, price or stock. If the shelf was not reached by its exact slug, no laws are returned until the shopper confirms or corrects it with "shelf".',
    inputSchema: obj({ caseId, terms: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 60 }, minItems: 1, maxItems: 8 },
      'approved?': { type: 'string', minLength: 1, maxLength: 600, description: 'The exact question text a previous call returned, once the shopper has seen it' },
      'shelf?': str('A category slug the shopper confirmed or corrected, such as "laptops"') }) },
  { name: 'case_ground_shelf', description: 'Outside call, only on the shopper\'s explicit request: load the Axioms.ai Truth Graph pack for the case\'s shelf, with its pack id, date and verification status. Sends only the category slug. Call once before recommending a model. A shelf not reached by its exact slug returns no laws until the shopper confirms or corrects it with "shelf".',
    inputSchema: obj({ caseId, 'shelf?': str('A category slug the shopper confirmed or corrected, such as "laptops"') }) },
  { name: 'case_check_claim', description: 'Outside call, only on the shopper\'s explicit request: ask the Axioms.ai Truth Graph to grade one claim the shopper brings, such as a label, an advert or something a sales rep said. For a product-spec claim put the product\'s https link inside the claim. The first call with "claim" sends nothing and returns the exact text (links lose their query strings); show it to the shopper, then call again with that text as "approved". Grading is not instant: a pending answer gives a checkId to poll with after the stated wait. Pass either "claim" or "checkId".',
    inputSchema: obj({ caseId, 'claim?': { type: 'string', minLength: 1, maxLength: 2000 }, 'approved?': { type: 'string', minLength: 1, maxLength: 2000 },
      'checkId?': { type: 'string', pattern: checkIdPattern.source, description: 'The id a pending answer returned' } }) },
  { name: 'case_check_codes', description: 'Outside call that spends one capped SimplyCodes checkout lookup, only when the shopper asks to check codes for this one seller. Never call it on your own, and never skip or replace it because of a store check. Returns the store\'s offers in SimplyCodes\' order with links to give the shopper unchanged. It returns no codes, and no code reference as a field, but a reveal link can carry SimplyCodes\' reference in its address: pass each link on only as the link. An offer is evidence a code was recently tested at the store, not a saving on this cart.',
    inputSchema: obj({ caseId, pathId }) },
  { name: 'case_report_outcome', description: 'Outside call, only after the shopper says they really tried an offer at checkout: report what happened to SimplyCodes, once, for an offer a code check on this case returned. Never report a guess, and never report because a link was opened.',
    inputSchema: obj({ caseId, offerId: str('An offerId a code check on this case returned'), outcome: choice('worked', 'failed', 'expired', 'not_applicable') }) },
  { name: 'case_find_offers', description: 'Outside call, only on the shopper\'s explicit request: one web search for the case\'s item using selected sellers where supported. Optional checkRetailers reads up to two domestic catalog pages. Sends the item name, its part number and the country; never the postal code. Returns leads, not offers: a listed price can be out of date and leaves out tax, shipping and fees, and nothing here says the item is in stock. It records no path. A lead becomes a choice only after the seller\'s own page or cart confirms the part number, condition and price; recorded before that, its price is estimated and everything it does not show is unknown.',
    inputSchema: obj({ caseId, 'checkRetailers?': { type: 'boolean', description: 'Only with explicit permission, also read fixed seller pages for a supported model. No case details go to retailers.' } }) },
  { name: 'case_save', description: 'Write the case to the local cases directory so the case page at /cases/<caseId> can show it, with its store checks. Makes no outside call. The file holds no code reference and no link query string. Saving again replaces the file. If another session has saved the case since, it is refused with "conflict": ask the shopper which copy to keep before passing replace.',
    inputSchema: obj({ caseId, 'replace?': { type: 'boolean', description: 'Overwrite a newer copy another session saved. Only when the shopper says so' } }) },
  { name: 'case_load', description: 'Reopen a case an earlier session saved, to compare, edit or check it again. Without a caseId, lists the saved cases. Makes no outside call. Returns the recorded paths, evidence and comparison; the postal code is left out, and a note or name that repeats it is withheld. Prices and stock are as recorded: recheck them before the shopper buys. Offers from earlier code checks cannot be reported on; check codes again for that. Changes are kept only after case_save.',
    inputSchema: obj({ 'caseId?': str('The id of a saved case'),
      'asOf?': { ...stockTime, description: 'Move the decision time so that later checks can count. Recheck and record first, then pass the current time in the shopper\'s time zone, still on the purchase date' },
      'discardChanges?': { type: 'boolean', description: 'Replace the copy open in this session with the saved one. Only when the shopper says so' } }) },
];
const inputs = Object.fromEntries(tools.map(tool => [tool.name, tool.inputSchema]));

/** The one outside source this part uses: the SimplyCodes store check, with no checkout lookup. */
export type StoreSource = { checkStore(domain: string): Promise<StoreCheck | null> };
/** The capped checkout lookup for one seller, and the report of a shopper's real attempt. */
export type CheckoutSource = {
  lookupMerchant(domain: string): Promise<MerchantLookup>;
  report(merchant: string, codeRef: string, outcome: Outcome): Promise<void>;
};
// The provider's reference for a served offer stays here; a client holds only the offer id.
type ServedOffer = { caseId: string; domain: string; codeRef: string | null; state: 'ready' | 'sending' | 'recorded' | 'unknown' | 'access'; outcome?: Outcome };

// A partial set of channel names cannot support a scoped negative.
function checkedChannels({ channels }: ProviderLookup): string[] {
  if (channels.length > 10 || channels.some(channel => !channel.trim() || channel.length > 40)) return [];
  return channels;
}
export function createCaseServer(options: {
  newId?: () => string; stores?: StoreSource; now?: () => Date;
  policy?: PolicySource; policyLimit?: number;
  truth?: TruthSource; claimLimit?: number;
  checkout?: CheckoutSource; checkoutLimit?: number;
  offers?: OfferSource; offerSearchLimit?: number; snapshots?: ReadCatalog;
  // The local directory the case page reads case files from.
  casesDir?: string;
} = {}): Server {
  // Each offer search costs a search credit.
  let offerSearchesLeft = options.offerSearchLimit ?? 10;
  let offerSearches = 0;
  // Each checkout lookup counts against the provider's daily cap, so one process sends only a few.
  let checkoutLookupsLeft = options.checkoutLimit ?? 5;
  let checkoutLookups = 0;
  const served = new Map<string, ServedOffer>();
  // New claim checks are bounded per process; previews and polls are not counted.
  let claimChecksLeft = options.claimLimit ?? 10;
  let claimChecks = 0;
  type ClaimRecord = { notBefore: number; final?: object };
  const claims = new Map<string, Map<string, ClaimRecord>>();
  // Each policy search costs a search credit, so one process sends a bounded number.
  let policySearchesLeft = options.policyLimit ?? 10;
  let policySearches = 0;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => `case-${randomUUID()}`);
  const cases = new Map<string, PurchaseCase>();

  const previews = new Map<string, string>();
  function approvedPreview(caseId: string, tool: string, category: string | undefined, text: string, approved?: string): boolean {
    const key = JSON.stringify([caseId, tool]);
    const payload = JSON.stringify([category, text]);
    if (approved === undefined) {
      previews.set(key, payload);
      return false;
    }
    if (approved !== text || previews.get(key) !== payload) {
      throw invalid('Preview this exact request first and obtain approval.');
    }
    previews.delete(key);
    return true;
  }

  function need(args: unknown, tool: string): Record<string, any> {
    const at = mismatch(args, inputs[tool], 'arguments');
    for (const [key, { maxItems }] of Object.entries(inputs[tool].properties ?? {})) {
      const given = (args as Record<string, unknown> | undefined)?.[key];
      if (at && maxItems != null && Array.isArray(given) && given.length > maxItems) throw invalid(`${tool}: ${key} takes at most ${maxItems}`);
    }
    if (at) throw invalid(`${tool}: ${at.replace(/^arguments\.?/, '') || 'arguments'} is missing, not allowed or of the wrong kind`);
    // The notice case_load puts in place of a detail is never a detail itself.
    if (JSON.stringify(args)?.includes(withheld)) throw invalid(`${tool}: a detail case_load withheld cannot be used; ask the shopper for it or leave it out`);
    return args as Record<string, any>;
  }
  function caseOf(id: string): PurchaseCase {
    const found = cases.get(id);
    if (!found) throw new ToolError('not_found', `no case "${id}"`);
    return found;
  }
  /** Store the changed case only if it would load back from a case file: the same gate a file passes. */
  function commit(next: PurchaseCase): void {
    const invalid = validateCase(next);
    if (invalid) {
      throw new ToolError('invalid_case', invalid.at === null ? invalid.problems.join('; ')
        : `the case would no longer be a valid case file at ${invalid.problems[0]}`);
    }
    cases.set(next.id, next);
  }
  /** The case with one more store check, under the path's own domain, so its brief and the saved case find it. */
  function withStore(c: PurchaseCase, domain: string, record: StoreRecord): PurchaseCase {
    return { ...c, platform: { ...c.platform, stores: { ...c.platform?.stores, [domain]: record } } };
  }
  /** Adds sources the shopper or assistant supplied, which may not pass for this server's own. */
  function withSupplied(c: PurchaseCase, added: Evidence[]): PurchaseCase['evidence'] {
    if (added.some(e => serverId.test(e.id) && !Object.hasOwn(c.evidence, e.id))) {
      throw invalid('evidence: ids starting with claim:, law:, gate:, codes:, lead: or policy: are made by this server; use another id');
    }
    return withEvidence(c, added);
  }

  function withEvidence(c: PurchaseCase, added: Evidence[]): PurchaseCase['evidence'] {
    const merged: PurchaseCase['evidence'] = Object.assign(Object.create(null), c.evidence);
    for (const e of added) {
      const url = storedUrl(e.url);
      const text = e.url && url ? e.text.replaceAll(e.url, () => url) : e.text;
      const entry = { ...e, url, text };
      const prior = merged[e.id];
      if (prior) {
        // A repeated shelf lookup can return the same pack later. Keep the original observation.
        const samePack = entry.source === 'truth_graph' && /^(law|gate):/.test(e.id);
        if (prior.source !== entry.source || prior.url !== entry.url || prior.text !== entry.text
          || (!samePack && prior.observedAt !== entry.observedAt)) {
          throw invalid('Evidence has changed. Use a new evidence id.');
        }
      } else {
        merged[e.id] = entry;
      }
    }
    return merged;
  }

  /** The next number whose evidence ids this case does not hold: a loaded case keeps those of earlier sessions.
   * Take it once an answer arrives: while it was pending, the case may have taken in another session's ids. */
  function freeNumber(c: PurchaseCase, last: number, prefix: string): number {
    let n = last + 1;
    const ids = Object.keys(c.evidence);
    while (ids.some(id => id === prefix + n || id.startsWith(`${prefix}${n}.`) || id.startsWith(`${prefix}${n}:`))) n++;
    return n;
  }

  const handlers: Record<string, (args: unknown) => object | Promise<object>> = {
    case_open(args) {
      const { item, context } = need(args, 'case_open');
      const id = newId();
      commit({ id, item, context, paths: [], evidence: {} });
      return { caseId: id };
    },
    case_record_offer(args) {
      const { caseId, path, evidence } = need(args, 'case_record_offer');
      // A domain the evidence links cannot be matched to would silently discard every seller page it cites.
      const domain = domainProblem(path.domain);
      if (domain) throw invalid(`case_record_offer: path.${domain}`);
      const c = caseOf(caseId);
      // There is no smaller unit than one yen, so a JPY amount that is not whole yen was written in the wrong unit.
      const lines: Path['lines'] = path.lines;
      if (lines.some(line => [[line.cents, c.context.currency], [line.observed?.cents, line.observed?.currency]]
        .some(([cents, currency]) => currency === 'JPY' && typeof cents === 'number' && cents % 100 !== 0))) {
        throw invalid('case_record_offer: a JPY amount must be whole yen. Amounts are integer hundredths, so ¥149,800 is 14980000.');
      }
      const next = recordPath({ ...c, evidence: withSupplied(c, evidence) }, path);
      if (privateId(next)) throw invalid('case_record_offer: a path or evidence id repeats the postal code; use another id');
      commit(next);
      // Yen read back as currency show a hundredfold slip that no whole-yen check can catch.
      const readAs = c.context.currency === 'JPY' ? lines.flatMap(line => line.cents === null ? []
        : [`${line.kind} JPY ${(line.cents / 100).toLocaleString('en-US')}`]) : undefined;
      return { caseId, pathId: path.id, relation: listingRelation(next, path), ...(readAs && { readAs }) };
    },
    case_check_eligibility(args) {
      const { caseId, pathId, eligibility, evidence } = need(args, 'case_check_eligibility');
      const c = caseOf(caseId);
      pathOf(c, pathId);
      const next = { ...c, paths: c.paths.map(p => (p.id === pathId ? { ...p, eligibility: eligibility as Eligibility } : p)), evidence: withSupplied(c, evidence) };
      if (privateId(next)) throw invalid('case_check_eligibility: an evidence id repeats the postal code; use another id');
      commit(next);
      const result = compareCase(next);
      const assessed = [...result.ranked, ...result.unranked].find(a => a.path === pathId)!;
      return { caseId, pathId, ranked: assessed.ranked, reason: assessed.reason };
    },
    case_compare(args) {
      const { caseId } = need(args, 'case_compare');
      const c = caseOf(caseId);
      return { ...(c.example && { example: true }), ...compareCase(c) };
    },
    case_checkout_brief(args) {
      const { caseId, pathId } = need(args, 'case_checkout_brief');
      return checkoutBrief(caseOf(caseId), pathId);
    },
  };

  handlers.case_check_stores = async args => {
    const { caseId, pathIds } = need(args, 'case_check_stores');
    const c = caseOf(caseId);
    const paths = (pathIds as string[]).map(id => pathOf(c, id));
    if (!options.stores) throw new ToolError('not_configured', 'this server has no SimplyCodes access; start it with a provider key');
    // Every seller must be a host name before anything is sent: a domain holding a full address, with
    // its query, must never reach the provider. The refusal does not repeat the domain.
    const notHost = paths.find(p => !sellerHost(p.domain) || hasPostalCode(p.domain, c.context.destination.postalCode));
    if (notHost) throw invalid(`case_check_stores: path "${notHost.id}" has a domain that is not a seller's own host name, such as "bestbuy.com"`);
    // Keyed by the seller's normalized host, so one seller spelled two ways is asked once.
    const asked = new Map<string, { status: 'checked' | 'no_record' | 'failed'; store: StoreCheck | null; checkedAt?: string }>();
    let stopped: { reason: 'rate_limited'; retryAfterSeconds: number | null } | null = null;
    const results = [];
    for (const p of paths) {
      const seller = sellerHost(p.domain) as string;
      // One request per seller: a second path at the same seller reuses this action's answer.
      if (!stopped && !asked.has(seller)) {
        try {
          const store = await options.stores.checkStore(seller);
          asked.set(seller, { status: store ? 'checked' : 'no_record', store, checkedAt: now().toISOString() });
        } catch (error) {
          if (error instanceof DealsError && error.code === 'rate_limited') {
            stopped = { reason: 'rate_limited', retryAfterSeconds: error.retryAfterSeconds ?? null };
          } else {
            asked.set(seller, { status: 'failed', store: null });
          }
        }
      }
      const answer = asked.get(seller);
      // Each path keeps the answer under its own domain. The case is read again: it may have changed during the call.
      if (answer?.checkedAt) commit(withStore(caseOf(caseId), p.domain, { check: answer.store, checkedAt: answer.checkedAt }));
      results.push({ pathId: p.id, domain: p.domain, ...(answer ? { status: answer.status, store: answer.store } : { status: 'not_checked' as const, store: null }) });
    }
    return {
      caseId, source: 'SimplyCodes', results, stopped,
      scope: storeScope,
    };
  };

  handlers.case_find_policy = async args => {
    const { caseId, pathId, topic } = need(args, 'case_find_policy');
    const c = caseOf(caseId);
    const p = pathOf(c, pathId);
    if (!options.policy) throw new ToolError('not_configured', 'this server has no policy search; start it with a search key');
    // Refuse a seller that is not a host name before anything is counted or sent. The refusal does not
    // repeat the domain: it can hold a full address with a private query.
    const host = sellerHost(p.domain);
    if (!host || hasPostalCode(host, c.context.destination.postalCode)) throw invalid(`case_find_policy: path "${pathId}" has a domain that is not a seller's own host name, such as "bestbuy.com"`);
    if (policySearchesLeft <= 0) throw new ToolError('allowance_used', 'this server has used its policy searches; restart it to search again');
    // A search that fails after it was sent still counts: the provider may have charged for it.
    policySearchesLeft--;
    let found;
    try {
      found = await options.policy.find(host, topic);
    } catch (error) {
      const code = error instanceof PolicyError ? error.code : 'unavailable';
      throw new ToolError(code, `the policy search for ${host} did not complete${error instanceof PolicyError && error.retryAfterSeconds ? `; retry after ${error.retryAfterSeconds} seconds` : ''}`);
    }
    const observedAt = now().toISOString();
    const search = policySearches = freeNumber(caseOf(caseId), policySearches, `policy:${host}:${topic}:`);
    // Ids carry the search number, so a later search never rewrites evidence a rule already cites.
    const pages = found.map((page, index) => ({
      evidence: `policy:${host}:${topic}:${search}.${index + 1}`,
      url: storedUrl(page.url) as string, title: page.title.slice(0, 200), text: page.text.slice(0, 500), observedAt,
    }));
    if (pages.length) {
      const current = caseOf(caseId);
      commit({ ...current, evidence: withEvidence(current, pages.map(page => (
        { id: page.evidence, source: 'policy' as const, url: page.url, observedAt, text: page.text }))) });
    }
    return {
      caseId, pathId, domain: host, topic, status: pages.length ? 'found' : 'none_found', pages,
      note: 'These are the seller\'s own pages as found by search. Read the page for the rule that applies on the purchase date before relying on it.',
    };
  };

  handlers.case_check_codes = async args => {
    const { caseId, pathId } = need(args, 'case_check_codes');
    const c = caseOf(caseId);
    const p = pathOf(c, pathId);
    if (!options.checkout) throw new ToolError('not_configured', 'this server has no SimplyCodes access; start it with a provider key');
    const host = sellerHost(p.domain);
    if (!host || hasPostalCode(host, c.context.destination.postalCode)) throw invalid(`case_check_codes: path "${pathId}" has a domain that is not a seller's own host name, such as "bestbuy.com"`);
    if (checkoutLookupsLeft <= 0) throw new ToolError('allowance_used', 'this server has used its code checks; restart it to check again');
    // A lookup that fails after it was sent still counts: the provider may have counted it.
    checkoutLookupsLeft--;
    let answer: MerchantLookup;
    try {
      answer = await options.checkout.lookupMerchant(host);
    } catch (error) {
      const code = error instanceof DealsError && error.code !== 'pilot_budget_exhausted' ? error.code : 'unavailable';
      throw new ToolError(code, `the code check for ${host} did not complete${error instanceof DealsError && error.retryAfterSeconds ? `; retry after ${error.retryAfterSeconds} seconds` : ''}`);
    }
    // Links are served only for the seller's own site, with or without "www.", and SimplyCodes, exactly as the provider gave them.
    const apex = host.startsWith('www.') ? host.slice(4) : host;
    const shown = permitLinks(answer, [host, apex, `www.${apex}`]);
    const channels = checkedChannels(shown);
    const checkedAt = now().toISOString();
    const lookup = checkoutLookups = freeNumber(caseOf(caseId), checkoutLookups, `codes:${host}:`);
    const evidence = `codes:${host}:${lookup}`;
    const offers = shown.offers.map((offer, index) => {
      const offerId = `offer:${lookup}.${index + 1}`;
      served.set(offerId, { caseId, domain: host, codeRef: offer.codeRef, state: 'ready' });
      return { offerId, title: offer.title.slice(0, 200), testStatus: offer.testStatus, testedAt: offer.testedAt, link: offer.destination, linkKind: offer.linkKind ?? null,
        percentOff: offer.percentOff, minimumSpendCents: offer.minimumSpendCents, endsOn: offer.endsOn, canReport: offer.codeRef != null };
    });
    const deals = shown.deals.map(({ destination, title, ...terms }) => ({ title: title.slice(0, 200), ...terms, link: destination }));
    // The case keeps the dated result, never a link or a code reference. It is read again: it may have changed during the call.
    const current = caseOf(caseId);
    const codeCheck: CodeCheckRecord = { state: shown.state, offers: offers.length, channels, checkedAt, evidence, freshness: shown.freshness, evidenceAt: shown.evidenceAt,
      ...(shown.caveats.includes('regional_storefront') && { regional: true }) };
    const summary = codeSummary(codeCheck);
    const recorded: PurchaseCase = {
      ...current, evidence: withEvidence(current, checkoutEvidence(host, codeCheck, shown.offers, summary)),
      platform: { ...current.platform, lookups: { ...current.platform?.lookups, [host]: codeCheck } },
    };
    commit(shown.store ? withStore(recorded, p.domain, { check: shown.store, checkedAt }) : recorded);
    const hasLinks = Boolean(shown.checkoutLink) || offers.some(offer => offer.link) || deals.some(deal => deal.link);
    return {
      caseId, pathId, domain: host, source: 'SimplyCodes', state: shown.state, evidence, checkedAt, evidenceAt: shown.evidenceAt, freshness: shown.freshness, channels,
      summary, offers, deals, checkoutLink: shown.checkoutLink, store: shown.store ?? null,
      scope: storeScope,
      note: 'An offer is evidence that a code was recently tested at this store, not a saving on this cart. State a saving only from the cart total before and after a code is applied.'
        + (hasLinks ? ' Give the shopper each link exactly as returned. SimplyCodes may earn a commission.' : '')
        + (shown.caveats.includes('codes_withheld') ? ' Codes are not shown here. The shopper can look up the store on SimplyCodes.' : ''),
    };
  };

  handlers.case_report_outcome = async args => {
    const { caseId, offerId, outcome } = need(args, 'case_report_outcome');
    caseOf(caseId);
    if (!options.checkout) throw new ToolError('not_configured', 'this server has no SimplyCodes access; start it with a provider key');
    const entry = served.get(offerId);
    if (!entry || entry.caseId !== caseId) throw new ToolError('not_found', 'no code check on this case returned that offer');
    if (!entry.codeRef) throw new ToolError('not_available', 'This offer has no reference to report against, so no outcome can be sent for it');
    if (entry.state === 'sending' || (entry.outcome && entry.outcome !== outcome)) throw new ToolError('conflict', 'a different outcome was already reported for this offer');
    if (entry.state === 'ready') {
      // One attempt only: a report that may have arrived is never sent again.
      entry.state = 'sending';
      entry.outcome = outcome;
      try {
        await options.checkout.report(entry.domain, entry.codeRef, outcome as Outcome);
        entry.state = 'recorded';
      } catch (error) {
        entry.state = error instanceof DealsError && error.code === 'access' ? 'access' : 'unknown';
      }
    }
    return {
      caseId, offerId, outcome, status: entry.state,
      ...(entry.state === 'unknown' ? { note: 'The report may or may not have arrived. It is not sent again.' }
        : entry.state === 'access' ? { note: 'SimplyCodes refused the report for this key. It is not sent again.' } : {}),
    };
  };

  const caseFiles = options.casesDir ? caseStore(options.casesDir) : undefined;
  handlers.case_save = async args => {
    const { caseId, replace } = need(args, 'case_save');
    const c = caseOf(caseId);
    if (!caseFiles) throw new ToolError('not_configured', 'this server has no cases directory; start it with CASES_DIR');
    // The case id is the file name, so it must be one plain name the case page can address.
    if (!isCaseId(caseId)) throw invalid('case_save: the case id is not a plain file name');
    // Store and code checks are on the case already, and every kept case passed the file gate.
    // Code references stay in this server and are never written.
    try {
      // The case as it stands now; the store writes it after any earlier save of it finishes.
      await caseFiles.write(caseId, c, replace === true);
    } catch (error) {
      if (error instanceof SavedCopyUnreadable) throw new ToolError('conflict', `${caseId}.json cannot be read as a case, so this save would replace something unknown. Ask the shopper before calling case_save with replace`);
      if (error instanceof SavedCopyChanged) {
        throw new ToolError('conflict', 'another session has saved this case since this one read it. Ask the shopper which copy to keep: case_load with discardChanges takes the saved one, and case_save with replace overwrites it');
      }
      throw new ToolError('unavailable', 'the case file could not be written to the cases directory');
    }
    return { caseId, file: `${caseId}.json`, page: `/cases/${caseId}` };
  };

  handlers.case_load = async args => {
    const { caseId, asOf, discardChanges } = need(args, 'case_load');
    if (!caseFiles) throw new ToolError('not_configured', 'this server has no cases directory; start it with CASES_DIR');
    if (caseId === undefined) {
      let files;
      try { files = await caseFiles.list(); } catch { throw new ToolError('unavailable', 'the cases directory could not be read'); }
      return { cases: files.map(file => ('error' in file ? { caseId: file.id, error: file.error }
        : { caseId: file.id, item: sharedCase(file.case).item.name, purchaseOn: file.case.context.purchaseOn, paths: file.case.paths.length,
          ...(file.case.example && { example: true }) })) };
    }
    const file = await caseFiles.read(caseId);
    // Looked up after the read: a case open in this session, with changes not saved yet, is replaced only on request.
    const alreadyOpen = cases.has(caseId) && !discardChanges;
    if (!alreadyOpen) {
      if (!file) throw new ToolError('not_found', 'no saved case with that id; call case_load without a caseId to list them');
      if ('error' in file) throw new ToolError('invalid_case', `the saved case cannot be read: ${file.error}`);
      if (privateId(file.case)) throw new ToolError('not_available', 'an offer or source id in this file repeats the postal code, so the case cannot be shared here. The case page still shows it');
    }
    const source = alreadyOpen || !file || 'error' in file ? caseOf(caseId)
      // The file name is the case's address, as on the case pages.
      : { ...file.case, id: file.id };
    commit(asOf === undefined ? source : { ...source, context: { ...source.context, asOf } });
    if (!alreadyOpen && file) caseFiles.take(file);
    const c = caseOf(caseId), comparison = compareCase(c);
    const { item, context, paths, evidence, platform } = sharedCase(c);
    const notes = [
      alreadyOpen && file && 'error' in file && 'The saved file cannot be read as a case. This is the copy open here.',
      alreadyOpen && file && !('error' in file) && caseFiles.changed(file) && 'The saved copy has changed in another session, and this is the copy open here. Ask the shopper which to keep: discardChanges takes the saved one.',
      purchaseDateOver(c.context, now().getTime())
        ? 'The purchase date has passed, and the comparison is for that date. Open a new case for a later purchase.'
        : now().getTime() > Date.parse(comparison.asOf) && 'It is now later than this case\'s decision time, so a price or stock check made now cannot count yet. If it is still the purchase date for the shopper, recheck and record the offers, then call case_load with asOf set to the current time in their time zone. Otherwise open a new case.',
      'Prices and stock are as recorded. Recheck them with the seller before buying.',
    ];
    return {
      caseId, alreadyOpen, ...(c.example && { example: true }), item, context, postalCodeWithheld: c.context.destination.postalCode !== undefined,
      paths, evidence: Object.values(evidence), ...(platform && { platform }), comparison, note: notes.filter(Boolean).join(' '),
    };
  };

  handlers.case_find_offers = async args => {
    const { caseId, checkRetailers } = need(args, 'case_find_offers');
    const c = caseOf(caseId);
    if (!options.offers) throw new ToolError('not_configured', 'this server has no shopping search; start it with a search key');
    // The search text is the item's own name and identifier, nothing else from the case.
    const name = c.item.name.trim().replace(/\s+/g, ' ');
    const partNumber = (c.item.mpn ?? c.item.gtin)?.trim();
    const detail = personalDetail(name, c.context.destination.postalCode);
    if (detail) throw invalid(`case_find_offers: the item name looks like it carries ${detail}; name the product only`);
    if (partNumber !== undefined && !/^[\w.\/-]{1,40}$/.test(partNumber)) throw invalid('case_find_offers: the item\'s part number or GTIN is not a plain identifier');
    const text = `${name}${partNumber && !name.toLowerCase().includes(partNumber.toLowerCase()) ? ` ${partNumber}` : ''}`;
    // Check the final query separately because a valid GTIN can be a long number.
    if (hasPostalCode(text, c.context.destination.postalCode)) throw invalid('case_find_offers: remove the postal code from the product name or identifier');
    if (text.length > 200) throw invalid('case_find_offers: the item name is longer than a search can take; shorten it to the product name');
    if (offerSearchesLeft <= 0) throw new ToolError('allowance_used', 'this server has used its offer searches; restart it to search again');
    // A search that fails after it was sent still counts.
    offerSearchesLeft--;
    let found;
    try {
      found = await options.offers.find({ text, ...(partNumber ? { partNumber } : {}), country: c.context.destination.country, currency: c.context.currency });
    } catch (error) {
      const code = error instanceof OfferError ? error.code : 'unavailable';
      throw new ToolError(code, `the offer search did not complete${error instanceof OfferError && error.retryAfterSeconds ? `; retry after ${error.retryAfterSeconds} seconds` : ''}`);
    }
    const observedAt = now().toISOString();
    const search = offerSearches = freeNumber(caseOf(caseId), offerSearches, 'lead:');
    const leads = found.map((lead, index) => ({ evidence: `lead:${search}.${index + 1}`, ...lead, seller: lead.seller.slice(0, 85), title: lead.title.slice(0, 180) }));
    if (leads.length) {
      const amount = (cents: number) => `${c.context.currency} ${(cents / 100).toFixed(2)}`;
      const current = caseOf(caseId);
      // The stored link keeps its origin and path only; the shopper gets the link as the search gave it.
      commit({ ...current, evidence: withEvidence(current, leads.map(lead => ({
        id: lead.evidence, source: 'search' as const, url: lead.url, observedAt,
        text: clipped(`Search listing at ${lead.seller}: ${lead.saleWarning ? '[' + lead.saleWarning + '] ' : ''}${lead.title}${lead.priceCents == null ? '' : `, listed at ${amount(lead.priceCents)}`}`),
      }))) });
    }
    const catalog = checkRetailers ? await catalogObservations(c, options.snapshots) : undefined;
    return {
      ...catalog,
      caseId, status: leads.length ? 'found' : 'none_found', source: 'web search', observedAt, query: text, currency: c.context.currency, leads,
      note: 'These are leads from one web search, not confirmed offers. A listed price can be out of date and leaves out tax, shipping and fees, and a listing says nothing about stock. A lead becomes a choice only after the seller\'s own page or cart confirms the part number, condition and price. If you record one before that, record its price as estimated and everything it does not show as unknown. A lead without a seller domain needs the seller\'s own site found first.',
    };
  };

  function truthSource(): TruthSource {
    if (!options.truth) throw new ToolError('not_configured', 'this server has no Truth Graph access; start it with a provider key');
    return options.truth;
  }
  async function asked<T>(what: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const code = error instanceof TruthError ? error.code : 'unavailable';
      throw new ToolError(code, `${what} did not complete${error instanceof TruthError && error.resetsAt ? `; the allowance resets at ${error.resetsAt}` : ''}`);
    }
  }
  /** The slug to send: the shopper's confirmed shelf when given, else the case's own. Free text is never sent. */
  function shelfToSend(c: PurchaseCase, tool: string, confirmed?: string): string {
    const slug = (confirmed ?? c.item.shelf.slug).trim();
    if (slug.length > 80 || !shelfSlug.test(slug) || hasPostalCode(slug, c.context.destination.postalCode)) {
      throw invalid(`${tool}: the shelf must be a category slug such as "laptops"; pass the shelf the shopper confirmed as "shelf"`);
    }
    return slug;
  }
  /** Laws inform the case only from a shelf reached by its exact slug; anything else waits for the shopper. */
  function shelfResult(id: string, slug: string, answer: ShelfAnswer): object {
    const c = caseOf(id);
    const settle = (status: 'matched' | 'unresolved', evidence = c.evidence) => {
      commit({ ...c, item: { ...c.item, shelf: { slug, status } }, evidence });
      return { slug, status };
    };
    if (answer.status === 'refused') return { caseId: id, status: 'refused', shelf: c.item.shelf, reason: answer.reason };
    if (answer.status === 'not_covered') {
      return { caseId: id, status: 'not_covered', shelf: settle('unresolved'), reason: answer.reason, nearestShelves: answer.nearestShelves,
        note: 'No category guidance is available for this shelf. A nearby shelf applies only if the shopper confirms it; pass it as "shelf".' };
    }
    if (answer.resolvedBy !== 'slug' || answer.category !== slug) {
      return { caseId: id, status: 'confirm_shelf', shelf: settle('unresolved'), resolvedShelf: answer.category, resolvedBy: answer.resolvedBy,
        note: `The provider read "${slug}" as the shelf "${answer.category}". Show the shopper that shelf by name; no guidance is given until they confirm it or correct it, passed as "shelf".` };
    }
    if (!safeId.test(answer.packId) || [...answer.laws, ...answer.gates].some(entry => !safeId.test(entry.id))) throw new ToolError('unavailable', 'the guidance answer could not be used');
    const observedAt = now().toISOString();
    const cite = <T extends { id: string }>(kind: string, entry: T) => ({ evidence: `${kind}:${answer.packId}:${entry.id}`, ...entry });
    const laws = answer.laws.map(law => cite('law', law)), gates = answer.gates.map(gate => cite('gate', gate));
    // The pack's verification travels with each saved law, so a reopened case still says an unverified pack is one.
    const qualifier = answer.verification === 'baseline_unverified' ? 'Unverified category guidance: '
      : answer.verification == null ? 'Category guidance, verification not stated: ' : '';
    const shelf = settle('matched', withEvidence(c, [...laws, ...gates].map(entry => (
      { id: entry.evidence, source: 'truth_graph' as const, url: null, observedAt, text: clipped(`${qualifier}${entry.text}`) }))));
    return {
      caseId: id, status: 'ok', shelf, source: truthName,
      pack: { id: answer.packId, corpusEpoch: answer.corpusEpoch, verification: answer.verification },
      laws, gates, unaddressedTerms: answer.unaddressedTerms, liveKinds: answer.liveKinds,
      note: 'Laws are category background for weighing trade-offs. They are not facts about this product, its price or its stock.'
        + (answer.verification === 'baseline_unverified' ? ' This shelf has not been through the provider\'s verification, so treat its laws as unverified.'
          : answer.verification == null ? ' The provider did not say whether this shelf is verified.' : ''),
    };
  }

  handlers.case_ground_shelf = async args => {
    const { caseId, shelf } = need(args, 'case_ground_shelf');
    const c = caseOf(caseId);
    const truth = truthSource();
    const slug = shelfToSend(c, 'case_ground_shelf', shelf);
    return shelfResult(caseId, slug, await asked('the shelf lookup', () => truth.ground(slug)));
  };

  handlers.case_consult = async args => {
    const { caseId, terms, approved, shelf } = need(args, 'case_consult');
    const c = caseOf(caseId);
    const truth = truthSource();
    const slug = shelfToSend(c, 'case_consult', shelf);
    // The question is built from the item and short product terms, never from free prose.
    const tidy = (value: string) => value.trim().replace(/\s+/g, ' ');
    const { condition, configuration } = c.item.variant;
    // A configuration the item name already states is not repeated.
    const stated = configuration && !tidy(c.item.name).toLowerCase().includes(tidy(configuration).toLowerCase()) ? tidy(configuration) : null;
    const attributes = [condition === 'unspecified' ? null : condition.replace('_', '-'), stated].filter(Boolean);
    const question = `${tidy(c.item.name)}${attributes.length ? ` (${attributes.join(', ')})` : ''}. Weighing: ${(terms as string[]).map(tidy).filter(Boolean).join(', ')}.`;
    const detail = personalDetail(question, c.context.destination.postalCode);
    if (detail) throw invalid(`case_consult: the item name or a term looks like it carries ${detail}; use product terms only`);
    if (question.length > 500) throw invalid('case_consult: the question is longer than 500 characters; use fewer or shorter terms');
    if (!approvedPreview(caseId, 'consult', slug, question, approved)) {
      return { caseId, status: 'preview', shelf: slug, question,
        note: 'Nothing was sent. Show the shopper this exact text, then call again with it as "approved". The provider may keep the text for up to 30 days.' };
    }
    return shelfResult(caseId, slug, await asked('the consult', () => truth.consult(slug, question)));
  };

  function claimResult(id: string, record: ClaimRecord, polled: string | null, answer: ClaimAnswer): object {
    const kept = claims.get(id) ?? new Map<string, ClaimRecord>();
    claims.set(id, kept);
    if (answer.status === 'pending') {
      kept.set(answer.checkId, { ...record, notBefore: now().getTime() + answer.retryAfterMs });
      return { caseId: id, status: 'pending', checkId: answer.checkId, retryAfterMs: answer.retryAfterMs, note: 'Not graded yet. Call again with this checkId after the wait.' };
    }
    const checkId = polled ?? (answer.status === 'graded' ? answer.checkId : null);
    let result: object;
    if (answer.status !== 'graded') {
      result = { caseId: id, status: answer.status, checkId, reason: claimReason(answer.reason), note: 'The claim was not graded. This says nothing for or against it.' };
    } else {
      const observedAt = now().toISOString();
      const number = claimChecks = freeNumber(caseOf(id), claimChecks, 'claim:');
      const graded = answer.claims.map((claim, position) => ({ evidence: `claim:${number}.${position + 1}`, ...claim, reason: claimReason(claim.reason) }));
      const c = caseOf(id);
      commit({ ...c, evidence: withEvidence(c, graded.flatMap(claim => {
        // When the grade applies, how long it can be reused and what the provider found travel with it, so a saved case keeps them.
        const kept = (id: string, text: string) => ({ id, source: 'truth_graph' as const, url: null, observedAt, text: clipped(text) });
        return [kept(claim.evidence, claimText(claim)),
          ...(claim.whatWouldChange?.trim() ? [kept(`${claim.evidence}:change`, `What would change this grade: ${claim.whatWouldChange.trim()}`)] : [])];
      })) });
      result = { caseId: id, status: 'graded', checkId, source: truthName, claims: graded,
        note: 'Only "verified" and "failed_check" are findings. Every other state means the claim was not settled, and says nothing for or against it.' };
    }
    if (checkId) kept.set(checkId, { ...record, final: result });
    return result;
  }

  handlers.case_check_claim = async args => {
    const { caseId, claim, approved, checkId } = need(args, 'case_check_claim');
    const c = caseOf(caseId);
    const truth = truthSource();
    if ((claim === undefined) === (checkId === undefined)) throw invalid('case_check_claim: pass either "claim" to start a check or "checkId" to poll one');
    if (checkId !== undefined) {
      const record = claims.get(caseId)?.get(checkId);
      if (!record) throw new ToolError('not_found', 'this case started no check with that id');
      if (record.final) return record.final;
      const wait = record.notBefore - now().getTime();
      if (wait > 0) return { caseId, status: 'pending', checkId, retryAfterMs: wait, note: 'Not graded yet. Call again with this checkId after the wait.' };
      return claimResult(caseId, record, checkId, await asked('the claim check', () => truth.check({ checkId })));
    }
    // A product link stays in the claim so the provider can fetch the record, without its query string.
    const { postalCode } = c.context.destination;
    const { text, insecure } = publicClaimText(claim as string, postalCode);
    if (insecure) throw invalid('case_check_claim: a link in the claim must be a plain https link');
    // A postal code may span the end of a product URL and the adjacent claim text.
    const detail = hasPostalCode(text, postalCode) ? 'the postal code' : personalDetail(text.replace(/https:\/\/\S+/gi, ' '), undefined);
    if (detail) throw invalid(`case_check_claim: the claim looks like it carries ${detail}; state the product claim only`);
    const slug = c.item.shelf.slug;
    const category = c.item.shelf.status === 'matched' && slug.length <= 80 && shelfSlug.test(slug) ? slug : undefined;
    if (category && hasPostalCode(category, c.context.destination.postalCode)) throw invalid('Use a public category slug.');
    if (!approvedPreview(caseId, 'claim', category, text, approved)) {
      return { caseId, status: 'preview', claim: text,
        note: 'Nothing was sent. Show the shopper this exact text, then call again with it as "approved". The provider may keep the text for up to 30 days.' };
    }
    if (claimChecksLeft <= 0) throw new ToolError('allowance_used', 'this server has used its claim checks; restart it to check again');
    // A check that fails after it was sent still counts.
    claimChecksLeft--;
    const record = { notBefore: 0 };
    return claimResult(caseId, record, null, await asked('the claim check', () => truth.check({ claim: text, ...(category ? { category } : {}) })));
  };

  const server = new Server(purchaseCaseInfo, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const failed = (error: string, message: string) =>
      ({ content: [{ type: 'text' as const, text: `${error}: ${message}` }], structuredContent: { error, message }, isError: true });
    const handler = Object.hasOwn(handlers, request.params.name) ? handlers[request.params.name] : undefined;
    if (!handler) return failed('unknown_tool', `no tool "${request.params.name}"`);
    try {
      const data = await handler(request.params.arguments ?? {});
      return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
    } catch (error) {
      if (error instanceof ToolError || error instanceof BriefError) return failed(error.code, error.message);
      return failed('internal_error', 'the case could not be processed');
    }
  });
  return server;
}
