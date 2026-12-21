import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { createCommerceClient } from '../src/plugin/sdk.ts';
import type { Preview } from '../src/plugin/contract.ts';

const item = { name: 'Sony a7 V body only', condition: 'new', market: 'US' } as const;

// The host supplies a private view. Resolve true only when the shopper asks
// for the result after reviewing the plan in Commerce. No approval by API.
export async function runExample(origin: URL, token: () => Promise<string>,
  ask: (plan: Preview) => Promise<boolean>, send?: typeof fetch) {
  const client = createCommerceClient(origin, token, send);
  const plan = await client.preview({ item, sources: { sellers: true } });
  if (await ask(plan)) return client.research({ previewId: plan.previewId });
}

// Running this file directly is always offline. The private prompt and the
// reserved review path illustrate the handoff, without opening any link.
if (import.meta.main) {
  const origin = new URL('https://commerce.example');
  const previewId = randomUUID();
  const base = { version: 1, previewId, summary: 'Example data' };
  const offline: typeof fetch = async (url, init) => {
    const path = new URL(new Request(url, init).url).pathname;
    if (path === '/v1/previews') return Response.json({
      ...base, item: { ...item, currency: 'USD' }, reviewUrl: origin.origin + '/review/' + previewId,
      expiresAt: new Date(Date.now() + 120_000).toISOString(), setup: [],
      operations: [{ provider: 'seller', action: 'seller', method: 'GET', url: 'https://store.example/camera',
        fields: {}, cap: 1, available: true, reason: null, remaining: null }],
    });
    if (path === '/v1/research') return Response.json({ ...base, state: 'awaiting_approval', sources: [] });
    throw new Error('Unexpected route');
  };

  console.log('Example data · Offline preview only. No provider calls.');
  const result = await runExample(origin, async () => randomUUID(), async plan => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log('Example data · Simulated review path', new URL(plan.reviewUrl).pathname);
      return await prompt.question('Type read to retrieve the example status once. ') === 'read';
    } finally { prompt.close(); }
  }, offline);
  if (result) console.log('Example data ·', result.state);
}
