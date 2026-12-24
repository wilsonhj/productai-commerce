import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DealsError } from '../contract.ts';
import type { DatedCheck } from '../deals/live.ts';
import { createReadOnlyDeals } from '../deals/live.ts';
import { permitLinks } from '../deals/result.ts';
import type { MerchantLookup } from '../deals/result.ts';
import { codeSummary, storeScope } from '../engine/brief.ts';
import { checkIdPattern, claimReason, createLiveTruth, TruthError } from '../engine/truth.ts';
import type { ClaimAnswer, ShelfAnswer } from '../engine/truth.ts';
import { display, displayable } from './display.ts';
import { atomicClaim, parseInput, PluginError, publicSource } from './contract.ts';
import type { PreviewInput } from './contract.ts';
import type { Actor, AuthorizedIO, Claims, Clock, Evidence, HostPolicy, OperationSpec, PendingClaim, Plan, SourceResult } from './ports.ts';

const truthUrl = 'https://mcp.axioms.ai/mcp';
const dealsUrl = truthUrl + '/deals';
const commission = 'SimplyCodes may earn a commission.';
const claimLimit = 'A product claim cannot establish price, stock or eligibility.';
type Result = Omit<SourceResult, 'key' | 'observedAt'>;

function operations(policy: HostPolicy, actor: Actor, input: PreviewInput): OperationSpec[] {
  const { sources: { truth, merchant } } = parseInput('preview', input);
  const specs: OperationSpec[] = [];
  if (truth) {
    const fields = truth.kind === 'follow_up' ? { ref: truth.ref }
      : truth.kind === 'guidance' ? { category: truth.category }
      : { claim: atomicClaim(input), ...(truth.category && { category: truth.category }) };
    specs.push({ key: truth.kind, action: truth.kind, provider: 'axioms', method: 'POST', url: truthUrl,
      fields, cap: 1, available: true, reason: null, remaining: null });
  }
  if (merchant) {
    const available = actor.host !== 'gemini' && policy.promotions.includes(actor.host)
      && policy.merchants.includes(merchant.domain);
    const spec = { provider: 'simplycodes', method: 'POST', url: dealsUrl, available,
      cap: available ? 1 : 0, remaining: null,
      reason: available ? null : 'Store checks are not enabled for this host and merchant.' } as const;
    specs.push({ ...spec, key: 'merchant', action: 'merchant', fields: { merchant: merchant.domain, limit: 3 } });
    if (merchant.verify) specs.push({ ...spec, key: 'verification', action: 'verification', fields: { merchant: merchant.domain } });
  }
  return specs;
}

function empty(status: Result['status'], message: string): Result {
  return { status, evidence: [], limitations: [message] };
}

function base(kind: 'store' | 'claim' | 'guidance', observedAt: string, limitations: string[], nextCheck: string): Evidence {
  return { kind, source: kind === 'store' ? 'SimplyCodes' : 'Axioms Truth Graph', observedAt, destination: null,
    match: 'unresolved', stock: 'unknown', condition: 'unspecified', priceCents: null, currency: null,
    basis: 'unknown', limitations, nextCheck };
}

function guidance(answer: ShelfAnswer, category: string, observedAt: string): Result {
  if (answer.status === 'refused') return empty('refused', 'Axioms refused category guidance.');
  if (answer.status !== 'ok' || answer.resolvedBy !== 'slug' || answer.category !== category) {
    return empty('unsupported', 'Axioms did not cover this exact category.');
  }
  const limitations = ['Category guidance cannot confirm product specifications, price or stock.',
    display(`Axioms category ${category}, pack ${answer.packId}, corpus epoch ${answer.corpusEpoch}.`)];
  if (answer.verification !== 'forged_verified') limitations.push('This guidance is unverified.');
  // Each entry stands alone, so omit an unsafe one and say so. Never edit its text.
  const entries = [...answer.laws, ...answer.gates];
  const safe = entries.filter(entry => displayable(entry.text));
  if (entries.length && !safe.length) throw new PluginError('invalid_output');
  if (safe.length < entries.length) limitations.push('Some guidance was withheld because its text was unsafe to show.');
  const evidence = safe.map(entry => ({
    ...base('guidance', observedAt, limitations, 'Verify the exact model with the manufacturer.'),
    tier: entry.tier, verification: answer.verification, title: entry.text,
  }));
  return evidence.length ? { status: 'ok', evidence, limitations } : empty('no_match', 'No category guidance returned.');
}

