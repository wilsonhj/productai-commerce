function mustStatus(statuses) {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('unknown')) return 'unknown';
  return statuses.length ? 'pass' : 'none';
}

// Twelve units per point split exactly across one, two, three or four checks.
const share = (use, points) => 12 * points.get(use.useId) / use.preferences.length;

function coverage(uses, points) {
  let minimum = 0, maximum = 0, outOf = 0;
  for (const use of uses) {
    const step = share(use, points);
    for (const { status } of use.preferences) {
      if (status === 'pass') minimum += step;
      if (status !== 'fail') maximum += step;
      outOf += step;
    }
  }
  return { minimum, maximum, outOf };
}

const decision = (outcome, leaderId = null, tiedIds = []) => ({ outcome, leaderId, tiedIds });

function contenders(rows) {
  const highestMinimum = Math.max(...rows.map(row => row.range.minimum));
  return rows.filter(row => row.range.maximum >= highestMinimum);
}

function compare(rows) {
  const top = contenders(rows);
  if (top.length === 1) return decision('ahead', top[0].candidateId);
  if (top.every(({ range }) => range.minimum === range.maximum))
    return decision('tied', null, top.map(row => row.candidateId));
  return decision('overlap');
}

function preferenceQuestion(rows, points) {
  let best = null;
  for (const row of points ? contenders(rows) : rows) {
    for (const use of row.uses) {
      // Every unknown within this use has the same effect, so the first wins that tie.
      const check = use.preferences.find(check => check.status === 'unknown');
      if (!check) continue;
      const question = { candidateId: row.candidateId, requirementId: check.requirementId };
      if (!points) return question;

      const step = share(use, points);
      const { minimum, maximum } = row.range;
      const decisive = [{ minimum: minimum + step, maximum }, { minimum, maximum: maximum - step }]
        .some(range => compare(rows.map(other => other === row ? { ...row, range } : other)).outcome !== 'overlap');
      if (!best || (decisive && !best.decisive) || (decisive === best.decisive && step > best.step))
        best = { question, decisive, step };
    }
  }
  return best?.question ?? null;
}

function sensitivity(rows, points, leaderId) {
  // Search in tie-break order so the first change is the closest one.
  for (let distance = 1; distance < 100; distance++) {
    for (const { useId } of rows[0].uses) {
      const from = points.get(useId);
      for (const to of [from - distance, from + distance]) {
        if (to < 1 || to > 100) continue;
        const revised = new Map(points).set(useId, to);
        const result = compare(rows.map(row => ({ ...row, range: coverage(row.uses, revised) })));
        if (result.outcome !== 'ahead' || result.leaderId !== leaderId)
          return { useId, from, to, ...result };
      }
    }
  }
  return null;
}

export function assessMultiUse({ version, uses, weights }, candidates, results, preferenceChecks) {
  const points = weights && new Map(weights.map(({ useId, points }) => [useId, points]));
  const referenced = new Set(uses.flatMap(use => use.must));
  const eligible = result => result.status === 'fits' || result.status === 'compare_only';
  const rows = results.map((result, i) => {
    const mandatory = new Map(result.checks.map(check => [check.requirementId, check.status]));
    const global = result.checks.filter(check => !referenced.has(check.requirementId)).map(check => check.status);
    const preferences = new Map(preferenceChecks[i].map(check => [check.requirementId, check]));
    const evaluated = uses.map(({ id, must, prefer }) => ({
      useId: id,
      mustStatus: mustStatus([...global, ...must.map(id => mandatory.get(id))]),
      preferences: prefer.map(id => preferences.get(id)),
    }));
    const range = points && eligible(result) ? coverage(evaluated, points) : null;
    return { candidateId: result.candidateId, uses: evaluated, range };
  });

  const pending = results.find(result => result.status === 'needs_evidence');
  const ready = rows.filter((_, i) => eligible(results[i]));
  let result, nextCheck = null;
  if (pending) {
    result = decision('needs_evidence');
    if (candidates.every(candidate => candidate.resolved)) {
      const check = pending.checks.find(check => check.status === 'unknown');
      nextCheck = { candidateId: pending.candidateId, requirementId: check.requirementId };
    }
  } else if (!ready.length) result = decision('no_fit');
  else if (ready.length === 1) result = decision('only_fit', ready[0].candidateId);
  else {
    result = points ? compare(ready) : decision('unweighted');
    if (result.outcome === 'overlap' || !points) nextCheck = preferenceQuestion(ready, points);
  }
  return { version, rows, ...result, nextCheck,
    sensitivity: result.outcome === 'ahead' ? sensitivity(ready, points, result.leaderId) : null };
}
