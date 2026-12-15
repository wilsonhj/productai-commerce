import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { renderComparison, renderIndex, renderReader } from '../src/reader/page.ts';

test('the catalog preserves the Scarlett demo and links each product to a matching merchant', () => {
  const index = renderIndex(cards, 'fixture');
  const links = [...index.matchAll(/href="\/cards\/([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, cards.map(card => card.id));
  assert.deepEqual(links.slice(0, 2), ['scarlett-2i2', 'scarlett-solo']);
  assert.equal(new Set(links).size, cards.length);
  for (const card of cards) {
    const retailer = new URL(card.retailerUrl);
    assert.equal(retailer.protocol, 'https:');
    assert.equal(retailer.hostname.replace(/^www\./, ''), card.merchant);
    const page = renderReader(card, 'fixture', { index: true });
    for (const link of [card.sourceUrl, card.retailerUrl, `/cards/${card.id}/compare`]) {
      assert.ok(page.includes(`href="${link}"`), link);
    }
    assert.equal(page.includes('interface-drawing'), card.id.startsWith('scarlett-'));
  }
});

const bodies = [
  ['sony-a7-v', 'ILCE-7M5/B', '1935439'],
  ['canon-r6-iii', '7084C002', '1928858'],
  ['nikon-z6-iii', '1890', '1834803'],
];

test('each camera links to the other two bodies and keeps its own model on the worksheet', () => {
  for (const [id, model, product] of bodies) {
    const card = cards.find(entry => entry.id === id)!;
    assert.equal(card.merchant, 'bhphotovideo.com');
    assert.ok(card.retailerUrl.includes('/' + product + '-REG/'));
    const page = renderReader(card, 'live', { index: true });
    assert.match(page, /Body only/);
    assert.ok(page.includes(model));
    for (const [other] of bodies) assert.equal(page.includes(`href="/cards/${other}"`), other !== id);
    const worksheet = renderComparison(card, 'live', { automatic: true });
    assert.ok(worksheet.includes(model));
    assert.match(worksheet, /new body-only/);
    assert.doesNotMatch(worksheet, /price match/i);
  }
});

test('Nord guidance distinguishes the 73-key models and keeps a proposed match unconfirmed', () => {
  const nord = cards.find(card => card.id === 'nord-electro-7-hp')!;
  const page = renderReader(nord, 'fixture');
  assert.match(page, /Kawai hammer action/);
  assert.match(page, /semi-weighted waterfall/);
  assert.match(page, /identical item in stock at an authorized US dealer/);
  assert.match(page, /foreign offer alone/);
  assert.match(page, /1500000477627\.gc/);
  for (const automatic of [false, true]) {
    const worksheet = renderComparison(nord, 'fixture', { automatic });
    assert.match(worksheet, /shipping, taxes, duties and currency conversion fees/);
    assert.match(worksheet, /authorized US dealer.*identical in-stock HP/);
    assert.match(worksheet, /Needs confirmation<\/strong> until the store approves/);
    assert.match(worksheet, /href="https:\/\/www\.guitarcenter\.com\/pages\/low-price-guarantee"/);
    assert.match(worksheet, /<option value="pending">Needs confirmation/);
  }
});
