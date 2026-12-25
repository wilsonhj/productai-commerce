export type SourceMode = 'fixture' | 'live';
export type Outcome = 'worked' | 'failed' | 'expired' | 'not_applicable';
export type Card = {
  id: string; productName: string; claim: string; sourceUrl: string; retailerUrl: string; merchant: string;
};
// How a seller's own page data describes a unit that is not new.
export type DeclaredCondition = 'used' | 'refurbished' | 'open_box' | 'damaged';
export type RetailerSnapshot = {
  expiresAt?: string;
  exportFrom?: string;
  merchant: string;
  url: string;
  currency: 'USD' | 'EUR' | 'GBP';
  checkedAt: string;
} & (
  | { priceCents: number | null; stock: 'in_stock' | 'out_of_stock' | 'unknown'; condition?: 'new'; reason?: never;
      declaredCondition?: never }
  // declaredCondition: the one matching offer says it is not new. Such a row never has a price or stock.
  | { priceCents: null; stock: 'unknown'; condition?: never; reason: 'manual' | 'unavailable' | 'ambiguous';
      declaredCondition?: DeclaredCondition }
);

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
// SimplyCodes' verification record for the store, read live from get_merchant_verification.
// Only fields whose meaning the provider documents: its verdict, how many codes it lists as
// working, and when its last checkout test ran. Never a rate, a price or a saving.
export type StoreCheck = {
  verdict: 'VERIFIED_OK' | 'CONFIDENT_NO' | 'UNTESTED';
  workingCount: number | null;
  lastTestedAt: string | null;
  stale: boolean;
};
export type Lookup = {
  mode: SourceMode; merchant: string;
  state: 'offers' | 'empty' | 'scoped_negative' | 'untested' | 'withheld' | 'unresolved';
  capsule: string | null; channels: string[]; caveats: string[]; evidenceAt: string | null;
  freshness: 'measured' | 'stale' | 'unmeasured'; checkoutLink: string | null; offers: Offer[];
  deals: Deal[];
  // The store's verification record, or null when it is absent, refused or malformed.
  // Live answers carry it; it travels with a reused answer unchanged.
  store?: StoreCheck | null;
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
  code: 'access' | 'rate_limited' | 'unavailable' | 'pilot_budget_exhausted';
  retryAfterSeconds?: number;
  constructor(status: number, code: DealsError['code'], retryAfterSeconds?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// One fact about one merchant.
export type ComparisonEvidence = {
  merchant: string; text: string; url: string | null; status: 'published' | 'needs_confirmation';
  field: 'product_page' | 'online_availability' | 'pickup' | 'delivery' | 'tax' | 'condition' | 'returns' | 'warranty' | 'deals';
  relation?: 'matching_title' | 'alternative';
  currency?: 'USD' | 'GBP' | 'EUR';
  country?: 'US' | 'GB' | 'DE';
  observedAt?: string; // Search time for an unpriced product page.
};

export type ComparisonRequest = { prompt: string; zip?: string };
export type ComparisonOption = {
  id: string; title: string; merchant: string; priceCents: number; currency: 'USD' | 'GBP' | 'EUR'; country?: 'US' | 'GB' | 'DE'; url: string;
  relation: 'matching_title' | 'alternative';
  condition: 'new' | 'open_box' | 'used' | 'refurbished' | 'unspecified';
  observedAt: string; // ISO time of the search.
};
// How the shopper's request was read, so a misreading is visible. It never repeats the request.
export type RequestInterpretation = {
  requiredConditions: ComparisonOption['condition'][];
  excludedConditions: ComparisonOption['condition'][];
  conflictingConditions: ComparisonOption['condition'][]; // asked for and ruled out, so not filtered
  budgetCents: number | null; // US dollar hundredths
};

export type ComparisonResult = {
  mode: SourceMode; options: ComparisonOption[]; evidence: ComparisonEvidence[]; notice: string;
  interpretation: RequestInterpretation;
  retailerObservations?: ResearchObservation[];
  stockUpdates?: StockUpdate[];
  priceUpdates?: PriceUpdate[];
};

export type StockUpdate = Pick<RetailerSnapshot, 'url' | 'checkedAt'> & { stock: 'in_stock' | 'out_of_stock' };
// Worksheet evidence for a filtered listing. It has no option ID or recommendation fields.
export type PriceUpdate = Pick<RetailerSnapshot, 'url' | 'checkedAt' | 'currency' | 'stock' | 'exportFrom'> & { priceCents: number };

export type ResearchObservation = RetailerSnapshot & {
  title: string;
  relation: ComparisonOption['relation'];
};

// Independent HTTPS contract. The local application does not load the plugin.
export type { PluginApi } from './plugin/contract.ts';
