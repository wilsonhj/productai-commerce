import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { randomNonce, randomPKCECodeVerifier, randomState } from 'openid-client';
import type { Pool } from 'pg';
import { withGrantLock } from './identity.ts';
import { PluginError } from './contract.ts';
import { notice } from './review.ts';
import type { Actor, Identity, Login, ReviewOwner, Sessions } from './ports.ts';

const loginCookie = '__Host-commerce-login';
const sessionCookie = '__Host-commerce-session';
const random = () => randomBytes(32).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest();

function read(request: Request, name: string) {
  const cookies = (request.headers.get('cookie') ?? '').split(';').map(s => s.trim())
    .filter(s => s.startsWith(name + '='));
  const value = cookies[0]?.slice(name.length + 1);
  return cookies.length === 1 && /^[a-zA-Z0-9_-]{43}$/.test(value) ? hash(value) : null;
}

function cookie(name: string, value: string, age: number) {
  return `${name}=${value}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

function redirect(location: string, ...cookies: string[]) {
  const headers = new Headers({ location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

// Logical expiry never waits for this maintenance pass.
export async function sweepSessions(pool: Pool) {
  await pool.query('DELETE FROM plugin_logins WHERE expires_at <= clock_timestamp()');
  await pool.query('DELETE FROM plugin_sessions WHERE expires_at <= clock_timestamp()');
  await pool.query(`UPDATE plugin_grants SET proof=NULL, iv=NULL
    WHERE proof IS NOT NULL AND expires_at <= clock_timestamp()`);
}

export function createSessions(identity: Identity, pool: Pool, owner: ReviewOwner): Sessions {
  const grant = 'tenant=$1 AND subject=$2 AND client_id=$3 AND grant_version=$4';
  const current = `${grant} AND host=$5 AND scopes=$6 AND proof IS NOT NULL AND expires_at > clock_timestamp()
    AND NOT EXISTS (SELECT 1 FROM plugin_revocations WHERE ${grant})`;
  const binding = (a: Actor) => [a.tenant, a.subject, a.clientId, a.grantVersion, a.host, a.scopes];

  async function session(request: Request) {
    const digest = read(request, sessionCookie);
    if (!digest) throw new PluginError('unauthorized');
    const { rows } = await pool.query<Actor & { csrf: string }>(`SELECT csrf, tenant, subject, client_id AS "clientId",
      host, scopes, grant_version::float8 AS "grantVersion" FROM plugin_sessions
      WHERE cookie_hash=$1 AND expires_at > clock_timestamp()`, [digest]);
    if (!rows.length) throw new PluginError('unauthorized');
    const { csrf, ...actor } = rows[0];
    if (!await identity.active(actor)) throw new PluginError('unauthorized');
    // Rotation, termination or expiry may have happened while awaiting the issuer.
    const valid = await pool.query(`SELECT 1 FROM plugin_sessions
      WHERE cookie_hash=$7 AND expires_at > clock_timestamp() AND ${grant}
        AND EXISTS (SELECT 1 FROM plugin_grants WHERE ${current})`, [...binding(actor), digest]);
    if (!valid.rowCount) throw new PluginError('unauthorized');
    return { actor, csrf };
  }

  async function resolve(tenant: string, subject: string, previewId: string) {
    const actor = await owner(tenant, subject, previewId);
    if (actor.tenant !== tenant || actor.subject !== subject || !actor.scopes.includes('commerce:preview')) {
      throw new PluginError('not_found');
    }
    return actor;
  }

  return {
    async signIn(request) {
      const url = new URL(request.url);
      const previewId = url.searchParams.get('previewId');
      if (request.method !== 'GET' || url.pathname !== '/auth/login' || url.searchParams.size !== 1 ||
          !previewId || !/^[a-zA-Z0-9_-]{16,128}$/.test(previewId)) throw new PluginError('invalid_input');
      const login = { state: randomState(), nonce: randomNonce(), verifier: randomPKCECodeVerifier() };
      const authorize = await identity.authorizationUrl(login);
      const token = random();
      await pool.query(`INSERT INTO plugin_logins (cookie_hash, state, nonce, verifier, preview_id, expires_at)
        VALUES ($1,$2,$3,$4,$5,clock_timestamp() + interval '5 minutes')`,
      [hash(token), login.state, login.nonce, login.verifier, previewId]);
      return redirect(authorize.href, cookie(loginCookie, token, 300));
    },
    async callback(request) {
      const digest = read(request, loginCookie);
      const url = new URL(request.url);
      if (!digest || request.method !== 'GET') throw new PluginError('unauthorized');
      // Consume before exchanging the code. Concurrent callbacks cannot both log in.
      const login = (await pool.query<Login & { preview: string }>(`DELETE FROM plugin_logins
        WHERE cookie_hash=$1 AND state=$2 AND expires_at > clock_timestamp()
        RETURNING state, nonce, verifier, preview_id AS preview`, [digest, url.searchParams.get('state')])).rows[0];
      if (!login) throw new PluginError('unauthorized');
      // The identity provider reports a cancelled or refused sign-in with an error and no code.
      const refusal = url.searchParams.get('error');
      if (refusal) {
        const response = notice(refusal === 'access_denied' ? 'Sign-in cancelled' : 'Sign-in did not finish',
          'Nothing was approved. Open the review link from your assistant when you want to continue.', 401);
        response.headers.set('Set-Cookie', cookie(loginCookie, '', 0));
        return response;
      }
      const { tenant, subject } = await identity.exchange(url, login);
      const actor = await resolve(tenant, subject, login.preview);
      if (!await identity.active(actor)) throw new PluginError('unauthorized');

      const token = random();
      await withGrantLock(pool, actor, async tx => {
        await tx.query('DELETE FROM plugin_sessions WHERE cookie_hash=$1', [read(request, sessionCookie)]);
        const inserted = await tx.query(`INSERT INTO plugin_sessions
          (cookie_hash, csrf, tenant, subject, client_id, host, scopes, grant_version, expires_at)
          SELECT $7, $8, tenant, subject, client_id, host, scopes, grant_version, clock_timestamp() + interval '30 minutes'
          FROM plugin_grants WHERE ${current}`, [...binding(actor), hash(token), random()]);
        if (!inserted.rowCount) throw new PluginError('unauthorized');
      });
      return redirect('/review/' + login.preview, cookie(loginCookie, '', 0), cookie(sessionCookie, token, 1800));
    },
    async actor(request) {
      return (await session(request)).actor;
    },
    async reviewer(request, previewId) {
      const { actor } = await session(request);
      const stored = await resolve(actor.tenant, actor.subject, previewId);
      if (stored.clientId !== actor.clientId || stored.host !== actor.host || stored.grantVersion !== actor.grantVersion ||
          stored.scopes.length !== actor.scopes.length || stored.scopes.some((s, i) => s !== actor.scopes[i])) {
        throw new PluginError('not_found');
      }
      return actor;
    },
    async csrf(request) {
      return (await session(request)).csrf;
    },
    async verifyCsrf(request, token) {
      const { csrf } = await session(request);
      if (!/^[a-zA-Z0-9_-]{43}$/.test(token) || !timingSafeEqual(Buffer.from(csrf), Buffer.from(token))) {
        throw new PluginError('forbidden');
      }
    },
    async terminate(actor) {
      await withGrantLock(pool, actor, async tx => {
        await tx.query(`DELETE FROM plugin_sessions WHERE ${grant}`, binding(actor).slice(0, 4));
      });
    },
  };
}
