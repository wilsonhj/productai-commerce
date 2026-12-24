import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTavilyPolicySource, PolicyError } from '../src/engine/policy.ts';

type Sent = { url: string; headers: Headers; body: Record<string, unknown>; redirect: RequestRedirect | undefined };

function stub(reply: () => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)), redirect: init.redirect });
    return reply();
  };
  return { fetch, sent };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const page = (url: string, extra: Record<string, unknown> = {}) => ({ url, title: 'Price Match Guarantee', content: 'We match the price of qualified competitors.', score: 0.9, ...extra });
const failed = (code: string, retryAfterSeconds?: number) => (error: unknown) =>
  error instanceof PolicyError && error.code === code && error.retryAfterSeconds === retryAfterSeconds;

test('one search is sent for the seller and topic, restricted to the seller domain', async () => {
  const { fetch, sent } = stub(() => json({ results: [page('https://www.retailer.example/site/help-topics/price-match-guarantee/pcmcat290300050002.c?id=1#top')] }));
  const pages = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'price_match');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.tavily.com/search');
  assert.equal(sent[0].headers.get('authorization'), 'Bearer example-only');
  assert.equal(sent[0].redirect, 'error');
  assert.deepEqual(sent[0].body, { query: 'retailer.example price match guarantee policy', include_domains: ['retailer.example'], max_results: 10, search_depth: 'basic' });
  assert.deepEqual(pages, [{
    url: 'https://www.retailer.example/site/help-topics/price-match-guarantee/pcmcat290300050002.c',
    title: 'Price Match Guarantee', text: 'We match the price of qualified competitors.',
  }]);
});

test('each topic has its own query', async () => {
  for (const [topic, query] of [['returns', 'apple.com return and exchange policy'], ['warranty', 'apple.com warranty policy']] as const) {
    const { fetch, sent } = stub(() => json({ results: [] }));
    await createTavilyPolicySource('example-only', { fetch }).find('apple.com', topic);
    assert.equal(sent[0].body.query, query);
  }
});

test('results outside the seller domain, not https or malformed are dropped, and at most three are kept', async () => {
  const { fetch } = stub(() => json({ results: [
    page('https://aggregator.example/blog/best-buy-price-match'),
    page('https://retailer.example.evil.example/price-match'),
    page('http://www.retailer.example/price-match'),
    page('javascript:alert(1)'),
    { url: 'https://www.retailer.example/a', title: 7, content: 'x' },
    { url: 'https://www.retailer.example/b', title: 'No text', content: '   ' },
    page('https://www.retailer.example/1'), page('https://retailer.example/2'), page('https://deals.retailer.example/3'), page('https://www.retailer.example/4'),
  ] }));
  const pages = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'price_match');
  assert.deepEqual(pages.map(p => p.url), ['https://www.retailer.example/1', 'https://retailer.example/2', 'https://deals.retailer.example/3']);
});

test('page text is trimmed and capped, and a title is capped', async () => {
  const { fetch } = stub(() => json({ results: [page('https://www.retailer.example/1', { content: '  ' + 'a'.repeat(900), title: 't'.repeat(300) })] }));
  const [found] = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'price_match');
  assert.equal(found.text.length, 500);
  assert.equal(found.title.length, 200);
});

test('a domain that is not a plain host name sends nothing', async () => {
  const { fetch, sent } = stub(() => json({ results: [] }));
  const source = createTavilyPolicySource('example-only', { fetch });
  for (const domain of ['https://retailer.example', 'retailer.example/path', 'best buy', '*.com', 'localhost', '', 'co.uk', 'com.au', 'co.jp', 'retailer.example.', '10.0.0.1']) {
    await assert.rejects(source.find(domain, 'returns'), failed('unavailable'), domain);
  }
  assert.equal(sent.length, 0);
});

