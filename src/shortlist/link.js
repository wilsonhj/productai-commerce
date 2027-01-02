// Addresses that open the shortlist on a guide's model or on a shared comparison. They hold public catalog
// IDs and fixed choices only. Every value is matched against the page's own lists, and nothing else is read.

/** The seller-check choices an address can carry. The first of each is the default. */
const choices = { condition: ['new', 'open-box'], market: ['US', 'DE', 'GB', 'CA'], fulfillment: ['shipping', 'pickup'] };

/** @param {URLSearchParams} query */
function picker(query) {
  const report = { adjusted: false };
  /** @param {keyof typeof choices} name */
  const pick = name => {
    const values = query.getAll(name);
    if (values.length === 1 && choices[name].includes(values[0])) return values[0];
    if (values.length) report.adjusted = true;
    return choices[name][0];
  };
  return { pick, report };
}

/**
 * What a guide's link asks for, from its model ID and optional choices. Null without a model. A choice this
 * page does not offer becomes the default and is reported.
 * @param {string} search
 * @param {{id: string, decision: import('./model.js').Shortlist}[]} groups
 */
export function readHandoff(search, groups) {
  const query = new URLSearchParams(search);
  const models = query.getAll('model');
  if (!models.length) return null;
  const [cardId] = models;
  const group = models.length === 1 && groups.find(({ decision }) => decision.candidates.some(c => c.hardwareGroupId === cardId));
  if (!group) return { unknown: true };
  const { pick, report } = picker(query);
  return { groupId: group.id, cardId, condition: pick('condition'), market: pick('market'), intent: pick('fulfillment'), ...report };
}

/** @typedef {{candidateId: string, market: string, intent: string}} SellerChoice */
/** @typedef {{candidateIds: string[], baselineCandidateId: string, hiddenRequirementIds: string[], onlyDifferences: boolean, peerId?: string | null}} Shared */

/**
 * The query for a comparison, baseline first. Choices left at their defaults stay out. Requirements the
 * shopper turned off are kept, because they change which products fit. `peerId` is the product a narrow
 * screen shows beside the baseline, when it is not the usual one.
 * @param {Shared} comparison
 * @param {SellerChoice} [seller]
 */
export function comparisonQuery({ candidateIds, baselineCandidateId, hiddenRequirementIds, onlyDifferences, peerId }, seller) {
  /** @param {string[]} ids */
  const list = ids => ids.map(encodeURIComponent).join(',');
  const parts = ['compare=' + list([baselineCandidateId, ...candidateIds.filter(id => id !== baselineCandidateId)])];
  if (hiddenRequirementIds.length) parts.push('without=' + list(hiddenRequirementIds));
  if (onlyDifferences) parts.push('differences=only');
  if (peerId) parts.push('beside=' + encodeURIComponent(peerId));
  if (seller && seller.candidateId !== baselineCandidateId) parts.push('check=' + encodeURIComponent(seller.candidateId));
  if (seller && seller.market !== choices.market[0]) parts.push('market=' + encodeURIComponent(seller.market));
  if (seller && seller.intent !== choices.fulfillment[0]) parts.push('fulfillment=' + encodeURIComponent(seller.intent));
  return parts.join('&');
}

/**
 * The comparison an address describes, or null when it describes none. `partial` says something in it is
 * not available here, so the page never passes the rest off as the whole.
 * @param {string} search
 * @param {{id: string, decision: import('./model.js').Shortlist}[]} groups
 */
export function readComparison(search, groups) {
  const query = new URLSearchParams(search);
  if (!query.has('compare')) return null;
  let partial = false;
  /** @param {string} name */
  const one = name => {
    const [value = null, ...repeated] = query.getAll(name);
    if (repeated.length) partial = true;
    return value;
  };
  /** @param {string} name */
  const ids = name => [...new Set((one(name) ?? '').split(',').filter(Boolean))];
  const asked = ids('compare');
  /** @param {{decision: import('./model.js').Shortlist}} group @param {string} id */
  const lists = ({ decision }, id) => decision.candidates.some(candidate => candidate.id === id);
  const first = asked.find(id => groups.some(group => lists(group, id)));
  const group = first !== undefined && groups.find(entry => lists(entry, first));
  if (!group) return { unknown: true };
  const candidateIds = asked.filter(id => lists(group, id));
  const without = ids('without');
  const hiddenRequirementIds = without.filter(id => group.decision.requirements.some(requirement => requirement.id === id));
  const differences = one('differences');
  const onlyDifferences = differences === 'only';
  const beside = one('beside');
  const peerId = beside && candidateIds.slice(1).includes(beside) ? beside : null;
  const check = one('check');
  const { pick, report } = picker(query);
  const seller = {
    candidateId: check && candidateIds.includes(check) ? check : candidateIds[0], market: pick('market'), intent: pick('fulfillment'),
  };
  partial ||= report.adjusted || candidateIds.length < asked.length || hiddenRequirementIds.length < without.length
    || (differences !== null && !onlyDifferences) || beside !== peerId || (check !== null && check !== seller.candidateId);
  return { groupId: group.id, candidateIds, hiddenRequirementIds, onlyDifferences, peerId, seller, partial };
}
