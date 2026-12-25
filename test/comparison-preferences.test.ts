import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveComparison, fixtureComparison, preferences } from '../src/comparison.ts';
import type { Card } from '../src/contract.ts';

const card: Card = {
  id: 'example-interface', productName: 'Focusrite Scarlett 2i2 (4th Generation)', claim: 'Example claim.',
  sourceUrl: 'https://example.com/source', retailerUrl: 'https://example.com/item', merchant: 'example.com',
};

test('delivery durations do not override a dollar budget or become a budget themselves', async () => {
  for (const [prompt, expected] of [
    ['Delivery in under 3 days. My budget is $150.', [14900, 9900]],
    ['Shipping in up to 2 business days. Budget $100.', [9900]],
    ['Pickup in under 90 minutes', [14900, 9900]],
    ['Delivery in no more than 24 hours', [14900, 9900]],
    ['Delivery in under 2 weeks', [14900, 9900]],
    ['Delivery in under 1.5 hours', [14900, 9900]],
  ] as const) {
    const result = await fixtureComparison(card, { prompt });
    assert.deepEqual(result.options.map(option => option.priceCents), expected, prompt);
  }
});

test('an explicit dollar budget takes priority over a bare shortlist limit', async () => {
  const result = await fixtureComparison(card, { prompt: 'Keep the shortlist under 3; my budget is $100.' });
  assert.deepEqual(result.options.map(option => option.priceCents), [9900]);
});

test('explicit condition limits filter the example listings', async () => {
  for (const [prompt, expected] of [
    ['Open-box only', ['open_box']],
    ['Only open box listings, please', ['open_box']],
    ['No used, open-box only', ['open_box']],
    ['No used and only open-box', ['open_box']],
    ['Only refurbished listings', []],
    ['Used only', []],
  ] as const) {
    const result = await fixtureComparison(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), expected, prompt);
  }
});

const shopping = [
  { title: 'Scarlett Solo audio interface', price: '$55', source: 'example.com', link: 'https://example.com/unknown' },
  { title: 'Used Scarlett Solo audio interface', price: '$60', source: 'example.com', link: 'https://example.com/used' },
  { title: 'Brand-new Scarlett Solo audio interface', price: '$110', source: 'example.com', link: 'https://example.com/new' },
  { title: 'Refurbished Scarlett Solo audio interface', price: '$70', source: 'example.com', link: 'https://example.com/refurbished' },
  { title: 'Open-box Scarlett Solo audio interface', price: '$80', source: 'example.com', link: 'https://example.com/open-box' },
];
const compare = createLiveComparison('fixture-key', {
  provider: 'serper',
  fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }),
});

test('live results filter required conditions and exclusions before applying the retailer cap', async () => {
  for (const [prompt, expected] of [
    ['Open-box only', ['open_box']],
    ['Only open-box or refurbished', ['refurbished', 'open_box']],
    ['Only open-box units or refurbished items', ['refurbished', 'open_box']],
    ['New, refurbished or open-box listings only. No new.', ['refurbished', 'open_box']],
    ['Only refurbished or open-box listings. No refurbished.', ['open_box']],
  ] as const) {
    const result = await compare(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), expected, prompt);
  }
});

test('a soft condition preference leaves other conditions eligible', async () => {
  for (const prompt of ['Prefer open-box', 'Open box or refurbished is fine', 'Open-box only if it has a warranty']) {
    const result = await compare(card, { prompt });
    assert.deepEqual(result.options.map(option => option.condition), ['unspecified', 'used'], prompt);
  }
});

function compareTitles(titles: string[], prompt: string) {
  const shopping = titles.map((title, index) => ({
    title, source: card.merchant, link: `https://example.com/item-${index}`, price: '$90',
  }));
  const compare = createLiveComparison('fixture-key', {
    provider: 'serper',
    fetch: async url => Response.json(String(url).endsWith('/shopping') ? { shopping } : { organic: [] }),
  });
  return compare(card, { prompt });
}

test('a compatibility statement leaves condition unknown and passes an exclusion of used listings', async () => {
  const titles = ['USB audio interface that can be used with Mac', 'Used USB audio interface for Mac'];
  const { options } = await compareTitles(titles, 'No preowned listings');
  assert.deepEqual(options.map(option => [option.title, option.condition]), [[titles[0], 'unspecified']]);
});

