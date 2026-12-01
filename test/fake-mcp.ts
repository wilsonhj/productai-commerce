// A local stand-in for the SimplyCodes deals endpoint, speaking Streamable HTTP with SSE.
// Each test scripts how tools/call answers; the fake records every call it receives.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type ToolHandler = (name: string, args: Record<string, unknown>) =>
  | { structuredContent: unknown; isError?: boolean; content?: unknown[] }
  | { httpStatus: number; headers?: Record<string, string> };

export type FakeMcp = {
  url: string;
  calls: { method: string; name?: string; args?: Record<string, unknown>; session?: string; auth?: string }[];
  expireSession: () => void;
  close: () => Promise<void>;
};

export async function startFakeMcp(handler: ToolHandler): Promise<FakeMcp> {
  const calls: FakeMcp['calls'] = [];
  let session = 'sess-1';
  let sessionCount = 1;

  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const auth = req.headers.authorization;
    const sent = req.headers['mcp-session-id'] as string | undefined;
    calls.push({ method: msg.method, name: msg.params?.name, args: msg.params?.arguments, session: sent, auth });

    if (auth !== 'Bearer ax_test_fake') {
      res.writeHead(401).end();
      return;
    }
    if (msg.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': session });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '0' } } }));
      return;
    }
    if (sent !== session) {
      res.writeHead(404).end();
      return;
    }
    if (msg.method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    if (msg.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'get_merchant_codes' }, { name: 'report_code_outcome' }] } }));
      return;
    }
    if (msg.method === 'tools/call') {
      const out = handler(msg.params.name, msg.params.arguments);
      if ('httpStatus' in out) {
        res.writeHead(out.httpStatus, out.headers).end();
        return;
      }
      // Answer as an SSE stream with a keep-alive comment first, like a real server may.
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': ping\n\n');
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: out.content ?? [], structuredContent: out.structuredContent, isError: out.isError ?? false } })}\n\n`);
      return;
    }
    res.writeHead(400).end();
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp/deals`,
    calls,
    expireSession: () => {
      session = `sess-${++sessionCount}`;
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}

export const liveAnswer = (overrides: Record<string, unknown> = {}) => ({
  merchant: { name: 'Example Store', slug: 'example-store', domain: 'store.example', id: 1 },
  tier: 'explorer',
  keyed: true,
  serving_mode: 'reveal',
  holdout: false,
  platform_origin: 'https://simplycodes.com',
  verdict: 'VERIFIED_OK',
  channels_observed: ['desktop_web'],
  capsule: 'Test capsule.',
  offers: [
    { code_ref: 'ref_b', title: 'Second best', status: 'yellow', verified: false, store_url: 'https://simplycodes.com/s?x=1', reveal_url: 'https://simplycodes.com/r/b?aff=1&utm=z' },
    { code_ref: 'ref_a', title: 'Best', status: 'green', verified: false, store_url: 'https://simplycodes.com/s?x=1', reveal_url: 'https://simplycodes.com/r/a' },
  ],
  caveats: [],
  meta: {
    verified_at: '2026-11-30T10:00:00.000Z',
    ttl_seconds: 86400,
    expected_decay_rate: 'unmeasured',
    freshness: 'measured',
    source: 'simplycodes_scssl',
    methodology_url: 'https://simplycodes.com/methodology',
    attribution_guidance: 'Relay unchanged.',
    comparability: 'n/a',
    generated_at: '2026-11-30T10:00:01.000Z',
  },
  ...overrides,
});
