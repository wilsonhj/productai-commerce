// Sample editorial cards for the holiday guide. The copy is original and makes no product
// claims; each card names the store a reader would buy from and keeps the retailer link.
// In offline replay, each card looks up a labeled sample store instead of the real one.

export type GuideCard = {
  id: string;
  title: string;
  pick: string;
  merchant: string;
  retailerUrl: string;
  replayMerchant: string;
};

export const GUIDE: GuideCard[] = [
  {
    id: 'outdoors',
    title: 'For the friend who is always outside',
    pick: 'A packable layer or a good headlamp is an easy win. Check the store before you buy.',
    merchant: 'rei.com',
    retailerUrl: 'https://www.rei.com/',
    replayMerchant: 'offers.example',
  },
  {
    id: 'beauty',
    title: 'For the skincare devotee',
    pick: 'Gift sets go fast in December. See whether a tested code applies first.',
    merchant: 'sephora.com',
    retailerUrl: 'https://www.sephora.com/',
    replayMerchant: 'stale.example',
  },
  {
    id: 'tech',
    title: 'For the one who wants a gadget',
    pick: 'Big-box tech rarely has working codes. Let SimplyCodes say so before you hunt.',
    merchant: 'bestbuy.com',
    retailerUrl: 'https://www.bestbuy.com/',
    replayMerchant: 'no.example',
  },
  {
    id: 'stocking',
    title: 'Stocking stuffers in one trip',
    pick: 'Small things add up. A storewide code can matter more here than anywhere.',
    merchant: 'target.com',
    retailerUrl: 'https://www.target.com/',
    replayMerchant: 'untested.example',
  },
];
