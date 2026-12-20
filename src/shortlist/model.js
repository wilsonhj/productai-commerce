// @ts-check

/** @typedef {'met' | 'unmet' | 'unverified'} Status */
/** @typedef {{id: string, label: string, priority: 'required' | 'optional', question: string}} Requirement */
/** @typedef {{label: string, observedAt: string, note: string, url?: string}} Evidence */
/** @typedef {{requirementId: string, status: Status, value: string, reason: string, evidence?: Evidence, question?: string}} Observation */
/** @typedef {{id: string, name: string, partNumber: string, configuration: string, includedItems: string[]}} HardwareGroup */
/** @typedef {{name: string, storeId: string, unitId?: string}} Seller */
/** @typedef {{name: string, note: string}} Accessory */
/**
 * @typedef {object} Candidate
 * @property {string} id
 * @property {string} caseId
 * @property {string} hardwareGroupId
 * @property {'new' | 'open-box'} condition
 * @property {Seller} [seller]
 * @property {Accessory[]} requiredAccessories
 * @property {Observation[]} observations
 */
/**
 * @typedef {object} Shortlist
 * @property {1} version
 * @property {string} id
 * @property {string} title
 * @property {Requirement[]} requirements
 * @property {HardwareGroup[]} hardwareGroups
 * @property {Candidate[]} candidates
 * @property {string | null} baselineCandidateId
 */
/**
 * @typedef {object} ShortlistInput
 * @property {string} id
 * @property {string} title
 * @property {Requirement[]} [requirements]
 * @property {HardwareGroup[]} [hardwareGroups]
 * @property {Candidate[]} [candidates]
 * @property {string | null} [baselineCandidateId]
 */

