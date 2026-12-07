import { randomUUID } from 'node:crypto';
import { DealsError, type Deals, type Outcome } from './contract.ts';

type Entry = {
  session: string;
  cardId: string;
  merchant: string;
  codeRef: string;
  expires: number;
  state: 'ready' | 'sending' | 'recorded' | 'unknown' | 'access' | 'not_sent';
  outcome?: Outcome;
};

// What a feedback submission came to. The HTTP route maps it to a response status.
export type FeedbackReceipt = {
  status: 'recorded' | 'access' | 'unknown' | 'not_sent' | 'unavailable' | 'conflict';
  // The card whose outcome this call recorded. Null otherwise, including for a replayed receipt.
  recordedFor: string | null;
};

export class Feedback {
  private entries = new Map<string, Entry>();
  private now: () => number;
  constructor(now: () => number) {
    this.now = now;
  }

  purge() {
    const now = this.now();
    for (const [token, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(token);
    }
  }

  issue(session: string, cardId: string, merchant: string, codeRef: string) {
    const token = randomUUID();
    this.entries.set(token, { session, cardId, merchant, codeRef, expires: this.now() + 30 * 60_000, state: 'ready' });
    return token;
  }

  async submit(session: string | undefined, token: string, outcome: Outcome, deals: Deals): Promise<FeedbackReceipt> {
    const entry = this.entries.get(token);
    if (!entry || entry.session !== session || entry.expires <= this.now()) {
      return { status: 'unavailable', recordedFor: null };
    }
    if (entry.state === 'sending' || (entry.outcome && outcome !== entry.outcome)) {
      return { status: 'conflict', recordedFor: null };
    }
    let recordedFor: string | null = null;
    if (entry.state === 'ready') {
      entry.state = 'sending';
      entry.outcome = outcome;
      try {
        await deals.report(entry.merchant, entry.codeRef, outcome);
        entry.state = 'recorded';
        recordedFor = entry.cardId;
      } catch (error) {
        const code = error instanceof DealsError ? error.code : undefined;
        if (code === 'pilot_budget_exhausted') entry.state = 'not_sent';
        else if (code === 'access') entry.state = 'access';
        else entry.state = 'unknown';
      }
    }
    return { status: entry.state, recordedFor };
  }
}
