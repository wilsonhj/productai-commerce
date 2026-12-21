import { lstatSync, readFileSync } from 'node:fs';
import { cards } from '../cards.ts';
import type { Card } from '../contract.ts';

// Only reviewed catalog IDs become asset paths. No request, search result or seller
// supplies a filename. Like the other reader assets, photos load once at startup.
export const photoAssets = new Map<string, { type: string; data: Buffer }>();
const photos = new Map<string, { name: string; src: string }>();

// Check the WebP container and frame headers, leaving pixel decoding to the browser.
// https://developers.google.com/speed/webp/docs/riff_container
function staticWebP(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'RIFF' ||
      bytes.toString('latin1', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  let image = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const type = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > bytes.length || (size % 2 && bytes[end] !== 0)) return false;
    if (type === 'VP8X') {
      if (offset !== 12 || size !== 10 || (bytes[start] & 0x02)) return false;
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (image) return false;
      if (type === 'VP8 ' && (size <= 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a)) return false;
      if (type === 'VP8L' && (size <= 5 || bytes[start] !== 0x2f)) return false;
      image = true;
    } else if (offset === 12 || type === 'ANIM' || type === 'ANMF') return false;
    offset = end + size % 2;
  }
  return image;
}

function readFile(file: URL) {
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (!stat.isFile() || stat.size > 2_000_000) return null;
    const bytes = readFileSync(file);
    return staticWebP(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

export function readPhoto(override: URL, bundled: URL) {
  const local = readFile(override);
  if (local === null) console.warn('Ignored invalid product photo override.');
  return local ?? readFile(bundled) ?? undefined;
}

for (const { id, productName } of cards) {
  if (!/^[a-z0-9-]+$/.test(id)) continue;
  const file = id + '.webp';
  const data = readPhoto(new URL('../../product-photos/' + file, import.meta.url),
    new URL('./photos/' + file, import.meta.url));
  if (!data) continue;
  const src = '/photos/' + file;
  photoAssets.set(src, { type: 'image/webp', data });
  photos.set(id, { name: productName, src });
}

export function photoFor(card: Pick<Card, 'id' | 'productName'>) {
  const photo = photos.get(card.id);
  if (photo && photo.name === card.productName) return photo.src;
}
