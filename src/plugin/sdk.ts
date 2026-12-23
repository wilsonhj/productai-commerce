import { readUniqueJson } from '../unique-json.ts';
import { parseResult } from './result.ts';
import {
  errorStatus, outputSchemas, parseInput, PluginError,
  type CommerceClient, type ErrorCode, type Inputs, type Operation, type Outputs,
} from './contract.ts';
import { isJson, routes } from './rest.ts';

export { PluginError, type CommerceClient } from './contract.ts';

async function bearer(token: () => Promise<string>): Promise<string> {
  let value: string;
  try { value = await token(); } catch { throw new PluginError('unauthorized'); }
  if (typeof value !== 'string' || value.length > 8192 || !/^[a-z0-9._~+/-]+=*$/i.test(value)) {
    throw new PluginError('unauthorized');
  }
  return 'Bearer ' + value;
}

function errorCode(status: number, raw: unknown): ErrorCode {
  if (raw && typeof raw === 'object' && 'error' in raw && Object.keys(raw).length === 1
      && typeof raw.error === 'string' && Object.hasOwn(errorStatus, raw.error)) {
    const code = raw.error as ErrorCode;
    if (errorStatus[code] === status || status === 413 && code === 'invalid_input') return code;
  }
  return 'invalid_output';
}

export function createCommerceClient(baseUrl: URL, token: () => Promise<string>, send: typeof fetch = fetch): CommerceClient {
  // Capture the origin before requesting credentials. Only a deployment that
  // can serve a valid review link can be a Commerce endpoint.
  const origin = baseUrl.origin;
  if (baseUrl.href !== origin + '/' || !outputSchemas.preview.shape.reviewUrl.safeParse(origin).success) {
    throw new PluginError('invalid_input');
  }

  async function call<K extends Operation>(op: K, value: Inputs[K]): Promise<Outputs[K]> {
    const body = JSON.stringify(parseInput(op, value));
    const authorization = await bearer(token);
    const url = origin + routes[op];
    let response: Response;
    try {
      response = await send(url, {
        method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { authorization, 'content-type': 'application/json' }, body,
      });
    } catch { throw new PluginError('unavailable'); }
    if (response.redirected || (response.url && response.url !== url) || !isJson(response)) {
      throw new PluginError('invalid_output');
    }
    let raw: unknown;
    try { raw = readUniqueJson(await response.text()); } catch { throw new PluginError('invalid_output'); }
    if (response.status !== 200) throw new PluginError(errorCode(response.status, raw));
    // Bind to the actual wire input. Optional properties set to undefined are omitted by JSON.
    return parseResult(op, JSON.parse(body), raw, origin);
  }

  return {
    preview: input => call('preview', input),
    research: input => call('research', input),
    compare: input => call('compare', input),
    brief: input => call('brief', input),
  };
}
