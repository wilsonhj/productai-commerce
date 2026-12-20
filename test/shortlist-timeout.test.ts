import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createLiveTruth } from '../src/engine/truth.ts';
import { createClaimCheck } from '../src/claims.ts';
import { createShortlistChecks } from '../src/shortlist/checks.ts';

test('a slow MCP initialization cannot send a claim after the approved check timed out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const connected = Promise.withResolvers<void>();
  const methods: string[] = [];
  const source = createLiveTruth('example-only', { fetch: async (_url, init = {}) => {
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { method, id } = JSON.parse(String(init.body));
    methods.push(method);
    if (method === 'initialize') {
      await connected.promise; // Simulate a transport that completes even after abort.
      return Response.json({ jsonrpc: '2.0', id, result: {
        protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'example', version: '1' },
      } });
    }
    return new Response(null, { status: 202 });
  } });
  t.after(() => source.close());
  const checks = createShortlistChecks({ checkClaim: createClaimCheck(source), timeoutMs: 30 });
  const scope = { cardId: 'sony-a7-v', version: 1, market: 'US', intent: 'shipping', condition: 'new', providers: ['claim'] };
  const preview = checks.preview('reader', scope);
  assert.ok(!('error' in preview));
  const running = checks.execute('reader', { ...scope, approval: preview.approval });
  await nextTurn();
  assert.ok(methods.includes('initialize'));
  t.mock.timers.tick(30);
  const answer = await running;
  connected.resolve();
  assert.ok(!('error' in answer));
  assert.equal(answer.results[0].status, 'timeout');
  await nextTurn();
  assert.ok(!methods.includes('tools/call'));
});
