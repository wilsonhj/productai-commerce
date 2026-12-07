import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../.agents/skills/compare-purchase-options/scripts/quote-totals.mjs', import.meta.url));
const pickup = { name: 'Example pickup', itemCents: 280000, taxCents: 25200, shippingCents: 0, feesCents: 0 };

function run(quotes: unknown[]) {
  return spawnSync(process.execPath, [helper], { input: JSON.stringify(quotes), encoding: 'utf8' });
}

test('compare hardware and protected checkout quotes while preserving missing evidence', () => {
  const result = run([{ ...pickup, planIncrementCents: 21691 }, pickup, { ...pickup, taxCents: null }]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    { name: pickup.name, baseCents: 305200, protectedCents: 326891 },
    { name: pickup.name, baseCents: 305200, protectedCents: null },
    { name: pickup.name, baseCents: null, protectedCents: null },
  ]);
});

test('invalid or overflowing amounts cannot create a winning quote', () => {
  for (const itemCents of [-1, 0.25, '100', Number.MAX_SAFE_INTEGER]) {
    const result = run([{ ...pickup, itemCents }]);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  }
});
