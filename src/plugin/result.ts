import { isDeepStrictEqual } from 'node:util';
import { offerRequest } from '../engine/offers.ts';
import {
  atomicClaim, parseOutput, PluginError,
  type CompareInput, type Comparison, type Inputs, type Operation, type Outputs, type Preview, type PreviewInput,
} from './contract.ts';

type Check = Preview['operations'][number];

function matchesPreview(input: PreviewInput, result: Preview, origin: string) {
  const { item } = result;
  if (new URL(result.reviewUrl).origin !== origin || item.market !== input.item.market
      || item.condition !== input.item.condition || item.name !== input.item.name
      || item.variant !== input.item.variant || item.partNumber !== input.item.partNumber
      || !isDeepStrictEqual(input.criteria, result.criteria)) return false;

  // Disabled checks must still describe the requested fields. Only seller
  // checks can repeat, once for each distinct page named in the preview.
  const { search, sellers, rates, truth, merchant } = input.sources;
  const expected = new Map<Check['action'], Pick<Check, 'provider' | 'method' | 'fields'>>();
  if (search) {
    const { name, partNumber, variant, condition, market: country, currency } = item;
    const text = [name, partNumber, variant, condition === 'any' ? '' : condition].filter(Boolean).join(' ');
    const { fields } = offerRequest('perplexity', { text, partNumber, country, currency });
    expected.set('search', { provider: 'perplexity', method: 'POST', fields });
  }
  if (rates) expected.set('rates', { provider: 'ecb', method: 'GET', fields: {} });
  if (truth) {
    const fields = truth.kind === 'follow_up' ? { ref: truth.ref }
      : truth.kind === 'guidance' ? { category: truth.category }
      : { claim: atomicClaim(input), ...(truth.category && { category: truth.category }) };
    expected.set(truth.kind, { provider: 'axioms', method: 'POST', fields });
  }
  if (merchant) {
    const fields = { merchant: merchant.domain };
    expected.set('merchant', { provider: 'simplycodes', method: 'POST', fields: { ...fields, limit: 3 } });
    if (merchant.verify) expected.set('verification', { provider: 'simplycodes', method: 'POST', fields });
  }

  const pages = new Set<string | null>();
  for (const { action, provider, method, fields, url } of result.operations) {
    if (action === 'seller') {
      if (!sellers || provider !== 'seller' || method !== 'GET' || Object.keys(fields).length || pages.has(url)) return false;
      pages.add(url);
    } else {
      if (!isDeepStrictEqual(expected.get(action), { provider, method, fields })) return false;
      expected.delete(action);
    }
  }
  if (expected.size || sellers && !pages.size || pages.has(null) && pages.size !== 1) return false;
  const setup = new Set(result.setup.map(s => s.provider));
  return setup.size === result.setup.length
    && result.setup.every(s => result.operations.some(op => op.provider === s.provider && op.available));
}

function matchesComparison({ selections, estimate }: CompareInput, result: Comparison) {
  const { baseline, sources } = result;
  if (!isDeepStrictEqual(baseline, selections[0]) || !isDeepStrictEqual(estimate, result.estimate?.charges)) return false;
  if (sources.some(({ ref, evidence }) => evidence.optionId !== ref.optionId)) return false;
  if (!selections.every((ref, i) => isDeepStrictEqual(ref, sources[i]?.ref)
      && (!estimate || sources[i].evidence.kind === 'seller'))) return false;
  if (result.exclusions.some(({ ref }) => !selections.some(selected => isDeepStrictEqual(ref, selected)))) return false;

  // The decision engine appends newer seller observations that invalidate
  // selected listings, followed by the requested ECB observation, if any.
  const witnesses = sources.slice(selections.length);
  if (estimate?.rate?.source === 'ecb') {
    const rate = witnesses.pop();
    if (rate?.evidence.kind !== 'rate' || !isDeepStrictEqual(rate.ref, estimate.rate.ref)) return false;
  }
  return witnesses.every(({ evidence }) => evidence.kind === 'seller');
}

// Bind the validated public shape to this request before returning it over any transport.
export function parseResult<K extends Operation>(op: K, input: Inputs[K], raw: unknown, origin: string): Outputs[K] {
  const result = parseOutput(op, raw);
  if ('item' in input && 'reviewUrl' in result && !matchesPreview(input, result, origin)
      || 'selections' in input && 'baseline' in result && !matchesComparison(input, result)
      || 'previewId' in input && 'previewId' in result && result.previewId !== input.previewId
      || 'comparisonId' in input && 'comparisonId' in result && result.comparisonId !== input.comparisonId) {
    throw new PluginError('invalid_output');
  }
  return result;
}
