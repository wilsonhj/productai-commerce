// Policy search: finds a seller's own policy pages through the Tavily search API.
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
const userContent = /^(questions?|answers?|reviews?|community|forums?|discussions?)$/i;
const hostName = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/** The page's stored link (origin and path) when it is an https page on the seller's own site. */
function sellerPage(url: unknown, domain: string): string | null {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== domain && !host.endsWith('.' + domain))) return null;
  // Shopper questions, reviews and forum threads sit on the seller's site but are not its policy.
  if (userContent.test(host.split('.')[0]) || parsed.pathname.split('/').some(part => userContent.test(part))) return null;
  return parsed.origin + parsed.pathname;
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
      const seller = domain.trim().toLowerCase();
      if (!hostName.test(seller)) throw new PolicyError('unavailable');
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
        throw new PolicyError('rate_limited', Number.isSafeInteger(retry) && retry > 0 ? retry : undefined);
      }
      if (response.status === 432 || response.status === 433) throw new PolicyError('limit_reached');
      const results = typeof body === 'object' && body !== null ? (body as { results?: unknown }).results : undefined;
      if (!response.ok || !Array.isArray(results)) throw new PolicyError('unavailable');
      const pages: PolicyPage[] = [];
      for (const row of results) {
        if (typeof row !== 'object' || row === null) continue;
        const { url, title, content } = row as Record<string, unknown>;
        const link = sellerPage(url, seller);
        if (!link || typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) continue;
        pages.push({ url: link, title: title.trim().slice(0, 200), text: content.trim().slice(0, 500) });
        if (pages.length === 3) break;
      }
      return pages;
    },
  };
}
