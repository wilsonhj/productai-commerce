import assert from 'node:assert/strict';
import test from 'node:test';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';

test('market-scoped reads never send a request to other storefronts, even on failure', async () => {
  for (const countries of [['DE'], ['GB'], ['US'], ['GB', 'DE'], []]) {
    const calls: string[] = [];
    const rows = await retailerSnapshots('nord-electro-7-hp', async url => {
      calls.push(new URL(String(url)).hostname);
      return new Response(null, { status: 503 });
    }, undefined, { countries, includeExports: true });
    const hosts = [
      ['US', 'www.guitarcenter.com'], ['GB', 'www.andertons.co.uk'], ['DE', 'www.thomann.de'], ['US', 'www.thomannmusic.com'],
    ].filter(([country]) => countries.includes(country)).map(([, host]) => host);
    assert.deepEqual(calls.sort(), hosts.sort());
    assert.equal(rows.length, hosts.length);
    assert.ok(rows.every(row => row.reason === 'unavailable' && row.priceCents === null));
  }
});

test('domestic-only checks skip export storefronts before any reads', async () => {
  const calls: string[] = [];
  await retailerSnapshots('nord-electro-7-hp', async url => {
    calls.push(new URL(String(url)).hostname);
    return new Response(null, { status: 503 });
  }, undefined, { countries: ['US'], includeExports: false });
  assert.deepEqual(calls, ['www.guitarcenter.com']);
});
