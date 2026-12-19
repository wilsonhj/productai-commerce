import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compareCase } from '../src/engine/case.ts';
import { parseCase } from '../src/engine/load.ts';
import { checkoutBrief } from '../src/engine/brief.ts';
import { renderCase, renderCounter } from '../src/reader/case.ts';

const fixture = readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8');

test('a missing competitor item can be discussed but cannot support a ranked or provisional price match', () => {
  const c = parseCase(fixture);
  const [competitor, match] = c.paths;
  competitor.lines = competitor.lines.filter(line => line.kind !== 'item');
  for (const status of ['confirmed', 'estimated'] as const) {
    match.lines.find(line => line.kind === 'fee')!.status = status;
    const result = compareCase(c);
    const held = result.unranked.find(row => row.path === match.id);
    assert.equal(held?.reason, 'competitor_price');
    assert.ok(!result.provisional.some(row => row.path === match.id));
    assert.notEqual(result.first, match.id);
    assert.equal(result.savingCents, null);
    assert.equal(checkoutBrief(c, match.id).priceMatch?.priceStatus, 'unknown');
    assert.ok(renderCounter('book', c, match.id));
    assert.match(renderCase('book', c), /Confirm the competitor’s item price and discounts/);
  }
});

test('discounts also require confirmation, while unrelated missing delivery fees can be discussed', () => {
  const c = parseCase(fixture);
  const [competitor, match] = c.paths;
  match.lines.find(line => line.kind === 'fee')!.status = 'confirmed';
  competitor.lines = competitor.lines.filter(line => line.kind !== 'shipping');
  const discount = { ...competitor.lines[0], kind: 'discount' as const, cents: 500, status: 'estimated' as const };
  competitor.lines.push(discount);
  assert.equal(checkoutBrief(c, match.id).reason, 'competitor_price');
  assert.equal(checkoutBrief(c, match.id).priceMatch?.priceStatus, 'estimated');
  competitor.lines[competitor.lines.length - 1].status = 'confirmed';
  assert.equal(checkoutBrief(c, match.id).ranked, true);
});
