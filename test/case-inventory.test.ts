import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkoutBrief } from '../src/engine/brief.ts';
import { compareCase, recordPath } from '../src/engine/case.ts';
import type { Path } from '../src/engine/case.ts';
import { parseCase } from '../src/engine/load.ts';
import { renderCase, renderCounter } from '../src/reader/case.ts';

const fixture = readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8');

function offers() {
  const c = parseCase(fixture);
  c.paths = c.paths.slice(0, 2);
  for (const p of c.paths) for (const line of p.lines) line.status = 'confirmed';
  c.context.asOf = '2026-12-12T12:00:00-08:00';
  return c;
}

function withSellout(side = 0) {
  const c = offers();
  const update = structuredClone(c.paths[side]);
  update.id = 'update';
  update.channel = 'direct';
  delete update.matches;
  c.evidence.latest = { ...c.evidence['e-notes'], id: 'latest', observedAt: '2026-12-12T17:00:00.0005Z' };
  update.fulfilment = { ...update.fulfilment, stock: 'sold_out', evidence: 'latest' };
  c.paths.push(update);
  return c;
}

test('a later sellout on either side withdraws confirmed and provisional matches across path IDs', () => {
  for (const side of [0, 1]) {
    const c = withSellout(side);
    const [, match, update] = c.paths;
    update.domain = 'shop.' + update.domain.toUpperCase();
    update.fulfilment.window = 'Tomorrow';
    if (!side) update.fulfilment.place = '  TUSTIN ';
    for (const status of ['confirmed', 'estimated'] as const) {
      match.lines[0].status = status;
      const result = compareCase(parseCase(JSON.stringify(c)));
      const held = result.unranked.find(row => row.path === c.paths[side].id);
      assert.equal(held?.reason, 'sold_out');
      assert.equal(held.stockObservedAt, c.evidence.latest.observedAt);
      assert.equal(held.totalCents, 329136);
      assert.equal(result.first, side === 0 ? null : 'mc-tustin');
      assert.equal(result.fallback, null);
      assert.equal(result.savingCents, null);
      assert.deepEqual(result.provisional, []);
      assert.throws(() => checkoutBrief(c, match.id), { code: 'not_available' });
      assert.equal(renderCounter('book', c, match.id), undefined);
    }
  }
});

function checkCompetitorSellout(c: ReturnType<typeof offers>, sameUnit: boolean) {
  const [competitor, match] = c.paths;
  for (const status of ['confirmed', 'estimated'] as const) {
    match.lines[0].status = status;
    const saved = parseCase(JSON.stringify(c));
    const result = compareCase(saved);
    assert.equal(result.first, sameUnit ? null : status === 'confirmed' ? match.id : competitor.id);
    assert.deepEqual(result.provisional.map(a => a.path), !sameUnit && status === 'estimated' ? [match.id] : []);
    if (sameUnit) assert.throws(() => checkoutBrief(saved, match.id), { code: 'not_available' });
    else assert.equal(checkoutBrief(saved, match.id).ranked, status === 'confirmed');
    assert.equal(!!renderCounter('book', saved, match.id), !sameUnit);
    assert.equal(renderCase('book', saved).includes('/counter/bb-match"'), !sameUnit);
  }
}

test('GTIN padding agrees across the requested item, both offers and a later sellout', () => {
  const c = withSellout();
  const [competitor, match, update] = c.paths;
  c.item.gtin = '00012345678905';
  competitor.offered.gtin = '012345678905';
  match.offered.gtin = '0012345678905';
  update.offered.gtin = '018208018901';
  checkCompetitorSellout(c, false);
  delete c.item.gtin;
  update.offered.gtin = match.offered.gtin;
  checkCompetitorSellout(c, true);
  competitor.offered.gtin = '96385074';
  update.offered.gtin = match.offered.gtin = '00000096385074';
  checkCompetitorSellout(c, true);
  update.offered.gtin = '096385074';
  checkCompetitorSellout(c, false);
});

