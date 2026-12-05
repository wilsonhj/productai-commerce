import { randomUUID } from 'node:crypto';
import { DealsError, type Deals, type Outcome } from './contract.ts';

type Entry = {
  session: string;
  cardId: string;
  merchant: string;
  codeRef: string;
  expires: number;
  state: 'ready' | 'sending' | 'recorded' | 'unknown' | 'access';
  outcome?: Outcome;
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

  async submit(session: string | undefined, token: string, outcome: Outcome, deals: Deals) {
    const entry = this.entries.get(token);
    if (!entry || entry.session !== session || entry.expires <= this.now()) {
      return { http: 404, status: 'unavailable', recordedFor: null };
    }
    if (entry.state === 'sending' || (entry.outcome && outcome !== entry.outcome)) {
      return { http: 409, status: 'conflict', recordedFor: null };
    }
    // The card whose outcome this call recorded. Null for a replayed receipt.
    let recordedFor: string | null = null;
    if (entry.state === 'ready') {
      entry.state = 'sending';
      entry.outcome = outcome;
      try {
        await deals.report(entry.merchant, entry.codeRef, outcome);
        entry.state = 'recorded';
        recordedFor = entry.cardId;
      } catch (error) {
        entry.state = error instanceof DealsError && error.code === 'access' ? 'access' : 'unknown';
      }
    }
    const http = { recorded: 200, access: 403, unknown: 502 }[entry.state];
    return { http, status: entry.state, recordedFor };
  }
}
