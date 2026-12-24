import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const guide = readFileSync(new URL('../deploy/pilot/README.md', import.meta.url), 'utf8');

function section(title: string) {
  const match = guide.split(/^## /m).find(part => part.startsWith(title + '\n'));
  assert(match, 'Missing section ' + title);
  return match;
}

test('the offline pilot checklist runs database, browser and edge validation', () => {
  const offline = section('Verify the candidate offline');
  const commands = offline.split('```sh\n')[1].split('```')[0].split('\n');
  assert(commands.includes('node --test scripts/validation/plugin-postgres.mjs scripts/validation/plugin-browser.mjs'));
  assert(commands.includes('node --test scripts/validation/plugin-edge.mjs'));
  assert.match(offline, /\[[^\]]*browser[^\]]*\]\(\.\.\/\.\.\/docs\/plugin\/validation\.md#offline-verification\)/i);
  assert.match(offline, /zero failures and zero skips/i);
});

test('rollback protects daily allowances and requires new consent before reopening', () => {
  const rollback = section('Rollback').replace(/\s+/g, ' ');
  assert.match(rollback, /before reopening, reconcile revocations and allowance debits/i);
  assert.match(rollback, /unknown[^.]*zero[^.]*COMMERCE_DAILY_LIMITS/);
  assert.match(rollback, /discard old approvals/i);
  assert.match(rollback, /never replay interrupted requests/i);
  assert.match(rollback, /fresh consent/i);
});
