import { isIP } from 'node:net';
import { z } from 'zod';
import { readUniqueJson } from './unique-json.ts';
import { sellerDomain, sellerHost } from './engine/policy.ts';
import { axiomsResource, offlineAccess } from './plugin/axioms.ts';
import { outputSchemas } from './plugin/contract.ts';
import type { ServiceConfig } from './plugin/ports.ts';
import type { Hosted, Pilot } from './app.ts';
import type { SourceMode } from './contract.ts';
import { PilotBudget } from './deals/budget.ts';

function wholeNumber(env: NodeJS.ProcessEnv, name: string, minimum: number, fallback?: number): number {
  const raw = env[name];
  if (raw === undefined && fallback !== undefined) return fallback;
  const value = Number(raw);
  if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error(name + ' must be a whole number of at least ' + minimum);
  }
  return value;
}

export function pilotSettings(env: NodeJS.ProcessEnv, mode: SourceMode, hosted?: Hosted): {
  pilot?: Pilot; budget?: PilotBudget;
} {
  if (env.PILOT_MODE === undefined) {
    // Pilot settings without the switch would start a hosted server with no request ceiling and no guest cap.
    const stray = ['PILOT_REQUEST_LIMIT', 'PILOT_FEEDBACK_LIMIT', 'PILOT_GRANT_LIMIT', 'PILOT_OPERATOR_TOKEN'].find(name => env[name]);
    if (stray) throw new Error(stray + ' is set but PILOT_MODE is not. Set PILOT_MODE=1 for a pilot run, or PILOT_MODE=0 to run without it');
    return {};
  }
  if (env.PILOT_MODE === '0') return {};
  if (env.PILOT_MODE !== '1') throw new Error('PILOT_MODE must be 0 or 1');
  if (!hosted) throw new Error('Pilot mode requires PUBLIC_HOST and ACCESS_TOKEN');
  if (hosted.token !== hosted.token.trim()) throw new Error('ACCESS_TOKEN must have no surrounding whitespace in pilot mode');
  const operatorToken = env.PILOT_OPERATOR_TOKEN;
  if (operatorToken && operatorToken !== operatorToken.trim()) {
    throw new Error('PILOT_OPERATOR_TOKEN must have no surrounding whitespace');
  }
  if (!operatorToken || operatorToken.length < 24 || operatorToken === hosted.token) {
    throw new Error('PILOT_OPERATOR_TOKEN must be distinct from ACCESS_TOKEN and at least 24 characters');
  }
  const grantLimit = wholeNumber(env, 'PILOT_GRANT_LIMIT', 1, 25);
  if (mode === 'fixture') return { pilot: { operatorToken, grantLimit, feedbackEnabled: false } };

  const key = env.AXIOMS_API_KEY?.trim();
  if (!key || key === hosted.token || key === operatorToken) {
    throw new Error('Live pilot requires a separate AXIOMS_API_KEY');
  }
  const limit = wholeNumber(env, 'PILOT_REQUEST_LIMIT', 0);
  const feedbackLimit = wholeNumber(env, 'PILOT_FEEDBACK_LIMIT', 0, Math.min(5, limit));
  if (feedbackLimit > limit) throw new Error('PILOT_FEEDBACK_LIMIT must not exceed PILOT_REQUEST_LIMIT');
  const budget = new PilotBudget(limit, feedbackLimit);
  return {
    budget,
    pilot: { operatorToken, grantLimit, feedbackEnabled: feedbackLimit > 0, budgetSnapshot: () => budget.snapshot() },
  };
}

// Accept only a named database and explicit, verified TLS for non-loopback connections.
// Disallow URL overrides of host, trust roots, search path and other connection settings.
export function pluginDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const value = env.COMMERCE_DATABASE_URL;
  const url = value && URL.parse(value);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
      !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) || url.hash ||
      (url.search !== '?sslmode=verify-full' && (url.search || !['127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Invalid COMMERCE_DATABASE_URL');
  }
  return value;
}

