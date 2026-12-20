import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inventorySettings, readInventory } from '../src/merchant-inventory.ts';

const item = {
  name: 'Example Coffee Mill', variant: 'Green', partNumber: 'CM-09', condition: 'new', market: 'US', currency: 'USD',
};
const offer = {
  ...item, sku: 'SKU-1', price: '124.50', stock: 'in_stock', url: 'https://example.com/item/coffee',
  observedAt: '2026-01-02T11:30:00Z', expiresAt: '2026-01-02T13:00:00Z',
};
const now = Date.parse('2026-01-02T12:00:00Z');

async function fixture(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'inventory-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'stock.json');
  const env = { MERCHANT_FEED_FILE: file, MERCHANT_FEED_HOST: 'example.com' };
  const config = inventorySettings(env, true)!;
  const put = (...offers: unknown[]) => writeFile(file, JSON.stringify({ version: 1, offers }));
  return { dir, file, config, env, put };
}

test('local inventory follows a refreshed feed and never presents a sellout as a price', async t => {
  const { put, config } = await fixture(t);
  await put(offer);
  const found = await readInventory(config, item, now);
  assert.deepEqual(found, { status: 'matched', rows: [{
    sku: 'SKU-1', merchant: 'example.com', url: offer.url, condition: 'new', priceCents: 12450,
    currency: 'USD', stock: 'in_stock', checkedAt: offer.observedAt, expiresAt: offer.expiresAt,
  }] });
  await put({ ...offer, stock: 'out_of_stock' });
  const sold = await readInventory(config, item, now);
  assert.equal(sold.rows[0].stock, 'out_of_stock');
  assert.equal(sold.rows[0].priceCents, null);
  await put({ ...offer, stock: 'in_stock', price: '341100', market: 'JP', currency: 'JPY' });
  assert.equal((await readInventory(config, { ...item, market: 'JP', currency: 'JPY' }, now)).rows[0].priceCents, 34110000);
});

test('file offers require the model, MPN, configuration, condition, currency and market together', async t => {
  const { put, config } = await fixture(t);
  await put(offer);
  for (const changes of [
    { name: 'Example Coffee' }, { partNumber: 'CM-09A' }, { partNumber: undefined }, { variant: undefined },
    { variant: 'Blue' }, { condition: 'open-box' }, { market: 'CA' }, { currency: 'CAD' },
  ]) assert.deepEqual((await readInventory(config, { ...item, ...changes }, now)).rows, []);
  await put({ ...offer, condition: 'open-box', unitId: 'UNIT-1' });
  assert.equal((await readInventory(config, { ...item, condition: 'open-box' }, now)).rows[0].unitId, 'UNIT-1');
  await put({ ...offer, condition: 'open-box' });
  assert.deepEqual((await readInventory(config, { ...item, condition: 'open-box' }, now)).rows, []);
});

test('ambiguous, expired, qualified or untrusted offers cannot set a price', async t => {
  const { put, config } = await fixture(t);
  for (const change of [
    { observedAt: '2026-01-02T12:01:00Z' }, { observedAt: '2026-01-01T12:00:00Z' },
    { expiresAt: '2026-01-02T12:00:00Z' }, { expiresAt: '2026-02-30T00:00:00Z' },
    { url: 'https://example.com@not.example/item' }, { url: 'https://example.com/item?token=private' },
    { url: 'https://example.com/item%3Fname' }, { url: 'https://example.com.evil.example/item' },
    { url: 'http://example.com/item' }, { price: '1e3' }, { price: '1,200' }, { price: '0.00' },
    { price: '1.999' }, { price: '10/mo' }, { stock: 'preorder' }, { memberOnly: true },
  ]) {
    await put({ ...offer, ...change });
    assert.deepEqual((await readInventory(config, item, now)).rows, [], JSON.stringify(change));
  }
  await put(offer, { ...offer, stock: 'out_of_stock' });
  assert.deepEqual((await readInventory(config, item, now)).rows, []);
  await put({ ...offer, market: 'JP', currency: 'JPY', price: '240.50' });
  assert.deepEqual((await readInventory(config, { ...item, market: 'JP', currency: 'JPY' }, now)).rows, []);
});

test('inventory configuration stays local and reading errors never disclose paths or contents', async t => {
  const { dir, file, env, config } = await fixture(t);
  assert.equal(inventorySettings(env, false), undefined);
  assert.equal(inventorySettings({}, true), undefined);
  assert.throws(() => inventorySettings({ MERCHANT_FEED_FILE: file }, true));
  for (const host of ['localhost', '127.0.0.1', 'https://example.com', 'example.com:8080', 'co.uk']) {
    assert.throws(() => inventorySettings({ ...env, MERCHANT_FEED_HOST: host }, true));
  }
  const check = async () => assert.deepEqual(await readInventory(config, item, now), { status: 'unavailable', rows: [] });
  await check();
  await writeFile(file, 'private invalid content');
  await check();
  await writeFile(file, ' '.repeat(2 * 1024 * 1024 + 1));
  await check();
  await rm(file);
  await symlink(join(dir, 'missing'), file);
  await check();
});

test('duplicate JSON keys cannot replace a sellout or hide a qualified price', async t => {
  const { file, config } = await fixture(t);
  const json = JSON.stringify({ version: 1, offers: [offer] });
  for (const fragment of ['"stock":"out_of_stock",', '"price":"10/mo",', '"pr\\u0069ce":"-10",']) {
    await writeFile(file, json.replace('"name":', fragment + '"name":'));
    assert.equal((await readInventory(config, item, now)).status, 'unavailable');
  }
});
