// A decision references a reviewed card. The card stays authoritative for
// provider terms and URLs. A retailer's own SKU is never a second product.
import { cards } from '../cards.ts';
import { createShortlist } from './model.js';
import type { Candidate, HardwareGroup } from './model.js';

// US model identifiers from the catalog and fixed retailer sources.
// The Nord uses a normalized model name because the sellers use different SKUs.
const groups: [string, string, [string, string, string][]][] = [
  ['camera-bodies', 'Camera bodies', [
    ['sony-a7-v', 'ILCE7M5/B', 'Sony E mount'],
    ['canon-r6-iii', '7084C002', 'Canon RF mount'],
    ['nikon-z6-iii', '1890', 'Nikon Z mount'],
  ]],
  ['interfaces', 'Audio interfaces', [
    ['scarlett-2i2', 'MOSC0033', 'Scarlett 2i2, fourth generation'],
    ['scarlett-solo', 'MOSC0032', 'Scarlett Solo, fourth generation'],
  ]],
  ['keyboards', 'Stage piano', [
    ['nord-electro-7-hp', 'Electro-7-HP', '73 keys, hammer action'],
  ]],
];

export const liveCatalog = groups.map(([id, title, models]) => ({
  id, title, defaultCandidateIds: models.map(([cardId]) => cardId),
  create() {
    const hardwareGroups: HardwareGroup[] = [];
    const candidates: Candidate[] = [];
    for (const [cardId, partNumber, configuration] of models) {
      const card = cards.find(c => c.id === cardId)!;
      hardwareGroups.push({
        id: cardId, partNumber, configuration, name: card.productName,
        includedItems: ['Confirm included items with the seller'],
      });
      const evidence = {
        label: 'Product.ai catalog', url: card.sourceUrl,
        observedAt: '2026-12-15T19:13:04Z', // Source catalog revision
        note: 'This date identifies the catalog revision. Check the manufacturer and match the exact model on the written quote.',
      };
      for (const condition of ['new', 'open-box'] as const) {
        const candidateId = condition === 'new' ? cardId : cardId + '-open-box';
        candidates.push({
          id: candidateId, hardwareGroupId: cardId, caseId: 'catalog-' + candidateId, condition,
          requiredAccessories: [],
          observations: [
            { requirementId: 'identity', status: 'met', value: partNumber, reason: configuration, evidence },
            { requirementId: 'claim', status: 'unverified', value: card.claim, evidence,
              reason: 'This is the catalog statement. Review the source or request a separate claim check.' },
          ],
        });
      }
    }
    return createShortlist({
      id, title, hardwareGroups, candidates, requirements: [
        { id: 'identity', label: 'Catalog model', priority: 'optional', question: 'Which model is on the quote?' },
        { id: 'claim', label: 'Claim to check', priority: 'optional', question: 'Does the manufacturer support this claim for the selected model?' },
      ],
    });
  },
}));