function claim(answer: ClaimAnswer, observedAt: string, expected: string, pending?: PendingClaim): Result {
  if ((answer.status === 'pending' || answer.status === 'graded') && pending && answer.checkId !== pending.checkId) {
    return empty('invalid_response', 'Axioms did not confirm the requested follow-up.');
  }
  if (answer.status === 'pending') {
    const optionId = randomUUID();
    const limitations = [claimLimit, 'Axioms has not graded this claim yet.'];
    return { status: 'pending', limitations,
      pending: { optionId, checkId: answer.checkId, readyAt: Date.parse(observedAt) + answer.retryAfterMs },
      evidence: [{ ...base('claim', observedAt, limitations, 'Wait, then approve a fresh follow-up preview.'),
        optionId, retryAfterMs: answer.retryAfterMs }] };
  }
  if (answer.status === 'not_covered') return empty('unsupported', 'Axioms does not cover this claim.');
  if (answer.status === 'budget_deferred') return empty('limit_reached', 'Axioms deferred this check due to its budget.');
  if (answer.status === 'refused') return empty('refused', 'Axioms refused this check.');
  if (answer.status !== 'graded') return empty('unavailable', 'The Axioms check failed.');
  if (answer.claims.length !== 1) return empty('invalid_response', 'Expected one atomic claim grade.');
  const { index, ...found } = answer.claims[0];
  const grade = { ...found, reason: claimReason(found.reason) };
  if (grade.text.trim() !== expected) return empty('invalid_response', 'The graded statement did not match this claim.');
  for (const field of Object.values(grade)) if (field) display(field);
  const limitations = [claimLimit];
  if (grade.state !== 'verified' && grade.state !== 'failed_check') limitations.push('This claim is unresolved.');
  if (Date.parse(grade.reuseUntil) <= Date.parse(observedAt)) limitations.push('The grade has expired.');
  return { status: grade.state === 'not_covered' ? 'unsupported' : 'ok', limitations,
    evidence: [{ ...base('claim', observedAt, limitations, 'Confirm the specification for your exact model.'),
      grade, expiresAt: grade.reuseUntil }] };
}

async function readTruth(fields: OperationSpec['fields'], { followUp: pending, expectedClaim }: Plan,
  io: AuthorizedIO, now: Clock): Promise<Result> {
  const client = createLiveTruth(io.credential('axioms'), { fetch: io.fetch });
  try {
    if (fields.ref) {
      if (typeof expectedClaim !== 'string' || !expectedClaim.trim()
        || !pending || fields.ref.optionId !== pending.optionId || !checkIdPattern.test(pending.checkId)
        || !Number.isSafeInteger(pending.readyAt) || pending.readyAt > now()) {
        return empty('refused', 'No matching pending claim is ready for this follow-up.');
      }
      return claim(await client.check({ checkId: pending.checkId }), new Date(now()).toISOString(), expectedClaim, pending);
    }
    if (fields.claim) {
      const answer = await client.check({ claim: fields.claim, category: fields.category });
      return claim(answer, new Date(now()).toISOString(), fields.claim);
    }
    if (!fields.category) return empty('refused', 'No category was approved.');
    return guidance(await client.ground(fields.category), fields.category, new Date(now()).toISOString());
  } finally {
    await client.close();
  }
}

function store(merchant: string, observedAt: string, limitations: string[], details: Partial<NonNullable<Evidence['store']>>): Evidence {
  const notes = [...limitations];
  // Preserve a provider day as a day. Never invent a test time just to fill a timestamp.
  function timestamp(value: string | null | undefined, event: string): string | null {
    if (!value || value.length !== 10) return value ?? null;
    notes.push(`${event} on ${value}. Time unavailable.`);
    return null;
  }
  const testedAt = timestamp(details.testedAt, 'SimplyCodes tested this store');
  const evidenceAt = timestamp(details.evidenceAt, 'SimplyCodes recorded this evidence');
  return { ...base('store', observedAt, notes, 'Confirm eligibility and terms with the merchant.'),
    merchant, store: { merchant, attribution: 'SimplyCodes', scope: storeScope, commission, ...details, testedAt, evidenceAt } };
}

