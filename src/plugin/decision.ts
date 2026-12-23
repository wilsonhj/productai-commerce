import { catalogSearch, modelRelation } from '../models.ts';
import { reconcileSellers } from '../reader/discovery-stock.js';
import { stockKey } from '../reader/stock.js';
import { parseInput, PluginError, type Ref } from './contract.ts';
import { estimate, sellerHolds, sellerRelation } from './costs.ts';
import type { Decide, Decision, Evidence, Summarize, Workspace } from './ports.ts';

type Source = Decision['sources'][number];

function resolve(workspace: Workspace, ref: Ref): Source {
  const run = workspace.runs.find(r => r.runId === ref.runId);
  if (!run || run.state === 'unavailable') throw new PluginError('not_found');
  const source = run.sources.find(s => s.evidence.some(e => e.optionId === ref.optionId));
  if (source?.status === 'pending') throw new PluginError('pending');
  const evidence = source?.evidence.find(e => e.optionId === ref.optionId);
  if (!evidence || source?.status !== 'ok') throw new PluginError('not_found');
  if (evidence.kind === 'rate' && !(run.input.sources.rates && source.key === 'rates')) throw new PluginError('invalid_input');
  return { ref, item: run.item, evidence };
}

function sellerRows(workspace: Workspace) {
  const rows: Source[] = [];
  for (const { item, runId, state, sources } of workspace.runs) {
    if (state === 'unavailable') continue;
    for (const source of sources) {
      if (source.status !== 'ok') continue;
      for (const evidence of source.evidence) {
        if (evidence.kind === 'seller' && evidence.optionId) {
          rows.push({ item, ref: { runId, optionId: evidence.optionId }, evidence });
        }
      }
    }
  }
  return rows;
}

// The local reader retires prices in place. Compare copies, one pair at a time
// so we can cite the observation that retired a selection without replacing it.
function copyRow(e: Evidence, url: string, currency = e.currency) {
  return { url, sku: e.sku ?? e.destination, unitId: e.unitId, currency,
    checkedAt: e.observedAt, stock: e.stock, priceCents: e.priceCents, superseded: false };
}

function superseding(selected: Evidence, rows: Source[]) {
  const { destination, merchant, sku, unitId, currency, market } = selected;
  if (!destination || !merchant) return;
  return rows.filter(({ evidence: other }) => {
    // A sellout may carry no price, and so no currency. Its market must then agree.
    const soldOut = other.currency === null && other.stock === 'out_of_stock' && other.market === market;
    if (selected === other || !other.destination || other.currency !== currency && !soldOut
      || other.merchant !== merchant || other.unitId !== unitId) return false;
    const sameSku = sku && sku.toLowerCase() === other.sku?.toLowerCase();
    if (!sameSku && stockKey(other.destination) !== stockKey(destination)) return false;
    // The reader matches by host. Use a common page key for this merchant's
    // SKU across subdomains, preserving both original URLs in the evidence.
    const row = copyRow(selected, destination);
    reconcileSellers([{ listings: [row, copyRow(other, destination, currency)] }]);
    if (row.superseded) return true;
    // The worksheet detects tied stock and price conflicts. Here the same
    // page or SKU may also have contradictory condition or model evidence.
    return Date.parse(other.observedAt) === Date.parse(selected.observedAt)
      && (other.condition !== selected.condition || other.match !== selected.match
        || sellerRelation(selected, other) === 'alternative');
  }).sort((a, b) => Date.parse(b.evidence.observedAt) - Date.parse(a.evidence.observedAt)
    || Number(b.evidence.stock === 'out_of_stock') - Number(a.evidence.stock === 'out_of_stock'))[0];
}

function requested({ item, evidence: e }: Source): Decision['relation'] {
  if (e.kind !== 'seller') return 'unresolved';
  const condition = item.condition === 'open-box' ? 'open_box' : item.condition;
  if (condition !== 'any' && e.condition !== 'unspecified' && condition !== e.condition) return 'alternative';
  if (item.market !== e.market || item.currency !== e.currency) return 'unresolved';
  if (item.partNumber && item.partNumber.toLowerCase() !== e.mpn?.toLowerCase()) return e.mpn ? 'alternative' : 'unresolved';
  if (item.variant && item.variant.toLowerCase() !== e.variant?.toLowerCase()) return e.variant ? 'alternative' : 'unresolved';
  const model = catalogSearch(item.name)?.model;
  if (model === 'nord-electro-7-hp' && (!e.title || modelRelation(e.title, model) !== 'matching_title')) return 'alternative';
  if (e.condition === 'unspecified') return 'unresolved';
  return e.match;
}

