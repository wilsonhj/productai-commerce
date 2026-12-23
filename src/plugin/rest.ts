import { readUniqueJson } from '../unique-json.ts';
import { parseResult } from './result.ts';
import {
  errorStatus, parseInput, PluginError, scopes,
  type ErrorCode, type Inputs, type Operation, type PluginApi,
} from './contract.ts';
import type { Actor, Identity } from './ports.ts';

export const routes = Object.freeze({
  preview: '/v1/previews', research: '/v1/research', compare: '/v1/comparisons', brief: '/v1/briefs',
} satisfies Record<Operation, string>);
const operations = new Map(Object.entries(routes).map(([op, path]) => [path, op as Operation]));

export function isJson(message: Request | Response): boolean {
  return /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(message.headers.get('content-type') ?? '');
}

function failure(code: ErrorCode, challenge?: string | null) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (code === 'unauthorized') headers.set('WWW-Authenticate', challenge || 'Bearer');
  return Response.json({ error: code }, { status: errorStatus[code], headers });
}

export function createRest(api: PluginApi, identity: Pick<Identity, 'authenticate' | 'challenge'>) {
  async function dispatch<K extends Operation>(op: K, actor: Actor, raw: unknown, origin: string) {
    const input = parseInput(op, raw);
    const result = parseResult(op, input, await api[op](actor, input), origin);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  }

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const op = operations.get(url.pathname);
    if (!op || request.method !== 'POST') return failure('not_found');
    if (url.href !== url.origin + url.pathname) return failure('invalid_input');
    try {
      const actor = await identity.authenticate(request);
      if (actor.host !== 'rest' || !actor.scopes.includes(scopes[op])) return failure('forbidden');
      if (!isJson(request)) return failure('invalid_input');
      let body: unknown;
      try { body = readUniqueJson(await request.text()); } catch { return failure('invalid_input'); }
      return await dispatch(op, actor, body, url.origin);
    } catch (error) {
      if (!(error instanceof PluginError) || typeof error.code !== 'string' || !Object.hasOwn(errorStatus, error.code)) {
        return failure('unavailable');
      }
      if (error.code === 'unauthorized') {
        try { return failure(error.code, identity.challenge(request).headers.get('www-authenticate')); }
        catch { return failure('unauthorized'); }
      }
      return failure(error.code);
    }
  };
}
