import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { escapeHtml as escape } from '../reader/client.js';
import { exhausted } from './allowance.ts';
import { errorStatus, PluginError, publicOperation, scopes, type ErrorCode } from './contract.ts';
import type { Clock, OperationSpec, Plan, Provider, ReviewActions, Sessions } from './ports.ts';
import { SavedRun } from './runs.ts';

// Keep the signed-in page self-contained. It needs no public asset routes or scripts.
const font = readFileSync(new URL('../reader/jakarta.woff2', import.meta.url), 'base64');
const css = readFileSync(new URL('review.css', import.meta.url), 'utf8').replace('JAKARTA_FONT', font);
const digest = createHash('sha256').update(css).digest('base64');
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; " +
    `style-src 'sha256-${digest}'; font-src data:`,
};

const providers = {
  perplexity: 'Perplexity', seller: 'Seller', axioms: 'Axioms', simplycodes: 'SimplyCodes', ecb: 'ECB',
};
const actions = {
  search: 'Search for listings', seller: 'Read a seller page', guidance: 'Category guidance',
  claim: 'Product claim', follow_up: 'Claim follow-up', merchant: 'Store offers',
  verification: 'Optional store verification', rates: 'Exchange rates',
};

const permissions: Record<string, string> = {
  'commerce:preview': 'Request checks', 'commerce:read': 'Read results', 'commerce:compare': 'Compare options',
};
const permission = (scope: string) => permissions[scope] ? `${permissions[scope]} (${scope})` : scope;

function operation(spec: OperationSpec, limits: Plan['limits'], spent: Provider[], expectedClaim?: string) {
  const op = publicOperation(spec);
  if (op.action === 'follow_up' && !expectedClaim) throw new PluginError('invalid_output');
  const fields = Object.entries(op.fields).map(([name, value]) =>
    `<dt>${escape(name)}</dt><dd>${escape(typeof value === 'string' ? value : JSON.stringify(value))}</dd>`).join('');
  return `<li>
    <h3>${providers[op.provider]} · ${actions[op.action]}</h3>
    ${op.available ? '' : '<strong class="notice">Unavailable</strong>'}
    ${op.available && spent.includes(op.provider) ? '<strong class="notice">Daily limit reached</strong>' : ''}
    ${op.reason ? `<p>${escape(op.reason)}</p>` : ''}
    ${op.url ? `<p class="destination">${op.method} ${escape(op.url)}</p>` : ''}
    ${fields ? `<dl>${fields}</dl>` : '<p>No product fields in the request body.</p>'}
    ${op.action === 'follow_up' ? `<p>Original claim</p><blockquote>${escape(expectedClaim!)}</blockquote>
      <p>Only the stored private check ID goes to Axioms for this follow-up.</p>` : ''}
    <p class="limits">Maximum ${op.cap} ${op.cap === 1 ? 'call' : 'calls'} · Daily limit ${limits.daily[op.provider]} ·
      ${op.remaining === null ? 'Remaining unknown' : `${op.remaining} remaining`}</p>
  </li>`;
}

function details({ item, actor, input, expiresAt, operations, limits, expectedClaim }: Plan, spent: Provider[]) {
  const merchant = input.sources.merchant;
  const offers = operations.some(op => op.action === 'merchant' && op.available);
  return `<section>
    <h2>${escape(item.name)}</h2>
    <p>${[item.condition, item.market, item.currency].map(escape).join(' · ')}</p>
    <dl>
      ${item.variant ? `<dt>Variant</dt><dd>${escape(item.variant)}</dd>` : ''}
      ${item.partNumber ? `<dt>Part number</dt><dd>${escape(item.partNumber)}</dd>` : ''}
      ${input.criteria ? `<dt>Priorities</dt><dd>${escape(input.criteria.join(', '))}</dd>` : ''}
      ${merchant ? `<dt>Merchant</dt><dd>${escape(merchant.domain)}</dd>` : ''}
      <dt>Client</dt><dd>${escape(actor.clientId)} (${escape(actor.host)})</dd>
      <dt>Permissions</dt><dd>${escape(actor.scopes.map(permission).join(', '))}</dd>
      <dt>Expires</dt><dd>${clock(expiresAt)}</dd>
    </dl>
  </section>
  <section>
    <h2>Checks and limits</h2>
    <p>Only available checks can run. Opening this page uses no research calls.</p>
    <ul>${operations.map(op => operation(op, limits, spent, expectedClaim)).join('')}</ul>
    ${offers ? '<p>SimplyCodes may earn a commission. Savings checks cover the store. Confirm whether this product qualifies at checkout.</p>' : ''}
  </section>
  <section>
    <h2>Additional requests</h2>
    ${limits.setup.length ? `<p>Setup, discovery and cleanup count toward the daily limit for each provider. These are the maximum extra requests.</p>
      ${limits.setup.map(s => `<p><strong>${providers[s.provider]}</strong><br>
        Initialize ${s.initialize} · Initialized ${s.initialized} · Stream ${s.stream} · Discovery ${s.discovery} · Cleanup ${s.cleanup}
      </p>`).join('')}` : '<p>No extra connection requests.</p>'}
  </section>`;
}

