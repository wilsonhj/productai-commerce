import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import * as oauth from 'openid-client';
import type { Pool, PoolClient } from 'pg';
import { axiomsResource, offlineAccess } from './axioms.ts';
import { PluginError } from './contract.ts';
import { withGrantLock } from './identity.ts';
import { leaving, notice } from './review.ts';
import type {
  Actor, Capabilities, Capability, Credentials, LinkConfig, Links, Secret, Sessions, Store, Vault,
} from './ports.ts';

type Source = keyof Credentials;
type Link = {
  provider: Source; revision: string; policy: string; status: 'pending' | 'authorizing' | 'ready' | 'failed';
  scopes: string[]; expires_at: string | null; renewable: boolean;
};
type Authorization = { stateHash: string; verifier: string };

const route = '/settings/providers';
const callback = route + '/callback';
const grant = 'tenant=$1 AND subject=$2 AND client_id=$3 AND grant_version=$4';
const key = (a: Actor) => [a.tenant, a.subject, a.clientId, a.grantVersion];
const digest = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('base64url');
const keyFormat = /^pplx-[a-zA-Z0-9_-]{16,256}$/;
const bearer = /^[a-zA-Z0-9._~+/-]{1,8192}=*$/;
const denied = (reason: string): Capability => ({ available: false, reason });
const allowed: Capability = { available: true, reason: null };
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const redirect = (location = route) => new Response(null, { status: 303, headers: { ...headers, location } });
const utc = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' at ') + ' UTC';

// A failed renewal leaves the refresh token unused only when no byte of it reached the
// issuer, or the issuer refused the request before looking at the token.
function refusal(error: unknown): 'unused' | 'ended' | 'unknown' {
  type Cause = { code?: string; syscall?: string; status?: number; errors?: Cause[] };
  const cause = (error as { cause?: Cause }).cause;
  const unsent = (c: Cause) => c.syscall === 'connect' || c.syscall === 'getaddrinfo' || c.code === 'UND_ERR_CONNECT_TIMEOUT';
  if (error instanceof TypeError) {
    return cause && (cause.errors ?? [cause]).every(unsent) ? 'unused' : 'unknown';
  }
  if (error instanceof oauth.ResponseBodyError) {
    if (error.error === 'invalid_grant') return 'ended';
    if (error.status === 429 || error.error === 'invalid_client') return 'unused';
  }
  if (error instanceof oauth.WWWAuthenticateChallengeError && error.status === 401) return 'unused';
  return error instanceof oauth.ClientError && cause?.status === 429 ? 'unused' : 'unknown';
}

// Startup and periodic recovery. Write intents have a grace period longer than
// the Vault timeout. DELETE is idempotent if multiple replicas recover a path.
export async function sweepLinks(pool: Pool, vault: Vault) {
  await pool.query(`UPDATE plugin_provider_links SET status='failed', state_hash=NULL, verifier=NULL
    WHERE status IN ('pending','authorizing') AND expires_at <= extract(epoch FROM clock_timestamp()) * 1000`);
  const pending = await pool.query<{ path: string; intent: string }>(`SELECT path, intent FROM plugin_secret_cleanup
    WHERE due <= clock_timestamp() AND NOT EXISTS
      (SELECT 1 FROM plugin_provider_links WHERE revision=path AND status='ready')
    ORDER BY due LIMIT 20 FOR UPDATE SKIP LOCKED`);
  await Promise.all(pending.rows.map(async ({ path, intent }) => {
    try {
      await vault.destroy(path);
    } catch {
      // Keep the intent durable, behind other outstanding paths on the next pass.
      await pool.query('UPDATE plugin_secret_cleanup SET due=clock_timestamp() WHERE path=$1 AND intent=$2',
        [path, intent]);
      return;
    }
    await pool.query('DELETE FROM plugin_secret_cleanup WHERE path=$1 AND intent=$2', [path, intent]);
  }));
}

