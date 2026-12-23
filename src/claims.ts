import type { Card } from './contract.ts';
import { TruthError, type GradedClaim, type TruthSource } from './engine/truth.ts';

export type ClaimSource = Pick<TruthSource, 'check'>;

// The exact text a claim check sends: the catalog statement and its manufacturer link, which
// Axioms needs to read the product record. Both come from the server's catalog, never the browser.
export const claimStatement = (card: Pick<Card, 'claim' | 'sourceUrl'>) => `${card.claim} ${card.sourceUrl}`;

// Axioms gives this kind of reason when it skipped a statement because it had not read a product
// record. The browser receives the fixed category, never the provider's words.
const skipped = (reason: string | null) =>
  /\brecord not fetched\b|\bproduct_url\b/i.test(reason ?? '') ? { needs: 'product_record' as const } : {};

const finding = ({ text, state, plainTruth, condition, qualifier, whatWouldChange, reason, reuseUntil }: GradedClaim) =>
  ({ text, state, plainTruth, condition, qualifier, whatWouldChange, reuseUntil,
    ...(state === 'not_covered' && skipped(reason)) });
type Finding = ReturnType<typeof finding>;

// Only fixed, public catalog claims are checked. A pending check belongs to the
// card, so reloading the page cannot bypass the wait or start a duplicate.
// A graded answer is reused for the same request until the earliest reuse date the
// provider gave. Only a successful dispatch adds one, so the allowance bounds them.
export function createClaimCheck(source: ClaimSource, now = Date.now) {
  const pending = new Map<string, { checkId: string; readyAt: number }>();
  let active = false;
  let remaining = 10;
  let limitedUntil = 0;
  const answers = new Map<string, { claims: Finding[]; checkedAt: string; expires: number }>();

  // Keyed by the exact text sent, so a changed statement or link is asked afresh.
  function saved(card: Card) {
    const key = claimStatement(card);
    const answer = answers.get(key);
    // An unreadable date is never a current one.
    if (answer && !(answer.expires > now())) {
      answers.delete(key);
      return;
    }
    return answer;
  }

  const check = async (card: Card, signal?: AbortSignal) => {
    const known = saved(card);
    if (known) return { status: 'graded', claims: known.claims, reused: true, checkedAt: known.checkedAt } as const;
    const previous = pending.get(card.id);
    const time = now();
    if (remaining === 0) return { error: 'allowance_used' } as const;
    if (limitedUntil > time) return { error: 'rate_limited', retryAfterSeconds: Math.ceil((limitedUntil - time) / 1000) } as const;
    if (previous && previous.readyAt > time) {
      return { status: 'pending', retryAfterSeconds: Math.ceil((previous.readyAt - time) / 1000) } as const;
    }
    if (active) return { error: 'busy' } as const;
    active = true;
    remaining--;
    try {
      const answer = await source.check(previous ? { checkId: previous.checkId } : { claim: claimStatement(card) }, signal);
      signal?.throwIfAborted();
      if (previous && 'checkId' in answer && answer.checkId && previous.checkId !== answer.checkId) {
        throw new TruthError('unavailable');
      }
      if (answer.status === 'pending') {
        pending.set(card.id, { checkId: answer.checkId, readyAt: now() + answer.retryAfterMs });
        return { status: 'pending', retryAfterSeconds: Math.ceil(answer.retryAfterMs / 1000) } as const;
      }
      pending.delete(card.id);
      if (answer.status !== 'graded') {
        return { status: answer.status, ...(answer.status === 'not_covered' && skipped(answer.reason)) };
      }
      if (!answer.claims.length) throw new TruthError('unavailable');
      // Only validated findings go to the browser. Keep provider IDs and diagnostic reasons here.
      const claims = answer.claims.map(finding);
      const expires = Math.min(...[...claims.map(claim => claim.reuseUntil), ...(answer.reuseUntil ? [answer.reuseUntil] : [])]
        .map(date => Date.parse(date)));
      const received = now();
      if (!answer.unresolved && expires > received) {
        answers.set(claimStatement(card), { claims, checkedAt: new Date(received).toISOString(), expires });
      }
      // Only the count of ungraded statements is passed on, never the provider's text for them.
      return { status: 'graded', claims, ...(answer.unresolved && { unresolved: answer.unresolved }) } as const;
    } catch (error) {
      if (error instanceof TruthError && error.code === 'rate_limited') {
        const time = now();
        const reset = Date.parse(error.resetsAt ?? '');
        limitedUntil = reset > time ? reset : time + 30_000;
        return { error: 'rate_limited', retryAfterSeconds: Math.ceil((limitedUntil - time) / 1000) } as const;
      }
      return { error: error instanceof TruthError && error.code === 'access' ? 'access' : 'unavailable' } as const;
    } finally {
      active = false;
    }
  };

  // An approval must cover either a fresh claim or this exact pending
  // reference. The reference stays server-side, including during preview.
  check.pendingId = (card: Card) => pending.get(card.id)?.checkId;
  check.reusable = (card: Card) => saved(card)?.checkedAt;
  return check;
}
