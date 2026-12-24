import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parseEnv } from 'node:util';
import { pluginSettings } from '../src/pilot.ts';
import { parseInput } from '../src/plugin/contract.ts';
import { routes } from '../src/plugin/rest.ts';

const root = new URL('../', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), 'utf8');
const guides = ['docs/plugin/README.md', 'docs/plugin/hosts.md', 'docs/plugin/validation.md'];
const entries = ['README.md', 'docs/README.md', 'docs/architecture.md', 'docs/provider-access.md'];
const names = ['Claude', 'ChatGPT', 'Gemini', 'Grok'];

test('every host has a connection and recovery path', () => {
  const connections = read(guides[1]);
  const sections = connections.split(/^## /m).slice(1).filter(section => !section.startsWith('Approved registrations'));
  const hosts = new Set(sections.map(section => section.split('\n')[0]));
  assert.equal(hosts.size, 4);
  assert.deepEqual([...hosts], names);
  for (const section of sections) {
    assert.match(section, /\*\*Connect\*\*/);
    assert.match(section, /\*\*Recovery\*\*/);
    assert.match(section, /\]\(https:\/\//);
    assert.match(section, /OAuth/);
  }
  const guide = read(guides[2]);
  const matrixRows = guide.split('\n').filter(line => /^\| \w+ \| (Managed|Self-hosted) \|/.test(line));
  assert.equal(matrixRows.length, 8);
  for (const host of hosts) {
    for (const profile of ['Managed', 'Self-hosted']) {
      assert.equal(matrixRows.filter(row => row.startsWith(`| ${host} | ${profile} |`)).length, 1);
    }
  }
  const unverifiedClaims = matrixRows.filter(row => !row.includes('| Not run |'));
  for (const file of guides) {
    if (/fully (supported|compatible)|8\/8 verified|all (four hosts|eight combinations) (pass|verified)/i.test(read(file))) {
      unverifiedClaims.push(file);
    }
  }
  assert.equal(unverifiedClaims.length, 0);
  assert.match(read(guides[0]), /0\/8/);
  assert.match(guide, /one live web chat per assistant and deployment/i);
  assert.match(guide, /same revision and image digest/i);
  assert.match(guide, /record Axioms coverage separately/i);
});

test('the developer entry points and local guide links resolve, including section anchors', () => {
  for (const file of entries) assert.match(read(file), /\]\((?:docs\/)?plugin\/README\.md\)/);
  const brokenLocalLinks: string[] = [];
  for (const file of guides) {
    for (const [, href] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      const url = new URL(href, new URL(file, root));
      if (url.protocol === 'https:') continue;
      if (!url.href.startsWith(root.href) || !existsSync(url)) {
        brokenLocalLinks.push(file + ' → ' + href);
      } else if (url.hash) {
        const anchors = Array.from(readFileSync(url, 'utf8').matchAll(/^#+ (.+)$/gm),
          m => '#' + m[1].toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-'));
        if (!anchors.includes(url.hash)) brokenLocalLinks.push(file + ' → ' + href);
      }
    }
  }
  assert.equal(brokenLocalLinks.length, 0, brokenLocalLinks.join('\n'));
});

test('the four tool names, paths, SDK methods and scopes agree with OpenAPI', () => {
  const guide = read(guides[0]);
  const api = JSON.parse(read('docs/plugin/openapi.json'));
  const rows = guide.split('\n').filter(row => row.startsWith('| `commerce_'));
  assert.equal(rows.length, 4);
  assert.equal(Object.keys(api.paths).length, 4);
  for (const [method, path] of Object.entries(routes)) {
    const { post } = api.paths[path];
    assert.equal(post.operationId, 'commerce_' + method);
    assert.equal(post['x-sdk-method'], method);
    const prefix = [post.operationId, path, method, post['x-required-scope']].map(value => '`' + value + '`').join(' | ');
    assert(rows.some(row => row.startsWith('| ' + prefix + ' |')), prefix);
  }
  const example = JSON.parse(guide.match(/```json\n([\s\S]*?)\n```/)![1]);
  assert.deepEqual(parseInput('preview', example), example);
});

test('the documented client registrations configure both profiles with provider spending disabled', () => {
  const guide = read(guides[0]);
  const clients = JSON.parse(read(guides[1]).match(/```json\n([\s\S]*?)\n```/)![1]);
  const settings = read('docs/configuration.md').split('## Private HTTPS Commerce plugin')[1];
  const example = JSON.parse(settings.match(/```json\n([\s\S]*?)\n```/)![1]);
  const provider = guide.match(/```dotenv\n([\s\S]*?)\n```/)![1];
  const secret = () => randomBytes(32).toString('base64url');
  for (const profile of ['managed', 'self-hosted']) {
    const origin = 'https://' + profile + '.example';
    const env = {
      COMMERCE_PROFILE: profile, COMMERCE_ORIGIN: origin, COMMERCE_TRUSTED_PROXY: '127.0.0.1',
      COMMERCE_ISSUER: 'https://issuer.example', COMMERCE_DATABASE_URL: 'postgresql://127.0.0.1/test',
      COMMERCE_CLIENT_ID: 'example-browser', COMMERCE_CLIENT_SECRET: secret(), COMMERCE_GRANT_KEY: secret(),
      COMMERCE_REVOCATION_SECRET: secret(), COMMERCE_CLIENTS: JSON.stringify(clients),
      COMMERCE_MEMBERS: JSON.stringify(example.COMMERCE_MEMBERS), COMMERCE_VAULT_ORIGIN: 'https://vault.example',
      COMMERCE_VAULT_MOUNT: 'example', COMMERCE_VAULT_TOKEN: secret(), COMMERCE_POLICY_REVISION: 'example',
      COMMERCE_DAILY_LIMITS: JSON.stringify(example.COMMERCE_DAILY_LIMITS),
    };
    const config = pluginSettings(env);
    assert.deepEqual(config.identity.clients.map(c => c.host), [...names.map(n => n.toLowerCase()), 'rest']);
    assert.equal(config.providers.axioms, undefined);
    assert(Object.values(config.limits.daily).every(n => n === 0));
    assert(guide.includes('COMMERCE_PROFILE=' + profile));

    const clientId = 'example-axioms-' + profile;
    const linked = pluginSettings({ ...env, ...parseEnv(provider.replace('<assigned-per-deployment>', clientId)) });
    assert.equal(linked.identity.redirectUri, origin + '/auth/callback');
    assert.deepEqual(linked.providers.axioms, {
      clientId, redirectUri: origin + '/settings/providers/callback', issuer: 'https://auth.axioms.ai/api/auth',
      tokenAuthMethod: 'none', resource: 'https://mcp.axioms.ai', scopes: ['fact_checking', 'offline_access'], merchantScopes: [],
    });
    assert(Object.values(linked.limits.daily).every(n => n === 0));
  }
  const docs = guide + read(guides[2]);
  for (const path of ['examples/plugin.ts', 'src/plugin/migrate.ts', 'src/plugin/start.ts',
    'scripts/validation/plugin-browser.mjs', 'test/plugin-parity.test.ts', 'test/plugin-decision.test.ts']) {
    assert(docs.includes(path) && existsSync(new URL(path, root)), path);
  }
});
