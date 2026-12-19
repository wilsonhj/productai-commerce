// The purchase-case MCP server in memory, with stand-in sources, shared by the tool tests and the save tests.
// Every value is invented.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Outcome, StoreCheck } from '../../src/contract.ts';
import type { MerchantLookup } from '../../src/deals/result.ts';
import type { OfferSource } from '../../src/engine/offers.ts';
import type { PolicySource } from '../../src/engine/policy.ts';
import { createCaseServer } from '../../src/engine/server.ts';
import type { CheckoutSource } from '../../src/engine/server.ts';
import type { ClaimAnswer, ShelfAnswer, TruthSource } from '../../src/engine/truth.ts';

export const MPN = 'MX4Q3LL/A';
export const item = { name: 'MacBook Pro 16-inch', mpn: MPN, shelf: { slug: 'laptops', status: 'matched' }, variant: { condition: 'new' } };
export const context = { currency: 'USD', purchaseOn: '2026-12-01', destination: { country: 'US', region: 'CA' }, withProtection: false };
export const evidence = (id: string, url: string | null = null) => ({ id, source: 'page', url, observedAt: '2026-12-01T17:40:00Z', text: 'Example' });

export function offer(id: string, itemCents: number, taxCents: number, extra: Record<string, unknown> = {}) {
  const page = extra.channel === 'price_match' ? 'match-page' : 'e1';
  return {
    path: {
      id, seller: id, domain: `${id}.example`,
      offered: { mpn: MPN, variant: { condition: 'new' }, evidence: page },
      channel: 'direct',
      eligibility: { state: 'eligible', rule: 'Public price', evidence: page, effectiveOn: '2026-12-01' },
      fulfilment: { method: 'pickup', stock: 'ready', evidence: page },
      lines: [['item', itemCents], ['tax', taxCents], ['shipping', 0], ['fee', 0]].map(([kind, cents]) => ({ kind, cents, status: 'confirmed', evidence: page })),
      ...extra,
    },
    evidence: [evidence(page)],
  };
}

export type Stores = { checkStore(domain: string): Promise<StoreCheck | null> };

export type Extra = { snapshots?: import('../../src/engine/catalog-observations.ts').ReadCatalog; truth?: TruthSource; claimLimit?: number; now?: () => Date; checkout?: CheckoutSource; checkoutLimit?: number; offers?: OfferSource; offerSearchLimit?: number; casesDir?: string };

export async function connect(stores?: Stores, policy?: PolicySource, policyLimit?: number, extra: Extra = {}) {
  let n = 0;
  const server = createCaseServer({ newId: () => `case-${++n}`, stores, policy, policyLimit, now: () => new Date('2026-12-14T02:00:00Z'), ...extra });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, data: result.structuredContent as Record<string, any> };
  };
  return { client, call };
}

export async function opened(stores?: Stores) {
  const session = await connect(stores);
  const { data } = await session.call('case_open', { item, context });
  return { ...session, caseId: data.caseId as string };
}
// Category guidance from the Truth Graph, through a stand-in source. Law text is invented.
export const exampleLaw = { id: 'LAP.L1.1.2', text: 'Example law about sustained power.', tier: 'forged' as const, layer: 'L1' };
export function shelfAnswer(extra: Partial<Extract<ShelfAnswer, { status: 'ok' }>> = {}): ShelfAnswer {
  return { status: 'ok', category: 'laptops', resolvedBy: 'slug', packId: 'pack_v1_laptops_0001', corpusEpoch: '2026-12-03', verification: 'baseline_unverified',
    laws: [exampleLaw], gates: [], unaddressedTerms: ['open-box'], liveKinds: ['prices and deals'], ...extra };
}
export function truthStub(answers: { shelf?: (category: string) => ShelfAnswer; check?: (input: { claim: string; category?: string } | { checkId: string }) => ClaimAnswer } = {}) {
  const sent: unknown[] = [];
  const shelf = answers.shelf ?? (() => shelfAnswer());
  const truth: TruthSource = {
    async consult(category, question) { sent.push({ tool: 'consult', category, question }); return shelf(category); },
    async ground(category) { sent.push({ tool: 'ground', category }); return shelf(category); },
    async check(input) { sent.push({ tool: 'check', ...input }); return (answers.check ?? (() => ({ status: 'not_covered', reason: null })))(input); },
  };
  return { truth, sent };
}
export async function withTruth(stub: { truth: TruthSource }, opened: { item?: Record<string, unknown>; context?: Record<string, unknown> } = {}, extra: Extra = {}) {
  const session = await connect(undefined, undefined, undefined, { truth: stub.truth, ...extra });
  const { data } = await session.call('case_open', { item: opened.item ?? item, context: opened.context ?? context });
  return { ...session, caseId: data.caseId as string };
}
export const checkId = 'chk_' + 'a'.repeat(32);
export const gradedClaim = { index: 0, text: 'Example claim.', state: 'checked_not_settled' as const, plainTruth: 'Not settled.', whatWouldChange: 'A primary record.', condition: 'Only at full brightness.', qualifier: null, reason: null, reuseUntil: '2027-01-06T00:00:00.000Z' };
// The capped checkout lookup and outcome reporting, through a stand-in source. All values are invented.
export const revealLink = 'https://simplycodes.com/reveal?a=2&a=1&ref=x%2Fy';
export function codesFound(extra: Partial<MerchantLookup> = {}): MerchantLookup {
  return {
    mode: 'live', merchant: 'best-buy.example', state: 'offers', capsule: 'Illustrative store-level evidence.', channels: ['web'], caveats: [],
    evidenceAt: '2026-12-13T18:00:00Z', freshness: 'measured', checkoutLink: 'https://www.best-buy.example/cart?promo=1',
    offers: [
      { title: 'Example offer A', testStatus: 'green', testedAt: '2026-12-12T12:00:00Z', destination: revealLink, linkKind: 'reveal_code', codeRef: 'synthetic-ref-a', percentOff: 10, minimumSpendCents: null, endsOn: null },
      { title: 'Example offer B', testStatus: 'yellow', testedAt: null, destination: 'https://elsewhere.example/offer', linkKind: 'reveal_code', codeRef: null, percentOff: null, minimumSpendCents: 5000, endsOn: '2026-12-31' },
    ],
    deals: [], store: { verdict: 'VERIFIED_OK', workingCount: 2, lastTestedAt: '2026-12-12T12:00:00Z', stale: false },
    ...extra,
  };
}
export function checkoutStub(answer: (domain: string) => MerchantLookup = () => codesFound(), report: (...args: [string, string, Outcome]) => void = () => {}) {
  const lookups: string[] = [], reports: [string, string, Outcome][] = [];
  const checkout: CheckoutSource = {
    async lookupMerchant(domain) { lookups.push(domain); return answer(domain); },
    async report(merchant, codeRef, outcome) { reports.push([merchant, codeRef, outcome]); report(merchant, codeRef, outcome); },
  };
  return { checkout, lookups, reports };
}
export async function withCheckout(stub: { checkout: CheckoutSource }, extra: Extra = {}, stores?: Stores) {
  const session = await connect(stores, undefined, undefined, { checkout: stub.checkout, ...extra });
  const { data } = await session.call('case_open', { item, context });
  const caseId = data.caseId as string;
  await session.call('case_record_offer', { caseId, ...offer('best-buy', 300000, 24000) });
  return { ...session, caseId };
}
