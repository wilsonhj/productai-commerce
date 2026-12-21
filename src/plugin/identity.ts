import { randomBytes, timingSafeEqual } from 'node:crypto';
import * as oidc from 'openid-client';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { readUniqueJson } from '../unique-json.ts';
import { PluginError, scopes } from './contract.ts';
import type { Actor, Identity, IdentityConfig, Scope } from './ports.ts';

const routes = new Map<string, Scope>([
  ['/v1/previews', scopes.preview], ['/v1/research', scopes.research],
  ['/v1/comparisons', scopes.compare], ['/v1/briefs', scopes.brief],
]);
const supported = [...new Set(Object.values(scopes))];
const metadataPath = '/.well-known/oauth-protected-resource';
const grant = z.object({
  iss: z.string(), tenant: z.string().min(1), sub: z.string().min(1),
  client_id: z.string().min(1), grant_version: z.int().positive(),
});
const proof = grant.extend({
  active: z.literal(true), token_type: z.string().regex(/^bearer$/i),
  aud: z.union([z.string(), z.tuple([z.string()])]), scope: z.string(),
  azp: z.string().optional(), token_use: z.literal('access').optional(), cnf: z.never().optional(),
  exp: z.int(), iat: z.int(), nbf: z.int().optional(),
});

function requireAuth(condition: unknown): asserts condition {
  if (!condition) throw new PluginError('unauthorized');
}

function grantKey(a: Actor) {
  return [a.tenant, a.subject, a.clientId, a.grantVersion];
}

const clientWhere = 'tenant=$1 AND subject=$2 AND client_id=$3';
const grantWhere = clientWhere + ' AND grant_version=$4';
const actorFields = 'tenant, subject, client_id AS "clientId", host, scopes, grant_version::float8 AS "grantVersion"';

async function lock(tx: PoolClient, actor: Actor) {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array($1::text, $2::text, $3::text, $4::bigint)::text, 0))`, grantKey(actor));
}

async function retire(tx: PoolClient, actor: Actor) {
  const args = grantKey(actor);
  await lock(tx, actor);
  await tx.query(`INSERT INTO plugin_revocations (tenant,subject,client_id,grant_version)
    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, args);
  await tx.query(`UPDATE plugin_grants SET iv=NULL, proof=NULL WHERE ${grantWhere}`, args);
  await tx.query(`DELETE FROM plugin_sessions WHERE ${grantWhere}`, args);
}

