export type SourceMode = 'fixture' | 'live';
export type Outcome = 'worked' | 'failed' | 'expired' | 'not_applicable';
export type Card = {
  id: string; productName: string; claim: string; sourceUrl: string; retailerUrl: string; merchant: string;
};
export type Offer = {
  title: string; testStatus: 'green' | 'yellow' | 'red' | 'untested';
  testedAt: string | null; destination: string | null; feedbackToken: string | null;
  linkKind?: 'reveal_code' | 'store_page' | null;
  // Offer terms as the provider states them. Null when the provider gives none.
  percentOff: number | null; minimumSpendCents: number | null; endsOn: string | null;
};
// A store offer that needs no code, such as a sale page. Never carries feedback.
export type Deal = {
  title: string; percentOff: number | null; amountOffCents: number | null;
  minimumSpendCents: number | null; startsOn: string | null; endsOn: string | null; destination: string | null;
};
export type Lookup = {
  mode: SourceMode; merchant: string;
  state: 'offers' | 'empty' | 'scoped_negative' | 'untested' | 'withheld' | 'unresolved';
  capsule: string | null; channels: string[]; caveats: string[]; evidenceAt: string | null;
  freshness: 'measured' | 'stale' | 'unmeasured'; checkoutLink: string | null; offers: Offer[];
  deals: Deal[];
  // When the provider gave this answer. Older than the request when the answer was reused.
  checkedAt: string;
  reused?: boolean;
};
export type ProviderLookup = Omit<Lookup, 'offers' | 'checkedAt'> & {
  checkedAt?: string;
  offers: (Omit<Offer, 'feedbackToken'> & { codeRef: string | null })[];
};
export interface Deals {
  lookup(card: Card): Promise<ProviderLookup>;
  report(merchant: string, codeRef: string, outcome: Outcome): Promise<void>;
  close?(): Promise<void>;
}
export class DealsError extends Error {
  status: number;
  code: 'access' | 'rate_limited' | 'unavailable' | 'pilot_budget_exhausted' | 'too_many_requests';
  retryAfterSeconds?: number;
  constructor(status: number, code: DealsError['code'], retryAfterSeconds?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
