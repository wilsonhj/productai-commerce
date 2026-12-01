// Minimal Streamable HTTP MCP client for the SimplyCodes Verified Deals listing.
// Dependency-free on purpose: initialize, keep the session id, list tools, call tools.
// Every failure is reduced to a typed ProviderFailure so the UI can show a distinct state.

export const DEALS_ENDPOINT = 'https://mcp.axioms.ai/mcp/deals';
const PROTOCOL_VERSION = '2025-06-18';

export type FailureKind =
  | 'unconfigured'
  | 'unauthorized'
  | 'access_pending'
  | 'rate_limited'
  | 'merchant_not_found'
  | 'tool_moved'
  | 'invalid_response'
  | 'unavailable';

export type ProviderFailure = {
  ok: false;
  kind: FailureKind;
  // Upstream error code when one was supplied (e.g. rate_capped, keyed_only).
  code: string | null;
  // Safe, human-readable reason. Never includes the key or the raw response.
  reason: string;
  applyUrl: string | null;
  retryAfterSeconds: number | null;
  targetEndpoint: string | null;
};

export type ToolSuccess = { ok: true; structured: Record<string, unknown>; elapsedMs: number };
export type ToolResult = ToolSuccess | ProviderFailure;

export type McpClientOptions = {
  apiKey: string | undefined;
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

type JsonRpcMessage = {
  jsonrpc: '2.0';
  id?: number | string;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
};

export function failure(kind: FailureKind, reason: string, extra: Partial<ProviderFailure> = {}): ProviderFailure {
  return {
    ok: false,
    kind,
    code: null,
    reason,
    applyUrl: null,
    retryAfterSeconds: null,
    targetEndpoint: null,
    ...extra,
  };
}

// Map an upstream tool-level error code to our failure kinds.
export function classifyToolError(code: string | null): FailureKind {
  switch (code) {
    case 'access_pending':
    case 'keyed_only':
    case 'insufficient_scope':
    case 'principal_suspended':
      return code === 'access_pending' ? 'access_pending' : 'unauthorized';
    case 'rate_limited':
    case 'rate_capped':
      return 'rate_limited';
    case 'merchant_not_found':
      return 'merchant_not_found';
    case 'tool_moved':
      return 'tool_moved';
    default:
      return 'unavailable';
  }
}

// Parse either a JSON body or an SSE stream and return the JSON-RPC message with the wanted id.
export function parseRpcBody(contentType: string, body: string, wantId: number): JsonRpcMessage | null {
  const candidates: unknown[] = [];
  if (contentType.includes('text/event-stream')) {
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        candidates.push(JSON.parse(data));
      } catch {
        // Ignore keep-alives and partial frames.
      }
    }
  } else {
    try {
      candidates.push(JSON.parse(body));
    } catch {
      return null;
    }
  }
  const flat = candidates.flatMap((c) => (Array.isArray(c) ? c : [c]));
  for (const msg of flat) {
    if (msg && typeof msg === 'object' && (msg as JsonRpcMessage).id === wantId) return msg as JsonRpcMessage;
  }
  return null;
}

export class SimplyCodesClient {
  readonly endpoint: string;
  #apiKey: string | undefined;
  #timeoutMs: number;
  #fetch: typeof fetch;
  #sessionId: string | null = null;
  #initializing: Promise<ProviderFailure | null> | null = null;
  #nextId = 1;

  constructor(options: McpClientOptions) {
    this.#apiKey = options.apiKey?.trim() || undefined;
    this.endpoint = options.endpoint ?? DEALS_ENDPOINT;
    this.#timeoutMs = options.timeoutMs ?? 8000;
    this.#fetch = options.fetchImpl ?? fetch;
  }

