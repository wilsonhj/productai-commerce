import assert from 'node:assert/strict';
import test from 'node:test';
import { retailerSnapshots } from '../src/retailer-snapshots.ts';

test('market-scoped reads never send a request to other storefronts, even on failure', async () => {
  for (const currencies of [['EUR'], ['GBP'], ['USD'], ['GBP', 'EUR'], []]) {
    const calls: string[] = [];
    const rows = await retailerSnapshots('nord-electro-7-hp', async url => {
      calls.push(new URL(String(url)).hostname);
      return new Response(null, { status: 503 });
    }, undefined, currencies);
    const hosts = [
      ['USD', 'www.guitarcenter.com'], ['GBP', 'www.andertons.co.uk'], ['EUR', 'www.thomann.de'], ['USD', 'www.thomannmusic.com'],
    ].filter(([currency]) => currencies.includes(currency)).map(([, host]) => host);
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
  }, undefined, ['USD'], true);
  assert.deepEqual(calls, ['www.guitarcenter.com']);
});