const clock = (at: number) => {
  const iso = new Date(at).toISOString();
  return `<time datetime="${iso}">${iso.slice(0, 10)} at ${iso.slice(11, 19)} UTC</time>`;
};

type Window = Awaited<ReturnType<ReviewActions['workspace']>>;
function closing(window: NonNullable<Window>, summary: string, status = 200) {
  return page('Workspace closing', `Too little time remains for more checks. No calls were made. Read your earlier results in chat before ${clock(window.expiresAt)}, then ask for a new preview.`, status, summary);
}

function controls(plan: Plan, csrf: string, window: Window, spent: Provider[]) {
  if (!csrf) throw new PluginError('forbidden');
  const blocked = exhausted(plan.operations, spent);
  return `
    ${window ? `<p>These checks join your current research. All results expire on ${clock(window.expiresAt)}.</p>` : ''}
    ${blocked
      ? '<p class="notice">Daily limit reached. None of these checks can run before midnight UTC. Ask for a new preview after that.</p>'
      : '<p>Approval is for one run. Changes, retries and follow-ups need a new preview.</p>'}
    <form method="post" action="/review/${escape(plan.previewId)}">
      <input type="hidden" name="csrf" value="${escape(csrf)}">
      <input type="hidden" name="version" value="${escape(plan.version)}">
      ${blocked ? '' : `<p>Checks can take up to three minutes. Keep this page open after you approve, until the next page appears.</p>
      <button type="submit" name="action" value="confirm">Approve these checks</button>`}
      <button type="submit" name="action" value="cancel">Cancel</button>
    </form>
    ${blocked ? '' : '<p>Return to chat after approval and ask for the results.</p>'}
    <p><a href="/settings/providers" rel="noreferrer">Provider settings</a> · Request a new preview after changing accounts.</p>`;
}

const history = '<p class="history">The research workspace lasts up to 30 minutes. Your assistant controls chat history separately.</p>';

