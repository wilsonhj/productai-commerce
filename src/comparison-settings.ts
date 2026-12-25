import { inventorySettings } from './merchant-inventory.ts';
import { createPerplexityOfferSource, createShoppingOfferSource } from './engine/offers.ts';
import { withRetailerObservations } from './research-retailers.ts';
import { retailerSnapshots, retailerSnapshotsForMarkets } from './retailer-snapshots.ts';
import type { LocalComparison } from './app.ts';
import { createComparisonAdvisor } from './comparison-ai.ts';
import { createLiveComparison, fixtureComparison } from './comparison.ts';
import type { SourceMode } from './contract.ts';

export function comparisonSettings(env: NodeJS.ProcessEnv, mode: SourceMode, local: boolean): LocalComparison | undefined {
  const comparison = env.COMPARISON_MODE || (local && mode === 'fixture' ? 'fixture' : 'off');
  const advisor = env.COMPARISON_AI || 'off';
  if (advisor !== 'off' && advisor !== 'claude') throw new Error('COMPARISON_AI must be off or claude');
  if (comparison !== 'off' && comparison !== 'fixture' && comparison !== 'live') {
    throw new Error('COMPARISON_MODE must be off, fixture or live');
  }
  if (advisor === 'claude' && comparison !== 'live') throw new Error('COMPARISON_AI requires COMPARISON_MODE=live');
  if (comparison === 'off') return undefined;
  if (!local || comparison !== mode) throw new Error('Research requires loopback and COMPARISON_MODE matching DEALS_MODE');
  if (comparison === 'fixture') return { mode: 'fixture', lookup: fixtureComparison };
  const provider = env.COMPARISON_PROVIDER || 'perplexity';
  if (provider !== 'perplexity' && provider !== 'serper') throw new Error('COMPARISON_PROVIDER must be perplexity or serper');
  const setting = provider === 'perplexity' ? 'PERPLEXITY_API_KEY' : 'SERPER_API_KEY';
  const key = env[setting]?.trim();
  if (!key) throw new Error(`${setting} is required for live comparison`);
  return {
    mode: 'live',
    provider,
    offers: provider === 'perplexity' ? createPerplexityOfferSource(key) : createShoppingOfferSource(key),
    sellers: { inventory: inventorySettings(env, local) },
    snapshots: retailerSnapshots,
    lookup: withRetailerObservations(createLiveComparison(key, { provider }), retailerSnapshotsForMarkets),
    ...(advisor === 'claude' ? { recommend: createComparisonAdvisor() } : {}),
  };
}
