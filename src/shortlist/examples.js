// @ts-check
import { createShortlist } from './model.js';

/** @typedef {import('./model.js').Requirement} Requirement */
/** @typedef {import('./model.js').Observation} Observation */
/** @typedef {import('./model.js').Status} Status */
/** @typedef {import('./model.js').ShortlistInput} ShortlistInput */

const exampleDate = '2026-12-19T16:00:00Z';

/**
 * @param {string} requirementId
 * @param {Status} status
 * @param {string} value
 * @param {string} reason
 * @param {{label: string, note: string, question?: string}} source
 * @returns {Observation}
 */
function exampleFact(requirementId, status, value, reason, { label, note, question }) {
  return { requirementId, status, value, reason, evidence: { label, observedAt: exampleDate, note }, question };
}

/** @param {string} note */
const rigSheet = note => ({ label: 'Example rig worksheet', note });
/** @param {string} note */
const buildSheet = note => ({ label: 'Example configuration sheet', note });
/** @param {string} note */
const unitSheet = note => ({ label: 'Example unit inspection', note });

const cameraTitle = 'Documentary camera rigs';
/** @type {Requirement[]} */
const cameraRequirements = [
  { id: 'audio', label: 'Two XLR inputs', priority: 'required', question: 'Which two balanced inputs are included in this exact rig?' },
  { id: 'mount', label: 'Use owned Sony E-mount lenses', priority: 'required', question: 'Which lenses attach with verified compatibility?' },
  { id: 'identity', label: 'Exact rig identified', priority: 'required', question: 'Which body, accessories and revisions are included?' },
  { id: 'media', label: 'Approved recording media', priority: 'optional', question: 'Which recording media can sustain the selected mode?' },
  { id: 'open-gate', label: 'Open-gate recording', priority: 'optional', question: 'Does the recorded mode use the full sensor area?' },
];

const eMount = exampleFact('mount', 'met', 'Sony E-mount', 'The owned lenses attach directly.', rigSheet('The example inventory pairs Sony E-mount lenses with a native E-mount body.'));
const typeA = exampleFact('media', 'met', 'CFexpress Type A', 'The worksheet names supported media.', rigSheet('Confirm a card from the manufacturer’s approved list for the recording mode.'));
const typeB = exampleFact('media', 'met', 'CFexpress Type B', 'The worksheet names supported media.', rigSheet('Confirm a card from the manufacturer’s approved list for the recording mode.'));
const fx5Gate = exampleFact('open-gate', 'met', '5K open gate · X-OCN', 'The example recording plan selects 3:2 X-OCN.', rigSheet('Test a sample in the editor with the same frame rate and media type planned for the interview.'));

const fx5Kit = { id: 'sony-fx5-kit', name: 'Sony FX5 + XLR-H2', partNumber: 'EX-FX5-KIT-XLR2', configuration: 'E-mount body with a compatible dual-XLR handle', includedItems: ['FX5 body', 'Compatible XLR-H2 handle'] };
const fx5Body = { id: 'sony-fx5-body', name: 'Sony FX5 body', partNumber: 'EX-FX5-BODY', configuration: 'E-mount body only', includedItems: ['FX5 body'] };
const nikonZr = { id: 'nikon-zr-body', name: 'Nikon ZR', partNumber: 'EX-ZR-BODY', configuration: 'Z-mount body only', includedItems: ['ZR body'] };
const fx3a = { id: 'sony-fx3a-kit', name: 'Sony FX3A', partNumber: 'EX-FX3A-KIT', configuration: 'E-mount body with its documented audio handle', includedItems: ['FX3A body', 'FX3A XLR handle'] };
const pyxis = { id: 'pyxis-l-body', name: 'Blackmagic PYXIS 12K L', partNumber: 'EX-PYXIS-L-BODY', configuration: 'L-mount body with board revision to check', includedItems: ['PYXIS 12K L body'] };

