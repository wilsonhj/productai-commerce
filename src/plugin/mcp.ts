import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { parseResult } from './result.ts';
import { commerceInfo } from '../mcp-info.ts';
import { readUniqueJson } from '../unique-json.ts';
import {
  inputSchemas, outputSchemas, parseInput, PluginError, scopes,
  type ErrorCode as CommerceError, type Operation, type PluginApi,
} from './contract.ts';
import type { Actor, Identity } from './ports.ts';

const descriptions = {
  preview: {
    title: 'Preview product research',
    description: 'Choose one product, market, condition and requested sources. Each call creates a new two-minute review link. Show it to the shopper. Only their signed-in confirmation can contact providers. Changes, retries and claim follow-ups need fresh review.',
  },
  research: {
    title: 'Read product research',
    description: 'Read status and dated source results by preview ID. Repeat to check progress without running or retrying any provider checks.',
  },
  compare: {
    title: 'Compare buying options',
    description: 'Select two or three distinct run and option pairs with the baseline first. An import estimate requires exactly two seller observations. Use home currency hundredths and basis points. Omit unknown fees. Each call saves a new short-lived comparison without provider checks.',
  },
  brief: {
    title: 'Read a buying brief',
    description: 'Read the current decision, limitations, sources and next check by comparison ID. Repeated reads can reflect newer evidence and never request more.',
  },
} satisfies Record<Operation, { title: string; description: string }>;

// Publish the same catalog to every host. Zod refinements still run on both wire boundaries.
const operations = Object.keys(descriptions) as Operation[];
const tools = operations.map(op => {
  const readOnly = op === 'research' || op === 'brief';
  return ToolSchema.parse({
    name: 'commerce_' + op, ...descriptions[op],
    inputSchema: z.toJSONSchema(inputSchemas[op]), outputSchema: z.toJSONSchema(outputSchemas[op]),
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: [scopes[op]] }] },
  });
});

const summaries: Record<CommerceError, string> = {
  invalid_input: 'Check the tool fields and send only the requested product details or references.',
  unauthorized: 'Sign in to Commerce again.',
  forbidden: 'Check Commerce access for this operation.',
  not_found: 'This reference is unknown here or has expired. Use one from this connection, or start a fresh preview.',
  pending: 'Read the research status before comparing.',
  conflict: 'Check the current state before continuing.',
  expired: 'Start a fresh preview and review it before continuing.',
  rate_limited: 'The usage limit was reached. Wait before requesting a new check.',
  invalid_output: 'Commerce could not validate the result. Do not rely on it.',
  unavailable: 'Commerce is unavailable. Do not retry automatically.',
};

// Connected Apps handles terminal failures at the JSON-RPC level. Keep
// recoverable input errors in tool content, and provider outcomes in evidence.
// https://developers.google.com/connected-apps/mcp/server-optimization
const terminal: Partial<Record<CommerceError, number>> = {
  rate_limited: -32300, forbidden: -32302, unauthorized: -32302, invalid_output: -32400, unavailable: -32502,
};

function failure(actor: Actor, error: CommerceError, challenge?: string) {
  const code = terminal[error];
  if (actor.host === 'gemini' && code !== undefined) throw new McpError(code, summaries[error]);
  const text = JSON.stringify({ error, summary: summaries[error] });
  return { isError: true, content: [{ type: 'text' as const, text }],
    ...(challenge && { _meta: { 'mcp/www_authenticate': [challenge] } }) };
}

async function invoke<K extends Operation>(api: PluginApi, actor: Actor, op: K, args: unknown, origin: string) {
  const resource = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${scopes[op]}"`;
  if (!actor.scopes.includes(scopes[op])) {
    return failure(actor, 'forbidden', resource + ', error="insufficient_scope", error_description="Grant the required Commerce scope"');
  }
  try {
    const input = parseInput(op, args);
    const result = await api[op](actor, input);
    const structuredContent = parseResult(op, input, result, origin);
    return { content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent };
  } catch (error) {
    const code = error instanceof PluginError ? error.code : 'unavailable';
    if (code === 'unauthorized') {
      return failure(actor, code, resource + ', error="invalid_token", error_description="Sign in to Commerce again"');
    }
    return failure(actor, code);
  }
}

// readUniqueJson's visitor skips single-key objects. Check those too before
// the SDK can silently drop a prototype key from a record.
function hasPrototypeKey(value: unknown): boolean {
  return value !== null && typeof value === 'object'
    && (Object.hasOwn(value, '__proto__') || Object.values(value).some(hasPrototypeKey));
}

export function createMcp(api: PluginApi, identity: Pick<Identity, 'authenticate' | 'challenge'>) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== '/mcp') return new Response(null, { status: 404 });
    const origin = request.headers.get('origin');
    if (origin !== null && origin !== url.origin) return new Response(null, { status: 403 });
    let actor: Actor;
    try {
      actor = await identity.authenticate(request);
    } catch (error) {
      const reason = error instanceof PluginError ? error : new PluginError('unavailable');
      if (reason.code === 'unauthorized') return identity.challenge(request);
      return Response.json({ error: reason.code }, { status: reason.status, headers: { 'Cache-Control': 'no-store' } });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

    // Require one unambiguous message before SDK parsing and tool dispatch.
    let parsedBody: unknown;
    try {
      const body = await readRequestBody(request, 64 * 1024);
      if (body.tooLarge) return new Response(null, { status: 413 });
      parsedBody = readUniqueJson(body.text);
      if (parsedBody === undefined || hasPrototypeKey(parsedBody)) throw new PluginError('invalid_input');
    } catch {
      return Response.json({ jsonrpc: '2.0', id: null,
        error: { code: ErrorCode.ParseError, message: 'Invalid request body' } }, { status: 400 });
    }
    if (Array.isArray(parsedBody)) {
      return Response.json({ jsonrpc: '2.0', id: null,
        error: { code: ErrorCode.InvalidRequest, message: 'Send one message per request' } }, { status: 400 });
    }

    // One request owns the server, actor and transport. No session or server-initiated streams.
    const server = new Server(commerceInfo, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      const op = operations.find(key => 'commerce_' + key === params.name);
      if (!op) throw new McpError(ErrorCode.InvalidParams, 'Unknown Commerce tool');
      return invoke(api, actor, op, params.arguments, url.origin);
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    } finally {
      await server.close();
    }
  };
}
