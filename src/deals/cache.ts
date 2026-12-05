import type { Deals, ProviderLookup } from '../contract.ts';

type Stamped = ProviderLookup & { checkedAt: string };
type Entry = { answer: Stamped; storedAt: number };

// Keeps each merchant's last answer for `seconds`, so a repeat check makes no provider call.
// Errors are never kept, and nothing here retries. `seconds <= 0` turns the cache off.
export function cachedDeals(
  deals: Deals,
  options: { seconds: number; now?: () => number; onReuse?: (merchant: string) => void },
): Deals {
  const now = options.now ?? Date.now;
  const lifetimeMs = options.seconds * 1000;
  const enabled = lifetimeMs > 0;
  const stored = new Map<string, Entry>();
  const inFlight = new Map<string, Promise<Stamped>>();

  const expired = (entry: Entry, at: number) => at - entry.storedAt >= lifetimeMs;

  // One provider call. The copy keeps the answer ours even if the adapter holds on to its own object.
  async function fetchAnswer(card: Parameters<Deals['lookup']>[0]): Promise<{ answer: Stamped; at: number }> {
    const result = await deals.lookup(card);
    const at = now();
    const answer = structuredClone(result) as Stamped;
    answer.checkedAt = result.checkedAt ?? new Date(at).toISOString();
    return { answer, at };
  }

  const wrapped: Deals = {
    async lookup(card) {
      if (!enabled) return (await fetchAnswer(card)).answer;

      const key = card.merchant.toLowerCase();
      const entry = stored.get(key);
      if (entry) {
        if (!expired(entry, now())) {
          options.onReuse?.(card.merchant);
          return structuredClone(entry.answer);
        }
        stored.delete(key);
      }

      let call = inFlight.get(key);
      const joined = call !== undefined;
      if (!call) {
        call = fetchAnswer(card).then(({ answer, at }) => {
          // Sweep on every store, so answers for stores nobody asks about again do not pile up.
          for (const [other, old] of stored) if (expired(old, at)) stored.delete(other);
          stored.set(key, { answer, storedAt: at });
          return answer;
        }).finally(() => {
          inFlight.delete(key);
        });
        inFlight.set(key, call);
      }
      const answer = await call;
      // An answer from a call another lookup started spent no provider call, so it counts as reuse.
      if (joined) options.onReuse?.(card.merchant);
      // Every caller, the first included, gets its own copy of the shared answer.
      return structuredClone(answer);
    },
    report: (merchant, codeRef, outcome) => deals.report(merchant, codeRef, outcome),
  };
  if (deals.close) wrapped.close = () => deals.close!();
  return wrapped;
}
