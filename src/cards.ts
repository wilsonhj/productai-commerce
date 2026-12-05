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
}];
