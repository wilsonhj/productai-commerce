import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

test('a pilot check announces waiting, locks during the retry delay and directs an expired guest to the passphrase', async t => {
  const attributes = new Map<string, string>();
  const button = Object.assign(new EventTarget(), {
    textContent: 'Check store savings', dataset: {}, disabled: true, replaceChildren() {},
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    hasAttribute: (name: string) => attributes.has(name),
  });
  const status = { textContent: '' };
  const doc = new EventTarget();
  const results = Object.assign(new EventTarget(), {
    ownerDocument: doc, innerHTML: '', setAttribute() {},
  });
  const elements = { '#check-offers': button, '#check-status': status, '#offer-results': results };
  const reader = Object.assign(new EventTarget(), {
    dataset: { mode: 'fixture', cardId: 'scarlett-2i2', pilot: 'true' },
    querySelector: (selector: keyof typeof elements) => elements[selector],
  });
  Object.assign(globalThis, { document: Object.assign(doc, {
    querySelector: (selector: string) => selector === '[data-reader]' ? reader : null,
    createElement: () => ({ append() {}, setAttribute() {} }),
  }) });
  t.after(() => { Reflect.deleteProperty(globalThis, 'document'); });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const responses = [
    Response.json({ mode: 'fixture', error: 'too_many_requests', retryAfterSeconds: 2 }, { status: 429 }),
    Response.json({ mode: 'fixture', error: 'access' }, { status: 401 }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await import('../src/reader/client.js');
  assert.equal(button.disabled, false);
  const click = () => button.dispatchEvent(new Event('click'));
  click();
  assert.equal(status.textContent, 'Checking store savings…');
  assert.match(results.innerHTML, /placeholder-list/);
  click();
  await setImmediate();
  assert.match(status.textContent, /Too many requests/);
  t.mock.timers.tick(1999);
  click();
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.match(status.textContent, /check store savings again/);
  click();
  await setImmediate();
  assert.match(status.textContent, /enter the passphrase again/);
  assert.equal(button.hasAttribute('aria-disabled'), false);
  assert.equal(fetch.mock.callCount(), 2);
  for (const { arguments: [url, init] } of fetch.mock.calls) {
    assert.equal(url, '/api/offers/check');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { cardId: 'scarlett-2i2' });
  }
});