/** @param {string} value @param {string} field */
function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${field}`);
}

/** @param {string[]} values @param {string} field */
function assertUnique(values, field) {
  if (new Set(values).size !== values.length) throw new Error(`Duplicate ${field}`);
}

/** @param {HardwareGroup[]} groups */
function validateHardwareGroups(groups) {
  for (const group of groups) {
    requireText(group.id, 'hardware group ID');
    requireText(group.name, 'hardware name');
    requireText(group.partNumber, 'hardware part number');
    requireText(group.configuration, 'hardware configuration');
    for (const item of group.includedItems) requireText(item, 'included item');
  }
  assertUnique(groups.map(group => group.id), 'hardware group ID');
  assertUnique(groups.map(group => group.partNumber.trim().toUpperCase()), 'hardware part number');
}

/** @param {Candidate} candidate */
function variantKey(candidate) {
  const { seller } = candidate;
  if (candidate.condition === 'open-box' && seller?.unitId) {
    return JSON.stringify(['unit', seller.storeId.trim(), seller.unitId.trim()]);
  }
  return JSON.stringify([candidate.hardwareGroupId, candidate.condition]);
}

/** @param {string} timestamp */
function hasObservationDate(timestamp) {
  const match = /^(\d{4}-\d{2}-(\d{2}))T(?:[01]\d|2[0-3]):\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(timestamp);
  if (!match || !Number.isFinite(Date.parse(timestamp))) return false;
  // Date.parse can normalize an impossible day to the next month.
  return new Date(match[1]).getUTCDate() === Number(match[2]);
}

/** @param {Observation} observation @param {Requirement[]} requirements */
function validateObservation(observation, requirements) {
  if (!requirements.some(requirement => requirement.id === observation.requirementId)) {
    throw new Error('Unknown observation requirement');
  }
  if (!['met', 'unmet', 'unverified'].includes(observation.status)) {
    throw new Error('Unsupported observation status');
  }
  requireText(observation.value, 'observation value');
  requireText(observation.reason, 'observation reason');
  const { evidence } = observation;
  if (!evidence) {
    if (observation.status !== 'unverified') throw new Error('A definitive observation needs evidence');
    return;
  }
  requireText(evidence.label, 'evidence source');
  requireText(evidence.note, 'evidence note');
  if (!hasObservationDate(evidence.observedAt)) {
    throw new Error('Observation needs dated evidence with a time zone');
  }
}

/** @param {Shortlist} shortlist */
function validateCandidates({ candidates, hardwareGroups, requirements, baselineCandidateId }) {
  assertUnique(candidates.map(candidate => candidate.id), 'candidate ID');
  assertUnique(candidates.map(candidate => candidate.caseId), 'case ID');

  for (const candidate of candidates) {
    requireText(candidate.id, 'candidate ID');
    requireText(candidate.caseId, 'case ID');
    if (!hardwareGroups.some(group => group.id === candidate.hardwareGroupId)) {
      throw new Error('Unknown candidate hardware group');
    }
    if (candidate.condition !== 'new' && candidate.condition !== 'open-box') {
      throw new Error('Unsupported candidate condition');
    }
    if (candidate.seller) {
      requireText(candidate.seller.name, 'seller name');
      requireText(candidate.seller.storeId, 'seller store ID');
      if (candidate.seller.unitId !== undefined) requireText(candidate.seller.unitId, 'seller unit ID');
    }
    for (const accessory of candidate.requiredAccessories) {
      requireText(accessory.name, 'required accessory name');
      requireText(accessory.note, 'required accessory note');
    }
    assertUnique(candidate.observations.map(observation => observation.requirementId), 'requirement observation');
    for (const observation of candidate.observations) {
      validateObservation(observation, requirements);
    }
  }
  assertUnique(candidates.map(variantKey), 'configuration variant or seller unit');
  if (baselineCandidateId !== null && !candidates.some(candidate => candidate.id === baselineCandidateId)) {
    throw new Error('Unknown baseline candidate');
  }
}

/** @param {ShortlistInput} input @returns {Shortlist} */
export function createShortlist(input) {
  const { id, title, requirements = [], hardwareGroups = [], candidates = [], baselineCandidateId } = structuredClone(input);
  requireText(id, 'decision ID');
  requireText(title, 'decision title');
  assertUnique(requirements.map(requirement => requirement.id), 'requirement ID');
  for (const requirement of requirements) {
    requireText(requirement.id, 'requirement ID');
    requireText(requirement.label, 'requirement label');
    requireText(requirement.question, 'requirement question');
    if (requirement.priority !== 'required' && requirement.priority !== 'optional') {
      throw new Error('Unsupported requirement priority');
    }
  }
  validateHardwareGroups(hardwareGroups);
  /** @type {Shortlist} */
  const shortlist = {
    version: 1,
    id,
    title,
    requirements,
    hardwareGroups,
    candidates,
    baselineCandidateId: baselineCandidateId ?? candidates[0]?.id ?? null,
  };
  validateCandidates(shortlist);
  return shortlist;
}

/** @param {Shortlist} shortlist @param {Candidate} candidate @param {HardwareGroup} [hardwareGroup] @returns {Shortlist} */
export function addCandidate(shortlist, candidate, hardwareGroup) {
  let hardwareGroups = shortlist.hardwareGroups;
  if (hardwareGroup) {
    if (hardwareGroup.id !== candidate.hardwareGroupId) throw new Error('Candidate must reference the supplied hardware group');
    hardwareGroups = [...hardwareGroups, structuredClone(hardwareGroup)];
    validateHardwareGroups(hardwareGroups);
  }
  const next = {
    ...shortlist,
    hardwareGroups,
    candidates: [...shortlist.candidates, structuredClone(candidate)],
    baselineCandidateId: shortlist.baselineCandidateId ?? candidate.id,
  };
  validateCandidates(next);
  return next;
}

/** @param {Shortlist} shortlist @param {string} candidateId */
function requireCandidate(shortlist, candidateId) {
  if (!shortlist.candidates.some(candidate => candidate.id === candidateId)) throw new Error('Unknown candidate');
}

/** @param {Shortlist} shortlist @param {string} candidateId @returns {Shortlist} */
export function pinBaseline(shortlist, candidateId) {
  requireCandidate(shortlist, candidateId);
  return { ...shortlist, baselineCandidateId: candidateId };
}

/** @param {Shortlist} shortlist @param {string} candidateId @returns {Shortlist} */
export function removeCandidate(shortlist, candidateId) {
  requireCandidate(shortlist, candidateId);
  const candidates = shortlist.candidates.filter(candidate => candidate.id !== candidateId);
  const baselineCandidateId = shortlist.baselineCandidateId === candidateId
    ? candidates[0]?.id ?? null
    : shortlist.baselineCandidateId;
  return { ...shortlist, candidates, baselineCandidateId };
}

/** @param {Shortlist} shortlist @returns {Shortlist} */
export function clearCandidates(shortlist) {
  return { ...shortlist, candidates: [], baselineCandidateId: null };
}

/** @typedef {{candidateId: string, status: Status, value: string, reason: string, evidence: Evidence | null, question: string | null}} Cell */
/** @typedef {{requirement: Requirement, cells: Cell[], different: boolean}} Row */
/** @typedef {{candidate: Candidate, hardware: HardwareGroup, fit: Status}} ComparedCandidate */
/** @typedef {{state: 'empty' | 'single' | 'comparison', baselineCandidateId: string | null, candidates: ComparedCandidate[], rows: Row[]}} Comparison */

/** @param {Candidate} candidate @param {Requirement} requirement @returns {Cell} */
function observationCell(candidate, requirement) {
  const observation = candidate.observations.find(entry => entry.requirementId === requirement.id);
  const status = observation?.status ?? 'unverified';
  return {
    candidateId: candidate.id,
    status,
    value: observation?.value ?? 'Unknown',
    reason: observation?.reason ?? 'No observation has been recorded for this configuration.',
    evidence: observation?.evidence ?? null,
    question: status === 'unverified' ? observation?.question?.trim() || requirement.question : null,
  };
}

/** @param {Cell[]} requiredCells @returns {Status} */
function requiredFit(requiredCells) {
  if (requiredCells.some(cell => cell.status === 'unmet')) return 'unmet';
  if (requiredCells.length > 0 && requiredCells.every(cell => cell.status === 'met')) return 'met';
  return 'unverified';
}

/**
 * @param {Shortlist} shortlist
 * @param {{onlyDifferences?: boolean, candidateIds?: string[], requirementIds?: string[]}} [options]
 * @returns {Comparison}
 */
export function compareShortlist(shortlist, { onlyDifferences, candidateIds, requirementIds } = {}) {
  const { baselineCandidateId } = shortlist;
  if (candidateIds) {
    assertUnique(candidateIds, 'selected candidate ID');
    for (const id of candidateIds) requireCandidate(shortlist, id);
  }
  if (requirementIds) {
    assertUnique(requirementIds, 'selected requirement ID');
    for (const id of requirementIds) {
      if (!shortlist.requirements.some(requirement => requirement.id === id)) throw new Error('Unknown requirement');
    }
  }
  const baseline = shortlist.candidates.find(candidate => candidate.id === baselineCandidateId);
  if (!baseline) return { state: 'empty', baselineCandidateId: null, candidates: [], rows: [] };

  const visible = [baseline, ...shortlist.candidates.filter(candidate =>
    candidate.id !== baseline.id && (!candidateIds || candidateIds.includes(candidate.id)),
  )];
  const active = shortlist.requirements.filter(requirement => !requirementIds || requirementIds.includes(requirement.id));
  const required = active.filter(requirement => requirement.priority === 'required');
  const ordered = [...required, ...active.filter(requirement => requirement.priority === 'optional')];
  const rows = ordered.map(requirement => {
    const cells = visible.map(candidate => observationCell(candidate, requirement));
    const [reference, ...others] = cells;
    const different = others.some(cell => cell.status !== reference.status || cell.value !== reference.value);
    return { requirement, cells, different };
  });
  const requiredRows = rows.slice(0, required.length);
  return {
    state: visible.length === 1 ? 'single' : 'comparison',
    baselineCandidateId,
    candidates: visible.map((candidate, index) => {
      const hardware = shortlist.hardwareGroups.find(group => group.id === candidate.hardwareGroupId);
      if (!hardware) throw new Error('Unknown candidate hardware group');
      return { candidate, hardware, fit: requiredFit(requiredRows.map(row => row.cells[index])) };
    }),
    rows: onlyDifferences && visible.length > 1 ? rows.filter(row => row.different) : rows,
  };
}