// permitLinks has checked the host. Match the raw path and query too, before
// URL normalization can hide a dot segment. Keep accepted attribution bytes intact.
function revealLink(link: string | null, references: string[]): string | null {
  if (!link || link.length > 2048) return null;
  const match = /^https:\/\/[a-z0-9.-]+\/reveal(?:\?(.+))?$/.exec(link);
  if (!match) return null;
  const query = match[1];
  if (!query) return link;
  const offer = /^offer=[a-zA-Z0-9_-]{1,128}$/;
  const attributed = /^(?:a=[0-9]{1,8}&){1,2}ref=[a-zA-Z0-9_-]{1,64}(?:%2[Ff][a-zA-Z0-9_-]{1,64})?$/;
  if (!offer.test(query) && !attributed.test(query)) return null;
  const decoded = decodeURIComponent(query);
  if (/chk_[0-9a-f]{32}/i.test(decoded)) return null;
  return references.some(ref => query.includes(ref) || decoded.includes(ref)) ? null : link;
}

function offers(answer: MerchantLookup, observedAt: string): Result {
  const { merchant, providerExpiry } = answer;
  const shown = permitLinks(answer, [merchant, 'www.' + merchant]);
  const channels = shown.channels.length <= 10 && shown.channels.every(c => /^[\w -]{1,40}$/.test(c))
    ? shown.channels.map(display) : [];
  const stale = shown.freshness === 'stale' || shown.caveats.includes('stale_upstream')
    || (providerExpiry !== undefined && providerExpiry <= Date.parse(observedAt));
  const summary = codeSummary({ state: shown.state, channels, freshness: stale ? 'stale' : shown.freshness,
    offers: shown.offers.length, ...(shown.caveats.includes('regional_storefront') && { regional: true }) });
  const limitations = [storeScope, commission, summary];
  if (shown.state === 'unresolved' || shown.state === 'withheld') {
    return { status: shown.state === 'unresolved' ? 'no_match' : 'refused', limitations, evidence: [] };
  }
  const common = { evidenceAt: shown.evidenceAt, stale };
  // Titles may contain literal codes, private references or ad copy. Keep the
  // ordered, structured terms and the original permitted reveal destination.
  if (shown.offers.length || shown.deals.length) limitations.push('Check the full offer terms and exclusions.');
  const references = shown.offers.flatMap(o => o.codeRef ? [o.codeRef] : []);
  const evidence: Evidence[] = shown.offers.map((offer, index) => {
    const destination = offer.linkKind === 'reveal_code' ? revealLink(offer.destination, references) : null;
    const notes = offer.linkKind === 'reveal_code' && !destination
      ? [...limitations, 'The offer link was withheld. Look up the store on SimplyCodes.']
      : !destination && shown.caveats.includes('codes_withheld')
        ? [...limitations, 'The code is not shown here. Look up the store on SimplyCodes.'] : limitations;
    return { ...store(merchant, observedAt, notes, { ...common, testedAt: offer.testedAt, testStatus: offer.testStatus,
      percentOff: offer.percentOff, minimumSpendCents: offer.minimumSpendCents, endsOn: offer.endsOn,
      linkKind: destination ? 'reveal_code' : null }), destination, title: 'Store offer ' + (index + 1) };
  });
  for (const [index, { startsOn, endsOn, percentOff, minimumSpendCents, amountOffCents }] of shown.deals.entries()) {
    evidence.push({ ...store(merchant, observedAt, [...limitations, 'This deal has no checkout test.'],
      { ...common, startsOn, endsOn, percentOff, minimumSpendCents, amountOffCents }), title: 'Store deal ' + (index + 1) });
  }
  if (!evidence.length) evidence.push({ ...store(merchant, observedAt, limitations, common), title: summary });
  if (providerExpiry !== undefined) for (const row of evidence) row.expiresAt = new Date(providerExpiry).toISOString();
  return { status: shown.state === 'offers' || shown.deals.length ? 'ok' : 'no_match', limitations, evidence };
}