test('the shopper can exclude each name for a listed condition', async () => {
  for (const term of ['preowned', 'pre-owned', 'secondhand', 'second-hand', 'like-new', 'renewed', 'reconditioned']) {
    const title = `${term} USB audio interface`;
    const { options } = await compareTitles([title, 'Brand-new USB audio interface'], `Avoid ${term} options`);
    assert.deepEqual(options.map(option => option.condition), ['new'], term);
  }
});

test('condition-only requests filter provider and fixture listings, including listings with no condition', async () => {
  const titles = ['USB audio interface', 'Pre-owned USB audio interface', 'Renewed USB audio interface',
    'Open-box USB audio interface', 'USB audio interface (New)'];
  for (const [prompt, expected] of [
    ['Open-box only', ['open_box']], ['Only preowned options', ['used']], ['Refurbished listings only', ['refurbished']],
    ['New only', ['new']], ['Only used or refurbished', ['used', 'refurbished']],
    ['Used or renewed only', ['used', 'refurbished']], ['No used, open-box only', ['open_box']],
  ] as const) {
    const { options } = await compareTitles(titles, prompt);
    assert.deepEqual(options.map(option => option.condition), expected, prompt);
  }
  const examples = await fixtureComparison(card, { prompt: 'Open-box only' });
  assert.deepEqual(examples.options.map(option => option.condition), ['open_box']);
});

test('a manual for the interface is excluded and an interface supplied with its manual qualifies', async () => {
  const titles = ['Scarlett 2i2 USB Audio Interface User Manual PDF', 'User manual for Scarlett 2i2',
    'Scarlett Solo USB audio interface PDF', 'Scarlett Solo user guide',
    'Scarlett Solo USB audio interface with user manual'];
  const { options } = await compareTitles(titles, 'Compare interfaces');
  assert.deepEqual(options.map(option => option.title), [titles[4]]);
});

test('a used label after the product name still filters used listings, and "never used" is not a condition', async () => {
  for (const [title, condition] of [
    ['Scarlett 2i2 USB audio interface Used with Box', 'used'],
    ['Scarlett Solo USB audio interface - Used for 2 months', 'used'],
    ['Scarlett 2i2 USB audio interface used as is', 'used'],
    ['Scarlett 2i2 USB audio interface, was used once', 'used'],
    ['Never used Scarlett Solo USB audio interface', 'unspecified'],
  ] as const) {
    const all = await compareTitles([title], 'Compare interfaces');
    assert.deepEqual(all.options.map(option => option.condition), [condition], title);
    const { options } = await compareTitles([title], 'No used listings');
    assert.equal(options.length, condition === 'used' ? 0 : 1, title);
  }
});

test('bare new in the prompt requires a condition label in the listing', async () => {
  const titles = ['New Scarlett Solo USB audio interface', 'Scarlett Solo USB audio interface - New'];
  const { options } = await compareTitles(titles, 'New only');
  assert.deepEqual(options.map(option => option.title), [titles[1]]);
});

test('a compatibility phrase does not erase a separate used label', async () => {
  const title = 'Used Scarlett Solo USB audio interface that can be used with Mac';
  const { options } = await compareTitles([title], 'Used only');
  assert.deepEqual(options.map(option => option.title), [title]);
});

const everyCondition = ['new', 'open_box', 'refurbished', 'used', 'unspecified'] as const;
const acceptedBy = (prompt: string) => everyCondition.filter(condition => preferences({ prompt }).accepts(null, condition));
const allBut = (...dropped: string[]) => everyCondition.filter(condition => !dropped.includes(condition));

test('a second negative welcomes a condition and a denied need excludes nothing', () => {
  for (const prompt of [
    "I'm not opposed to used", 'No problem with used', 'Nothing wrong with used', "I wouldn't say no to used",
    'No issue with open box', 'Not against refurbished', 'I do not mind used', 'No objections to refurbished or open box',
    'Why not used?', 'Not necessarily new', 'No need for new', 'No need to be new', 'Not only new',
    'It does not have to be new', "It doesn't need to be brand new", 'New is not required', 'No matter if new or used',
    'No preference between new and used', 'No need for a new Sony a7 V', "I don't need a new Sony a7 V",
    'If not new, open box is fine', 'Not only new Sony a7 V bodies',
  ]) {
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
    assert.ok(!preferences({ prompt }).unconfirmedNew('unspecified'), prompt);
  }
});