test('a used unit follows its listing across host case and default port changes, preserving distinct paths', () => {
  const c = withSellout();
  const [competitor, , update] = c.paths;
  c.item.variant.condition = 'used';
  for (const path of c.paths) path.offered.variant.condition = 'used';
  competitor.offered.evidence = 'original';
  update.offered.evidence = 'latest';
  c.evidence.original = { ...c.evidence['e-notes'], id: 'original', source: 'page', url: 'https://microcenter.example/unit/A' };
  c.evidence.latest.source = 'page';
  for (const url of ['https://MICROCENTER.EXAMPLE/unit/A', 'https://microcenter.example:443/unit/A']) {
    c.evidence.latest.url = url;
    checkCompetitorSellout(c, true);
  }
  c.evidence.latest.url = 'https://microcenter.example/unit/a';
  checkCompetitorSellout(c, false);
});

test('a sellout wins a time tie in either order and only a newly checked quote can recover', () => {
  const c = withSellout();
  const [competitor, match] = c.paths;
  c.evidence['e-notes'].observedAt = '2026-12-12T09:00:00.000500-08:00';
  const earlier = structuredClone(c.paths[2]);
  earlier.id = earlier.fulfilment.evidence = 'earlier';
  c.evidence.earlier = { ...c.evidence.latest, id: 'earlier', observedAt: '2026-12-12T17:00:00.00049Z' };
  c.paths.push(earlier);
  for (const paths of [c.paths, c.paths.toReversed()]) {
    const result = compareCase({ ...c, paths });
    assert.equal(result.first, null);
    assert.equal(result.unranked.find(a => a.path === competitor.id)?.stockObservedAt, c.evidence.latest.observedAt);
    assert.equal(result.unranked.find(a => a.path === match.id)?.reason, 'match_unavailable');
  }
  const restock = structuredClone(competitor);
  restock.id = restock.fulfilment.evidence = 'restock';
  c.evidence.restock = { ...c.evidence.latest, id: 'restock', observedAt: '2026-12-12T17:00:00.000501Z' };
  c.paths.push(restock);
  assert.deepEqual(compareCase(c).ranked.map(row => row.path), ['restock']);
  assert.throws(() => checkoutBrief(c, match.id), { code: 'not_available' });
  competitor.fulfilment.evidence = 'restock';
  assert.equal(checkoutBrief(c, match.id).priceMatch?.observedAt, c.evidence.restock.observedAt);
  assert.ok(renderCounter('book', c, match.id));
});

test('a later orderable observation from another path does not clear a sellout on the quote', () => {
  const c = withSellout();
  const [competitor] = c.paths;
  const orderable = structuredClone(c.paths[2]);
  orderable.id = orderable.fulfilment.evidence = 'orderable';
  orderable.fulfilment.stock = 'orderable';
  c.evidence.orderable = { ...c.evidence.latest, id: 'orderable', observedAt: '2026-12-12T18:00:00Z' };
  c.paths.push(orderable);
  // Either order: the sellout seen first, or the orderable observation seen first.
  for (const paths of [c.paths, c.paths.toReversed()]) {
    const held = compareCase({ ...c, paths }).unranked.find(a => a.path === competitor.id);
    assert.equal(held?.reason, 'sold_out');
    assert.deepEqual(held.stockUpdate, { stock: 'sold_out', evidence: 'latest' });
  }
});