// Discovery may specify routing parameters, but never parameters owned by this client.
const grantParameters = new Set([
  'client_id', 'client_secret', 'redirect_uri', 'response_type', 'resource', 'scope', 'state',
  'code_challenge', 'code_challenge_method', 'code', 'code_verifier', 'grant_type', 'refresh_token',
]);
function providerEndpoint(value: unknown, issuer: URL) {
  const url = typeof value === 'string' && URL.parse(value);
  return url && url.origin === issuer.origin && !url.username && !url.password && !url.hash &&
    !Array.from(url.searchParams.keys()).some(key => grantParameters.has(key));
}

function advertises(values: unknown, expected: string) {
  return Array.isArray(values) && values.every(v => typeof v === 'string' && /^[!-~]+$/.test(v)) &&
    values.includes(expected);
}

// Whether the issuer answered with something these settings can never use: refused metadata,
// or another issuer's document. Anything else, a 404 included, may be an outage.
function mismatched(error: unknown): boolean {
  return error instanceof PluginError || (error as { code?: string }).code === 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED';
}

async function provider(config: LinkConfig) {
  const client = config.axioms!;
  const issuer = new URL(client.issuer);
  const method = client.tokenAuthMethod ?? 'client_secret_basic';
  const auth = client.tokenAuthMethod === 'none' ? oauth.None() : oauth.ClientSecretBasic(client.clientSecret);
  const discovered = await oauth.discovery(issuer, client.clientId, { token_endpoint_auth_method: method },
    auth, {
      algorithm: 'oauth2', timeout: 5,
      [oauth.customFetch]: (url, init) => {
        if (new URL(url).origin !== issuer.origin) throw new PluginError('forbidden');
        const body = init.body instanceof Uint8Array ? Buffer.from(init.body) : init.body;
        return (config.fetch ?? fetch)(url, { ...init, body, redirect: 'error' });
      },
    });
  const metadata = discovered.serverMetadata();
  const { token_endpoint_auth_methods_supported: methods = ['client_secret_basic'] } = metadata;
  if (metadata.issuer !== client.issuer || !advertises(methods, method) ||
      !advertises(metadata.code_challenge_methods_supported, 'S256') ||
      !providerEndpoint(metadata.authorization_endpoint, issuer) || !providerEndpoint(metadata.token_endpoint, issuer)) {
    throw new PluginError('unavailable');
  }
  return discovered;
}

