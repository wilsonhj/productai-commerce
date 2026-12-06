import { DealsError } from '../contract.ts';

export class PilotBudget {
  private dispatched = 0;
  private feedbackDispatched = 0;
  private feedbackPending = 0;
  private readonly limit: number;
  private readonly feedbackLimit: number;

  constructor(limit: number, feedbackLimit: number) {
    this.limit = limit;
    this.feedbackLimit = feedbackLimit;
  }

  private requireRequestSlot() {
    if (this.dispatched >= this.limit) throw new DealsError(429, 'pilot_budget_exhausted');
  }

  dispatch() {
    this.requireRequestSlot();
    this.dispatched++;
  }

  async withFeedback<T>(report: (markDispatched: () => void) => Promise<T>): Promise<T> {
    this.requireRequestSlot();
    if (this.feedbackDispatched + this.feedbackPending >= this.feedbackLimit) {
      throw new DealsError(429, 'pilot_budget_exhausted');
    }
    this.feedbackPending++;
    let dispatched = false;
    try {
      return await report(() => {
        if (dispatched) return;
        dispatched = true;
        this.feedbackPending--;
        this.feedbackDispatched++;
      });
    } finally {
      if (!dispatched) this.feedbackPending--;
    }
  }

  snapshot() {
    return {
      limit: this.limit, dispatched: this.dispatched, remaining: this.limit - this.dispatched,
      feedbackLimit: this.feedbackLimit, feedbackDispatched: this.feedbackDispatched,
    };
  }
}
