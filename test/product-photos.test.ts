import assert from 'node:assert/strict';
import test from 'node:test';
import { cards } from '../src/cards.ts';
import { fixtureDeals } from '../src/deals/fixture.ts';
import { renderComparison, renderIndex, renderReader } from '../src/reader/page.ts';
import { renderShortlist } from '../src/reader/shortlist.ts';
import { startApp } from './fixtures/http.ts';

test('live product placements agree on the exact model and serve only approved local WebP photos', async t => {
  const app = await startApp(t, { cards, mode: 'live', deals: fixtureDeals });
  const index = await (await app.request('/')).text();
  const shortlist = renderShortlist(true);
  assert.doesNotMatch(index, /<svg|studio\.webp|<img[^>]+src="https?:/);
  for (const card of cards) {
    const path = '/photos/' + card.id + '.webp';
    const photo = await app.request(path);
    const expected = photo.status === 200;
    if (['canon-r6-iii', 'nikon-z6-iii'].includes(card.id)) assert.ok(expected, card.id);
    for (const page of [index, shortlist, renderReader(card, 'live'), renderComparison(card, 'live')]) {
      assert.equal(page.includes(path), expected, card.id);
      assert.doesNotMatch(page, /<svg|<img[^>]+src="https?:/);
    }
    if (expected) {
      assert.equal(photo.headers.get('content-type'), 'image/webp');
      const bytes = Buffer.from(await photo.arrayBuffer());
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    } else assert.equal(photo.status, 404);
  }
  for (const path of ['/studio.webp', '/photos/unknown.webp', '/photos/nikon-z6-iii.svg', '/photos/.local.env']) {
    assert.equal((await app.request(path)).status, 404, path);
  }
});

test('an unfamiliar model or a reused ID never borrows a camera photo', () => {
  const nikon = cards.find(card => card.id === 'nikon-z6-iii')!;
  for (const card of [{ ...nikon, id: 'unknown' }, { ...nikon, productName: 'Nikon Z6 II' }]) {
    for (const page of [renderReader(card, 'live'), renderComparison(card, 'live'), renderIndex([card], 'live')]) {
      assert.doesNotMatch(page, /<img|<svg/);
      assert.ok(page.includes(card.productName));
    }
  }
});

test('the shortlist never illustrates an open-box unit or renders a supplied remote URL', async () => {
  const { renderComparison } = await import('../src/reader/shortlist.js');
  const hardware = { id: 'nikon-z6-iii', name: 'Nikon Z6 III', includedItems: [] };
  const candidates = ['new', 'open-box'].map(condition => ({
    hardware, candidate: { id: condition, condition, requiredAccessories: [] }, fit: 'unverified',
  }));
  const comparison = { state: 'comparison', candidates, baselineCandidateId: 'new', rows: [] };
  const render = (src: string) => renderComparison(comparison, { photos: { [hardware.id]: src } });
  const page = render('/photos/nikon-z6-iii.webp');
  assert.equal([...page.matchAll(/<img /g)].length, 1);
  assert.match(page, /<img [^>]+src="\/photos\/nikon-z6-iii.webp"[^>]*>[^<]*<strong [^>]+data-candidate-label="new"/);
  assert.doesNotMatch(render('https://example.com/track.webp'), /<img|track\.webp/);
  assert.doesNotMatch(render('/photos/sony-a7-v.webp'), /<img/);
});
