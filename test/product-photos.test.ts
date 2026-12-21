import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readPhoto } from '../src/reader/photos.ts';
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

const bundled = new URL('../src/reader/photos/canon-r6-iii.webp', import.meta.url);
const camera = readFileSync(bundled);

function overrides(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-photo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (line: string) => warnings.push(line));
  const file = pathToFileURL(join(dir, 'canon-r6-iii.webp'));
  return { file, warnings, write(data: Buffer) { writeFileSync(file, data); } };
}

// Wrap the bundled VP8 image in the extended container, preserving its canvas.
function extended(flags: number) {
  const header = Buffer.alloc(18);
  header.write('VP8X');
  header.writeUInt32LE(10, 4);
  header[8] = flags;
  header.writeUIntLE(camera.readUInt16LE(26) - 1, 12, 3);
  header.writeUIntLE(camera.readUInt16LE(28) - 1, 15, 3);
  const data = Buffer.concat([camera.subarray(0, 12), header, camera.subarray(12)]);
  data.writeUInt32LE(data.length - 8, 4);
  return data;
}

test('a static local override wins while a missing override silently uses the bundled image', t => {
  const { file, warnings, write } = overrides(t);
  assert.ok(readPhoto(file, bundled)?.equals(camera));
  const local = extended(0);
  write(local);
  assert.ok(readPhoto(file, bundled)?.equals(local));
  assert.deepEqual(warnings, []);
});

test('an animation flag rejects the override even with an ordinary image chunk', t => {
  const { file, warnings, write } = overrides(t);
  write(extended(2));
  assert.ok(readPhoto(file, bundled)?.equals(camera));
  assert.deepEqual(warnings, ['Ignored invalid product photo override.']);
});

for (const [issue, corrupt] of [
  ['an interframe', (data: Buffer) => { data[20] |= 1; }],
  ['a hidden keyframe', (data: Buffer) => { data[20] &= ~0x10; }],
  ['a reserved VP8 version', (data: Buffer) => { data[20] |= 8; }],
  ['zero width', (data: Buffer) => data.writeUInt16LE(0, 26)],
  ['zero height', (data: Buffer) => data.writeUInt16LE(0, 28)],
  ['scale bits without width', (data: Buffer) => data.writeUInt16LE(0x4000, 26)],
  ['scale bits without height', (data: Buffer) => data.writeUInt16LE(0x8000, 28)],
  ['a reserved lossless version', (data: Buffer) => {
    data.write('VP8L', 12);
    data[20] = 0x2f;
    data.writeUInt32LE(1 << 29, 21);
  }],
] as const) {
  test('the bundled photo replaces an override with ' + issue, t => {
    const { file, warnings, write } = overrides(t);
    const data = Buffer.from(camera);
    corrupt(data);
    write(data);
    assert.ok(readPhoto(file, bundled)?.equals(camera));
    assert.deepEqual(warnings, ['Ignored invalid product photo override.']);
  });
}

test('the extended canvas must agree with the dimensions of the still frame', t => {
  const { file, warnings, write } = overrides(t);
  for (const offset of [24, 27]) {
    const data = extended(0);
    data[offset] ^= 1;
    write(data);
    assert.ok(readPhoto(file, bundled)?.equals(camera));
  }
  assert.equal(warnings.length, 2);
});

test('invalid signatures, lengths and chunks leave the product without a photo', t => {
  const { file, warnings, write } = overrides(t);
  const missing = new URL('missing.webp', file);
  for (const offset of [0, 4, 8, 15, 16, 23]) {
    const data = Buffer.from(camera);
    data[offset] ^= 1;
    write(data);
    assert.equal(Boolean(readPhoto(file, missing)), false, 'corrupt byte ' + offset);
  }
  write(camera.subarray(0, 12));
  assert.equal(readPhoto(file, missing), undefined);
  assert.equal(warnings.length, 7);
});

test('oversized files, symbolic links and directories never override the packaged photo', t => {
  const { file, warnings, write } = overrides(t);
  // Add a padded ancillary chunk so the file is otherwise well formed.
  const data = Buffer.alloc(2_000_002);
  extended(0).copy(data);
  data.writeUInt32LE(data.length - 8, 4);
  const offset = camera.length + 18;
  data.write('JUNK', offset);
  data.writeUInt32LE(data.length - offset - 8, offset + 4);
  write(data);
  assert.ok(readPhoto(file, bundled)?.equals(camera));
  rmSync(file);
  symlinkSync(bundled, file);
  assert.ok(readPhoto(file, bundled)?.equals(camera));
  rmSync(file);
  mkdirSync(file);
  assert.ok(readPhoto(file, bundled)?.equals(camera));
  assert.equal(warnings.length, 3);
});