function page(title: string, message: string, status = 200, summary = '', form = '', footer = history) {
  // Native POST with no-referrer sends Origin: null. Send only the origin on
  // this page's same-origin form. No preview paths or queries in referrers.
  const policy = form ? 'strict-origin' : 'no-referrer';
  return new Response(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · Product.ai</title><style>${css}</style></head>
    <body><header>Product.ai</header>
    <main><h1>${title}</h1><p>${message}</p>
      ${summary}
      ${footer}
      ${form}
    </main></body></html>`, { status, headers: { ...headers, 'Referrer-Policy': policy } });
}

// The store reports another person's preview and a removed one alike, and so does this wording.
const unavailable = 'This preview expired or belongs to another account. Return to chat and ask your assistant for a new one.';

// A page for the sign-in and settings routes. It has no preview to describe.
export const notice = (title: string, message: string, status = 200) => page(title, message, status, '', '', '');

// Continues to a provider from its own page. A redirect would answer the form that asked for
// it, and `form-action` would then block a provider that signs people in on another site.
export function leaving(name: string, url: URL) {
  const response = notice('Opening ' + name, `<a href="${escape(url.href)}" rel="noreferrer">Continue to ${name}</a>`);
  response.headers.set('Refresh', '0;url=' + url.href);
  return response;
}

const settings = '<a href="/settings/providers">Open provider settings</a>';

function settingsFailure(code: ErrorCode) {
  const show = (title: string, message: string) => notice(title, message, errorStatus[code]);
  switch (code) {
    case 'unauthorized':
      return show('Sign in first', 'Open a review link from your assistant, sign in, then choose Provider settings.');
    case 'invalid_input':
      return show('Entry not accepted', `Copy the whole value and try again. A Perplexity key starts with pplx-. ${settings}`);
    case 'forbidden': case 'not_found': case 'conflict':
      return show('Change not accepted', `The page may be out of date. ${settings} and try again.`);
    default:
      return show('Settings unavailable', `Your change may not have been saved. ${settings} to check.`);
  }
}

// Sign-in and settings open in a browser, so their errors are pages too.
export function browserFailure(path: string, code: ErrorCode) {
  if (path.startsWith('/settings/')) return settingsFailure(code);
  const show = (title: string, message: string) => notice(title, message, errorStatus[code]);
  switch (code) {
    case 'expired':
      return show('Preview expired', 'Your preview expired. Return to chat and ask your assistant for a new one.');
    case 'not_found':
      return show('Preview unavailable', unavailable);
    default:
      return show('Sign-in did not finish', 'Return to chat and open the review link from your assistant again.');
  }
}

function failure(error: unknown, summary = '') {
  const code = error instanceof PluginError ? error.code : 'unavailable';
  switch (code) {
    case 'expired':
      return page('Preview expired', 'Return to chat and ask for a new preview.', 410);
    case 'conflict':
      return page('Review closed', 'This preview changed or was already used. Return to chat to check its status.', 409, summary);
    case 'rate_limited':
      return page('Daily limit reached', 'No checks started. Ask for a new preview after midnight UTC.', 429, summary);
    case 'invalid_input':
      return page('Invalid review', 'Return to chat and open the original review link.', 400, summary);
    case 'not_found':
      return page('Preview unavailable', unavailable, 404);
    case 'unauthorized': case 'forbidden':
      return page('Access denied', 'Return to chat and open the link with the account that requested it.', 403);
    default:
      return page('Review unavailable', 'Return to chat to check the status before requesting another preview.', 503, summary);
  }
}

async function submission(request: Request, origin: string, sessions: Sessions) {
  if (request.headers.get('origin') !== origin ||
      !/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) {
    throw new PluginError('forbidden');
  }
  const body = await request.text();
  if (body.length > 4096) throw new PluginError('invalid_input');
  const fields = new URLSearchParams(body);
  const token = fields.get('csrf');
  if (!token) throw new PluginError('forbidden');
  await sessions.verifyCsrf(request, token);
  return fields;
}

export function createReview(sessions: Sessions, review: ReviewActions, now: Clock | (() => Promise<number>) = Date.now) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const previewId = /^\/review\/([a-zA-Z0-9_-]{16,128})$/.exec(url.pathname)?.[1];
    if (!previewId || url.search || url.hash) return failure(new PluginError('not_found'));
    const get = request.method === 'GET';
    if ((!get && request.method !== 'POST') || request.headers.has('authorization')) {
      return failure(new PluginError('forbidden'));
    }
    let summary = '';
    try {
      const fields = get ? null : await submission(request, url.origin, sessions);
      const actor = await sessions.reviewer(request, previewId);
      if (!actor.scopes.includes(scopes.preview)) throw new PluginError('forbidden');
      const plan = await review.inspect(actor, previewId);
      if (plan.previewId !== previewId || plan.reviewUrl !== request.url || !isDeepStrictEqual(actor, plan.actor)) {
        throw new PluginError('not_found');
      }
      if (await now() >= plan.expiresAt) throw new PluginError('expired');
      const spent = await review.spent?.(actor, plan) ?? [];
      summary = details(plan, spent);
      if (!fields) {
        const window = await review.workspace(actor);
        if (window && !window.open) return closing(window, summary);
        const form = controls(plan, await sessions.csrf(request), window, spent);
        if (await now() >= plan.expiresAt) throw new PluginError('expired');
        return page('Review your checks', 'Check the product and what each source will receive.', 200, summary, form);
      }
      const action = fields.get('action');
      if (fields.size !== 3 || !fields.has('version') || (action !== 'confirm' && action !== 'cancel')) {
        throw new PluginError('invalid_input');
      }
      if (fields.get('version') !== plan.version) throw new PluginError('conflict');
      if (action === 'cancel') {
        await review.cancel(actor, previewId);
        return page('Checks cancelled', 'No checks started. Return to chat to request a new preview.');
      }
      const window = await review.workspace(actor);
      if (window && !window.open) return closing(window, summary, 409);
      const result = await review.confirm(actor, previewId, plan.version);
      if (result.state === 'expired') throw new PluginError('expired');
      if (result.state === 'cancelled' || result.state === 'awaiting_approval') throw new PluginError('conflict');
      if (result.sources.some(source => source.status === 'pending')) {
        return page('Claim check pending', 'Return to chat for results and the wait time. A follow-up needs a new approval.');
      }
      if (result.state === 'unavailable') return page('Checks unavailable', 'Return to chat to see which checks failed.');
      return page('Checks started', 'Return to chat and ask for the results. Reading them will not repeat the checks.');
    } catch (error) {
      if (error instanceof SavedRun) {
        return page('Checks saved', 'Your sign-in lapsed while they ran. Return to chat and ask for the results. Reading them will not repeat the checks.');
      }
      if (get && error instanceof PluginError) {
        const login = '/auth/login?previewId=' + previewId;
        if (error.code === 'unauthorized') {
          return new Response(null, { status: 303, headers: { ...headers, Location: login } });
        }
        if (error.code === 'not_found') {
          // Signing in as another account ends on a page without this link, so it cannot loop.
          return page('Preview unavailable', `${unavailable} <a href="${login}">Sign in with another account</a>`, 404);
        }
      }
      return failure(error, summary);
    }
  };
}
