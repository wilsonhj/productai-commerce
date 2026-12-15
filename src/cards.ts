import type { Card } from './contract.ts';

// The catalog of cards the server can show. Ids must be unique; createApp checks.
export const cards: Card[] = [{
  id: 'scarlett-2i2',
  productName: 'Focusrite Scarlett 2i2 (4th Generation)',
  claim: 'Two microphone preamps make the fourth-generation Scarlett 2i2 a fit for recording a voice and an acoustic instrument with separate microphones.',
  sourceUrl: 'https://us.focusrite.com/products/scarlett-2i2',
  retailerUrl: 'https://www.guitarcenter.com/Focusrite/Scarlett-2i2-USB-C-Audio-Interface-Gen-4-1500000401653.gc',
  merchant: 'guitarcenter.com',
}, {
  id: 'scarlett-solo',
  productName: 'Focusrite Scarlett Solo (4th Generation)',
  claim: 'One microphone preamp and a separate instrument input make the fourth-generation Scarlett Solo a fit for recording one voice or one guitar at a time.',
  sourceUrl: 'https://us.focusrite.com/products/scarlett-solo',
  retailerUrl: 'https://www.guitarcenter.com/Focusrite/Scarlett-Solo-USB-C-Audio-Interface-Gen-4-1500000401654.gc',
  merchant: 'guitarcenter.com',
}, {
  id: 'sony-a7-v',
  productName: 'Sony a7 V',
  claim: 'The Sony a7 V pairs a 33 MP sensor with blackout-free electronic shooting at up to 30 fps, useful for following action and cropping later.',
  sourceUrl: 'https://electronics.sony.com/imaging/interchangeable-lens-cameras/all-interchangeable-lens-cameras/p/ilce7m5-b',
  retailerUrl: 'https://www.bhphotovideo.com/c/product/1935439-REG/sony_a7_v_mirrorless_camera.html',
  merchant: 'bhphotovideo.com',
}, {
  id: 'canon-r6-iii',
  productName: 'Canon EOS R6 Mark III',
  claim: 'The Canon EOS R6 Mark III records 7K open-gate video at up to 29.97p. Its 3:2 frame gives you room to cut vertical and horizontal clips from one take.',
  sourceUrl: 'https://www.usa.canon.com/shop/p/eos-r6-mark-iii',
  retailerUrl: 'https://www.bhphotovideo.com/c/product/1928858-REG/canon_eos_r6_mark_iii.html',
  merchant: 'bhphotovideo.com',
}, {
  id: 'nikon-z6-iii',
  productName: 'Nikon Z6 III',
  claim: 'The Nikon Z6 III combines a 24.5 MP partially stacked sensor with internal 6K/60p RAW video, so you can capture RAW footage without an external recorder.',
  sourceUrl: 'https://www.nikonusa.com/p/z6iii/1890',
  retailerUrl: 'https://www.bhphotovideo.com/c/product/1834803-REG/nikon_z6_iii_mirrorless_camera.html',
  merchant: 'bhphotovideo.com',
}, {
  id: 'nord-electro-7-hp',
  productName: 'Nord Electro 7 HP',
  claim: 'The Nord Electro 7 HP has 73 keys with Kawai hammer action for a piano feel. The standard Electro 7 73 uses a semi-weighted waterfall keyboard.',
  sourceUrl: 'https://www.nordkeyboards.com/products/nord-electro-7/specifications/',
  retailerUrl: 'https://www.guitarcenter.com/Nord/Electro-7HP-73-Key-Hammer-Action-Digital-Piano-1500000477627.gc',
  merchant: 'guitarcenter.com',
}];