  get configured(): boolean {
    return Boolean(this.#apiKey);
  }

  async #post(payload: object, expectResponse: boolean): Promise<{ message: JsonRpcMessage | null } | ProviderFailure> {
    if (!this.#apiKey) return failure('unconfigured', 'No SimplyCodes API key is configured on the server.');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${this.#apiKey}`,
      'MCP-Protocol-Version': PROTOCOL_VERSION,
    };
    if (this.#sessionId) headers['Mcp-Session-Id'] = this.#sessionId;

    let res: Response;
    try {
      res = await this.#fetch(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return failure('unavailable', timedOut ? 'SimplyCodes did not answer in time.' : 'Could not reach SimplyCodes.');
    }

    const sid = res.headers.get('mcp-session-id');
    if (sid) this.#sessionId = sid;

    if (res.status === 401 || res.status === 403) {
      return failure('unauthorized', 'SimplyCodes rejected the server credential.');
    }
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after'));
      return failure('rate_limited', 'SimplyCodes is rate limiting this account.', {
        code: 'rate_limited',
        retryAfterSeconds: Number.isFinite(retry) && retry >= 0 ? retry : null,
      });
    }
    if (res.status === 404 && this.#sessionId) {
      // Session expired upstream; caller will re-initialize once.
      this.#sessionId = null;
      return failure('unavailable', 'session_expired', { code: 'session_expired' });
    }
    if (!res.ok && res.status !== 202) {
      return failure('unavailable', `SimplyCodes answered HTTP ${res.status}.`);
    }
    if (!expectResponse || res.status === 202) {
      await res.body?.cancel().catch(() => {});
      return { message: null };
    }

    const text = await res.text();
    const message = parseRpcBody(res.headers.get('content-type') ?? '', text, (payload as { id: number }).id);
    if (!message) return failure('invalid_response', 'SimplyCodes sent a response this client could not read.');
    return { message };
  }

  async #initialize(): Promise<ProviderFailure | null> {
    const id = this.#nextId++;
    const res = await this.#post(
      {
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'productai-holiday-savings', version: '0.2.0' },
        },
      },
      true,
    );
    if ('ok' in res) return res;
    if (res.message?.error) return failure('unavailable', 'SimplyCodes refused the MCP handshake.');
    const notified = await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
    if ('ok' in notified) return notified;
    return null;
  }

  async #ensureSession(): Promise<ProviderFailure | null> {
    if (this.#sessionId) return null;
    this.#initializing ??= this.#initialize().finally(() => {
      this.#initializing = null;
    });
    return this.#initializing;
  }

  async #request(method: string, params: object, retried = false): Promise<{ result: any } | ProviderFailure> {
    const initFailure = await this.#ensureSession();
    if (initFailure) return initFailure;
    const id = this.#nextId++;
    const res = await this.#post({ jsonrpc: '2.0', id, method, params }, true);
    if ('ok' in res) {
      if (res.code === 'session_expired' && !retried) return this.#request(method, params, true);
      return res;
    }
    const msg = res.message!;
    if (msg.error) {
      return failure('unavailable', `SimplyCodes returned a protocol error (${msg.error.code}).`, {
        code: String(msg.error.code),
      });
    }
    return { result: msg.result };
  }

  async listTools(): Promise<{ ok: true; tools: { name: string }[] } | ProviderFailure> {
    const res = await this.#request('tools/list', {});
    if ('ok' in res) return res;
    const tools = Array.isArray(res.result?.tools) ? res.result.tools : null;
    if (!tools) return failure('invalid_response', 'tools/list did not return a tool array.');
    return { ok: true, tools };
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const started = performance.now();
    const res = await this.#request('tools/call', { name, arguments: args });
    if ('ok' in res) return res;
    const result = res.result ?? {};
    const structured = result.structuredContent;

    if (result.isError) {
      const rawError = structured?.error;
      const code =
        typeof rawError === 'string' ? rawError : typeof rawError?.code === 'string' ? rawError.code : null;
      const textReason = Array.isArray(result.content)
        ? result.content.find((c: any) => c?.type === 'text')?.text
        : undefined;
      const retry = Number(structured?.retry_after_seconds ?? structured?.retry_after);
      return failure(classifyToolError(code), safeReason(structured?.reason ?? textReason, code), {
        code,
        applyUrl: typeof structured?.apply_url === 'string' ? structured.apply_url : null,
        retryAfterSeconds: Number.isFinite(retry) ? retry : null,
        targetEndpoint: typeof structured?.target_endpoint === 'string' ? structured.target_endpoint : null,
      });
    }
    if (!structured || typeof structured !== 'object') {
      return failure('invalid_response', `${name} returned no structured content.`);
    }
    return { ok: true, structured, elapsedMs: Math.round(performance.now() - started) };
  }
}

// Upstream reasons are short, provider-authored strings. Clip them and fall back to the code.
function safeReason(reason: unknown, code: string | null): string {
  if (typeof reason === 'string' && reason.trim()) return reason.trim().slice(0, 240);
  return code ? `SimplyCodes refused the request (${code}).` : 'SimplyCodes refused the request.';
}