export function createLinks(
  sessions: Pick<Sessions, 'actor' | 'csrf' | 'verifyCsrf' | 'terminate'>,
  store: Pick<Store, 'disconnect'>, vault: Vault, config: LinkConfig,
): Links {
  const { pool, operator, axioms, origin, perplexityAllowed } = config;
  const now = config.now ?? Date.now;
  const resource: Record<string, string> = axioms?.tokenAuthMethod === 'none' ? { resource: axioms.resource } : {};
  const requested = axioms ? [...new Set([...axioms.scopes, ...axioms.merchantScopes])] : [];
  const promotions = new Set(config.promotions);
  const merchantAllowed = (actor: Actor) => actor.host !== 'gemini' && promotions.has(actor.host);
  const grantScopes = (actor: Actor) => merchantAllowed(actor) ? requested : axioms?.scopes ?? [];
  const required = axioms?.scopes.filter(s => s !== offlineAccess) ?? [];
  const allowedScope = (actor: Actor, scope: string) => scope === offlineAccess || grantScopes(actor).includes(scope);
  const env = operator?.credentials;
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') ||
      (operator && (config.profile !== 'self-hosted' || !operator.subject || !operator.tenant)) ||
      (env?.perplexity && (!perplexityAllowed || !keyFormat.test(env.perplexity))) ||
      (env?.axioms && !bearer.test(env.axioms)) ||
      (axioms && (new URL(axioms.issuer).protocol !== 'https:' || axioms.redirectUri !== origin + callback ||
        !axioms.clientId || !required.length ||
        (axioms.tokenAuthMethod === 'none'
          ? axioms.clientSecret !== undefined || axioms.resource !== axiomsResource
          : !axioms.clientSecret) ||
        axioms.merchantScopes.some(s => axioms.scopes.includes(s)) ||
        requested.some(s => !/^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/.test(s))))) {
    throw new Error('Invalid provider settings');
  }
  // Bind only the permissions effective for this registration. A change to
  // merchant access requires a fresh Axioms grant, independent of search.
  const searchPolicy = digest(origin, config.profile, perplexityAllowed, env?.perplexity);
  const axiomsPolicy = (actor: Actor) => digest(origin, config.profile, axioms?.issuer, axioms?.clientId,
    actor.host, axioms?.scopes, merchantAllowed(actor) ? axioms?.merchantScopes : [], env?.axioms,
    ...('resource' in resource ? [resource.resource] : []));
  function eligible(actor: Actor, link: Link) {
    if (link.provider === 'perplexity') return link.policy === searchPolicy;
    return link.policy === axiomsPolicy(actor) && link.scopes.every(s => allowedScope(actor, s));
  }

  // Require the active P03 generation as well as the authenticated caller.
  async function bound<T>(actor: Actor, write: (tx: PoolClient) => Promise<T>) {
    if (operator && (operator.tenant !== actor.tenant || operator.subject !== actor.subject)) {
      throw new PluginError('forbidden');
    }
    let result!: T;
    await withGrantLock(pool, actor, async tx => {
      const current = await tx.query(`SELECT 1 FROM plugin_grants WHERE ${grant}
        AND host=$5 AND scopes=$6 AND expires_at > clock_timestamp() AND proof IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM plugin_revocations WHERE ${grant})`, [...key(actor), actor.host, actor.scopes]);
      if (!current.rowCount) throw new PluginError('unauthorized');
      result = await write(tx);
    });
    return result;
  }

  function snapshot(actor: Actor) {
    return bound(actor, tx => readSnapshot(tx, actor));
  }

  async function readSnapshot(tx: PoolClient, actor: Actor) {
    const records: Partial<Record<Source, Link>> = {};
    const links = await tx.query<Link>(`SELECT provider, revision, policy, status, scopes, expires_at, renewable
      FROM plugin_provider_links WHERE ${grant} ORDER BY provider`, key(actor));
    for (const link of links.rows) records[link.provider] = link;
    function available(source: Source) {
      if (source === 'perplexity' && !perplexityAllowed) return denied('Search is disabled on this deployment.');
      // The settings page offers no form for a server credential, so an older link must not block it.
      if (env?.[source]) return allowed;
      const link = records[source];
      if (source === 'axioms' && !axioms) return denied('Axioms access is disabled on this deployment.');
      if (!link) return denied('Connect your account in provider settings.');
      if (!eligible(actor, link) || link.status === 'failed') return denied('Authorization failed. Reconnect your account.');
      if (link.expires_at && Number(link.expires_at) <= now()) {
        return denied(`Access expired. ${link.renewable ? 'Renew or reconnect' : 'Reconnect'} your account.`);
      }
      if (link.status !== 'ready') return denied('Finish connecting your account in provider settings.');
      if (source === 'axioms' && !required.every(s => link.scopes.includes(s))) {
        return denied('Required Axioms access was not granted.');
      }
      return allowed;
    }
    const truth = available('axioms');
    const merchant = truth.available && !env?.axioms && merchantAllowed(actor) && axioms?.merchantScopes.length &&
      axioms.merchantScopes.every(s => records.axioms?.scopes.includes(s));
    // `renewable` says only whether a renewal may still be tried. Claiming one must not
    // end an approved run that is using the current access token.
    const bindings = Object.fromEntries(links.rows.map(({ renewable, ...link }) => [link.provider, link]));
    const capabilities: Capabilities = {
      revision: digest(searchPolicy, axiomsPolicy(actor), key(actor), actor.host, actor.scopes, bindings),
      perplexity: available('perplexity'), axioms: truth,
      simplycodes: merchant ? allowed : denied('Store offers need separate permission and an eligible host.'),
    };
    return { records, capabilities };
  }

  // A new attempt invalidates the old preview immediately, including on denial.
  async function begin(actor: Actor, source: Source, login?: Authorization) {
    const revision = randomUUID();
    const policy = source === 'axioms' ? axiomsPolicy(actor) : searchPolicy;
    await bound(actor, async tx => {
      await tx.query(`DELETE FROM plugin_provider_links WHERE ${grant} AND provider=$5`, [...key(actor), source]);
      await tx.query(`INSERT INTO plugin_provider_links
        (tenant,subject,client_id,grant_version,provider,revision,policy,status,expires_at,state_hash,verifier)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...key(actor), source, revision, policy, login ? 'authorizing' : 'pending',
        now() + 300_000, login?.stateHash, login?.verifier]);
    });
    return revision;
  }

  async function fail(revision: string) {
    await pool.query(`UPDATE plugin_provider_links SET status='failed', verifier=NULL, state_hash=NULL
      WHERE revision=$1 AND status IN ('pending','authorizing')`, [revision]);
    await sweepLinks(pool, vault);
    return redirect();
  }

  async function publish(actor: Actor, revision: string, secret: Secret) {
    const intent = randomUUID();
    await bound(actor, async tx => {
      const staged = await tx.query(`INSERT INTO plugin_secret_cleanup (path,due,intent)
        SELECT revision, clock_timestamp() + interval '1 minute', $7 FROM plugin_provider_links
        WHERE ${grant} AND revision=$5 AND status='pending' AND expires_at > $6`, [...key(actor), revision, now(), intent]);
      if (!staged.rowCount) throw new PluginError('conflict');
    });
    try {
      await vault.put(revision, secret);
      await bound(actor, async tx => {
        const saved = await tx.query(`UPDATE plugin_provider_links SET status='ready', scopes=$6,
          expires_at=$7, renewable=$8 WHERE ${grant} AND revision=$5 AND status='pending' AND expires_at > $9`,
        [...key(actor), revision, secret.scopes ?? [], secret.expiresAt, !!secret.refreshToken, now()]);
        if (!saved.rowCount) throw new PluginError('conflict');
        const cleared = await tx.query(`DELETE FROM plugin_secret_cleanup
          WHERE path=$1 AND intent=$2 AND due > clock_timestamp()`, [revision, intent]);
        if (!cleared.rowCount) throw new PluginError('conflict');
      });
    } catch {
      await abandon(revision);
      throw new PluginError('unavailable');
    }
    await sweepLinks(pool, vault);
    return redirect();
  }

  // If a slow write outlived its intent, restore cleanup unless the commit
  // succeeded despite a lost acknowledgement. Renew the intent even when a
  // concurrent destroy has run but its acknowledgement is still in flight.
  async function abandon(revision: string) {
    await pool.query(`INSERT INTO plugin_secret_cleanup (path)
      SELECT $1::uuid WHERE NOT EXISTS
        (SELECT 1 FROM plugin_provider_links WHERE revision=$1 AND status='ready')
      ON CONFLICT (path) DO UPDATE SET intent=EXCLUDED.intent`, [revision]);
  }

  // Write the new secret first. The old link stays usable until one commit removes it,
  // which queues the old secret, and publishes the new one.
  async function replace(actor: Actor, old: string, secret: Secret) {
    const revision = randomUUID(), intent = randomUUID();
    await bound(actor, async tx => {
      const staged = await tx.query(`INSERT INTO plugin_secret_cleanup (path,due,intent)
        SELECT $6::uuid, clock_timestamp() + interval '1 minute', $7 FROM plugin_provider_links
        WHERE ${grant} AND revision=$5 AND status='ready'`, [...key(actor), old, revision, intent]);
      if (!staged.rowCount) throw new PluginError('conflict');
    });
    try {
      await vault.put(revision, secret);
      await bound(actor, async tx => {
        const prior = await tx.query<{ policy: string }>(`DELETE FROM plugin_provider_links
          WHERE ${grant} AND revision=$5 AND status='ready' RETURNING policy`, [...key(actor), old]);
        if (!prior.rowCount) throw new PluginError('conflict');
        await tx.query(`INSERT INTO plugin_provider_links
          (tenant,subject,client_id,grant_version,provider,revision,policy,status,scopes,expires_at,renewable)
          VALUES ($1,$2,$3,$4,'axioms',$5,$6,'ready',$7,$8,$9)`,
        [...key(actor), revision, prior.rows[0].policy, secret.scopes, secret.expiresAt, !!secret.refreshToken]);
        const cleared = await tx.query(`DELETE FROM plugin_secret_cleanup
          WHERE path=$1 AND intent=$2 AND due > clock_timestamp()`, [revision, intent]);
        if (!cleared.rowCount) throw new PluginError('conflict');
      });
    } catch (error) {
      await abandon(revision);
      throw error;
    }
  }

  // Fail a ready link and queue its secret in one statement.
  async function drop(actor: Actor, revision: string) {
    await bound(actor, async tx => {
      await tx.query(`WITH dropped AS (
        UPDATE plugin_provider_links SET status='failed', renewable=false
        WHERE ${grant} AND revision=$5 AND status='ready' RETURNING revision
      ) INSERT INTO plugin_secret_cleanup (path) SELECT revision FROM dropped
        ON CONFLICT DO NOTHING`, [...key(actor), revision]);
    });
  }

  // Discover before touching a link, so failing to find the provider costs nothing.
  async function discover(): Promise<{ client: oauth.Configuration } | { problem: string }> {
    try {
      return { client: await provider(config) };
    } catch (error) {
      return { problem: (mismatched(error) ? 'The Axioms sign-in details do not match this service’s settings.'
        + ' Your connection has not changed. Ask the person who runs this service to check them.'
        : 'Axioms cannot be reached. Your connection has not changed. Try again later.'
        + ' If this continues, ask the person who runs this service to check its settings.') };
    }
  }

  // OAuth omits scope when it grants exactly what was requested.
  const granted = (actor: Actor, token: oauth.TokenEndpointResponse, previous?: Secret) =>
    token.scope?.split(' ') ?? previous?.scopes ?? [...grantScopes(actor)];
  const permitted = (actor: Actor, scopes: string[], previous?: Secret) =>
    required.every(s => scopes.includes(s)) &&
    scopes.every(s => allowedScope(actor, s) && (!previous || s === offlineAccess || previous.scopes?.includes(s)));
  const usable = (token: oauth.TokenEndpointResponse) =>
    token.token_type.toLowerCase() === 'bearer' && bearer.test(token.access_token) &&
    !!token.expires_in && Number.isSafeInteger(token.expires_in) && token.expires_in > 0;

  async function exchange(actor: Actor, revision: string, authorize: () => Promise<oauth.TokenEndpointResponse>) {
    try {
      const token = await authorize();
      const scopes = granted(actor, token);
      if (!usable(token) || !permitted(actor, scopes)) return fail(revision);
      return await publish(actor, revision, {
        value: token.access_token, expiresAt: now() + token.expires_in! * 1000, scopes,
        refreshToken: token.refresh_token,
      });
    } catch {
      return fail(revision);
    }
  }

  // One attempt per refresh token. Clearing `renewable` claims it before it is sent, so a
  // timeout, a lost answer or a dead process keeps the access token and never sends the
  // refresh token again. The claim is returned only when the token provably was not used.
  async function renew(actor: Actor, link: Link | undefined, show: (notice: string, status: number) => Promise<Response>) {
    if (!link || !eligible(actor, link)) throw new PluginError('forbidden');
    const unavailable = () => show('Renewal is not available for this connection now. Its current status is below.', 409);
    if (!link.renewable || link.status !== 'ready') return unavailable();
    const previous = await vault.get(link.revision);
    const found = await discover();
    if ('problem' in found) return show(found.problem, 503);
    const { client } = found;
    const claim = (renewable: boolean) => bound(actor, async tx => (await tx.query(
      `UPDATE plugin_provider_links SET renewable=$6 WHERE ${grant} AND revision=$5 AND status='ready'
      AND renewable<>$6`, [...key(actor), link.revision, renewable])).rowCount);
    if (!await claim(false)) return unavailable();
    const end = async () => {
      await drop(actor, link.revision);
      await sweepLinks(pool, vault);
      return show('This Axioms authorization can no longer be renewed. Reconnect your account.', 409);
    };
    if (!previous?.refreshToken || !isDeepStrictEqual(previous.scopes, link.scopes)) return end();
    try {
      const token = await oauth.refreshTokenGrant(client, previous.refreshToken, {
        ...resource, scope: link.scopes.join(' '),
      });
      const scopes = granted(actor, token, previous);
      // A grant outside what was approved ends the connection. An unreadable answer does not.
      if (!permitted(actor, scopes, previous)) return await end();
      if (!usable(token)) throw new PluginError('invalid_output');
      await replace(actor, link.revision, {
        value: token.access_token, expiresAt: now() + token.expires_in! * 1000, scopes,
        refreshToken: token.refresh_token ?? previous.refreshToken,
      });
      await sweepLinks(pool, vault);
      return redirect();
    } catch (error) {
      const outcome = refusal(error);
      if (outcome === 'ended') return end();
      if (outcome === 'unused' && await claim(true)) {
        return show('Axioms could not renew your access right now. Your connection has not changed. Try again later.', 503);
      }
      // A reconnection or a commit whose acknowledgement was lost replaced the link.
      const current = (await snapshot(actor)).records.axioms;
      if (current?.revision !== link.revision) return redirect();
      const until = Number(current.expires_at);
      return show('Axioms did not confirm the renewal. ' + (until > now()
        ? `Your current access keeps working until ${utc(until)}. After that, reconnect your account.`
        : 'Your current access has expired. Reconnect your account.'), 503);
    }
  }

  async function complete(actor: Actor, url: URL, csrf: string) {
    const state = url.searchParams.get('state');
    if (!axioms || !state || url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.getAll('code').length > 1 || url.hash) throw new PluginError('forbidden');
    let revision = '', verifier = '';
    await bound(actor, async tx => {
      const result = await tx.query(`UPDATE plugin_provider_links SET status='pending', state_hash=NULL
        WHERE ${grant} AND provider='axioms' AND status='authorizing' AND policy=$5 AND state_hash=$6
        AND expires_at > $7 RETURNING revision, verifier`, [...key(actor), axiomsPolicy(actor), digest(csrf, state), now()]);
      if (!result.rowCount) throw new PluginError('forbidden');
      ({ revision, verifier } = result.rows[0]);
      await tx.query('UPDATE plugin_provider_links SET verifier=NULL WHERE revision=$1', [revision]);
    });
    return exchange(actor, revision, async () => oauth.authorizationCodeGrant(await provider(config), url,
      { expectedState: state, pkceCodeVerifier: verifier }, resource));
  }

  async function unlink(actor: Actor) {
    // The trigger retires matching links and persists deletion intents in this commit.
    await withGrantLock(pool, actor, async tx => {
      await tx.query(`INSERT INTO plugin_revocations VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, key(actor));
      await tx.query(`UPDATE plugin_grants SET proof=NULL, iv=NULL WHERE ${grant}`, key(actor));
      await tx.query(`DELETE FROM plugin_sessions WHERE ${grant}`, key(actor));
    });
    const cleanup = await Promise.allSettled([
      sessions.terminate(actor), store.disconnect(actor), sweepLinks(pool, vault),
    ]);
    if (cleanup.some(result => result.status === 'rejected')) throw new PluginError('unavailable');
  }

  return {
    unlink,
    async capabilities(actor) { return (await snapshot(actor)).capabilities; },
    async assertDispatch(actor, runId, plan, provider) {
      if (!isDeepStrictEqual(actor, plan.actor)) throw new PluginError('not_found');
      // The grant, links and run share the same lock as rotation and revocation.
      // No issuer, vault or provider access occurs inside this transaction.
      await bound(actor, async tx => {
        const { capabilities } = await readSnapshot(tx, actor);
        if (capabilities.revision !== plan.linkRevision) throw new PluginError('conflict');
        if (provider !== 'seller' && provider !== 'ecb' && !capabilities[provider].available) {
          throw new PluginError('forbidden');
        }
        const active = await tx.query(`SELECT 1 FROM plugin_previews WHERE ${grant}
          AND run_id=$5 AND preview_id=$6 AND plan=$7::jsonb AND result IS NULL
          AND least(expires_at, run_deadline) > coalesce($8::bigint, extract(epoch FROM clock_timestamp()) * 1000)
          AND EXISTS (SELECT 1 FROM plugin_grants WHERE ${grant} AND proof IS NOT NULL AND expires_at > clock_timestamp())`,
        [...key(actor), runId, plan.previewId, plan, now === Date.now ? null : now()]);
        if (!active.rowCount) throw new PluginError('conflict');
      });
    },
    async open(actor, plan) {
      if (!isDeepStrictEqual(actor, plan.actor)) throw new PluginError('not_found');
      const { records, capabilities } = await snapshot(actor);
      if (capabilities.revision !== plan.linkRevision) throw new PluginError('conflict');
      const credentials: Credentials = {};
      for (const op of plan.operations) {
        const p = op.provider;
        if (!op.available || !op.cap || p === 'seller' || p === 'ecb') continue;
        if (!capabilities[p].available) throw new PluginError('forbidden');
        const source = p === 'simplycodes' ? 'axioms' : p;
        if (credentials[source]) continue;
        const link = env?.[source] ? undefined : records[source];
        if (!link) credentials[source] = env?.[source];
        else {
          const secret = await vault.get(link.revision);
          if (!secret) {
            // A definitive missing path is different from a transient Vault outage.
            await drop(actor, link.revision);
            throw new PluginError('unavailable');
          }
          if ((source === 'perplexity' ? !keyFormat.test(secret.value) : !bearer.test(secret.value)) ||
            (secret.expiresAt && secret.expiresAt <= now()) || Number(link.expires_at) !== (secret.expiresAt ?? 0) ||
            !isDeepStrictEqual(secret.scopes ?? [], link.scopes)) throw new PluginError('unavailable');
          credentials[source] = secret.value;
        }
      }
      const check = await snapshot(actor);
      if (!isDeepStrictEqual(check.capabilities, capabilities)) throw new PluginError('conflict');
      return credentials;
    },
    async settings(request) {
      const url = new URL(request.url);
      if (url.origin !== origin || ![route, callback].includes(url.pathname)) throw new PluginError('not_found');
      if (request.headers.has('authorization')) throw new PluginError('forbidden');
      const actor = await sessions.actor(request);
      if (url.pathname === callback && request.method === 'GET') return complete(actor, url, await sessions.csrf(request));
      if (url.pathname !== route || url.search) throw new PluginError('invalid_input');
      // The settings page itself explains a failed change, beside the current status.
      const show = async (notice = '', status = 200) => {
        const { records, capabilities } = await snapshot(actor);
        const link = records.axioms;
        return page(actor, capabilities, await sessions.csrf(request), config, {
          renewable: !!link?.renewable && eligible(actor, link),
          until: capabilities.axioms.available && link && !link.renewable ? Number(link.expires_at) : 0,
          notice, status,
        });
      };
      if (request.method === 'GET') return show();
      if (request.method !== 'POST' || request.headers.get('origin') !== origin ||
          request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
        throw new PluginError('forbidden');
      }
      const fields = new URLSearchParams(await request.text());
      const action = fields.get('action');
      if (fields.size !== (action === 'perplexity' ? 3 : 2) || !fields.get('csrf')) throw new PluginError('invalid_input');
      await sessions.verifyCsrf(request, fields.get('csrf')!);
      if (action === 'disconnect') {
        await unlink(actor);
        return notice('Disconnected', 'Return to your assistant to reconnect.');
      }
      if (action === 'perplexity' && perplexityAllowed && !env?.perplexity) {
        const value = fields.get('key')?.trim();
        if (!value || !keyFormat.test(value)) throw new PluginError('invalid_input');
        const revision = await begin(actor, 'perplexity');
        try { return await publish(actor, revision, { value }); } catch { return fail(revision); }
      }
      if (!axioms || env?.axioms) throw new PluginError('forbidden');
      if (action === 'axioms') {
        const state = oauth.randomState(), verifier = oauth.randomPKCECodeVerifier();
        const found = await discover();
        if ('problem' in found) return show(found.problem, 503);
        const { client } = found;
        const revision = await begin(actor, 'axioms', { stateHash: digest(fields.get('csrf'), state), verifier });
        try {
          return leaving('Axioms', oauth.buildAuthorizationUrl(client, {
            ...resource, redirect_uri: axioms.redirectUri, response_type: 'code', state, scope: grantScopes(actor).join(' '),
            code_challenge_method: 'S256', code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
          }));
        } catch { return fail(revision); }
      }
      if (action === 'refresh') return renew(actor, (await snapshot(actor)).records.axioms, show);
      throw new PluginError('forbidden');
    },
  };
}

