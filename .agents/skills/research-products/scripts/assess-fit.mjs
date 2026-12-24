// Compare normalized evidence at the supplied instant. Only IDs and findings leave the evaluator.
import { parse } from 'tldts';
import { z } from 'zod';
import { personalDetail } from '../../../../src/engine/privacy.ts';

const privateMarker = /(?:^|[\W_])(?:bearer|token|secret|password|api[ _-]?key|sessions?|phpsessid|user[ _-]?name|accounts?|(?:j?session|user|account|order|profile)[ _-]?id)(?=$|[\W_])/i;

function safeLocator(value) {
  if (value.length > 2000) return false;
  if (!/^https:\/\//i.test(value)) {
    const label = value.normalize('NFKC');
    return /^[\p{L}\p{M}\p{N} .,'’"“”()\[\]_\p{Pd}]+$/u.test(label)
      && /[\p{L}\p{N}]/u.test(label) && !privateMarker.test(label) && !personalDetail(label);
  }

  // Inspect the original path before URL parsing can remove private dot segments.
  const origin = /^https:\/\/[a-z\d][a-z\d.-]*[a-z\d](?=\/|$)/i.exec(value);
  const url = URL.parse(value);
  if (!origin || !url || /[\s\\?#@]/u.test(value) || privateMarker.test(url.hostname)) return false;
  const host = parse(url.hostname);
  if (!host.domain || !(host.isIcann || ['example', 'test'].includes(host.publicSuffix))) return false;
  let path;
  try { path = decodeURIComponent(value.slice(origin[0].length)).normalize('NFKC'); } catch { return false; }
  if (/[\p{C}\\?#@%]/u.test(path) || privateMarker.test(path) || /\/(?:users?|profiles?|orders?)(?:\/|$)/i.test(path)) return false;
  // Only an explicit product or document segment can disambiguate a long numeric ID.
  return !personalDetail(path.replace(/\/(products?|items?|sku|manuals?|docs?|documents?)\/\d{7,}(?=\.p$|\/|$)/gi, '/$1/sku'));
}

const text = z.string().min(1).refine(s => s === s.trim() && !/\p{C}/u.test(s));
const id = z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const instant = z.iso.datetime().refine(s => /:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s)).transform(Date.parse);
const unit = text.refine(s => /[\p{L}%°]/u.test(s));
const scalar = z.union([z.number(), z.boolean(), text]);
const interval = z.tuple([z.number(), z.number()]).refine(([low, high]) => low <= high);
const objective = ['manufacturer', 'manual', 'measurement'];
const inputSchema = z.strictObject({
  asOf: instant,
  candidates: z.array(z.strictObject({ id, variant: text, resolved: z.boolean() })).min(2).max(5),
  requirements: z.array(z.strictObject({
    id, attribute: text, op: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']), target: scalar,
    unit: unit.optional(), kind: z.enum(['objective', 'personal']).default('objective'),
  })),
  observations: z.array(z.strictObject({
    id, candidateId: id, attribute: text, scope: z.enum(['exact', 'other']),
    source: z.enum([...objective, 'audition', 'review', 'owner', 'guidance', 'corroboration', 'dispute']),
    locator: text.refine(safeLocator), observedAt: instant, expiresAt: instant.optional(),
    value: z.union([scalar, interval]), unit: unit.optional(), original: text.optional(),
    version: text.optional(), qualifier: text.optional(),
  })),
});

class InvalidInput extends Error {}

function validate(input) {
  const ids = new Map();
  for (const name of ['candidates', 'requirements', 'observations']) {
    const seen = new Set();
    for (const [index, row] of input[name].entries()) {
      if (seen.has(row.id)) throw new InvalidInput(`$.${name}[${index}].id`);
      seen.add(row.id);
    }
    ids.set(name, seen);
  }

  // Multiple bounds on an attribute must refer to the same normalized quantity.
  const attributes = new Map();
  for (const [i, requirement] of input.requirements.entries()) {
    const at = `$.requirements[${i}]`;
    const { attribute, target, kind, op, unit } = requirement;
    const previous = attributes.get(attribute);
    if ((kind === 'personal' && typeof target !== 'boolean') || (previous && typeof previous.target !== typeof target))
      throw new InvalidInput(at + '.target');
    if (typeof target !== 'number' && op !== 'eq') throw new InvalidInput(at + '.op');
    if ((typeof target === 'number') !== !!unit || (previous && previous.unit !== unit))
      throw new InvalidInput(at + '.unit');
    attributes.set(attribute, requirement);
  }
  for (const [i, row] of input.observations.entries()) {
    const at = `$.observations[${i}]`;
    if (!ids.get('candidates').has(row.candidateId)) throw new InvalidInput(at + '.candidateId');
    const requirement = attributes.get(row.attribute);
    if (!requirement) throw new InvalidInput(at + '.attribute');
    const value = Array.isArray(row.value) ? row.value[0] : row.value;
    if (typeof value !== typeof requirement.target) throw new InvalidInput(at + '.value');
    if (row.unit !== requirement.unit) throw new InvalidInput(at + '.unit');
    if (row.unit && (!row.original || !/[\p{L}%°]/u.test(row.original))) throw new InvalidInput(at + '.original');
    if (['dispute', 'corroboration'].includes(row.source) && row.expiresAt === undefined)
      throw new InvalidInput(at + '.expiresAt');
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
    const path = result.error.issues[0].path.map(p => typeof p === 'number' ? `[${p}]` : '.' + p);
    throw new InvalidInput('$' + path.join(''));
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

function check(requirement, resolved, current) {
  const rows = resolved ? current.filter(row => row.attribute === requirement.attribute &&
    (requirement.kind === 'personal' ? row.source === 'audition' : objective.includes(row.source) || row.source === 'dispute')) : [];
  const citations = rows.map(row => row.id);
  const bounds = rows.map(({ value }) => Array.isArray(value) ? value : [value, value]);
  const disagreement = bounds.some(([low, high]) => low !== bounds[0][0] || high !== bounds[0][1]);
  const finding = (status, reason) => ({ requirementId: requirement.id, status, reason, citations, disagreement });

  if (!resolved) return finding('unknown', 'unresolved_identity');
  if (!rows.length) return finding('unknown', 'missing_evidence');
  if (rows.some(row => row.source === 'dispute')) return finding('unknown', 'disputed');
  const outcomes = new Set(bounds.map(value => compare(value, requirement)));
  if (outcomes.has('pass') && outcomes.has('fail')) return finding('unknown', 'conflicting_evidence');
  if (outcomes.has('unknown')) return finding('unknown', 'uncertain_range');
  return outcomes.has('pass') ? finding('pass', 'met') : finding('fail', 'not_met');
}

function assess({ asOf, candidates, requirements, observations }) {
  return candidates.map(({ id, resolved }) => {
    const current = observations.filter(row => row.candidateId === id && row.scope === 'exact' &&
      row.observedAt <= asOf && (row.expiresAt === undefined || row.expiresAt > asOf));
    const checks = requirements.map(requirement => check(requirement, resolved, current));
    let status = 'needs_evidence';
    if (resolved && !checks.length) status = 'compare_only';
    else if (checks.some(check => check.status === 'fail')) status = 'excluded';
    else if (resolved && checks.every(check => check.status === 'pass')) status = 'fits';
    return { candidateId: id, status, checks };
  });
}

try {
  const input = await readInput();
  console.log(JSON.stringify({ results: assess(input) }));
} catch (error) {
  console.error('Invalid input at', error instanceof InvalidInput ? error.message : '$');
  process.exitCode = 1;
}
