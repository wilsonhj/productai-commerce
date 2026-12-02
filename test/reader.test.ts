import assert from 'node:assert/strict';
import test from 'node:test';
import type { Card, Lookup } from '../src/contract.ts';
import { renderLookup } from '../src/reader/client.js';
import { renderReader } from '../src/reader/page.ts';
import { exampleLookup, revealUrl } from './fixtures/checkout.ts';

const card: Card = {
  id: 'recording-card',
  productName: 'Recording <Interface>',
  claim: 'Two inputs for a singer & guitarist.',
  sourceUrl: 'https://example.com/specifications',
  retailerUrl: 'https://example.com/product?ref=x%2Fy&partner=guide',
  merchant: 'example.com',
};

test('the initial recommendation and original links are available without JavaScript', () => {
  const page = renderReader(card, 'fixture');

  assert.match(page, /<h1[^>]*>Recording &lt;Interface&gt;<\/h1>/);
  assert.match(page, /Two inputs for a singer &amp; guitarist\./);
  assert.match(page, /href="https:\/\/example.com\/specifications"/);
  assert.match(page, /href="https:\/\/example.com\/product\?ref=x%2Fy&amp;partner=guide"[^>]*>Visit retailer/);
  assert.match(page, /Check store savings/);
  assert.match(page, /role="status"/);
  assert.match(page, /Example data/);
  assert.doesNotMatch(renderReader(card, 'live'), /Example data/);
});

test('offer results preserve provider order, exact decoded URLs and separate evidence dates', () => {
  const { html } = renderLookup({ ...exampleLookup, freshness: 'stale' });
  const first = html.indexOf('Example offer A');
  const second = html.indexOf('Example offer B');

  assert.match(html, /SimplyCodes/);
  assert.match(html, /example\.com/);
  assert.match(html, /Confirm whether this product qualifies at checkout/);
  assert.match(html, /<time datetime="2026-11-30T18:00:00Z">[^<]+<\/time>[^<]*\s*<[^>]+>Stale evidence/);
  assert(first >= 0 && second > first);
  assert.match(html.slice(first, second), /datetime="2026-11-29T12:00:00Z"/);
  assert.match(html.slice(first, second), /Last test worked/);
  assert.match(html.slice(second), /Test date unavailable/);
  assert.match(html.slice(second), /Mixed or uncertain test results/);

  const hrefs = Array.from(html.matchAll(/href="([^"]+)"/g), (match) => match[1].replaceAll('&amp;', '&'));
  assert.deepEqual(hrefs, [revealUrl, 'https://example.com/store']);
});

test('non-offer results explain their own scope and omit handoff actions', () => {
  const expectations = {
    empty: 'No offers returned',
    scoped_negative: 'No offers found in checked channels',
    untested: 'Store offers are untested',
    withheld: 'Offer details withheld',
    unresolved: 'Store could not be matched',
  } as const;

  for (const [state, message] of Object.entries(expectations)) {
    const lookup: Lookup = {
      ...exampleLookup, state: state as Lookup['state'], offers: [], evidenceAt: null,
      freshness: 'unmeasured', channels: state === 'scoped_negative' ? ['public store promotions'] : [],
    };
    const result = renderLookup(lookup);

    assert.equal(result.status, message, state);
    assert.doesNotMatch(result.html, /<a\b|Send feedback/, state);
    assert.match(result.html, /Evidence date unavailable/, state);
    if (state === 'scoped_negative') assert.match(result.html, /public store promotions/);
  }
});

test('date-only evidence keeps its original precision', () => {
  const { html } = renderLookup({ ...exampleLookup, evidenceAt: '2026-11-30' });

  assert.match(html, /<time datetime="2026-11-30">Nov 30, 2026<\/time>/);
});

test('provider text stays inert and an offer without a destination stays visible', () => {
  const { html } = renderLookup({
    ...exampleLookup,
    capsule: '<img onerror="alert(1)">',
    caveats: ['<script>ignored</script>'],
    checkoutLink: null,
    offers: [{ ...exampleLookup.offers[0], title: '<strong>Still present</strong>', destination: null }],
  });

  assert.doesNotMatch(html, /<script|<img|<strong>Still present|<a\b/);
  assert.match(html, /&lt;strong&gt;Still present&lt;\/strong&gt;/);
  assert.match(html, /Offer link unavailable/);
});

test('only eligible live offers render an explicit unselected feedback form', () => {
  const eligibleOffer = { ...exampleLookup.offers[0], feedbackToken: 'opaque-token' };
  const lookup = { ...exampleLookup, offers: [eligibleOffer, exampleLookup.offers[1]] };

  assert.doesNotMatch(renderLookup(lookup).html, /Send feedback/);

  const html = renderLookup({ ...lookup, mode: 'live' }).html;
  assert.equal([...html.matchAll(/Send feedback/g)].length, 1);
  assert.match(html, /<legend>What happened at checkout\?<\/legend>/);
  assert.match(html, /type="radio" name="outcome" value="not_applicable" required>\s*Not tried/);
  assert.match(html, /aria-describedby="feedback-confirmation-0">Send feedback/);
  assert.doesNotMatch(html, /\bchecked\s*=/);
  assert.match(html, /SimplyCodes may earn a commission/);
  assert.doesNotMatch(html, /opaque-token/);
});