/** @type {ShortlistInput} */
const cameraExample = {
  id: 'cameras',
  title: cameraTitle,
  requirements: cameraRequirements,
  hardwareGroups: [fx5Kit, fx5Body, nikonZr, fx3a, pyxis],
  candidates: [
    {
      id: 'fx5-kit', caseId: 'example-fx5-kit', hardwareGroupId: fx5Kit.id, condition: 'new',
      requiredAccessories: [{ name: 'Approved CFexpress Type A card', note: 'Add media approved for the selected recording mode.' }],
      observations: [
        exampleFact('audio', 'met', 'Included dual-XLR handle', 'The kit includes its compatible handle.', rigSheet('The example packing list names the FX5 body and XLR-H2 as separate included items.')),
        eMount, typeA, fx5Gate,
        exampleFact('identity', 'met', 'Body and handle identified', 'The exact kit contents are listed.', rigSheet('The sample kit code includes the XLR-H2. The body-only example has its own part number.')),
      ],
    },
    {
      id: 'fx5-body', caseId: 'example-fx5-body', hardwareGroupId: fx5Body.id, condition: 'new',
      requiredAccessories: [
        { name: 'Compatible XLR-H2 handle', note: 'Confirm the correct handle for the FX5 and add it to the rig.' },
        { name: 'Approved CFexpress Type A card', note: 'Add media approved for the selected recording mode.' },
      ],
      observations: [
        exampleFact('audio', 'unmet', 'XLR handle missing', 'The body-only option excludes the required handle.', rigSheet('Ask the seller for the compatible FX5 part. The owned FX3A handle has no compatibility evidence here.')),
        eMount, typeA, fx5Gate,
        exampleFact('identity', 'met', 'Body only', 'The example part number identifies the body-only option.', rigSheet('In the worksheet, this part number excludes the handle and added media.')),
      ],
    },
    {
      id: 'nikon-zr', caseId: 'example-nikon-zr', hardwareGroupId: nikonZr.id, condition: 'new',
      requiredAccessories: [
        { name: 'Compatible lenses or adapter', note: 'Confirm lens operation with the exact body and adapter.' },
        { name: 'Two-input recorder', note: 'Verify sync and the audio workflow.' },
        { name: 'Approved CFexpress Type B card', note: 'Confirm media for the chosen codec.' },
      ],
      observations: [
        exampleFact('audio', 'unverified', 'External audio path to test', 'The sample rig leaves two-channel audio unresolved.', {
          ...rigSheet('The worksheet proposes an external recorder and has no sync test.'), question: 'Which recorder and sync setup works with the ZR?',
        }),
        exampleFact('mount', 'unmet', 'Nikon Z-mount', 'The owned E-mount lenses need another lens setup.', rigSheet('The fixture contains no verified adapter or replacement lenses.')),
        typeB,
        exampleFact('open-gate', 'unmet', '16:9 recording plan', 'The selected sample mode is widescreen.', rigSheet('The worksheet compares the 6048 × 3402 setting for the example workflow.')),
        exampleFact('identity', 'met', 'Body only', 'The example part number identifies the body-only option.', rigSheet('The example packing list names a ZR body and leaves adapters and audio separate.')),
      ],
    },
    {
      id: 'fx3a', caseId: 'example-fx3a', hardwareGroupId: fx3a.id, condition: 'new',
      requiredAccessories: [{ name: 'Approved CFexpress Type A card', note: 'Check the media list for the selected mode.' }],
      observations: [
        exampleFact('audio', 'met', 'Included dual-XLR handle', 'The FX3A kit includes its own handle.', rigSheet('The sample kit lists the FX3A handle for this body.')),
        eMount, typeA,
        exampleFact('open-gate', 'unmet', '16:9 recording plan', 'The selected interview mode is widescreen.', rigSheet('The synthetic rig comparison selects a 16:9 recording mode.')),
        exampleFact('identity', 'met', 'Body and handle identified', 'Both components are listed.', rigSheet('The included FX3A handle is documented separately from the FX5 handle.')),
      ],
    },
    {
      id: 'pyxis-12k-l', caseId: 'example-pyxis-12k-l', hardwareGroupId: pyxis.id, condition: 'new',
      requiredAccessories: [
        { name: 'L-mount lenses', note: 'Verify image-circle coverage for open gate.' },
        { name: 'Two-input audio path', note: 'Verify the recorder and sync workflow.' },
        { name: 'Recording media, monitor and power', note: 'Confirm the complete rig for the selected recording mode.' },
      ],
      observations: [
        exampleFact('audio', 'unmet', 'One mini-XLR', 'Another balanced input is required.', rigSheet('The configuration lists one mini-XLR input and no external audio recorder.')),
        exampleFact('mount', 'unmet', 'Leica L-mount', 'The fixture omits lenses compatible with this mount.', rigSheet('The owned Sony lenses are E-mount. The selected rig needs L-mount lenses.')),
        typeB,
        exampleFact('open-gate', 'met', '12K open gate', 'The worksheet specifies 3:2 recording.', rigSheet('Test an open-gate sample in your editor at the selected resolution and frame rate.')),
        exampleFact('identity', 'unverified', 'Board revision unverified', 'The worksheet leaves the upgrade status unresolved.', {
          ...rigSheet('The example omits the dealer’s sensor-board check.'), question: 'Has the dealer checked whether this body falls below the board-upgrade cutoff?',
        }),
      ],
    },
  ],
};

