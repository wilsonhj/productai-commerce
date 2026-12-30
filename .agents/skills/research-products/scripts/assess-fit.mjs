// Compare normalized evidence at the supplied instant. Only IDs and findings leave the evaluator.
import { parse } from 'tldts';
import { z } from 'zod';
import { personalDetail } from '../../../../src/engine/privacy.ts';
import { assessMultiUse } from './multi-use.mjs';

const privateMarker = /(?:^|[\W_])(?:bearer|(?:access|auth|refresh|client|csrf|id)?(?:token|secret)|(?:user)?password|passwd|pwd|ssn|api[ _-]?key|sessions?|phpsessid|user[ _-]?name|accounts?|(?:j?session|user|account|order|profile)[ _-]?id)(?=$|[\W_])/i;
// The same words at the end of a joined name, such as deviceToken or APIToken, but not 1Password.
const joinedMarker = /\p{L}(?:Token|Secret|Password|(?:Session|User|Account|Order|Profile)Id)(?!\p{L})/u;
const marked = value => privateMarker.test(value) || joinedMarker.test(value);
const detail = value => marked(value) ? 'a word used for accounts or secrets'
  : /(?<!\d)\d{3}\p{Pd}\d{2}\p{Pd}\d{4}(?!\d)/u.test(value) ? 'a government identity number' : personalDetail(value);