// The guides mark values to fill in with angle brackets.
const identifier = z.string().min(1).max(256).regex(/^(?!<.*>$)[!-~]+$/);
const account = z.strictObject({ tenant: identifier, subject: identifier });
const registration = z.strictObject({
  clientId: identifier, host: z.enum(['claude', 'chatgpt', 'gemini', 'grok', 'rest']),
  scopes: z.array(z.enum(['commerce:preview', 'commerce:read', 'commerce:compare'])).min(1)
    .refine(scopes => new Set(scopes).size === scopes.length),
});
const quota = z.int().min(0).max(2_147_483_647);
const quotas = z.strictObject({ perplexity: quota, seller: quota, axioms: quota, simplycodes: quota, ecb: quota });
const oauthScope = z.string().regex(/^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/);
const secret = z.string().regex(/^[!-~]{24,8192}$/);
const https = z.string().refine(value => {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !/[?#\s\\]/.test(value);
});
const endpoint = https.refine(value => URL.parse(value)?.origin === value);

// Separate from the web pilot. Never infer a deployment, registration or provider
// entitlement from the local application's environment.
export function pluginSettings(env: NodeJS.ProcessEnv): ServiceConfig {
  function invalid(key: string): never { throw new Error('Invalid COMMERCE_' + key); }
  function read<T>(key: string, schema: z.ZodType<T>, raw: unknown = env['COMMERCE_' + key]): T {
    const result = schema.safeParse(raw);
    return result.success ? result.data : invalid(key);
  }
  function json<T>(key: string, schema: z.ZodType<T>): T {
    try { return read(key, schema, readUniqueJson(env['COMMERCE_' + key] ?? '')); }
    catch { invalid(key); }
  }
  function list<T extends string>(key: string, schema: z.ZodType<T>): T[] {
    const value = env['COMMERCE_' + key];
    if (value === undefined) return [];
    const values = read(key, z.array(schema), value.split(' '));
    return new Set(values).size === values.length ? values : invalid(key);
  }

  const profile = read('PROFILE', z.enum(['managed', 'self-hosted']));
  const origin = read('ORIGIN', endpoint.refine(s => outputSchemas.preview.shape.reviewUrl.safeParse(s).success));
  const issuer = read('ISSUER', https);
  const trustedProxy = read('TRUSTED_PROXY', z.string().refine(ip => !!isIP(ip) && !ip.includes('%') && !['0.0.0.0', '::'].includes(ip)));
  const members = json('MEMBERS', z.array(account).min(1));
  const clients = json('CLIENTS', z.array(registration).min(1));
  const clientId = read('CLIENT_ID', identifier);
  if (clients.some(c => c.clientId === clientId) || new Set(clients.map(c => c.clientId)).size !== clients.length) invalid('CLIENTS');
  if (new Set(members.map(m => JSON.stringify(m))).size !== members.length) invalid('MEMBERS');
  const protectionKey = read('GRANT_KEY', z.string().length(43).refine(value => {
    const bytes = Buffer.from(value, 'base64url');
    return bytes.length === 32 && bytes.toString('base64url') === value;
  }));
  const identity = {
    issuer, origin, clientId, clientSecret: read('CLIENT_SECRET', secret), redirectUri: origin + '/auth/callback',
    members, clients, protectionKey, revocationSecret: read('REVOCATION_SECRET', secret), maxTokenAgeSeconds: 600,
  };
  const vault = {
    origin: read('VAULT_ORIGIN', endpoint), mount: read('VAULT_MOUNT', z.string().regex(/^[a-zA-Z0-9_-]+$/)),
    token: read('VAULT_TOKEN', secret),
  };
  const daily = json('DAILY_LIMITS', quotas);
  const policy = {
    revision: read('POLICY_REVISION', identifier),
    promotions: list('PROMOTION_HOSTS', z.enum(['claude', 'chatgpt', 'grok', 'rest'])),
    merchants: list('MERCHANTS', identifier.refine(s => sellerHost(s) === s && sellerDomain(s) === s)),
  };
  const providers: ServiceConfig['providers'] = {
    perplexityAllowed: read('PERPLEXITY_ALLOWED', z.enum(['0', '1']), env.COMMERCE_PERPLEXITY_ALLOWED ?? '0') === '1',
  };
  if (Object.keys(env).some(key => key.startsWith('COMMERCE_AXIOMS_'))) {
    const scopes = list('AXIOMS_SCOPES', oauthScope);
    const merchantScopes = list('AXIOMS_MERCHANT_SCOPES', oauthScope);
    if (!scopes.some(scope => scope !== offlineAccess) || merchantScopes.some(scope => scopes.includes(scope))) invalid('AXIOMS_SCOPES');
    const method = read('AXIOMS_TOKEN_AUTH_METHOD', z.enum(['client_secret_basic', 'none']),
      env.COMMERCE_AXIOMS_TOKEN_AUTH_METHOD ?? 'client_secret_basic');
    if (method === 'none' && env.COMMERCE_AXIOMS_CLIENT_SECRET !== undefined) invalid('AXIOMS_CLIENT_SECRET');
    if (method !== 'none' && env.COMMERCE_AXIOMS_RESOURCE !== undefined) invalid('AXIOMS_RESOURCE');
    providers.axioms = {
      issuer: read('AXIOMS_ISSUER', https), clientId: read('AXIOMS_CLIENT_ID', identifier),
      ...(method === 'none' ? { tokenAuthMethod: method, resource: read('AXIOMS_RESOURCE', z.literal(axiomsResource)) }
        : { clientSecret: read('AXIOMS_CLIENT_SECRET', secret) }),
      redirectUri: origin + '/settings/providers/callback',
      scopes, merchantScopes,
    };
    if (providers.axioms.issuer === issuer) invalid('AXIOMS_ISSUER');
  }
  if (Object.keys(env).some(key => key.startsWith('COMMERCE_OPERATOR'))) {
    const owner = json('OPERATOR', account);
    const { COMMERCE_OPERATOR_PERPLEXITY: perplexity, COMMERCE_OPERATOR_AXIOMS: axioms } = env;
    if (profile !== 'self-hosted' || members.length !== 1 || owner.tenant !== members[0].tenant ||
        owner.subject !== members[0].subject || (!perplexity && !axioms)) invalid('OPERATOR');
    if (perplexity !== undefined && (!providers.perplexityAllowed || !/^pplx-[a-zA-Z0-9_-]{16,256}$/.test(perplexity))) {
      invalid('OPERATOR_PERPLEXITY');
    }
    if (axioms !== undefined && (providers.axioms || !/^[a-zA-Z0-9._~+/-]{24,8192}=*$/.test(axioms))) invalid('OPERATOR_AXIOMS');
    providers.operator = { ...owner, credentials: { perplexity, axioms } };
  }
  const promotions = !!policy.promotions.length;
  if (promotions !== !!policy.merchants.length || promotions !== !!providers.axioms?.merchantScopes.length ||
      policy.promotions.some(host => !clients.some(client => client.host === host))) invalid('PROMOTION_HOSTS');
  const secrets = [identity.clientSecret, identity.protectionKey, identity.revocationSecret, vault.token,
    providers.axioms?.clientSecret, ...Object.values(providers.operator?.credentials ?? {})].filter(Boolean);
  if (new Set(secrets).size !== secrets.length) invalid('CREDENTIALS');
  const setup = { initialize: 1, initialized: 1, stream: 1, cleanup: 1 } as const;
  return {
    profile, origin, databaseUrl: pluginDatabaseUrl(env), trustedProxy, identity, vault, providers, policy,
    limits: { daily, setup: [
      { provider: 'axioms', ...setup, discovery: 0 },
      { provider: 'simplycodes', ...setup, discovery: 10 },
    ] },
  };
}