function verification(answer: DatedCheck | null, merchant: string, observedAt: string): Result {
  if (!answer) return empty('unavailable', 'SimplyCodes provided no usable store verification. ' + storeScope);
  const { verdict, workingCount, lastTestedAt, stale, evidenceAt } = answer;
  const limitations = [storeScope, commission];
  if (stale) limitations.push('The verification may be out of date.');
  return { status: 'ok', limitations, evidence: [store(merchant, observedAt, limitations,
    { verdict, workingCount, testedAt: lastTestedAt, stale, evidenceAt })] };
}

function failure(error: unknown): Result {
  if (error instanceof TruthError || error instanceof DealsError) {
    if (error.code === 'access') return empty('refused', 'The provider refused access.');
    if (error.code === 'rate_limited') return empty('rate_limited', 'Provider rate limit reached.');
    if (error instanceof DealsError && error.status === 504) return empty('timeout', 'The provider timed out.');
  }
  if (error instanceof PluginError && error.code === 'invalid_output') return empty('invalid_response', 'Invalid provider evidence.');
  return empty('unavailable', 'The provider check did not complete.');
}

export function createClaims(policy: HostPolicy, now: Clock): Claims {
  const plan: Claims['plan'] = (actor, input) => operations(policy, actor, input);
  return {
    plan,
    async read(frozen, io) {
      const results: SourceResult[] = [];
      let deals: ReturnType<typeof createReadOnlyDeals> | undefined;
      try {
        for (const expected of plan(frozen.actor, frozen.input)) {
          const { key, action, provider, fields } = expected;
          const matching = frozen.operations.filter(op => op.key === key);
          const op = matching[0];
          if (!expected.available || !op?.available || op.cap !== 1) {
            results.push({ key, observedAt: null, ...empty('disabled', expected.reason ?? op?.reason ?? 'Source disabled.') });
            continue;
          }
          if (matching.length !== 1 || policy.revision !== frozen.policyRevision || op.provider !== provider
            || op.action !== action || op.url !== expected.url || op.method !== expected.method || !isDeepStrictEqual(op.fields, fields)) {
            results.push({ key, observedAt: null, ...empty('refused', 'The approved source or fields changed.') });
            continue;
          }
          if (op.remaining === 0) {
            results.push({ key, observedAt: null, ...empty('limit_reached', 'No allowance remains for this operation.') });
            continue;
          }
          // A refused or failed lookup must not open another session on behalf of verification.
          const lookup = results.find(r => r.key === 'merchant');
          if (action === 'verification' && lookup?.status !== 'ok' && lookup?.status !== 'no_match') {
            results.push({ key, observedAt: null, ...empty(lookup?.status ?? 'refused', 'SimplyCodes verification was not attempted. ' + storeScope) });
            continue;
          }
          try {
            let result: Result;
            if (provider === 'axioms') {
              result = await readTruth(fields, frozen, io, now);
            } else {
              deals ??= createReadOnlyDeals(io.credential('simplycodes'), { fetch: io.fetch, now });
              const merchant = fields.merchant!;
              result = action === 'merchant'
                ? offers(await deals.lookupMerchant(merchant), new Date(now()).toISOString())
                : verification(await deals.checkStore(merchant), merchant, new Date(now()).toISOString());
            }
            const observedAt = result.evidence[0]?.observedAt ?? new Date(now()).toISOString();
            const row = publicSource({ ...result, key, observedAt });
            results.push(result.pending ? { ...row, pending: result.pending } : row);
          } catch (error) {
            const result = failure(error);
            if (provider === 'simplycodes') result.limitations.push(storeScope, commission);
            results.push({ key, observedAt: new Date(now()).toISOString(), ...result });
          }
        }
      } finally {
        await deals?.close?.();
      }
      return results;
    },
  };
}