test('a real negation still excludes its condition', () => {
  for (const [prompt, ...dropped] of [
    ['No used', 'used'], ['Not refurbished or used', 'refurbished', 'used'], ['Avoid used', 'used'],
    ['I never buy used', 'used'], ['Nothing second-hand', 'used'], ["I don't want used", 'used'],
    ['No used, refurbished or open box', 'open_box', 'refurbished', 'used'],
    ['Nothing against open box, but no used', 'used'], ['No problem with open box, not refurbished', 'refurbished'],
    ['No rush, not used', 'used'], ['I want to avoid problems with used', 'used'], ['Not keen on refurbished', 'refurbished'],
  ] as const) {
    assert.deepEqual(acceptedBy(prompt), allBut(...dropped), prompt);
  }
});

test('a plain requirement for new works like "new only"', () => {
  for (const prompt of [
    'Must be new', 'It must be new.', 'Needs to be new', 'I need it new', 'I want it new, not used', 'I only want brand new',
    'Brand new, not used', 'Brand new please', 'New ones only', 'Must be brand new in box',
    'Sony a7 V, must be new', 'No used gear, needs to be new', 'No used must be new', 'Nothing less than brand new',
    'Not interested in used, brand new please', 'Nothing but new',
  ]) {
    const wanted = preferences({ prompt });
    assert.ok(wanted.accepts(null, 'new'), prompt);
    for (const condition of ['open_box', 'refurbished', 'used', 'unspecified'] as const) {
      assert.ok(!wanted.accepts(null, condition), `${prompt}: ${condition}`);
    }
    assert.ok(wanted.unconfirmedNew('unspecified'), prompt);
  }
  for (const [prompt, expected] of [
    ['Must be new or open box', ['new', 'open_box']],
  ] as const) {
    assert.deepEqual(acceptedBy(prompt), expected, prompt);
  }
});

test('"new" as an ordinary word, or a soft or denied wish, requires no condition', () => {
  for (const prompt of [
    'Is the new Sony a7 V worth it?', 'New Sony a7 V release', "I'm new to photography", 'Which new lens should I get?',
    'A new way to shoot', "What's new?", 'Ships to New York', 'Sony a7 V new', 'Sony a7 V, new',
    'I must be new to this', 'I need a new way to record', 'I want a new lens with it', 'I want the new one',
    'It does not have to be new', "I don't need it new", 'No need for it to be new', 'Must be new if possible',
    'I would like it new', 'Brand new, or open box is fine', 'I want new, but used is fine', 'Does it need to be new?',
  ]) {
    assert.ok(preferences({ prompt }).accepts(null, 'unspecified'), prompt);
  }
});

test('a stated requirement for new filters provider listings', async () => {
  const titles = ['Used USB audio interface', 'Open-box USB audio interface', 'USB audio interface (New)'];
  for (const prompt of ['Must be new', 'Brand new, not used', 'New ones only']) {
    const { options } = await compareTitles(titles, prompt);
    assert.deepEqual(options.map(option => option.condition), ['new'], prompt);
  }
});

test('a budget written in thousands is read, and a resolution or another currency is not', () => {
  for (const [prompt, cents] of [
    ['Budget under 2k', 200000], ['under $2.5k', 250000], ['max 3k', 300000],
    ['My budget is 1.5k.', 150000], ['No more than 2K, please', 200000], ['under 2k for the body', 200000], ['$3k max', 300000],
  ] as const) {
    assert.equal(preferences({ prompt }).budgetCents, cents, prompt);
  }
  for (const prompt of [
    'under 4k monitor', 'A 4K video camera', '2k resolution', 'Records video up to 4k', 'Shoots video at max 4k', 'under 4k video',
    'Ship to 94103', 'under 90210', 'under €2k', 'under 2k euros', 'under 2k€', 'under £2.5k', 'max 3k yen', 'a 4k budget monitor',
    'under 2km', 'max 3kg',
  ]) {
    assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  }
});

test('short and emphatic requirements for new are read', () => {
  for (const prompt of ['New please, no refurbs', 'I require a new one', 'new and sealed only']) {
    assert.deepEqual(acceptedBy(prompt), ['new'], prompt);
  }
  for (const prompt of ["I'm just new to this", "what's new is essential to me", 'a new lens is a must', "I'm new, not used to mirrorless"]) {
    assert.ok(acceptedBy(prompt).includes('refurbished'), prompt);
  }
});

