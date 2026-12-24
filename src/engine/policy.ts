// Policy search: finds a seller's own policy pages through the Tavily search API.
import { getDomain } from 'tldts';
import { maxLink } from './schema.ts';

export type PolicyTopic = 'price_match' | 'returns' | 'warranty';
export type PolicyPage = { url: string; title: string; text: string };
export class PolicyError extends Error {
  code: 'access' | 'rate_limited' | 'limit_reached' | 'unavailable';
  retryAfterSeconds?: number;
  constructor(code: PolicyError['code'], retryAfterSeconds?: number) { super(code); this.code = code; this.retryAfterSeconds = retryAfterSeconds; }
}
export type PolicySource = { find(domain: string, topic: PolicyTopic): Promise<PolicyPage[]> };

const endpoint = 'https://api.tavily.com/search';
const queries: Record<PolicyTopic, string> = {
  price_match: 'price match guarantee policy',
  returns: 'return and exchange policy',
  warranty: 'warranty policy',
};
// A heuristic word list, not a guarantee: sellers name these sections in many ways.
const userContent = /^(questions?|qa|q-and-a|reviews?|product-reviews?|ratings?|community|forums?|discussions?)$/i;
// Shared suffixes such as co.uk are not one seller's site.
const sharedSuffix = /^(co|com|org|net|ac|gov|edu|ne|or)\.[a-z]{2}$/;
const hostName = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// A hosting platform and its independent tenants can have the same hostname suffix.
export function sellerDomain(host: string | null): string | null {
  return host && getDomain(host, { allowPrivateDomains: true });
}

export function belongsToSeller(host: string, seller: string): boolean {
  if (host !== seller && !host.endsWith('.' + seller)) return false;
  const domain = sellerDomain(seller);
  return domain !== null && domain === sellerDomain(host);
}

/** The page's stored link (origin and path) when it is an https page on the seller's own site. */
function sellerPage(url: unknown, domain: string): string | null {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || parsed.port || !belongsToSeller(host, domain)) return null;
  // Shopper questions, reviews and forum threads sit on the seller's site but are not its policy.
  let parts: string[];
  try { parts = decodeURIComponent(parsed.pathname).split('/'); } catch { return null; }
  if (host.split('.').some(label => userContent.test(label)) || parts.some(part => userContent.test(part))) return null;
  const link = parsed.origin + parsed.pathname;
  return link.length > maxLink ? null : link;
}

/** The seller's host name in lower case, or null when the value is not one seller's own host. */
export function sellerHost(domain: string): string | null {
  const host = domain.trim().toLowerCase();
  return hostName.test(host) && !sharedSuffix.test(host) ? host : null;
}

/**
 * One search per call, restricted to the seller's own domain. Results from anywhere else are
 * dropped, so a third-party summary is never stored as the seller's policy.
 */
export function createTavilyPolicySource(apiKey: string | undefined,
  { fetch: send = globalThis.fetch, timeoutMs = 10_000 }: { fetch?: typeof fetch; timeoutMs?: number } = {}): PolicySource {
  const credential = apiKey?.trim();
  return {
    async find(domain, topic) {
      const seller = sellerHost(domain);
      if (!seller) throw new PolicyError('unavailable');
      if (!credential) throw new PolicyError('access');
      let response: Response, body: unknown;
      try {
        response = await send(endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
          body: JSON.stringify({ query: `${seller} ${queries[topic]}`, include_domains: [seller], max_results: 10, search_depth: 'basic' }),
        });
        body = response.ok ? await response.json() : null;
      } catch {
        throw new PolicyError('unavailable');
      }
      if (response.status === 401 || response.status === 403) throw new PolicyError('access');
      if (response.status === 429) {
        const retry = Number(response.headers.get('retry-after'));
        throw new PolicyError('rate_limited', Number.isSafeInteger(retry) && retry > 0 ? Math.min(retry, 3600) : undefined);
      }
      if (response.status === 432 || response.status === 433) throw new PolicyError('limit_reached');
      const results = typeof body === 'object' && body !== null ? (body as { results?: unknown }).results : undefined;
      if (!response.ok || !Array.isArray(results)) throw new PolicyError('unavailable');
      const pages: PolicyPage[] = [];
      let wellFormed = 0;
      for (const row of results) {
        if (typeof row !== 'object' || row === null) continue;
        const { url, title, content } = row as Record<string, unknown>;
        if (typeof url !== 'string' || typeof title !== 'string' || typeof content !== 'string') continue;
        wellFormed++;
        const link = sellerPage(url, seller);
        if (!link || !title.trim() || !content.trim()) continue;
        pages.push({ url: link, title: title.trim().slice(0, 200), text: content.trim().slice(0, 500) });
        if (pages.length === 3) break;
      }
      // Rows that none of which has the expected fields mean the response format changed, not that nothing was found.
      if (results.length && !wellFormed) throw new PolicyError('unavailable');
      return pages;
    },
  };
}
