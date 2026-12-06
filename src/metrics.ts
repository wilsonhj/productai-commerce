export const clickEvents = ['retailer_click', 'offer_click', 'deal_click', 'checkout_click'] as const;
export type MetricEvent = 'check' | 'cache_reuse' | 'feedback' | typeof clickEvents[number];

// Counts per card and event, held in memory and reset on restart.
// It stores nothing else: no address, cookie, session or user agent.
export class Metrics {
  private since: string;
  private counts = new Map<string, Map<MetricEvent, number>>();

  constructor(now: () => number = Date.now) {
    this.since = new Date(now()).toISOString();
  }

  count(cardId: string, event: MetricEvent) {
    let events = this.counts.get(cardId);
    if (!events) this.counts.set(cardId, events = new Map());
    events.set(event, (events.get(event) ?? 0) + 1);
  }

  snapshot() {
    const cards: Record<string, Record<string, number>> = {};
    for (const [cardId, events] of this.counts) {
      Object.defineProperty(cards, cardId, { value: Object.fromEntries(events), enumerable: true });
    }
    return { since: this.since, cards };
  }
}