function guidance(sources: Source[], reasons: string[]) {
  const regional = sources.some(s => s.item.market !== sources[0].item.market);
  const sony = sources.some(s => s.item.market === 'JP' && (s.evidence.mpn === 'ILCE-7M5'
    || catalogSearch(s.item.name)?.model === 'sony-a7-v'));
  const nord = sources.some(s => catalogSearch(s.item.name)?.model === 'nord-electro-7-hp');
  const notes = [];
  if (sony) notes.push('Check the Japan domestic model for Japanese-only menus, warranty coverage and shipping.');
  if (nord) notes.push('A store SKU is seller-specific. Check HP hammer action, shipping and price-match eligibility.');
  if (regional && !sony) notes.push('Confirm regional compatibility, warranty coverage and shipping.');
  const refresh = reasons.some(r => r.includes('stock') || ['sold_out', 'superseded', 'price_changed', 'conflict'].includes(r));
  if (reasons.includes('sold_out')) notes.push('The seller reported a sellout for a selected unit.');
  else if (reasons.includes('price_changed')) notes.push('The seller listed a different price in a later check.');
  else if (reasons.includes('conflict')) notes.push('Seller observations at the same time disagree.');
  if (reasons.includes('lead')) notes.push('Search leads cannot establish stock or identity.');
  const topUnknown = refresh ? 'Current stock and price for the selected unit'
    : reasons.includes('alternative') ? 'Suitability of the different configurations or conditions'
    : reasons.includes('unresolved') ? 'Exact model, variant and condition'
    : reasons.includes('missing_price') ? 'Current listed price'
    : reasons.includes('pending_costs') ? 'Exchange rate and applicable charges'
    : 'Final delivered price and seller terms';
  const nextCheck = refresh ? 'Select a current in-stock observation from the seller.'
    : reasons.includes('alternative') ? 'Review which configuration and condition meet your needs.'
    : reasons.includes('unresolved') ? 'Verify the manufacturer identifier, exact configuration and condition with the seller.'
    : reasons.includes('pending_costs') ? 'Review the rate and charges. Enter zero only for known zero amounts.'
    : 'Review the dated listings, condition, stock and final delivered price with each seller.';
  return { notes, topUnknown, nextCheck };
}

function chargeName(key: string) {
  if (key === 'fxBps') return 'card FX fee percentage';
  if (key === 'vatBps') return 'included VAT percentage';
  if (key === 'rate') return 'a dated exchange rate';
  if (key.endsWith('Other')) return key.replace('Other', ' handling and other fees');
  return key.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase());
}

export const decide: Decide = (workspace, raw, now) => {
  if (!(now < workspace.expiresAt)) throw new PluginError('expired');
  const { selections, estimate: charges } = parseInput('compare', raw);
  const selected = selections.map(ref => resolve(workspace, ref));
  if (charges && selected.some(s => s.evidence.kind !== 'seller')) throw new PluginError('invalid_input');
  const sources = [...selected];
  const exclusions: Decision['exclusions'] = [];
  const rows = sellerRows(workspace);
  const baseline = selections[0];
  let relation: Decision['relation'] = 'match';
  for (const [index, source] of selected.entries()) {
    const { ref, evidence } = source;
    const holds = new Set(evidence.kind === 'seller' ? sellerHolds(evidence, now) : [evidence.kind]);
    const replacement = evidence.kind === 'seller' && superseding(evidence, rows);
    if (replacement) {
      const update = replacement.evidence;
      holds.add(Date.parse(update.observedAt) > now ? 'future_stock'
        : update.stock === 'out_of_stock' ? 'sold_out'
        : Date.parse(update.observedAt) === Date.parse(evidence.observedAt) ? 'conflict'
        : update.priceCents !== evidence.priceCents ? 'price_changed' : 'superseded');
      if (!sources.some(s => s.evidence === update)) sources.push(replacement);
    }
    const relations = [requested(source)];
    for (const prior of selected.slice(0, index)) relations.push(sellerRelation(prior.evidence, evidence));
    for (const result of relations) {
      if (result === 'match') continue;
      if (result === 'alternative' || relation === 'match') relation = result;
      holds.add(result);
    }
    for (const reason of holds) exclusions.push({ ref, reason });
  }

  const reasons = [...new Set(exclusions.map(e => e.reason))];
  const rate = charges?.rate?.source === 'ecb' ? resolve(workspace, charges.rate.ref) : undefined;
  if (rate) {
    if (rate.evidence.kind !== 'rate') throw new PluginError('invalid_input');
    sources.push(rate);
  }
  const costs = charges && estimate([selected[0].evidence, selected[1].evidence], charges, now, rate?.evidence, reasons);
  if (costs) reasons.push(costs.state === 'pending' ? 'pending_costs' : 'estimated');
  if (!reasons.length) reasons.push('listed_only');
  const decision = !selected.some(s => ['seller', 'lead'].includes(s.evidence.kind)) ? 'unavailable'
    : exclusions.length || costs?.state === 'pending' ? 'incomplete' : 'review';
  const { notes, topUnknown, nextCheck } = guidance(selected, reasons);
  const summary = [
    decision === 'unavailable' ? 'No product listings available.'
      : decision === 'incomplete' ? 'Comparison incomplete.' : 'Review the selected listings.',
    relation === 'alternative' ? 'Compare these as alternatives.' : '',
    costs?.state === 'estimated' ? 'Totals are estimates only.' : '',
    costs?.missing.length ? 'The estimate still needs ' + costs.missing.map(chargeName).join(', ') + '.' : '',
    costs?.invalid.includes('duty') ? 'Import duty does not apply within one market.' : '',
    costs?.invalid.includes('vatBps') ? 'The import VAT adjustment does not apply within one market.' : '',
    costs?.invalid.includes('fxBps') ? 'A card FX fee does not apply when both prices use the same currency.' : '',
    costs?.invalid.includes('rate') ? 'The exchange rate is invalid or out of date.' : '',
    ...notes, nextCheck,
  ].filter(Boolean).join(' ');
  return { version: 1, summary, baseline, relation, decision, reasons, exclusions, sources,
    ...(costs && { estimate: costs }), topUnknown, nextCheck };
};

export const summarize: Summarize = (workspace, comparisonId, now) => {
  if (!(now < workspace.expiresAt)) throw new PluginError('expired');
  const saved = workspace.comparisons.find(c => c.comparisonId === comparisonId);
  if (!saved) throw new PluginError('not_found');
  return { ...decide(workspace, saved.input, now), comparisonId };
};
