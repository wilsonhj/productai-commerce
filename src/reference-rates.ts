import { rateExpiry } from './reader/rate-window.js';
import { offerMarkets } from './engine/offers.ts';

const endpoint = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const currencies = new Set(offerMarkets.map(market => market.currency));
const maxBytes = 32_768;

type Table = { asOf: string; rates: Record<string, number> };
type Result = Table | 'rate_date' | 'rate_invalid' | 'rate_response' | 'rate_transport';

// Accept just the ECB's daily envelope. Never resolve entities or select a
// rate from an unrelated section, an earlier day or an ambiguous duplicate.
function parseDaily(xml: string, now: number): Result {
  const text = xml.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
  const header = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">'
    + '<gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube>';
  if (!text.startsWith(header)) return 'rate_invalid';
  const record = /^<Cube time='(\d{4}-\d\d-\d\d)'>(.+)<\/Cube><\/Cube><\/gesmes:Envelope>$/.exec(text.slice(header.length));
  if (!record) return 'rate_invalid';
  if (!rateExpiry(record[1], now)) return 'rate_date';
  const rates: Record<string, number> = { EUR: 1 };
  const seen = new Set(['EUR']);
  const row = /<Cube currency='([A-Z]{3})' rate='([1-9]\d{0,6}|0)(\.\d{1,10})?'\/>/y;
  while (row.lastIndex < record[2].length) {
    const item = row.exec(record[2]);
    if (!item || seen.has(item[1])) return 'rate_invalid';
    seen.add(item[1]);
    const rate = Number(item[2] + (item[3] ?? ''));
    if (!(rate > 0)) return 'rate_invalid';
    if (currencies.has(item[1])) rates[item[1]] = rate;
  }
  if (!rates.USD) return 'rate_invalid';
  return { asOf: record[1], rates };
}

async function readDaily(send: typeof fetch, now: () => number): Promise<Result> {
  const response = await send(endpoint, {
    method: 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(6000),
    headers: { Accept: 'application/xml, text/xml' },
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== endpoint)
    || !/^(text|application)\/xml(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
    || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    return 'rate_response';
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maxBytes) return 'rate_response';
    chunks.push(chunk);
  }
  try {
    return parseDaily(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), now());
  } catch {
    return 'rate_invalid';
  }
}

// A single public table serves every pair. No product, destination or reader
// identifiers leave this process. Coalesce requests and briefly cache misses.
export function referenceRates(now = Date.now, send = globalThis.fetch) {
  let cached: Result | undefined;
  let until = 0;
  let pending: ReturnType<typeof readDaily> | undefined;
  return async () => {
    if (pending) return pending;
    if (cached && now() < until && (typeof cached === 'string' || rateExpiry(cached.asOf, now()))) return cached;
    pending = readDaily(send, now).catch(() => 'rate_transport' as const);
    cached = await pending;
    until = now() + (typeof cached === 'string' ? 30_000 : 3_600_000);
    pending = undefined;
    return cached;
  };
}
