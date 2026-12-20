import { offerMarkets } from './engine/offers.ts';

const endpoint = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const currencies = new Set(offerMarkets.map(market => market.currency));
const day = 86_400_000;
const maxBytes = 32_768;

function current(asOf: string, now: number) {
  const date = Date.parse(asOf + 'T00:00:00Z');
  return Number.isFinite(date) && new Date(date).toISOString().startsWith(asOf)
    && date <= now && now < date + 5 * day;
}

// Accept just the ECB's daily envelope. Never resolve entities or select a
// rate from an unrelated section, an earlier day or an ambiguous duplicate.
function parseDaily(xml: string, now: number) {
  const text = xml.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
  const header = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">'
    + '<gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube>';
  if (!text.startsWith(header)) return;
  const record = /^<Cube time='(\d{4}-\d\d-\d\d)'>(.+)<\/Cube><\/Cube><\/gesmes:Envelope>$/.exec(text.slice(header.length));
  if (!record || !current(record[1], now)) return;
  const rates: Record<string, number> = { EUR: 1 };
  const seen = new Set(['EUR']);
  const row = /<Cube currency='([A-Z]{3})' rate='([1-9]\d{0,6}|0)(\.\d{1,10})?'\/>/y;
  while (row.lastIndex < record[2].length) {
    const item = row.exec(record[2]);
    if (!item || seen.has(item[1])) return;
    seen.add(item[1]);
    const rate = Number(item[2] + (item[3] ?? ''));
    if (!(rate > 0)) return;
    if (currencies.has(item[1])) rates[item[1]] = rate;
  }
  if (!rates.USD) return;
  return { asOf: record[1], rates };
}

async function readDaily(send: typeof fetch, now: () => number) {
  const response = await send(endpoint, {
    method: 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(6000),
    headers: { Accept: 'application/xml, text/xml' },
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== endpoint)
    || !/^(text|application)\/xml(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
    || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    return;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maxBytes) return;
    chunks.push(chunk);
  }
  return parseDaily(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), now());
}

// A single public table serves every pair. No product, destination or reader
// identifiers leave this process. Coalesce requests and briefly cache misses.
export function referenceRates(now = Date.now, send = globalThis.fetch) {
  let cached: ReturnType<typeof parseDaily>;
  let until = 0;
  let pending: ReturnType<typeof readDaily> | undefined;
  return async () => {
    if (pending) return pending;
    if (now() < until && (!cached || current(cached.asOf, now()))) return cached;
    pending = readDaily(send, now).catch(() => undefined);
    cached = await pending;
    until = now() + (cached ? 3_600_000 : 30_000);
    pending = undefined;
    return cached;
  };
}
