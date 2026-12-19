import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { liveCatalog } from '../src/shortlist/catalog.ts';

test('live shortlist identities use real catalog cards, with separate open-box research and no example IDs', () => {
  const decisions = liveCatalog.map(entry => entry.create());
  const candidates = decisions.flatMap(d => d.candidates);
  const ids = cards.map(c => c.id).sort();
  assert.deepEqual(candidates.filter(c => c.condition === 'new').map(c => c.id).sort(), ids);
  assert.deepEqual(candidates.filter(c => c.condition === 'open-box').map(c => c.hardwareGroupId).sort(), ids);
  assert.doesNotMatch(JSON.stringify(decisions), /example-|EX-M5|EX-FX5/);
  for (const decision of decisions) {
    for (const candidate of decision.candidates) {
      assert.ok(cards.some(c => c.id === candidate.hardwareGroupId));
      const statement = candidate.observations.find(o => o.requirementId === 'claim');
      assert.equal(statement?.status, 'unverified');
      assert.match(statement!.evidence!.url!, /^https:/);
    }
  }
});