const laptopTitle = 'MacBook Pro for AI development';
/** @type {Requirement[]} */
const laptopRequirements = [
  { id: 'memory', label: 'At least 24 GB memory', priority: 'required', question: 'How much unified memory is in this exact build?' },
  { id: 'storage', label: '1 TB internal SSD', priority: 'required', question: 'What is the internal SSD capacity?' },
  { id: 'identity', label: 'Exact build identified', priority: 'required', question: 'What model code and revision identify this build?' },
  { id: 'inference', label: 'Comparable local inference run', priority: 'optional', question: 'Can you test the same model, quantization, context and backend?' },
  { id: 'builds', label: 'Parallel builds', priority: 'optional', question: 'How long do two clean builds of the same project take while the editor is running?' },
  { id: 'agents', label: 'API agents', priority: 'optional', question: 'How many API agents, containers and editor windows need to run together without swapping?' },
  { id: 'battery', label: 'Battery life under load', priority: 'optional', question: 'How many hours of editing and testing do you need away from power?' },
  { id: 'display', label: '14-inch standard glass', priority: 'optional', question: 'Which display and glass option are included?' },
  { id: 'condition', label: 'Known condition and warranty', priority: 'optional', question: 'What is this unit’s condition and remaining warranty?' },
];

const m5_24 = { id: 'macbook-m5-pro-24', name: 'MacBook Pro M5 Pro · 24 GB', partNumber: 'EX-M5P-24-1TB', configuration: 'M5 Pro, 15-core CPU · 24 GB · 1 TB · 14-inch standard glass', includedItems: ['Notebook', 'Power adapter'] };
const m6_24 = { id: 'macbook-m6-24', name: 'MacBook Pro M6 · 24 GB', partNumber: 'EX-M6-24-1TB', configuration: 'M6, 12-core CPU · 24 GB · 1 TB · 14-inch display, revision pending', includedItems: ['Notebook', 'Power adapter'] };
const m5_48 = { id: 'macbook-m5-pro-48', name: 'MacBook Pro M5 Pro · 48 GB', partNumber: 'EX-M5P-48-1TB', configuration: 'M5 Pro, 18-core CPU · 48 GB · 1 TB · 14-inch standard glass', includedItems: ['Notebook', 'Power adapter'] };

const memory24 = exampleFact('memory', 'met', '24 GB unified memory', 'The worksheet lists 24 GB.', buildSheet('Use the exact memory configuration when comparing matched hardware.'));
const storage = exampleFact('storage', 'met', '1 TB internal SSD', 'The worksheet lists a 1 TB SSD.', buildSheet('The capacity refers to internal storage.'));
const standardDisplay = exampleFact('display', 'met', '14-inch standard glass', 'The fixture names the display and glass.', buildSheet('The configuration sheet calls out standard glass on the 14-inch model.'));
const match24 = exampleFact('identity', 'met', 'M5 Pro · 24 GB · 1 TB', 'The example configuration is documented.', buildSheet('This group uses the EX-M5P-24-1TB fixture code for the same hardware in both conditions.'));
const newCondition = exampleFact('condition', 'met', 'New, sample warranty listed', 'The sample condition and warranty are listed.', unitSheet('The new example specifies unused condition and a 12-month sample warranty.'));
const unresolvedInference = exampleFact('inference', 'unverified', 'Comparable run needed', 'The worksheet lacks a matched local inference run.', {
  label: 'Example inference worksheet', note: 'No results on the same workload and backend are recorded for this build.',
});
const workloadChecks = [
  exampleFact('builds', 'unverified', 'Build timing needed', 'The example has no parallel build timings.', buildSheet('Use the same repository, toolchain and cache settings for each build.')),
  exampleFact('agents', 'unverified', 'Concurrency unknown', 'The worksheet leaves the number of agents open.', buildSheet('Check memory pressure with your editor, local services and agent sessions running together.')),
  exampleFact('battery', 'unverified', 'Runtime unknown', 'The example has no battery test under development load.', buildSheet('Measure time away from power with the same screen brightness and workload.')),
];
const facts24 = [memory24, storage, match24, unresolvedInference, standardDisplay, ...workloadChecks];
const outlet = { name: 'Notebook Outlet, Tustin', storeId: 'notebook-outlet-tustin' };