function page(actor: Actor, caps: Capabilities, csrf: string, config: LinkConfig,
  view: { renewable: boolean; until: number; notice: string; status: number }) {
  const env = config.operator?.credentials;
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const form = (action: string, label: string, input = '') => `<form method="post" action="${route}">
    <input name="csrf" type="hidden" value="${escape(csrf)}">
    ${input}<button name="action" value="${action}">${label}</button></form>`;
  // The same reasons are shown in previews, which point here.
  const status = (c: Capability) => c.reason?.replace(' in provider settings', '') ?? 'Connected';
  const nonce = oauth.randomNonce();
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Provider settings · Product.ai</title>
    <style nonce="${nonce}">body{font:1rem/1.6 "Plus Jakarta Sans",system-ui,sans-serif;color:#182635;margin:auto;padding:2rem 1rem;max-width:38rem}
    section{border-top:1px solid #ccd5db;padding:1rem 0}input,button{font:inherit;padding:.6rem;border-radius:.4rem;margin:.4rem 0}
    input{display:block;box-sizing:border-box;width:100%}button{background:#163e36;color:white;border:0;padding:.65rem 1rem;cursor:pointer}
    [role=alert]{border-left:4px solid #823408;background:#f5f7fa;padding:.75rem 1rem}</style>
    <main><strong>Product.ai</strong><h1>Provider settings</h1>
    ${view.notice ? `<p role="alert">${view.notice}</p>` : ''}
    <p>Signed in for ${escape(actor.host)} · Client ${escape(actor.clientId)}</p>
    <p>Use your own accounts. After a change, request a fresh preview in your assistant.</p>
    <section><h2>Perplexity Search</h2><p>${caps.perplexity.available
      ? 'Key saved. Your next approved search will check access.' : status(caps.perplexity)}</p>
    ${config.perplexityAllowed && !env?.perplexity ? form('perplexity', 'Save private key',
      '<label>Your Perplexity API key<input type="password" autocomplete="off" name="key" required></label>') : ''}</section>
    <section><h2>Axioms</h2><p>${status(caps.axioms)}</p>
    ${view.until ? `<p>Access ends on ${utc(view.until)}. Then reconnect your account.</p>` : ''}<p>Store offers · ${status(caps.simplycodes)}</p>
    ${config.axioms && !env?.axioms ? form('axioms', 'Connect Axioms') : ''}
    ${view.renewable ? form('refresh', 'Renew Axioms access') : ''}</section>
    <section><h2>Disconnect</h2><p>End this connection, remove its credentials and clear its research workspace.</p>
    ${form('disconnect', 'Disconnect and clear research')}</section></main></html>`,
  { status: view.status, headers: { ...headers, 'Referrer-Policy': 'strict-origin', 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; form-action 'self'`,
  } });
}
