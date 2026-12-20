import { lstatSync, readFileSync } from 'node:fs';
import { cards } from '../cards.ts';
import type { Card } from '../contract.ts';

// Only reviewed catalog IDs become asset paths. No request, search result or seller
// supplies a filename. Like the other reader assets, photos load once at startup.
export const photoAssets = new Map<string, { type: string; data: Buffer }>();
const photos = new Map<string, { name: string; src: string }>();

function readPhoto(file: URL) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 2_000_000) return;
  const bytes = readFileSync(file);
  if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'RIFF' ||
      bytes.toString('latin1', 8, 15) !== 'WEBPVP8' || bytes.readUInt32LE(4) !== bytes.length - 8) return;
  return bytes;
}

for (const { id, productName } of cards) {
  if (!/^[a-z0-9-]+$/.test(id)) continue;
  const file = id + '.webp';
  const data = readPhoto(new URL('../../product-photos/' + file, import.meta.url))
    ?? readPhoto(new URL('./photos/' + file, import.meta.url));
  if (!data) continue;
  const src = '/photos/' + file;
  photoAssets.set(src, { type: 'image/webp', data });
  photos.set(id, { name: productName, src });
}

export function photoFor(card: Pick<Card, 'id' | 'productName'>) {
  const photo = photos.get(card.id);
  if (photo && photo.name === card.productName) return photo.src;
}