test('provider failures are told apart and never read as no policy found', async () => {
  const cases: [() => Response, string, number?][] = [
    [() => json({ detail: { error: 'Unauthorized' } }, 401), 'access'],
    [() => json({ detail: { error: 'slow down' } }, 429, { 'Retry-After': '60' }), 'rate_limited', 60],
    [() => json({ detail: { error: 'plan limit' } }, 432), 'limit_reached'],
    [() => json({ detail: { error: 'paygo limit' } }, 433), 'limit_reached'],
    [() => json({ detail: { error: 'boom' } }, 500), 'unavailable'],
    [() => new Response('not json', { status: 200 }), 'unavailable'],
    [() => json({ results: 'nope' }), 'unavailable'],
  ];
  for (const [reply, code, retry] of cases) {
    await assert.rejects(createTavilyPolicySource('example-only', { fetch: stub(reply).fetch }).find('retailer.example', 'returns'), failed(code, retry), code);
  }
});

test('without a key nothing is sent, and a slow provider times out', async () => {
  const none = stub(() => json({ results: [] }));
  await assert.rejects(createTavilyPolicySource(' ', { fetch: none.fetch }).find('retailer.example', 'returns'), failed('access'));
  assert.equal(none.sent.length, 0);
  const slow: typeof fetch = (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(createTavilyPolicySource('example-only', { fetch: slow, timeoutMs: 20 }).find('retailer.example', 'returns'), failed('unavailable'));
});

test('customer question, review and community pages on the seller site are not kept as policy', async () => {
  const { fetch, sent } = stub(() => json({ results: [
    page('https://www.retailer.example/site/questions/some-laptop/6569428/question/63ca7ed3'),
    page('https://www.retailer.example/site/reviews/some-laptop/6569428'),
    page('https://community.retailer.example/t5/price-match/td-p/1'),
    page('https://www.retailer.example/forums/price-match'),
    page('https://www.retailer.example/site/help-topics/price-match-guarantee/pcmcat290300050002.c'),
  ] }));
  const pages = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'price_match');
  assert.deepEqual(pages.map(p => p.url), ['https://www.retailer.example/site/help-topics/price-match-guarantee/pcmcat290300050002.c']);
  assert.equal(sent[0].body.max_results, 10);
});

test('a page on another port is dropped, and help-centre answer pages are kept', async () => {
  const { fetch } = stub(() => json({ results: [
    page('https://retailer.example:8443/price-match'),
    page('https://www.retailer.example/product-reviews/1'),
    page('https://www.retailer.example/qa/1'),
    page('https://www.retailer.example/%72eviews/1'),
    page('https://www.community.retailer.example/t5/1'),
    page('https://customerservice.retailer.example/app/answers/detail/a_id/1191'),
  ] }));
  const pages = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'returns');
  assert.deepEqual(pages.map(p => p.url), ['https://customerservice.retailer.example/app/answers/detail/a_id/1191']);
});

test('rows that are all malformed are a provider failure, and a retry delay is bounded', async () => {
  const drift = stub(() => json({ results: [null, 7, { url: 'https://www.retailer.example/a' }] }));
  await assert.rejects(createTavilyPolicySource('example-only', { fetch: drift.fetch }).find('retailer.example', 'returns'), failed('unavailable'));
  const huge = stub(() => json({}, 429, { 'Retry-After': '9007199254740991' }));
  await assert.rejects(createTavilyPolicySource('example-only', { fetch: huge.fetch }).find('retailer.example', 'returns'), failed('rate_limited', 3600));
});

test('a tenant policy page belongs to the tenant and cannot stand in for its platform', async () => {
  // The private suffix makes each S3 tenant its own registrable domain.
  const delegated = stub(() => json({ results: [page('https://spec-example.s3.amazonaws.com/returns')] }));
  const source = createTavilyPolicySource('example-only', { fetch: delegated.fetch });
  assert.deepEqual(await source.find('amazonaws.com', 'returns'), []);
  assert.equal((await source.find('spec-example.s3.amazonaws.com', 'returns')).length, 1);
});

test('a policy page whose link is too long for a case file is left out', async () => {
  const { fetch } = stub(() => json({ results: [page('https://www.retailer.example/' + 'a'.repeat(2000)), page('https://www.retailer.example/returns')] }));
  const pages = await createTavilyPolicySource('example-only', { fetch }).find('retailer.example', 'returns');
  assert.deepEqual(pages.map(({ url }) => url), ['https://www.retailer.example/returns']);
});
