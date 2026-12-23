// Example data. No credentials from the developer's environment. The only socket is local PostgreSQL.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '../../src/plugin/migrate.ts';
import type { Host, Profile, ServiceConfig } from '../../src/plugin/ports.ts';

const secret = () => randomBytes(32).toString('base64url');
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cookie = (response: Response) => response.headers.getSetCookie()
  .map(value => value.split(';')[0]).filter(pair => !pair.endsWith('=')).join('; ');

export async function pluginFixture(profile: Profile = 'managed', host: Exclude<Host, 'rest'> = 'claude') {
  const db = URL.parse(process.env.TEST_DATABASE_URL ?? '');
  if (!db || !['postgres:', 'postgresql:'].includes(db.protocol) || db.hostname !== '127.0.0.1'
      || !db.username || db.search || db.hash || !/^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(db.pathname)) {
    throw new Error('Use a disposable PostgreSQL test database on 127.0.0.1');
  }
  const schema = 'pilot_' + randomBytes(10).toString('hex');
  const pool = new Pool({ host: '127.0.0.1', port: Number(db.port || 5432), database: db.pathname.slice(1),
    user: decodeURIComponent(db.username), password: decodeURIComponent(db.password), ssl: false,
    options: '-c search_path=' + schema });
  async function close() {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  }
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await migrate(pool);
  } catch (error) {
    await close();
    throw error;
  }

  const origin = 'https://' + profile + '.commerce.example';
  const issuer = 'https://issuer.example';
  const vault = 'https://vault.example';
  const member = { tenant: 'example', subject: 'shopper' };
  const scopes = ['commerce:preview', 'commerce:read', 'commerce:compare'] as const;
  const clientId = host + '-pilot';
  const bearer = secret(), restToken = secret(), code = secret(), vaultToken = secret();
  const state = {
    now: Date.now(), nonce: '', approved: true, external: 0, tenant: member.tenant,
    secrets: new Map<string, unknown>(),
    provider: async (_req: Request): Promise<Response> => { throw new Error('Unexpected provider call'); },
  };
  const send: typeof fetch = async (url, init) => {
    const req = new Request(url, init);
    const target = new URL(req.url);
    if (target.origin === vault) {
      assert.ok(req.headers.get('X-Vault-Token') === vaultToken);
      const key = target.pathname.split('/').at(-1)!;
      if (req.method === 'DELETE') state.secrets.delete(key);
      if (req.method === 'POST') state.secrets.set(key, (await req.json()).data);
      if (req.method !== 'GET') return new Response(null, { status: 204 });
      return state.secrets.has(key) ? Response.json({ data: { data: state.secrets.get(key) } })
        : new Response(null, { status: 404 });
    }
    if (target.origin !== issuer) {
      state.external++;
      assert.ok(!req.headers.has('X-Vault-Token'));
      assert.ok(![bearer, restToken].some(value => req.headers.get('authorization')?.includes(value)));
      return state.provider(req);
    }
    if (target.pathname.startsWith('/.well-known/')) return Response.json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      introspection_endpoint: issuer + '/introspect', jwks_uri: issuer + '/keys', code_challenge_methods_supported: ['S256'],
    });
    if (target.pathname === '/keys') return Response.json({ keys: [keys.publicKey.export({ format: 'jwk' })] });
    const form = new URLSearchParams(await req.text());
    const now = Math.floor(state.now / 1000);
    if (target.pathname === '/introspect') {
      const token = form.get('token');
      const rest = token === restToken;
      if (!state.approved || !(token === bearer || rest)) return Response.json({ active: false });
      return Response.json({
        active: true, token_type: 'Bearer', iss: issuer, aud: origin + (rest ? '/v1' : '/mcp'),
        tenant: state.tenant, sub: member.subject, client_id: rest ? 'api' : clientId,
        scope: scopes.join(' '), grant_version: 1, iat: now, exp: now + 300,
      });
    }
    if (target.pathname === '/token') {
      assert.ok(form.get('code') === code);
      const message = encode({ alg: 'RS256' }) + '.' + encode({
        iss: issuer, aud: 'web', sub: member.subject, nonce: state.nonce, tenant: state.tenant, iat: now, exp: now + 300,
      });
      const id_token = message + '.' + sign('sha256', Buffer.from(message), keys.privateKey).toString('base64url');
      return Response.json({ access_token: secret(), token_type: 'Bearer', id_token });
    }
    throw new Error('Unexpected identity request');
  };
  const config: ServiceConfig = {
    profile, origin, databaseUrl: db.href, trustedProxy: '127.0.0.1',
    identity: { origin, issuer, clientId: 'web', clientSecret: secret(), redirectUri: origin + '/auth/callback',
      members: [member], clients: [{ clientId, host, scopes }, { clientId: 'api', host: 'rest', scopes }],
      protectionKey: secret(), revocationSecret: secret(), maxTokenAgeSeconds: 600, fetch: send },
    vault: { origin: vault, mount: 'test', token: vaultToken, fetch: send },
    providers: { perplexityAllowed: true }, policy: { revision: 'example', promotions: [], merchants: [] },
    limits: { daily: { seller: 100, perplexity: 1, axioms: 0, simplycodes: 0, ecb: 10 }, setup: [] },
  };
  let sequence = 0;
  const deps = { pool, now: () => state.now, fetch: send,
    id: () => '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0') };
  const request = (path: string, init?: RequestInit) => new Request(origin + path, init);
  const headers = { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
    authorization: 'Bearer ' + bearer };
  const rpc = (method: string, params = {}, id = 1) => request('/mcp', {
    method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
  });

  // Submit the same consent form as the browser, with a fresh OIDC login for each review.
  async function review(serve: (request: Request) => Promise<Response>, previewId: string, action = 'confirm') {
    const login = await serve(request('/auth/login?previewId=' + previewId));
    assert.equal(login.status, 303);
    const auth = new URL(login.headers.get('location')!);
    assert.equal(auth.origin, issuer);
    state.nonce = auth.searchParams.get('nonce')!;
    const params = new URLSearchParams({ code, state: auth.searchParams.get('state')! });
    const callback = await serve(request('/auth/callback?' + params, { headers: { cookie: cookie(login) } }));
    assert.equal(callback.status, 303);
    const session = cookie(callback);
    const path = '/review/' + previewId;
    const form = await serve(request(path, { headers: { cookie: session } }));
    if (!form.ok) return form;
    const html = await form.text();
    const fields = new URLSearchParams({ action });
    for (const [, key, value] of html.matchAll(/name="(csrf|version)" value="([^"]+)"/g)) fields.set(key, value);
    assert.equal(fields.size, 3);
    return serve(request(path, { method: 'POST', headers: { origin, cookie: session }, body: fields }));
  }
  return { config, deps, state, origin, request, headers, rpc, code, close, restToken, review };
}