/** @type {ShortlistInput} */
const laptopExample = {
  id: 'macbooks',
  title: laptopTitle,
  requirements: laptopRequirements,
  hardwareGroups: [m5_24, m6_24, m5_48],
  candidates: [
    {
      id: 'm5-24', caseId: 'example-m5-24-new', hardwareGroupId: m5_24.id, condition: 'new',
      requiredAccessories: [], observations: [...facts24, newCondition],
    },
    {
      id: 'm6-24', caseId: 'example-m6-24-new', hardwareGroupId: m6_24.id, condition: 'new',
      requiredAccessories: [],
      observations: [
        memory24, storage, newCondition, ...workloadChecks,
        exampleFact('identity', 'unverified', 'Revision to confirm', 'The model revision is unresolved in this fictional example.', buildSheet('Request the original configuration label and exact part number.')),
        exampleFact('inference', 'unverified', 'Indirect benchmark', 'The recorded run used a different test machine and backend.', {
          label: 'Example inference worksheet', note: 'The fictional report cannot establish equivalent performance on the selected machine.',
        }),
        exampleFact('display', 'unverified', 'Glass option unresolved', 'The worksheet provides no glass specification.', buildSheet('The display size appears in the fixture. The glass option is omitted.')),
      ],
    },
    {
      id: 'm5-48', caseId: 'example-m5-48-new', hardwareGroupId: m5_48.id, condition: 'new',
      requiredAccessories: [],
      observations: [
        exampleFact('memory', 'met', '48 GB unified memory', 'The worksheet lists 48 GB.', buildSheet('The 48 GB configuration uses a different part number from the 24 GB build.')),
        storage, standardDisplay, newCondition, ...workloadChecks,
        exampleFact('identity', 'met', 'M5 Pro · 48 GB · 1 TB', 'The example configuration is documented.', buildSheet('The EX-M5P-48-1TB fixture code identifies this exact configuration.')),
        exampleFact('inference', 'met', 'Matched test protocol', 'The fictional sample used the comparison workload.', {
          label: 'Example inference worksheet', note: 'The sample run records the same 8B model, 4-bit quantization, 8K context and backend.',
        }),
      ],
    },
    {
      id: 'm5-24-box-a', caseId: 'example-m5-24-open-a', hardwareGroupId: m5_24.id, condition: 'open-box',
      seller: { ...outlet, unitId: 'A42' },
      requiredAccessories: [],
      observations: [
        ...facts24,
        exampleFact('condition', 'unverified', 'Open box, warranty unknown', 'The remaining warranty is unresolved for A42.', unitSheet('The example lists minor wear on a corner and leaves the warranty end date blank.')),
      ],
    },
    {
      id: 'm5-24-box-b', caseId: 'example-m5-24-open-b', hardwareGroupId: m5_24.id, condition: 'open-box',
      seller: { ...outlet, unitId: 'B12' },
      requiredAccessories: [],
      observations: [
        ...facts24,
        exampleFact('condition', 'met', 'Open box, six-month sample warranty', 'The example lists condition and remaining warranty for B12.', unitSheet('The synthetic inspection lists light wear, the included charger and six months of coverage.')),
      ],
    },
  ],
};

export const shortlistExamples = [
  {
    id: 'cameras',
    title: cameraTitle,
    label: 'Example data',
    description: 'Compare complete camera rigs for interviews and documentary work.',
    defaultCandidateIds: ['fx5-kit', 'fx5-body', 'nikon-zr'],
    create: () => createShortlist(cameraExample),
  },
  {
    id: 'macbooks',
    title: laptopTitle,
    label: 'Example data',
    description: 'Compare memory, storage and exact builds for local inference and parallel builds.',
    defaultCandidateIds: ['m5-24', 'm6-24', 'm5-48'],
    create: () => createShortlist(laptopExample),
  },
];
