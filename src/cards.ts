import { cameraFamily, otherKeyboard } from './model-families.ts';
import type { Card, RetailerSnapshot } from './contract.ts';

export type SellerTarget = Pick<RetailerSnapshot, 'url' | 'currency'> & { country?: string; exportFrom?: string } & (
  | { format: 'manual' }
  | { format: 'json-ld'; sku: string; repeated?: boolean; mpnIsGtin?: 'exact' | 'unpadded'; placeholderOfferName?: string; brandAlias?: string }
  | { format: 'microdata'; sku: string; brandAlias?: string }
);

export const productSites = '(site:us.focusrite.com OR site:guitarcenter.com OR site:sweetwater.com OR site:bhphotovideo.com)';
export const audioInterface = {
  kind: 'audio', category: 'USB audio interface',
  conflict: /\b(?:power suppl(?:y|ies)|clarett|scarlett ?(?:solo|\d+i\d+)|(?:[1235-9](?:st|nd|rd|th)|first|second|third|fifth) ?gen(?:eration)?|gen(?:eration)? ?[1235-9]|studio)\b/i,
  sites: productSites,
} as const;
const cameraBody = {
  kind: 'camera', category: 'full frame mirrorless camera body only',
  conflict: cameraFamily,
  sites: '(site:bhphotovideo.com OR site:adorama.com OR site:bestbuy.com)',
} as const;
const hammer73 = {
  kind: 'keyboard', category: 'Nord Electro 7 HP 73 hammer action',
  conflict: otherKeyboard,
  sites: '(site:guitarcenter.com OR site:sweetwater.com OR site:bhphotovideo.com)',
} as const;

export type Product = Pick<Card, 'id' | 'productName' | 'claim' | 'sourceUrl'> & {
  brand: string;
  mpn?: RegExp;
  gtin12?: string;
  aliases: RegExp;
  profile: typeof cameraBody | typeof hammer73 | typeof audioInterface;
  targets: [SellerTarget, ...SellerTarget[]];
};

const manual = (url: string): SellerTarget => ({ url, currency: 'USD', format: 'manual' });
const usd = (url: string, sku: string): SellerTarget => ({ url, sku, currency: 'USD', format: 'json-ld' });
const procam = (url: string, sku: string): SellerTarget => ({ url, sku, mpnIsGtin: 'exact', currency: 'USD', format: 'json-ld', repeated: true });

const scarlett2i2 = 'https://us.focusrite.com/products/scarlett-2i2';
const scarlettSolo = 'https://us.focusrite.com/products/scarlett-solo';
const sony = 'https://electronics.sony.com/imaging/interchangeable-lens-cameras/all-interchangeable-lens-cameras/p/ilce7m5-b';
const canon = 'https://www.usa.canon.com/shop/p/eos-r6-mark-iii';
const nikon = 'https://www.nikonusa.com/p/z6iii/1890';

