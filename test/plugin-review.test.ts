import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PluginError } from '../src/plugin/contract.ts';
import type { Actor, Plan, ReviewActions, Sessions } from '../src/plugin/ports.ts';
import { createReview } from '../src/plugin/review.ts';
import { SavedRun } from '../src/plugin/runs.ts';

const origin = 'https://commerce.example';
const previewId = randomUUID();
const reviewUrl = origin + '/review/' + previewId;
const actor: Actor = {
  tenant: 'private-team', subject: 'private-subject', grantVersion: 1,
  host: 'chatgpt', clientId: 'Example client', scopes: ['commerce:preview', 'commerce:read'],
};
const item = { name: 'Example data', variant: 'body only', partNumber: 'EX-A', market: 'JP',
  currency: 'JPY', condition: 'new' } as const;
const plan: Plan = {
  actor, item, previewId, reviewUrl, expiresAt: 120_000, version: randomUUID(),
  input: { item, criteria: ['warranty'], sources: { search: true, merchant: { domain: 'shop.example', verify: true } } },
  policyRevision: 'private-policy', linkRevision: 'private-revision',
  operations: [
    { key: 'search', action: 'search', provider: 'perplexity', method: 'POST', available: false,
      url: 'https://search.example/search', fields: { query: 'Example data', country: 'JP' },
      cap: 0, remaining: null, reason: 'Seller <script>& "store" unavailable' },
    ...(['merchant', 'verification'] as const).map(action => ({
      key: action, action, provider: 'simplycodes' as const, method: 'POST' as const, available: true,
      url: 'https://deals.example/check', fields: { merchant: 'shop.example' },
      cap: 1 as const, remaining: 3, reason: null,
    })),
  ],
  limits: {
    daily: { seller: 0, ecb: 0, simplycodes: 25, axioms: 0, perplexity: 10 },
    setup: [{ provider: 'simplycodes', initialize: 1, initialized: 1, stream: 1, discovery: 10, cleanup: 1 }],
  },
};

function fixture(stored = plan) {
  let now = 0, calls = 0, cancellations = 0;
  const csrf = randomUUID();
  const sessions: Sessions = {
    async reviewer(request, id) {
      assert.equal(id, previewId);
      if (!request.headers.has('cookie')) throw new PluginError('unauthorized');
      return actor;
    },
    async csrf() { return csrf; },
    async verifyCsrf(request, value) {
      if (value !== csrf || request.headers.get('cookie') !== 'fixture=owner') throw new PluginError('forbidden');
    },
    async signIn() { throw Error(); }, async callback() { throw Error(); },
    async actor() { throw Error(); }, async terminate() { throw Error(); },
  };
  const actions: ReviewActions = {
    async workspace() { return null; },
    async inspect(who, id) {
      assert.deepEqual([who, id], [actor, previewId]);
      if (calls || cancellations) throw new PluginError('conflict');
      return stored;
    },
    async confirm(who, id, version) {
      calls++;
      assert.deepEqual([who, id, version], [actor, previewId, plan.version]);
      return { version: 1, state: 'running', previewId, runId: randomUUID(), summary: 'Example data', sources: [] };
    },
    async cancel(who, id) {
      cancellations++;
      assert.deepEqual([who, id], [actor, previewId]);
    },
  };
  const review = createReview(sessions, actions, () => now);
  const form = { action: 'confirm', csrf, version: plan.version };
  const headers = { cookie: 'fixture=owner', origin };
  const post = (body = new URLSearchParams(form), overrides = {}, url = reviewUrl) =>
    review(new Request(url, { method: 'POST', headers: { ...headers, ...overrides }, body }));
  return {
    review, actions, form, post, get: () => review(new Request(reviewUrl, { headers })),
    calls: () => calls, cancellations: () => cancellations, expire() { now = plan.expiresAt; },
  };
}

test('GET never confirms', async () => {
  const f = fixture();
  const page = await f.get();
  assert.equal(page.status, 200);
  const callsAfterPrefetch = f.calls();
  assert.equal(callsAfterPrefetch, 0);
  const crossOrigin = await f.post(undefined, { origin: 'https://other.example' });
  assert.equal(crossOrigin.status, 403);
  assert.doesNotMatch(await crossOrigin.text(), /Example client/);
  assert.equal((await f.post(new URLSearchParams({ ...f.form, action: 'cancel' }))).status, 200);
  assert.equal(f.cancellations(), 1);
  const callsAfterCancel = f.calls();
  assert.equal(callsAfterCancel, 0);
  assert.equal((await f.post()).status, 409);
  assert.equal(f.calls(), 0);
});

