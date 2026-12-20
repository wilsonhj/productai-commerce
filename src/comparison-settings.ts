import { inventorySettings } from './merchant-inventory.ts';
import { createPerplexityOfferSource, createShoppingOfferSource } from './engine/offers.ts';
import { withRetailerObservations } from './research-retailers.ts';
import { retailerSnapshots, retailerSnapshotsForMarkets } from './retailer-snapshots.ts';
import type { LocalComparison } from './app.ts';
import type { SourceMode } from './contract.ts';
import { createComparisonAdvisor } from './comparison-ai.ts';
import { createLiveComparison, fixtureComparison } from './comparison.ts';

export function comparisonSettings(env: NodeJS.ProcessEnv, mode: SourceMode, local: boolean): LocalComparison | undefined {
  const research = env.COMPARISON_MODE || (local && mode === 'fixture' ? 'fixture' : 'off');
  const ai = env.COMPARISON_AI || 'off';
  if (ai !== 'off' && ai !== 'claude') throw new Error('COMPARISON_AI must be off or claude');
  if (research !== 'off' && research !== 'fixture' && research !== 'live') {
    throw new Error('COMPARISON_MODE must be off, fixture or live');
  }
  if (ai !== 'off' && research !== 'live') throw new Error('COMPARISON_AI requires COMPARISON_MODE=live');
  if (research === 'off') return undefined;
  if (!local || research !== mode) throw new Error('Research requires loopback and COMPARISON_MODE matching DEALS_MODE');
  if (research === 'fixture') return { mode: research, lookup: fixtureComparison };
  const provider = env.COMPARISON_PROVIDER || 'perplexity';
  if (provider !== 'perplexity' && provider !== 'serper') throw new Error('COMPARISON_PROVIDER must be perplexity or serper');
  const setting = provider === 'perplexity' ? 'PERPLEXITY_API_KEY' : 'SERPER_API_KEY';
  const key = env[setting]?.trim();
  if (!key) throw new Error(`${setting} is required for live comparison`);
  return {
    mode: research,
    provider,
    offers: provider === 'perplexity' ? createPerplexityOfferSource(key) : createShoppingOfferSource(key),
    sellers: { inventory: inventorySettings(env, local) },
    snapshots: retailerSnapshots,
    lookup: withRetailerObservations(createLiveComparison(key, { provider }), retailerSnapshotsForMarkets),
    ...(ai === 'claude' ? { recommend: createComparisonAdvisor() } : {}),
  };
}