// Only these server-owned targets can receive a page request. The first is the card's ordinary retailer link.
export const products: Product[] = [{
  id: 'scarlett-2i2', brand: 'Focusrite', mpn: /^MOSC0033$/i,
  productName: 'Focusrite Scarlett 2i2 (4th Generation)',
  claim: 'Two microphone preamps make the fourth-generation Scarlett 2i2 a fit for recording a voice and an acoustic instrument with separate microphones.',
  sourceUrl: scarlett2i2,
  aliases: /\bscarlett 2i2\b/i, profile: audioInterface,
  targets: [
    usd('https://www.guitarcenter.com/Focusrite/Scarlett-2i2-USB-C-Audio-Interface-Gen-4-1500000401653.gc', '1500000401653'),
    usd(scarlett2i2, 'MOSC0033'),
  ],
}, {
  id: 'scarlett-solo', brand: 'Focusrite', mpn: /^MOSC0032$/i,
  productName: 'Focusrite Scarlett Solo (4th Generation)',
  claim: 'One microphone preamp and a separate instrument input make the fourth-generation Scarlett Solo a fit for recording one voice or one guitar at a time.',
  sourceUrl: scarlettSolo,
  aliases: /\bscarlett solo\b/i, profile: audioInterface,
  targets: [
    usd('https://www.guitarcenter.com/Focusrite/Scarlett-Solo-USB-C-Audio-Interface-Gen-4-1500000401654.gc', '1500000401654'),
    usd(scarlettSolo, 'MOSC0032'),
  ],
}, {
  id: 'sony-a7-v', brand: 'Sony', gtin12: '027242934061', mpn: /^ILCE7M5B?$/i,
  productName: 'Sony a7 V',
  claim: 'The Sony a7 V pairs a 33 MP sensor with blackout-free electronic shooting at up to 30 fps, useful for following action and cropping later.',
  sourceUrl: sony,
  aliases: /\b(?:sony )?(?:(?:alpha |a ?|α ?)7 ?(?:v|5)|ilce ?7m5b?)\b/i, profile: cameraBody,
  targets: [
    manual('https://www.bhphotovideo.com/c/product/1935439-REG/sony_a7_v_mirrorless_camera.html'),
    manual('https://www.adorama.com/sony-alpha-a7-v-mirrorless-camera/p/isoa7m5'),
    manual(sony),
    procam('https://procam.com/products/sony-a7-v-mirrorless-camera', 'ILCE7M5/B'),
    { url: 'https://www.glazerscamera.com/products/sony-a7v-body', sku: '32317', currency: 'USD', format: 'json-ld',
      mpnIsGtin: 'unpadded' },
  ],
}, {
  id: 'canon-r6-iii', brand: 'Canon', gtin12: '013803385540', mpn: /^7084C002$/i,
  productName: 'Canon EOS R6 Mark III',
  claim: 'The Canon EOS R6 Mark III records 7K open-gate video at up to 29.97p. Its 3:2 frame gives you room to cut vertical and horizontal clips from one take.',
  sourceUrl: canon,
  aliases: /\b(?:canon )?(?:eos )?r6 ?(?:mark |mk ?)?(?:iii|3)\b/i, profile: cameraBody,
  targets: [
    manual('https://www.bhphotovideo.com/c/product/1928858-REG/canon_eos_r6_mark_iii.html'),
    manual('https://www.adorama.com/canon-eos-r6-mark-iii-mirrorless-camera-body-only/p/car6m3'),
    manual(canon),
    procam('https://procam.com/products/canon-eos-r6-mark-iii-mirrorless-camera', '7084C002'),
    { url: 'https://www.pictureline.com/products/canon-eos-r6-mark-iii-mirrorless-camera-body', sku: '7084C002',
      currency: 'USD', format: 'json-ld', placeholderOfferName: 'Default Title' },
  ],
}, {
  id: 'nikon-z6-iii', brand: 'Nikon', gtin12: '018208018901', mpn: /^1890$/,
  productName: 'Nikon Z6 III',
  claim: 'The Nikon Z6 III combines a 24.5 MP partially stacked sensor with internal 6K/60p RAW video, so you can capture RAW footage without an external recorder.',
  sourceUrl: nikon,
  aliases: /\b(?:nikon )?z ?6 ?(?:iii|3)\b/i, profile: cameraBody,
  targets: [
    manual('https://www.bhphotovideo.com/c/product/1834803-REG/nikon_z6_iii_mirrorless_camera.html'),
    manual('https://www.adorama.com/nikon-z6iii-mirrorless-camera/p/nkz6m3'),
    usd(nikon, '1890'),
    procam('https://procam.com/products/nikon-z6-iii-mirrorless-camera', '1890'),
  ],
}, {
  id: 'nord-electro-7-hp', brand: 'Nord',
  productName: 'Nord Electro 7 HP',
  claim: 'The Nord Electro 7 HP has 73 keys with Kawai hammer action for a piano feel. The standard Electro 7 73 uses a semi-weighted waterfall keyboard.',
  sourceUrl: 'https://www.nordkeyboards.com/products/nord-electro-7/specifications/',
  aliases: /\bnord electro 7 ?(?:73 ?)?hp\b/i, profile: hammer73,
  targets: [
    usd('https://www.guitarcenter.com/Nord/Electro-7HP-73-Key-Hammer-Action-Digital-Piano-1500000477627.gc', '1500000477627'),
    { url: 'https://www.andertons.co.uk/nord-electro-7-hp-stage-piano/', country: 'GB', currency: 'GBP', sku: 'NOR0055', format: 'json-ld', brandAlias: 'Clavia Nord' },
    { url: 'https://www.thomann.de/de/clavia_nord_electro_7_hp.htm', country: 'DE', currency: 'EUR', sku: '634971', format: 'microdata', brandAlias: 'Clavia Nord' },
    { url: 'https://www.thomannmusic.com/clavia_nord_electro_7_hp.htm', exportFrom: 'DE', currency: 'USD', sku: '634971', format: 'microdata', brandAlias: 'Clavia Nord' },
  ],
}];

export const cards: Card[] = products.map(({ id, productName, claim, sourceUrl, targets }) => {
  const retailerUrl = targets[0].url;
  const merchant = new URL(retailerUrl).hostname.replace(/^www\./, '');
  return { id, productName, claim, sourceUrl, retailerUrl, merchant };
});

// Search links have a separate allowlist. A domain here never authorizes a server page read.
// The names are normalized: lowercase words with single spaces for punctuation. Callers rely on the order.
export const retailerDomains = new Map(Object.entries({
  'apple.com': ['apple', 'apple store'],
  'bhphotovideo.com': ['b h photo video audio', 'b h photo video', 'b h photo'],
  'bestbuy.com': ['best buy'], 'costco.com': ['costco'], 'crutchfield.com': ['crutchfield'], 'focusrite.com': ['focusrite'],
  'guitarcenter.com': ['guitar center'], 'microcenter.com': ['micro center'], 'musiciansfriend.com': ['musician s friend'],
  'adorama.com': ['adorama'], 'rei.com': ['rei'], 'reverb.com': ['reverb'], 'sweetwater.com': ['sweetwater'],
  'target.com': ['target'], 'homedepot.com': ['the home depot'], 'walmart.com': ['walmart'],
}).flatMap(([domain, names]) => names.map(name => [name, domain] as const)));
