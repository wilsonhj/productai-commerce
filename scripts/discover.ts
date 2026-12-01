// Day-of smoke test: prove the approved key reaches SimplyCodes before building on it.
//   SIMPLYCODES_API_KEY=ax_live_... npm run discover -- rei.com
// Prints the tool catalog and a redacted summary of ONE named-merchant read.
// Never prints the key, codes, code_refs or URLs.

import { createHash } from 'node:crypto';
import { SimplyCodesClient } from '../src/simplycodes/mcp-client.ts';
import { normalizeMerchantCodes } from '../src/simplycodes/offers.ts';

const merchant = process.argv[2] ?? 'rei.com';
const client = new SimplyCodesClient({ apiKey: process.env.SIMPLYCODES_API_KEY, timeoutMs: 15000 });
if (!client.configured) {
  console.error('Set SIMPLYCODES_API_KEY (made by a person at https://console.axioms.ai/account/keys).');
  process.exit(2);
}

const shape = (v: unknown): unknown =>
  Array.isArray(v) ? [v.length ? shape(v[0]) : 'empty'] : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as any)[k])]))
    : v === null ? 'null' : typeof v;

const tools = await client.listTools();
if (!tools.ok) {
  console.error(`tools/list failed: ${tools.kind} ${tools.code ?? ''} ${tools.reason}`);
  process.exit(1);
}
console.log(`date: ${new Date().toISOString()}`);
console.log(`endpoint: ${client.endpoint}`);
console.log(`tools: ${tools.tools.map((t) => t.name).join(', ')}`);
for (const need of ['get_merchant_codes', 'verify_promo_code', 'report_code_outcome']) {
  if (!tools.tools.some((t) => t.name === need)) console.warn(`MISSING TOOL: ${need}`);
}

const res = await client.callTool('get_merchant_codes', { merchant, limit: 5 });
if (!res.ok) {
  console.log(`get_merchant_codes(${merchant}): ${res.kind} code=${res.code ?? '-'} reason="${res.reason}"${res.applyUrl ? ' (apply_url present)' : ''}`);
  process.exit(1);
}
const view = normalizeMerchantCodes(res.structured);
const fingerprint = createHash('sha256').update(JSON.stringify(shape(res.structured))).digest('hex').slice(0, 12);
console.log(`get_merchant_codes(${merchant}): ${res.elapsedMs}ms schema=${fingerprint}`);
if ('invalid' in view) {
  console.log(`ADAPTER REJECTED THE ANSWER: ${view.reason}`);
  console.log(JSON.stringify(shape(res.structured), null, 2));
  process.exit(1);
}
console.log(
  JSON.stringify(
    {
      state: view.state,
      merchant: view.merchant.name,
      tier: view.tier,
      servingMode: view.servingMode,
      verdict: view.verdict,
      offers: view.offers.length,
      statuses: view.offers.map((o) => o.status),
      hasRevealUrl: view.offers.map((o) => Boolean(o.revealUrl)),
      verifiedAt: view.provenance.verifiedAt,
      freshness: view.provenance.freshness,
      caveats: view.caveats,
    },
    null,
    2,
  ),
);