test('other second negatives exclude nothing, and "refurbs" is understood', () => {
  for (const prompt of ['no qualms about used', 'no hesitation with open box', 'no reservations about used', 'no reason not to buy used', 'No strong feelings about used']) {
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
  }
  for (const prompt of ['no refurbs', 'no refurb units']) assert.deepEqual(acceptedBy(prompt), allBut('refurbished'), prompt);
});

test('a resolution something supports is not a budget', () => {
  for (const prompt of ['supports up to 4k', 'the screen goes up to 5k', 'displays up to 8k']) assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  for (const [prompt, cents] of [['under 2k body only', 200_000], ['I can spend up to 2k on it', 200_000]] as const) {
    assert.equal(preferences({ prompt }).budgetCents, cents, prompt);
  }
});

test('"used" as a verb names no condition', () => {
  for (const prompt of ['I have never used a camera', "I've only used a phone before", 'New here, never used a camera', "I'm not used to mirrorless", "I haven't used one", 'It will not be used for video', "new, never used one before"]) {
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
  }
  for (const prompt of ['I never buy used', "I'd rather not have used gear", "I don't want to have used items", 'no used, the last one broke', "I'd rather not buy used to save money", 'not buying used a second time']) {
    assert.deepEqual(acceptedBy(prompt), allBut('used'), prompt);
  }
});

test('a refusing word next to a condition excludes it, before or after', () => {
  for (const [prompt, ...refused] of [
    ['exclude used', 'used'], ['skip refurbished', 'refurbished'], ['anything but used', 'used'], ["won't buy used", 'used'], ['I hate used gear', 'used'],
    ["don't show me any refurbished", 'refurbished'], ['neither used nor refurbished', 'used', 'refurbished'],
    ['used is not ok', 'used'], ['used not wanted', 'used'], ['used? no thanks', 'used'],
  ] as const) assert.deepEqual(acceptedBy(prompt), allBut(...refused), prompt);
  for (const prompt of ["don't exclude used", 'why exclude used?', 'no need to avoid refurbished', 'I hate new packaging waste, used is fine',
    'nothing new is required', 'just new, so I don\'t know much', 'new or used is essential reading', 'it should be used with an iPad', "it won't get used much", "it won't be used a lot", 'I hate to miss a used deal', 'not against anything but used']) {
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
  }
});

test('refusing everything else requires the condition, new or not', () => {
  for (const prompt of ['anything but new is out', 'I refuse to buy anything but new']) assert.deepEqual(acceptedBy(prompt), ['new'], prompt);
  assert.deepEqual(acceptedBy('must be refurbished'), ['refurbished']);
});

test('more ways to write a budget, and another currency is left unread', () => {
  for (const prompt of ['less than 2k', '< 2k', '<$2000']) assert.equal(preferences({ prompt }).budgetCents, 200_000, prompt);
  for (const prompt of ['under 2000 euros', 'under 2000 yen', 'under €2k budget', 'less than 3 lenses', 'supports 4k max', 'a 4k budget monitor']) {
    assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  }
});

test('a comparison answer says how the request was read, without repeating it', async () => {
  const read = { requiredConditions: ['new'], excludedConditions: [], conflictingConditions: [], budgetCents: 200_000 };
  const prompt = 'New only, under $2,000, for my studio';
  const unavailable = createLiveComparison('');
  const failing = createLiveComparison('fixture-key', { fetch: async () => Response.json({ results: [] }) });
  for (const lookup of [fixtureComparison, unavailable, failing]) {
    assert.deepEqual((await lookup(card, { prompt })).interpretation, read);
  }
  assert.deepEqual((await fixtureComparison(card, { prompt: 'no used or refurbished' })).interpretation,
    { requiredConditions: [], excludedConditions: ['used', 'refurbished'], conflictingConditions: [], budgetCents: null });
  assert.doesNotMatch(JSON.stringify(await fixtureComparison(card, { prompt })), /studio/);
});

test('a passing remark, a question or a resolution next to a term filters nothing', () => {
  for (const prompt of ['Everything but the new strings is original', 'except for the new price, I like it', 'is used not ok?', 'a monitor with 4k max']) {
    const read = preferences({ prompt });
    assert.deepEqual([everyCondition.filter(kind => read.accepts(null, kind)).length, read.budgetCents], [everyCondition.length, null], prompt);
  }
});