// Serialize generation transitions for a client, including the first insertion.
async function transaction(pool: Pool, actor: Actor, write: (tx: PoolClient) => Promise<void>) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query('BEGIN');
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended(
      jsonb_build_array($1::text, $2::text, $3::text)::text, 0))`, grantKey(actor).slice(0, 3));
    await write(tx);
    await tx.query('COMMIT');
  } catch (error) {
    try { await tx.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    tx.release(discard);
  }
}

// Session changes must share the exact generation lock used by retire and the ledger.
// Keep issuer calls outside this transaction.
export function withGrantLock(pool: Pool, actor: Actor, write: (tx: PoolClient) => Promise<void>) {
  return transaction(pool, actor, async tx => {
    await lock(tx, actor);
    await write(tx);
  });
}

function samePrivileges(a: Actor, b: Actor) {
  return a.host === b.host && a.scopes.length === b.scopes.length && a.scopes.every((s, i) => s === b.scopes[i]);
}

export function createIdentity(config: IdentityConfig, pool: Pool): Identity {
  const now = config.now ?? Date.now;
  const issuer = new URL(config.issuer);
  const loopback = issuer.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(issuer.hostname);
  const clients = new Map(config.clients.map(c => [c.clientId, c]));
  const key = Buffer.from(config.protectionKey, 'base64url');
  if ((!loopback && issuer.protocol !== 'https:') || issuer.search || issuer.hash || issuer.username || issuer.password ||
      new URL(config.origin).origin !== config.origin || !config.origin.startsWith('https://') ||
      config.redirectUri !== config.origin + '/auth/callback' || !config.clientSecret || !config.revocationSecret ||
      clients.size !== config.clients.length || clients.has(config.clientId) ||
      config.clientSecret === config.protectionKey || config.revocationSecret === config.protectionKey ||
      config.revocationSecret === config.clientSecret || !Number.isSafeInteger(config.maxTokenAgeSeconds) || config.maxTokenAgeSeconds < 1 || config.maxTokenAgeSeconds > 3600 ||
      key.length !== 32 || key.toString('base64url') !== config.protectionKey) {
    throw new Error('Invalid Commerce identity settings');
  }
  const protection = crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const algorithm = (actor: Actor, iv: Uint8Array<ArrayBuffer>) => ({
    name: 'AES-GCM', iv,
    additionalData: Buffer.from(JSON.stringify([config.origin, config.issuer, ...grantKey(actor), actor.host, actor.scopes])),
  });

  // The operator hosts discovery, introspection, token and JWKS endpoints on its issuer origin.
  let discovered: Promise<oidc.Configuration> | undefined;
  async function discover() {
    const client = await oidc.discovery(issuer, config.clientId, config.clientSecret,
      oidc.ClientSecretBasic(config.clientSecret), {
        timeout: 5,
        execute: loopback ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] : [oidc.enableNonRepudiationChecks],
        [oidc.customFetch]: (url, init) => {
          requireAuth(new URL(url).origin === issuer.origin);
          const body = init.body instanceof Uint8Array ? Buffer.from(init.body) : init.body;
          return (config.fetch ?? fetch)(url, { ...init, body, redirect: 'error' });
        },
      });
    const metadata = client.serverMetadata();
    requireAuth(metadata.issuer === config.issuer && metadata.supportsPKCE('S256') &&
      metadata.authorization_endpoint && new URL(metadata.authorization_endpoint).origin === issuer.origin);
    return client;
  }
  function server() {
    return discovered ??= discover().catch(() => {
      discovered = undefined;
      throw new PluginError('unavailable');
    });
  }

  function member(tenant: string, subject: string) {
    return config.members.some(account => account.tenant === tenant && account.subject === subject);
  }
  function resource(request: Request) {
    const url = new URL(request.url);
    requireAuth(url.origin === config.origin && (url.pathname === '/mcp' || routes.has(url.pathname)));
    return url.pathname === '/mcp' ? '/mcp' : '/v1';
  }

  async function introspect(token: string, target: string) {
    const client = await server();
    const result = await oidc.tokenIntrospection(client, token, { token_type_hint: 'access_token' })
      .catch(() => { throw new PluginError('unavailable'); });
    const parsed = proof.safeParse(result);
    requireAuth(parsed.success);
    const claims = parsed.data;
    const registration = clients.get(claims.client_id);
    const audience = typeof claims.aud === 'string' ? claims.aud : claims.aud[0];
    const at = Math.floor(now() / 1000);
    requireAuth(claims.iss === config.issuer && audience === config.origin + target &&
      (claims.azp === undefined || claims.azp === claims.client_id) &&
      claims.iat <= at && (claims.nbf === undefined || claims.nbf <= at) &&
      at < claims.exp && claims.exp - claims.iat <= config.maxTokenAgeSeconds &&
      registration && (registration.host === 'rest') === (target === '/v1') &&
      member(claims.tenant, claims.sub));
    const requested = claims.scope.split(' ');
    const granted = supported.filter(scope => requested.includes(scope));
    if (!granted.length || requested.some(s => s.startsWith('commerce:') && !granted.some(g => g === s)) ||
      granted.some(s => !registration.scopes.includes(s))) throw new PluginError('forbidden');
    const actor: Actor = {
      tenant: claims.tenant, subject: claims.sub, clientId: registration.clientId, host: registration.host,
      scopes: granted, grantVersion: claims.grant_version,
    };
    return { actor, issued: claims.iat * 1000, expires: claims.exp * 1000 };
  }

  async function remember(actor: Actor, token: string, issued: number, expires: number) {
    // An independent replica must be able to re-introspect at browser confirmation.
    const iv = randomBytes(12);
    const encrypted = await crypto.subtle.encrypt(algorithm(actor, iv), await protection, Buffer.from(token));
    await transaction(pool, actor, async tx => {
      const args = grantKey(actor);
      const previous = (await tx.query<Actor>(`SELECT ${actorFields} FROM plugin_grants
        WHERE ${clientWhere}`, args.slice(0, 3))).rows[0];
      if (previous) {
        requireAuth(previous.grantVersion <= actor.grantVersion);
        if (previous.grantVersion === actor.grantVersion) requireAuth(samePrivileges(previous, actor));
        else await retire(tx, previous);
      }
      await lock(tx, actor);
      requireAuth(!(await tx.query(`SELECT 1 FROM plugin_revocations WHERE ${grantWhere}`, args)).rowCount);
      const checkedAt = now();
      requireAuth(checkedAt < expires);
      await tx.query(`INSERT INTO plugin_grants
        (tenant,subject,client_id,grant_version,host,scopes,issued_at,expires_at,iv,proof)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (tenant,subject,client_id) DO UPDATE SET
          grant_version=excluded.grant_version, host=excluded.host, scopes=excluded.scopes,
          issued_at=excluded.issued_at, expires_at=excluded.expires_at, iv=excluded.iv, proof=excluded.proof
        WHERE plugin_grants.proof IS NULL OR plugin_grants.expires_at <= $11 OR
          (excluded.grant_version, excluded.issued_at, excluded.expires_at) >=
          (plugin_grants.grant_version, plugin_grants.issued_at, plugin_grants.expires_at)`,
      [...args, actor.host, actor.scopes, new Date(issued), new Date(expires), iv, Buffer.from(encrypted), new Date(checkedAt)]);
    });
  }

  async function active(actor: Actor) {
    const args = grantKey(actor);
    const at = now === Date.now ? 'clock_timestamp()' : '$5';
    const values = () => now === Date.now ? args : [...args, new Date(now())];
    const current = `${grantWhere} AND proof IS NOT NULL AND expires_at > ${at}
      AND NOT EXISTS (SELECT 1 FROM plugin_revocations WHERE ${grantWhere})`;
    const row = (await pool.query(`SELECT iv, proof FROM plugin_grants WHERE ${current}`, values())).rows[0];
    if (!row) return false;
    try {
      const plaintext = await crypto.subtle.decrypt(algorithm(actor, row.iv), await protection, row.proof);
      const check = await introspect(Buffer.from(plaintext).toString(), actor.host === 'rest' ? '/v1' : '/mcp');
      return grantKey(check.actor).every((v, i) => v === args[i]) && samePrivileges(actor, check.actor) &&
        !!(await pool.query(`SELECT 1 FROM plugin_grants WHERE ${current}`, values())).rowCount;
    } catch {
      return false;
    }
  }

  return {
    active,
    async authenticate(request) {
      const match = /^Bearer ([a-z0-9._~+/-]+=*)$/i.exec(request.headers.get('authorization') ?? '');
      requireAuth(match && match[1].length <= 8192);
      const { actor, issued, expires } = await introspect(match[1], resource(request));
      const needed = routes.get(new URL(request.url).pathname);
      // MCP checks the operation after decoding tools/call.
      if (needed && !actor.scopes.includes(needed)) throw new PluginError('forbidden');
      await remember(actor, match[1], issued, expires);
      return actor;
    },
    challenge(request) {
      const path = resource(request);
      const scope = routes.get(new URL(request.url).pathname) ?? supported.join(' ');
      return Response.json({ error: 'unauthorized' }, { status: 401, headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${config.origin}${metadataPath}${path}", scope="${scope}"`,
        'Cache-Control': 'no-store',
      } });
    },
    metadata(request) {
      const url = new URL(request.url);
      const path = ['/v1', '/mcp'].find(p => metadataPath + p === url.pathname);
      if (!path || url.origin !== config.origin) return new Response(null, { status: 404 });
      return Response.json({
        resource: config.origin + path, authorization_servers: [config.issuer],
        bearer_methods_supported: ['header'], scopes_supported: supported,
      });
    },
    async authorizationUrl(login) {
      return oidc.buildAuthorizationUrl(await server(), {
        redirect_uri: config.redirectUri, response_type: 'code', scope: 'openid',
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(login.verifier),
        state: login.state, nonce: login.nonce,
      });
    },
    async exchange(callback, login) {
      requireAuth(callback.origin + callback.pathname === config.redirectUri && !callback.hash &&
        callback.searchParams.getAll('code').length === 1 && callback.searchParams.getAll('state').length === 1);
      const response = await oidc.authorizationCodeGrant(await server(), callback, {
        pkceCodeVerifier: login.verifier, expectedState: login.state, expectedNonce: login.nonce, idTokenExpected: true,
      }).catch(() => { throw new PluginError('unauthorized'); });
      const claims = response.claims();
      requireAuth(claims && typeof claims.tenant === 'string' && member(claims.tenant, claims.sub) &&
        claims.exp * 1000 > now() && (!claims.azp || claims.azp === config.clientId));
      return { tenant: claims.tenant, subject: claims.sub };
    },
    async revocation(request) {
      const expected = Buffer.from('Bearer ' + config.revocationSecret);
      const auth = Buffer.from(request.headers.get('authorization') ?? '');
      requireAuth(request.method === 'POST' && auth.length === expected.length && timingSafeEqual(auth, expected));
      const parsed = grant.strict().safeParse(await request.text().then(body => readUniqueJson(body)).catch(() => null));
      requireAuth(parsed.success && parsed.data.iss === config.issuer);
      const { tenant, sub, client_id, grant_version } = parsed.data;
      const found = await pool.query<Actor>(`SELECT ${actorFields} FROM plugin_grants WHERE ${grantWhere}`,
        [tenant, sub, client_id, grant_version]);
      if (found.rowCount) return found.rows[0];
      // An issuer notice can race first authentication. This principal has no
      // local proof and no authority, but the ledger still needs its tombstone.
      const registration = clients.get(client_id);
      if (!registration || !member(tenant, sub)) throw new PluginError('not_found');
      return {
        tenant, subject: sub, clientId: client_id, host: registration.host,
        scopes: [], grantVersion: grant_version,
      };
    },
    revoke: actor => transaction(pool, actor, tx => retire(tx, actor)),
  };
}
