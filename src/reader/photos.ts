import { lstatSync, readFileSync } from 'node:fs';
import { cards } from '../cards.ts';
import type { Card } from '../contract.ts';

// Only reviewed catalog IDs become asset paths. No request, search result or seller
// supplies a filename. Like the other reader assets, photos load once at startup.
export const photoAssets = new Map<string, { type: string; data: Buffer }>();
const photos = new Map<string, { name: string; src: string }>();

function frameSize(type: 'VP8 ' | 'VP8L', frame: Buffer) {
  if (type === 'VP8L') {
    // Lossless dimensions are stored minus one. The top three bits are the version.
    if (frame.length <= 5 || frame[0] !== 0x2f) return;
    const header = frame.readUInt32LE(1);
    if (header >>> 29) return;
    return { width: (header & 0x3fff) + 1, height: ((header >>> 14) & 0x3fff) + 1 };
  }
  // A standalone VP8 photo needs a visible keyframe, version 0–3. Ignore the
  // two scale bits in each dimension (RFC 6386, section 9.1).
  if (frame.length <= 10 || (frame[0] & 1) || (frame[0] & 8) || !(frame[0] & 0x10) ||
      frame.readUIntBE(3, 3) !== 0x9d012a) return;
  const width = frame.readUInt16LE(6) & 0x3fff;
  const height = frame.readUInt16LE(8) & 0x3fff;
  if (width && height) return { width, height };
}

// Check the WebP container and frame headers, leaving pixel decoding to the browser.
// https://developers.google.com/speed/webp/docs/riff_container
function staticWebP(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString('latin1', 0, 4) !== 'RIFF' ||
      bytes.toString('latin1', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  let canvas: { width: number; height: number } | undefined;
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
      canvas = { width: bytes.readUIntLE(start + 4, 3) + 1, height: bytes.readUIntLE(start + 7, 3) + 1 };
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (image) return false;
      const frame = frameSize(type, bytes.subarray(start, end));
      if (!frame || (canvas && (frame.width !== canvas.width || frame.height !== canvas.height))) return false;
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