test('the pending page discloses the frozen checks, escapes text and blocks external resources', async () => {
  const page = await fixture().get();
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
  const csp = page.headers.get('content-security-policy')!;
  for (const part of ["frame-ancestors 'none'", "default-src 'none'", "form-action 'self'", "base-uri 'none'"]) {
    assert(csp.includes(part));
  }
  const html = await page.text();
  for (const text of ['Example client', 'Request checks (commerce:preview)', 'Read results (commerce:read)', 'body only', 'EX-A', 'JP', 'JPY',
    'warranty', 'shop.example', 'SimplyCodes', 'verification', 'https://deals.example/check', 'Perplexity',
    'query', 'country', 'Unavailable', 'Remaining unknown', '3 remaining', '25', 'Discovery 10', 'count toward the daily limit', 'may earn a commission',
    'Initialize 1', 'Initialized 1', 'Stream 1', 'Cleanup 1', '1970-01-01T00:02:00.000Z',
    '/settings/providers', 'chat history', 'Plus Jakarta Sans', 'Seller &lt;script&gt;&amp; &quot;store&quot;']) {
    assert(html.includes(text), text);
  }
  // Approval holds the page for the whole run, with no script to show progress.
  assert.match(html, /up to three minutes\. Keep this page open[^]*value="confirm"/);
  assert.doesNotMatch(html, /private-|<script|<img|href="https:/);
});

test('only a signed-in reviewer sees a plan and only its own session may submit', async () => {
  const f = fixture();
  const login = await f.review(new Request(reviewUrl));
  assert.equal(login.status, 303);
  assert.equal(login.headers.get('location'), '/auth/login?previewId=' + previewId);
  assert.equal(login.headers.get('referrer-policy'), 'no-referrer');
  for (const overrides of [{ authorization: 'Bearer example-only' }, { cookie: 'fixture=other' },
    { origin: '' }, { origin: 'null' }, { 'content-type': 'text/plain' }]) {
    assert((await f.post(undefined, overrides)).status >= 400);
  }
  assert.equal((await f.post(new URLSearchParams({ action: 'confirm', version: plan.version }))).status, 403);
  assert.equal(f.calls(), 0);
  assert.equal(f.cancellations(), 0);
  for (const stored of [{ ...plan, actor: { ...actor, clientId: 'other' } }, { ...plan, previewId: randomUUID() }]) {
    const page = await fixture(stored).get();
    assert.equal(page.status, 404);
    assert.doesNotMatch(await page.text(), /Example data|Example client/);
  }
});

test('reject changed or duplicate form values, redisplaying only the stored plan', async () => {
  const f = fixture();
  for (const changes of [{ query: 'modified' }, { action: 'modified' }, { version: 'modified' },
    { version: 'modified', action: 'cancel' }]) {
    const result = await f.post(new URLSearchParams({ ...f.form, ...changes }));
    assert(result.status >= 400);
    const html = await result.text();
    assert.match(html, /Example data/);
    assert.doesNotMatch(html, /modified/);
  }
  const duplicate = new URLSearchParams(f.form);
  duplicate.append('action', 'cancel');
  assert((await f.post(duplicate)).status >= 400);
  assert((await f.post(undefined, {}, reviewUrl + '?action=confirm')).status >= 400);
  assert.equal(f.calls(), 0);
  assert.equal(f.cancellations(), 0);
});

test('disclose an inherited deadline and refuse approval when too little time remains', async () => {
  const f = fixture();
  f.actions.workspace = async () => ({ expiresAt: 600_000, open: true });
  assert.match(await (await f.get()).text(), /All results expire on <time datetime="1970-01-01T00:10:00.000Z">/);
  f.actions.workspace = async () => ({ expiresAt: 100_000, open: false });
  const page = await f.get();
  const html = await page.text();
  assert.match(html, /1970-01-01T00:01:40.000Z/);
  assert.doesNotMatch(html, /<form/);
  assert.equal((await f.post()).status, 409);
  assert.equal(f.calls(), 0);
  assert.equal((await f.post(new URLSearchParams({ ...f.form, action: 'cancel' }))).status, 200);
});

test('expiry and replay cannot start a new run', async () => {
  const f = fixture();
  await f.get();
  f.expire();
  assert.equal((await f.post()).status, 410);
  assert.equal(f.calls(), 0);
  const active = fixture();
  assert.equal((await active.post()).status, 200);
  assert.equal((await active.post()).status, 409);
  assert.equal(active.calls(), 1);
});

test('hide private handles and explain follow-up references, including after a policy change', async () => {
  const ref = { runId: randomUUID(), optionId: randomUUID() };
  const f = fixture({ ...plan,
    expectedClaim: 'Example <script> & model has 24GB of memory.',
    followUp: { checkId: 'private-handle', optionId: ref.optionId, readyAt: 0 },
    operations: [{ key: 'follow_up', provider: 'axioms', action: 'follow_up', method: 'POST', fields: { ref },
      cap: 1, url: 'https://truth.example/check', available: true, reason: null, remaining: null }],
  });
  const review = await (await f.get()).text();
  assert.ok(review.includes('Example &lt;script&gt; &amp; model has 24GB of memory.'));
  assert.match(review, /only the (?:stored )?private check ID/i);
  assert.doesNotMatch(review, /private-handle|<script>/);
  f.actions.confirm = async () => { throw new PluginError('conflict'); };
  const result = await f.post();
  assert.equal(result.status, 409);
  const html = await result.text();
  assert(html.includes(ref.optionId));
  assert.match(html, /follow-up/i);
  assert.doesNotMatch(html, /private-|<form/);
});

test('a copied link can restart sign-in without disclosing client details', async () => {
  const f = fixture();
  f.actions.inspect = async () => { throw new PluginError('not_found'); };
  const page = await f.get();
  assert.equal(page.status, 404);
  const html = await page.text();
  assert(html.includes('href="/auth/login?previewId=' + previewId + '"'));
  assert.doesNotMatch(html, /Example client|shop.example|<form/);
});

test('a corrupt stored operation fails closed without echoing invalid data', async () => {
  const f = fixture({ ...plan, operations: [{ ...plan.operations[0], cap: 1 }] });
  const result = await f.get();
  assert.equal(result.status, 503);
  assert.doesNotMatch(await result.text(), /Example client|<form/);
});

test('a pending grade explains the wait and requires a fresh approval without exposing handles', async () => {
  const f = fixture();
  f.actions.confirm = async () => ({
    version: 1, state: 'unavailable', previewId, runId: randomUUID(), summary: 'Example data',
    sources: [{ key: 'private-marker', status: 'pending', observedAt: null, evidence: [], limitations: [] }],
  });
  const result = await f.post();
  assert.equal(result.status, 200);
  const html = await result.text();
  assert.match(html, /pending/i);
  assert.match(html, /new approval/i);
  assert.doesNotMatch(html, /failed|private-marker|<form/);
});

test('a removed preview reads like another account\'s, mentions expiry and offers no loop', async () => {
  const f = fixture();
  // The sweep deletes expired previews, so the store can no longer tell the two apart.
  f.actions.inspect = async () => { throw new PluginError('not_found'); };
  const opened = await f.get();
  assert.equal(opened.status, 404);
  const html = await opened.text();
  assert.match(html, /<h1>Preview unavailable<\/h1>/);
  assert.match(html, /preview expired or belongs to another account[^]*ask your assistant for a new one/);
  assert.match(html, />Sign in with another account<\/a>/);
  assert.doesNotMatch(html, /Access denied|Example data|Example client/);
  const approved = await f.post();
  assert.equal(approved.status, 404);
  assert.match(await approved.text(), /preview expired or belongs to another account/);
});

test('results saved after access lapsed are announced without showing any of them', async () => {
  const f = fixture();
  f.actions.confirm = async () => { throw new SavedRun(); };
  const page = await f.post();
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Checks saved<\/h1>[^]*sign-in lapsed[^]*Return to chat and ask for the results/);
  assert.doesNotMatch(html, /Access denied|Example data|Example client|shop\.example|<form/);
});