test('needing or wanting new or another condition is an open choice, not a requirement', () => {
  for (const prompt of [
    "I need new or used, don't care", 'I want new or used, whatever is cheapest', 'we need new or second hand, either works',
    'I need it new or like new', 'I want a new one or a refurbished one',
  ]) assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
  assert.deepEqual(acceptedBy('it must be open box or new'), ['new', 'open_box']);
});

test('a floor is never a maximum', () => {
  for (const prompt of [
    'not less than $1000', 'no less than $1500, I want quality', 'nothing less than $1500', "I don't want to spend less than $1000",
    'not under $500', 'nothing below $700', 'at least $800', 'more than $900 is fine', 'at least a $500 budget', "I don't want anything under $300",
  ]) assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  assert.equal(preferences({ prompt: 'no more than $700' }).budgetCents, 70_000);
});

test('"no new" excludes new only when it is about the condition', () => {
  for (const prompt of [
    'no new features needed', "I'm not new to this", 'nothing new to report, just find the best price',
    'no new gimmicks, just reliable', 'I want to avoid the new year rush',
  ]) assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
  for (const prompt of ['No new.', 'no new ones for me', 'avoid new items altogether', 'not new - refurbished is fine', 'not new (used is fine)', 'no new/open box', 'no new ones', 'no new or refurbished', 'not new, open box']) {
    assert.ok(!acceptedBy(prompt).includes('new'), prompt);
  }
});

test('a saving, a delivery cost or an instalment is not the budget', () => {
  for (const prompt of [
    'save up to $200', 'up to $100 off', 'shipping under $10', 'monthly payments under $50', 'under $50 a month',
    'a $300 budget laptop', '$50 savings', 'up to $50 discount', 'up to $40 rebate', 'under $10 shipping', 'up to $20 delivery',
    'I have $50 budget for a bag', 'laptop, $20 budget for shipping',
  ]) assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  for (const prompt of ['$2,000 budget', 'camera, $2,000 budget, body only', 'under $2,000 with free shipping',
    'under $2,000 shipping included', 'max $2,000 delivery included', 'I need fast delivery under $2,000', 'No hidden fees under $2,000',
    'under $2,000 off-brand is fine', 'under $2,000 off-camera flash']) {
    assert.equal(preferences({ prompt }).budgetCents, 200_000, prompt);
  }
});

test('only an amount the shopper will pay now is the budget, and two maxima give none', () => {
  for (const prompt of [
    'a lens costs less than $300 extra', 'I paid less than $500 for my last one, what now?', 'I sold my old one for less than $800',
    'it was less than $1000 last year', 'my last camera was < $500', 'shutter count less than 5k', 'is it less than $100 to ship?',
    'is there a crop below 6k?', 'does it overheat under 4k?', 'camera under 4k', 'under $2,000 for the body, under $500 for a lens',
    'under $800 or under $900',
  ]) assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  for (const [prompt, cents] of [
    ['a lens costs less than $300 extra, camera under $2500', 250_000], ['less than $1.5k', 150_000], ['<$1000', 100_000],
    ['I want to spend less than $950', 95_000], ['under $2000, up to 10 fps', 200_000], ['under 2000, max 5 lenses', 200_000],
    ['under $900, $900 max', 90_000], ['budget under 4k', 400_000], ['I can spend up to 4k', 400_000],
  ] as const) assert.equal(preferences({ prompt }).budgetCents, cents, prompt);
});

test('a question, hearsay or a passing dislike states no requirement and no refusal', () => {
  for (const prompt of [
    'It should be new', 'wondering if it should be new', 'anyone know if it has to be new for the warranty', 'which should be new and which used?',
    'I used to think it must be new. Used is fine', 'the battery must be new, the body can be used', 'does it have to be new',
    'my friend said it has to be new', 'I hate used car salesmen, just the best price', 'skip the new model hype, I want value',
    "I can't stand new packaging", 'should I skip used?', 'everything but the new strings is original', 'nothing but new strings please',
  ]) assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
});