// Why a citation is refused, in fixed words that never repeat any of it. Null means it is usable.
function refusal(value) {
  if (!isText(value)) return 'blank, untrimmed or control characters';
  if (value.length > 2000) return 'longer than 2,000 characters';
  if (!/^https:\/\//i.test(value)) {
    const label = value.normalize('NFKC');
    // A colon needs a space after it, so a drive letter or a link scheme is not a title.
    if (!/^(?:[\p{L}\p{M}\p{N} .,'’"“”()\[\]_&\p{Pd}]|:(?= ))+$/u.test(label) || !/[\p{L}\p{N}]/u.test(label))
      return 'punctuation a label cannot contain';
    return detail(label);
  }

  // Inspect the original path before URL parsing can remove private dot segments.
  const unclean = 'not a clean public HTTPS link';
  const origin = /^https:\/\/[a-z\d][a-z\d.-]*[a-z\d](?=\/|$)/i.exec(value);
  const url = URL.parse(value);
  if (!origin || !url || /[\s\\?#@]/u.test(value)) return unclean;
  if (marked(url.hostname)) return detail(url.hostname);
  const host = parse(url.hostname);
  if (!host.domain || !(host.isIcann || ['example', 'test'].includes(host.publicSuffix))) return unclean;
  let path;
  try { path = decodeURIComponent(value.slice(origin[0].length)).normalize('NFKC'); } catch { return unclean; }
  if (/[\p{C}\\?#@%]/u.test(path)) return unclean;
  if (/\/(?:users?|customers?|profiles?|orders?)(?:\/|$)/i.test(path)) return 'a private page';
  // Only an explicit product or document segment can disambiguate a long numeric ID.
  return detail(path.replace(/\/(products?|items?|sku|manuals?|docs?|documents?|articles?)\/\d{7,}(?=\/|(?:\.(?:p|pdf|html?))?$)/gi, '/$1/sku'));
}

const isText = s => s !== '' && s === s.trim() && !/\p{C}/u.test(s);
const text = z.string().refine(isText);
const id = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const instant = z.iso.datetime().refine(s => /:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s)).transform(Date.parse);
const unit = text.refine(s => /[\p{L}%°]/u.test(s));
const scalar = z.union([z.number(), z.boolean(), text]);
const interval = z.tuple([z.number(), z.number()]).refine(([low, high]) => low <= high);
const objective = ['manufacturer', 'manual', 'measurement'];
const predicate = z.strictObject({
  id, attribute: text, op: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']), target: scalar,
  unit: unit.optional(), kind: z.enum(['objective', 'personal']).default('objective'),
});
const multiUseSchema = z.strictObject({
  version: z.literal(1),
  uses: z.array(z.strictObject({ id, must: z.array(id), prefer: z.array(id).max(4) })).min(2).max(6),
  preferences: z.array(predicate).max(24),
  weights: z.array(z.strictObject({ useId: id, points: z.int().min(1).max(100) })).min(2).max(6).optional(),
});
const inputSchema = z.strictObject({
  asOf: instant,
  candidates: z.array(z.strictObject({ id, variant: text, resolved: z.boolean() })).min(2).max(5),
  requirements: z.array(predicate),
  multiUse: multiUseSchema.optional(),
  observations: z.array(z.strictObject({
    id, candidateId: id, attribute: text, scope: z.enum(['exact', 'other']),
    source: z.enum([...objective, 'audition', 'review', 'owner', 'guidance', 'corroboration', 'dispute']),
    locator: z.string().superRefine((value, context) => {
      const reason = refusal(value);
      if (reason) context.addIssue({ code: 'custom', params: { reason } });
    }), observedAt: instant, expiresAt: instant.optional(),
    value: z.union([scalar, interval]), unit: unit.optional(), original: text.optional(),
    version: text.optional(), qualifier: text.optional(),
  })),
});

class InvalidInput extends Error {}

function distinctIds(rows, path) {
  const ids = new Set();
  for (const [i, row] of rows.entries()) {
    if (ids.has(row.id)) throw new InvalidInput(`${path}[${i}].id`);
    ids.add(row.id);
  }
  return ids;
}

function validateUses({ uses, preferences, weights }, required) {
  const useIds = distinctIds(uses, '$.multiUse.uses');
  const unassigned = distinctIds(preferences, '$.multiUse.preferences');
  for (const [i, use] of uses.entries()) {
    const at = `$.multiUse.uses[${i}]`;
    const seen = new Set();
    for (const [j, ref] of use.must.entries()) {
      if (!required.has(ref) || seen.has(ref)) throw new InvalidInput(`${at}.must[${j}]`);
      seen.add(ref);
    }
    // A mandatory check may explain several uses. A preference earns points in exactly one.
    for (const [j, ref] of use.prefer.entries()) {
      if (!unassigned.delete(ref)) throw new InvalidInput(`${at}.prefer[${j}]`);
    }
    if (weights && !use.prefer.length) throw new InvalidInput(at + '.prefer');
  }
  for (const [i, { id }] of preferences.entries()) {
    if (required.has(id) || unassigned.has(id)) throw new InvalidInput(`$.multiUse.preferences[${i}].id`);
  }
  if (weights) {
    for (const [i, { useId }] of weights.entries()) {
      if (!useIds.delete(useId)) throw new InvalidInput(`$.multiUse.weights[${i}].useId`);
    }
    if (useIds.size) throw new InvalidInput('$.multiUse.weights');
  }
}

// A reading between two strict limits must survive rounding to either endpoint.
// Test a representable midpoint because adding the tolerances can miss adjacent floats.
function noRoomBetween(a, b) {
  const middle = Number.isFinite(a + b) ? (a + b) / 2 : a / 2 + b / 2;
  return same(middle, a) || same(middle, b);
}

// A preference must tighten every requirement on its own side and leave room for those on the other side.
function narrows({ op, target }, requirements) {
  const upper = op === 'lt' || op === 'lte';
  const strict = op === 'lt' || op === 'gt';
  let tightens = false;
  for (const { op: bound, target: limit } of requirements) {
    if (op === 'eq' || bound === 'eq') return false;
    const requiredStrict = bound === 'lt' || bound === 'gt';
    if (op[0] === bound[0]) {
      // Some reading must pass the requirement and miss the preference.
      const level = requiredStrict && !strict ? noRoomBetween(target, limit) : same(target, limit);
      if (level ? requiredStrict || !strict : upper !== (target < limit)) return false;
      tightens = true;
    } else {
      const level = requiredStrict && strict ? noRoomBetween(target, limit) : same(target, limit);
      if (level ? requiredStrict || strict : upper === (target < limit)) return false;
    }
  }
  return tightens;
}

function validate(input) {
  const candidates = distinctIds(input.candidates, '$.candidates');
  const required = distinctIds(input.requirements, '$.requirements');
  distinctIds(input.observations, '$.observations');
  if (input.multiUse) validateUses(input.multiUse, required);

  // Multiple bounds on an attribute must refer to the same normalized quantity.
  const attributes = new Map();
  function validatePredicate(requirement, at) {
    const { attribute, target, kind, op, unit } = requirement;
    const previous = attributes.get(attribute);
    if ((kind === 'personal' && typeof target !== 'boolean') || (previous && typeof previous.target !== typeof target))
      throw new InvalidInput(at + '.target');
    if (typeof target !== 'number' && op !== 'eq') throw new InvalidInput(at + '.op');
    if ((typeof target === 'number') !== !!unit || (previous && previous.unit !== unit))
      throw new InvalidInput(at + '.unit');
    if (input.multiUse && previous && previous.kind !== kind) throw new InvalidInput(at + '.kind');
    attributes.set(attribute, requirement);
  }
  input.requirements.forEach((r, i) => validatePredicate(r, `$.requirements[${i}]`));
  const preferred = new Set();
  for (const [i, pref] of (input.multiUse?.preferences ?? []).entries()) {
    const at = `$.multiUse.preferences[${i}]`;
    validatePredicate(pref, at);
    const shared = input.requirements.filter(r => r.attribute === pref.attribute);
    if (preferred.has(pref.attribute) || (shared.length && !narrows(pref, shared)))
      throw new InvalidInput(at + '.attribute');
    preferred.add(pref.attribute);
  }
  for (const [i, row] of input.observations.entries()) {
    const at = `$.observations[${i}]`;
    if (!candidates.has(row.candidateId)) throw new InvalidInput(at + '.candidateId');
    const requirement = attributes.get(row.attribute);
    if (!requirement) throw new InvalidInput(at + '.attribute');
    const value = Array.isArray(row.value) ? row.value[0] : row.value;
    if (typeof value !== typeof requirement.target) throw new InvalidInput(at + '.value');
    if (row.unit !== requirement.unit) throw new InvalidInput(at + '.unit');
    if (row.unit && (!row.original || !/[\p{L}%°]/u.test(row.original))) throw new InvalidInput(at + '.original');
    if (['dispute', 'corroboration'].includes(row.source) && row.expiresAt === undefined)
      throw new InvalidInput(at + '.expiresAt');
    if (row.expiresAt <= row.observedAt) throw new InvalidInput(at + '.expiresAt');
  }
}

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 256 * 1024) throw new InvalidInput('$');
    chunks.push(chunk);
  }
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  const result = inputSchema.safeParse(data);
  if (!result.success) {
    // Never include a parser message, unknown key or input value in an error.
    const [{ path, params }] = result.error.issues;
    const at = '$' + path.map(p => typeof p === 'number' ? `[${p}]` : '.' + p).join('');
    throw new InvalidInput(at + (params?.reason ? ` (${params.reason})` : ''));
  }
  validate(result.data);
  return result.data;
}

function compare([low, high], { op, target }) {
  switch (op) {
    case 'lt': return high < target ? 'pass' : low >= target ? 'fail' : 'unknown';
    case 'lte': return high <= target ? 'pass' : low > target ? 'fail' : 'unknown';
    case 'gt': return low > target ? 'pass' : high <= target ? 'fail' : 'unknown';
    case 'gte': return low >= target ? 'pass' : high < target ? 'fail' : 'unknown';
    case 'eq':
      if (low === high) return low === target ? 'pass' : 'fail';
      return low <= target && target <= high ? 'unknown' : 'fail';
  }
}

// Equal but for the last digits a unit conversion can leave, such as 33.02 cm / 2.54 for 13 in.
const same = (a, b) => a === b || (typeof a === 'number' && Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b)));
const plain = value => typeof value === 'string' ? value.toLowerCase().normalize('NFC') : value;

// A measurement can settle a published range or disagreement, but only from inside the published values,
// give or take 1% for the scale. Outside them it may be another model, so all the evidence has to agree.
function deciding(rows, verdict) {
  const measured = rows.filter(row => row.source === 'measurement').map(row => row.bound);
  const stated = rows.filter(row => row.source !== 'measurement').map(row => row.bound);
  const published = stated.flat();
  const verdicts = new Set(stated.map(verdict));
  const open = verdicts.size > 1 || verdicts.has('unknown');
  if (measured.length && open && typeof published[0] === 'number') {
    const [least, most] = [Math.min(...published), Math.max(...published)];
    const slack = 0.01 * Math.max(Math.abs(least), Math.abs(most));
    if (measured.every(([low, high]) => low >= least - slack && high <= most + slack)) return measured;
  }
  return rows.map(row => row.bound);
}

function check(requirement, resolved, current) {
  const rows = resolved ? current.filter(row => row.attribute === requirement.attribute &&
    (requirement.kind === 'personal' ? row.source === 'audition' : objective.includes(row.source) || row.source === 'dispute')) : [];
  const citations = rows.map(row => row.id);
  const target = plain(requirement.target);
  const bounded = rows.map(({ source, value }) => ({ source,
    bound: (Array.isArray(value) ? value : [value, value]).map(plain).map(v => same(v, target) ? target : v) }));
  const disagreement = bounded.some(({ bound }) => bound.some((v, i) => !same(v, bounded[0].bound[i])));
  const finding = (status, reason) => ({ requirementId: requirement.id, status, reason, citations, disagreement });

  if (!resolved) return finding('unknown', 'unresolved_identity');
  if (!rows.length) return finding('unknown', 'missing_evidence');
  if (rows.some(row => row.source === 'dispute')) return finding('unknown', 'disputed');
  const verdict = bound => compare(bound, { op: requirement.op, target });
  const outcomes = new Set(deciding(bounded, verdict).map(verdict));
  if (outcomes.has('pass') && outcomes.has('fail')) return finding('unknown', 'conflicting_evidence');
  if (outcomes.has('unknown')) return finding('unknown', 'uncertain_range');
  return outcomes.has('pass') ? finding('pass', 'met') : finding('fail', 'not_met');
}

function assess({ asOf, candidates, requirements, observations, multiUse }) {
  const preferenceChecks = [];
  const results = candidates.map(({ id, resolved }) => {
    const current = observations.filter(row => row.candidateId === id && row.scope === 'exact' &&
      row.observedAt <= asOf && (row.expiresAt === undefined || row.expiresAt > asOf));
    const evaluate = predicate => check(predicate, resolved, current);
    const checks = requirements.map(evaluate);
    if (multiUse) preferenceChecks.push(multiUse.preferences.map(evaluate));
    let status = 'needs_evidence';
    if (resolved && !checks.length) status = 'compare_only';
    else if (checks.some(check => check.status === 'fail')) status = 'excluded';
    else if (resolved && checks.every(check => check.status === 'pass')) status = 'fits';
    return { candidateId: id, status, checks };
  });
  if (!multiUse) return { results };
  return { results, multiUse: assessMultiUse(multiUse, candidates, results, preferenceChecks) };
}

try {
  const input = await readInput();
  console.log(JSON.stringify(assess(input)));
} catch (error) {
  console.error('Invalid input at', error instanceof InvalidInput ? error.message : '$');
  process.exitCode = 1;
}
