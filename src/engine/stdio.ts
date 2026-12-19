// Runs the purchase-case server over stdio, for an assistant on the operator's own machine.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createLiveDeals } from '../deals/live.ts';
import { caseSettings } from '../case-settings.ts';
import { offerSourceFor } from './offers.ts';
import { createTavilyPolicySource } from './policy.ts';
import { retailerSnapshotsForMarkets } from '../retailer-snapshots.ts';
import { createCaseServer } from './server.ts';
import { createLiveTruth } from './truth.ts';

// A case names sellers the shopper chooses, so it is never served from a hosted or pilot profile.
// PILOT_MODE=0 is the documented way to switch the pilot off, so only other values count.
const pilot = process.env.PILOT_MODE !== undefined && process.env.PILOT_MODE !== '0';
if (process.env.PUBLIC_HOST || pilot || process.env.VERCEL) {
  console.error('The purchase-case server runs in the local profile only.');
  process.exit(1);
}
// Store checks and category guidance need the operator's own provider key. Without one the case tools still work offline.
const key = process.env.AXIOMS_API_KEY?.trim();
const stores = key ? createLiveDeals(key) : undefined;
// Category guidance uses the same provider key, on the provider's Truth Graph endpoint.
const truth = key ? createLiveTruth(key) : undefined;
// Policy search needs the operator's own search key.
const policy = process.env.TAVILY_API_KEY?.trim() ? createTavilyPolicySource(process.env.TAVILY_API_KEY) : undefined;
// The offer search uses the first search key set: Perplexity, then Tavily, then Serper's shopping search.
const offers = offerSourceFor(process.env)?.source;
// The capped code check and outcome reports go through the same SimplyCodes connection as store checks.
// case_save writes to the same directory the local case page reads.
const casesDir = caseSettings(process.env, true)?.dir;
await createCaseServer({ stores, checkout: stores, policy, truth, offers, snapshots: (id, currencies) => retailerSnapshotsForMarkets(id, currencies, true), casesDir }).connect(new StdioServerTransport());