// These patterns changed no verdict on the independent review's prompts, so they were removed. The reading
// line tells the shopper that nothing was read, which costs a sentence; a wrong filter hides listings.
test('rarer wordings are left unread on purpose', () => {
  for (const prompt of [
    'Condition: new', 'New or nothing', 'new is a must', 'Just new ones', '2k budget', '2k max', 'my max is 3k',
  ]) {
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
    assert.equal(preferences({ prompt }).budgetCents, null, prompt);
  }
});

test('new old stock is not a condition, and a request that asks for and rules out a condition filters on neither', () => {
  for (const [prompt, expected] of [
    ['new only, no new old stock', ['new']], ['must be new, not new old stock', ['new']],
    ['brand new, not new-open box', ['new']],
  ] as const) assert.deepEqual(acceptedBy(prompt), expected, prompt);
  for (const prompt of ['new only, no new', 'used only, no used please']) {
    const read = preferences({ prompt });
    assert.deepEqual(acceptedBy(prompt), everyCondition, prompt);
    assert.deepEqual([read.interpretation.requiredConditions, read.interpretation.excludedConditions], [[], []], prompt);
    assert.equal(read.interpretation.conflictingConditions.length, 1, prompt);
  }
  assert.deepEqual(acceptedBy('only new or used, no new'), ['used']);
});

test('each budget guard rejects an amount the shopper did not set as the limit', () => {
  for (const [prompt, budgetCents] of [
    ['The old one was under 2k', null], ['a screen under 2k resolution', null], ['Is it under 2k?', null],
    ['It records video up to 2k', null], ['budget under 5000k', null], ['Budget $800, up to 200 shots per charge', 80_000],
  ] as const) assert.equal(preferences({ prompt }).budgetCents, budgetCents, prompt);
});

test('each condition guard leaves alone what the shopper did not ask to filter', () => {
  for (const [prompt, expected] of [
    ['It must be used for video', everyCondition], ['I never used Canon before', everyCondition],
    ['I don’t want used cameras', allBut('used')],
    ['No used, refurbished is not a problem', allBut('used')],
    ['not refurbished and must be new', ['new']],
  ] as const) assert.deepEqual(acceptedBy(prompt), expected, prompt);
});

test('a request that no model or market matches still says how it was read', async () => {
  const answer = await createLiveComparison('test-only', { fetch: async () => Response.json({ results: [] }) })(
    card, { prompt: 'new only, German retailers only' });
  assert.match(answer.notice, /No supported model or market/);
  assert.deepEqual(answer.interpretation.requiredConditions, ['new']);
});

test('refusing one condition leaves the "only" that follows it in force', () => {
  for (const [prompt, required, refused] of [
    ['not used, new only', 'new', ['used']], ['no used, new only', 'new', ['used']],
    ['not refurbished, new only', 'new', ['refurbished']], ['never used, new only', 'new', ['used']],
    ['not used or refurbished, new only', 'new', ['used', 'refurbished']],
    ['no used, refurbished, new only', 'new', ['used', 'refurbished']],
    ['I do not want used, new only', 'new', []], ["I'm not looking for used, new only please", 'new', []],
    ['without used, new only', 'new', ['used']], ['no open box, used only', 'used', ['open_box']],
  ] as const) {
    const { interpretation } = preferences({ prompt });
    assert.deepEqual(acceptedBy(prompt), [required], prompt);
    assert.deepEqual(interpretation.conflictingConditions, [], prompt);
    for (const kind of refused) assert.ok(interpretation.excludedConditions.includes(kind), prompt);
  }
  // The refusal still covers a list that "only" ends.
  assert.ok(preferences({ prompt: "I don't need new or used only" }).accepts(null, 'refurbished'));
});

test('a budget range is read at its higher end', () => {
  for (const [prompt, cents] of [
    ['budget $2k-$3k', 300_000], ['budget: $2k to $3k', 300_000], ['budget $1,500-$2,000', 200_000],
    ['budget $1500 – 2000', 200_000], ['budget $2k - 3k', 300_000], ['budget 2-3k', 300_000], ['budget is $800 to $1,000 max', 100_000],
    // What follows is not a second amount.
    ['budget $2k - 3 lenses', 200_000], ['under $900 - 4000 mAh battery', 90_000], ['budget $500 to start', 50_000],
    ['under $900 - $50 off coupon', 90_000],
  ] as const) {
    assert.equal(preferences({ prompt }).budgetCents, cents, prompt);
  }
});