test('a used-up daily limit is named, and an approval that can only fail is not offered', async () => {
  const f = fixture();
  f.actions.spent = async () => ['simplycodes'];
  const html = await (await f.get()).text();
  assert.equal(html.match(/<strong class="notice">Daily limit reached<\/strong>/g)?.length, 2);
  assert.doesNotMatch(html, /value="confirm"/);
  assert.doesNotMatch(html, /Keep this page open/);
  assert.match(html, /can run before midnight UTC/);
  assert.match(html, /value="cancel"/);
  assert.equal((await f.post(new URLSearchParams({ ...f.form, action: 'cancel' }))).status, 200);
  // Another source still has room, so the run is worth approving.
  const search = { ...plan.operations[0], available: true, cap: 1 as const, reason: null };
  const mixed = fixture({ ...plan, operations: [search, ...plan.operations.slice(1)] });
  mixed.actions.spent = async () => ['simplycodes'];
  const offered = await (await mixed.get()).text();
  assert.match(offered, /Daily limit reached/);
  assert.match(offered, /value="confirm"/);
  const raced = fixture();
  raced.actions.confirm = async () => { throw new PluginError('rate_limited'); };
  const refused = await raced.post();
  assert.equal(refused.status, 429);
  assert.match(await refused.text(), /<h1>Daily limit reached<\/h1>[^]*No checks started/);
});
