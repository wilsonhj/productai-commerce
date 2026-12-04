export type SourceMode = 'fixture' | 'live';
export type Outcome = 'worked' | 'failed' | 'expired' | 'not_applicable';
export type Card = {
  id: string; productName: string; claim: string; sourceUrl: string; retailerUrl: string; merchant: string;
};
export type Offer = {
  title: string; testStatus: 'green' | 'yellow' | 'red' | 'untested';
  testedAt: string | null; destination: string | null; feedbackToken: string | null;
};
export type Lookup = {
  mode: SourceMode; merchant: string;
  state: 'offers' | 'empty' | 'scoped_negative' | 'untested' | 'withheld' | 'unresolved';
  capsule: string | null; channels: string[]; caveats: string[]; evidenceAt: string | null;
  freshness: 'measured' | 'stale' | 'unmeasured'; checkoutLink: string | null; offers: Offer[];
};
export type ProviderLookup = Omit<Lookup, 'offers'> & {
  offers: (Omit<Offer, 'feedbackToken'> & { codeRef: string | null })[];
};
export interface Deals {
  lookup(card: Card): Promise<ProviderLookup>;
  report(merchant: string, codeRef: string, outcome: Outcome): Promise<void>;
  close?(): Promise<void>;
}
export class DealsError extends Error {
  status: number;
  code: 'access' | 'rate_limited' | 'unavailable';
  retryAfterSeconds?: number;
  constructor(status: number, code: DealsError['code'], retryAfterSeconds?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