test('a different location, method, item, unit, seller or unsupported observation cannot withdraw a match', () => {
  const changes: Record<string, (p: Path, c: ReturnType<typeof offers>) => void> = {
    store: p => { p.fulfilment.place = 'Santa Clara'; },
    unspecified: p => { delete p.fulfilment.place; },
    delivery: p => { p.fulfilment.method = 'delivery'; },
    domain: p => { p.domain = 'another.example'; },
    mpn: p => { p.offered.mpn = 'DIFFERENT'; },
    gtin: (p, c) => { c.paths[0].offered.gtin = '111'; p.offered.gtin = '222'; },
    condition: p => { p.offered.variant.condition = 'open_box'; },
    configuration: p => { p.offered.variant.configuration = '32 GB'; },
    region: p => { p.offered.variant.region = 'Japan'; },
    voltage: p => { p.offered.variant.voltage = '230 V'; },
    unit: (p, c) => {
      c.item.variant.condition = 'used';
      for (const path of c.paths) path.offered.variant.condition = 'used';
      p.offered.evidence = 'latest';
    },
    policy: (_, c) => { c.evidence.latest.source = 'policy'; },
    page: (_, c) => { Object.assign(c.evidence.latest, { source: 'page', url: 'https://other.example/product' }); },
    identity: (p, c) => {
      c.evidence.weak = { ...c.evidence.latest, id: 'weak', source: 'policy' };
      p.offered.evidence = 'weak';
    },
    future: (_, c) => { c.evidence.latest.observedAt = '2026-12-12T20:00:00.000001Z'; },
    older: (_, c) => { c.evidence.latest.observedAt = '2026-12-11T23:59:59Z'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const c = withSellout();
    change(c.paths[2], c);
    assert.equal(checkoutBrief(c, 'bb-match').ranked, true, name);
  }
});

test('future eligibility evidence on either side cannot support a price match, including fractions of a millisecond', () => {
  for (const source of ['policy', 'shopper', 'page'] as const) {
    for (const side of [0, 1]) {
      const c = offers();
      c.paths[side].eligibility.evidence = 'rule';
      c.evidence.rule = { ...c.evidence['e-notes'], source, id: 'rule', observedAt: '2026-12-12T20:00:00.000001Z' };
      assert.equal(compareCase(c).unranked.find(row => row.path === c.paths[side].id)?.reason, 'unknown_eligibility');
      assert.throws(() => checkoutBrief(c, 'bb-match'), { code: 'not_available' });
      assert.equal(renderCounter('book', c, 'bb-match'), undefined);
      c.evidence.rule.observedAt = '2026-12-12T20:00:00Z';
      assert.equal(checkoutBrief(c, 'bb-match').ranked, true);
    }
  }
});

test('an inverted eligibility exclusion is invalid but a single-day exclusion applies', () => {
  const c = offers();
  const range = { from: '2026-12-12', to: '2026-12-11' };
  c.paths[0].eligibility.excludedDates = [range];
  assert.throws(() => parseCase(JSON.stringify(c)), /excludedDates/);
  assert.throws(() => compareCase(c), /excludedDates/);
  range.to = range.from;
  assert.equal(compareCase(c).first, null);
  assert.throws(() => checkoutBrief(c, 'bb-match'), { code: 'not_available' });
});

test('an orderable update on either side rules out ready-only matches, including a time tie', () => {
  for (const side of [0, 1]) {
    const c = withSellout(side);
    const [competitor, match, update] = c.paths;
    update.fulfilment.stock = 'orderable';
    for (const instant of [c.evidence.latest.observedAt, c.evidence['e-notes'].observedAt]) {
      c.evidence.latest.observedAt = instant;
      for (const status of ['confirmed', 'estimated'] as const) {
        match.lines[0].status = status;
        const result = compareCase({ ...c, paths: c.paths.toReversed() });
        assert.ok(result.ranked.some(a => a.path === competitor.id));
        assert.equal(result.unranked.find(a => a.path === match.id)?.reason, 'match_unavailable');
        assert.deepEqual(result.provisional, []);
        assert.throws(() => checkoutBrief(c, match.id), { code: 'not_available' });
        assert.equal(renderCounter('book', c, match.id), undefined);
      }
    }
    if (side === 0) {
      const brief = checkoutBrief(c, competitor.id);
      assert.deepEqual(brief.stockUpdate, { stock: 'orderable', evidence: 'latest' });
      assert.ok(brief.sources.some(s => s.id === 'latest'));
    }
    update.fulfilment.stock = 'unknown';
    match.lines[0].status = 'confirmed';
    assert.equal(checkoutBrief(c, match.id).ranked, true);
  }
});

test('a shared model permits an extra GTIN on either observation without joining conflicting units', () => {
  for (const index of [0, 2]) {
    const c = withSellout();
    c.paths[index].offered.gtin = '012345678905';
    assert.equal(compareCase(c).first, null);
    assert.throws(() => checkoutBrief(c, 'bb-match'), { code: 'not_available' });
    assert.equal(renderCounter('book', c, 'bb-match'), undefined);
  }
});

test('future identity and amounts on either side cannot support ranking or a match sheet', () => {
  for (const side of [0, 1]) {
    for (const fact of ['identity', 'item', 'discount', 'estimate'] as const) {
      const c = offers();
      const path = c.paths[side];
      c.evidence.future = { ...c.evidence['e-notes'], id: 'future', observedAt: '2026-12-12T20:00:00.000001Z' };
      if (fact === 'identity') path.offered.evidence = 'future';
      else if (fact === 'discount') path.lines.push({ kind: 'discount', cents: 1, evidence: 'future', status: 'confirmed' });
      else {
        path.lines[0].evidence = 'future';
        if (fact === 'estimate') path.lines[0].status = 'estimated';
      }
      const result = compareCase(parseCase(JSON.stringify(c)));
      const held = result.unranked.find(a => a.path === path.id);
      assert.equal(held?.reason, fact === 'identity' ? 'unresolved' : 'unconfirmed_amount');
      assert.deepEqual(result.provisional, []);
      assert.equal(result.savingCents, null);
      assert.throws(() => checkoutBrief(c, 'bb-match'), { code: 'not_available' });
      assert.equal(renderCounter('book', c, 'bb-match'), undefined);
      c.evidence.future.observedAt = '2026-12-12T20:00:00Z';
      assert.ok(renderCounter('book', c, 'bb-match'));
    }
  }
});

test('a stale or future stock check keeps the requesting seller hold ahead of match_unavailable', () => {
  const c = offers();
  c.paths[1].fulfilment.evidence = 'stock';
  for (const [observedAt, issue] of [
    ['2026-12-11T19:59:59Z', 'stale_stock'], ['2026-12-12T20:00:01Z', 'future_stock'],
  ]) {
    c.evidence.stock = { ...c.evidence['e-notes'], id: 'stock', observedAt };
    assert.deepEqual(compareCase(c).unranked[0].reasons, [issue, 'match_unavailable']);
  }
});

test('retired checks retain their own item and evidence without spreading through a shared model', () => {
  const c = withSellout();
  const [competitor, , update] = c.paths;
  update.offered.gtin = '012345678905';
  const other = structuredClone(competitor);
  other.id = 'other';
  other.offered.gtin = '018208018901';
  c.paths.push(other);
  const saved = parseCase(JSON.stringify(recordPath(c, { ...other, id: update.id })));
  const result = compareCase(saved);
  assert.deepEqual(result.ranked.map(a => a.path), ['other', 'update']);
  assert.equal(result.unranked.find(a => a.path === competitor.id)?.reason, 'sold_out');

  const prior = saved.priorStock![0];
  saved.evidence.latest.source = 'search';
  assert.throws(() => parseCase(JSON.stringify(saved)), /priorStock/);
  saved.evidence.latest.source = 'shopper';
  prior.fulfilment.evidence = 'missing';
  assert.throws(() => parseCase(JSON.stringify(saved)), /unknown evidence/);
  prior.fulfilment.evidence = 'latest';
  prior.offered.evidence = 'missing';
  assert.throws(() => parseCase(JSON.stringify(saved)), /unknown evidence/);
});
