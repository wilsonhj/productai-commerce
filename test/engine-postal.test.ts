import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hasPostalCode } from '../src/engine/postal.ts';
import { renderCase, renderCaseIndex, renderCounter } from '../src/reader/case.ts';
import { connect, context, item, truthStub, withTruth } from './fixtures/case-server.ts';

const spellings = [
  // A saved destination can be encoded even when an item or link is plain.
  ['SW1A%252525201AA', 'SW1A 1AA'], ['92780%2525252D1234', '92780-1234'],
  ['SW1A%201AA', 'SW1A 1AA'], ['92780%2D1234', '92780-1234'], ['SW1A%25201AA', 'sw1a-1aa'],
  ['%D9%A9%D9%A2%D9%A7%D9%A8%D9%A0', '92780'], ['92%25780', '92%780'],
  ['٩٢٧٨٠', '٩٢٧٨٠'], ['۹۲۷۸۰', '۹۲۷۸۰'], ['٩٢٧٨٠', '92780'], ['92780', '۹۲۷۸۰'],
  ['92780', '92%25252525780'], ['92780', '92%25252520780'], ['92780', '92%780'], ['92780', '92%25780'], ['92780', '92%2525780'],
  ['92780', '9२7𝟠0'], ['92780', '⁹²⁷⁸⁰'], ['92780-1234', '92780%251234'],
  // An extra continuation byte must not hide a valid Unicode digit on either side.
  ['92780', '%EF%BC%99%802780'], ['92780', '%D9%A9%802780'],
  ['92780', '%80%D9%A92780'], ['92780', '%25D9%25A9%25802780'],
  ['%D9%A9%802780', '92780'],
  // A combining mark after an escape, and encodings nested past the decoding limit.
  ['92780', '%E0%A5%AF\u03072780'], ['92780', '92%' + '25'.repeat(12) + '780'],
];

test('a combining mark after a postal letter or an escape does not hide the code', () => {
  assert.ok(hasPostalCode('Collected at SW1A\u0301 1AA counter.', 'SW1A 1AA'));
  assert.ok(hasPostalCode('Deliver to %4B\u03071A 0B1', 'K1A 0B1'));
  assert.ok(hasPostalCode('https://shop.example/stores/SW1A%CC%81-1AA', 'SW1A 1AA'));
  assert.ok(!hasPostalCode('Café SW1 order', 'SW1A 1AA'));
});

test('text nested past three encoding layers counts as a match and is checked quickly', () => {
  const nested = 'https://shop.example/%' + '25'.repeat(888) + '41';
  const start = performance.now();
  assert.ok(hasPostalCode(nested, '92780'));
  assert.ok(hasPostalCode('Unrelated text', 'SW1A%252525201AA'), 'the destination itself exceeds the safe depth');
  assert.ok(!hasPostalCode('Unrelated text', 'SW1A%2525201AA'), 'a fully decoded destination still permits unrelated fields');
  assert.ok(!hasPostalCode('Deals at 50%25off and 100%25', '92780'));
  const c = JSON.parse(readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8'));
  c.paths.find((p: { id: string }) => p.id === 'bb-match').eligibility.evidence = 'e-notes';
  c.evidence['e-notes'].url = nested;
  for (const html of [renderCase('book', c), renderCounter('book', c, 'bb-match')!]) {
    assert.ok(!html.includes('href="https://shop.example/'));
  }
  assert.ok(performance.now() - start < 1000, 'rendering took too long');
});

test('all case pages withhold postal digits and source links at each encoding depth', () => {
  for (const [postalCode, shown] of spellings) {
    const c = JSON.parse(readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8'));
    c.context.destination = { country: 'US', postalCode };
    c.item.name = 'Laptop near ' + shown;
    const path = encodeURIComponent(shown);
    c.evidence['e-notes'].url = 'https://shop.example/' + path;
    for (const html of [renderCaseIndex([{ id: 'book', case: c }]), renderCase('book', c), renderCounter('book', c, 'bb-match')]) {
      assert.ok(html.includes('Withheld: this may contain your postal code'));
      assert.ok(!html.includes('Laptop near'));
      assert.ok(!html.includes(shown) && !html.includes(path) && !html.includes('href="https://shop.example/'));
    }
  }
});

test('case offer searches reject postal digits at every encoding depth before calling the source', async t => {
  let calls = 0;
  const { call, client } = await connect(undefined, undefined, undefined, { offers: { async find() { calls++; return []; } } });
  t.after(() => client.close());
  for (const [postalCode, shown] of spellings) {
    const { data } = await call('case_open', {
      item: { ...item, name: 'Laptop near ' + shown },
      context: { ...context, destination: { country: 'US', postalCode } },
    });
    assert.ok(data.caseId);
    const result = await call('case_find_offers', { caseId: data.caseId });
    assert.equal(calls, 0);
    assert.equal(result.data.error, 'invalid_input');
  }
});

test('a claim link cannot disclose a postal spelling consumed by a later decoding pass', async t => {
  const stub = truthStub();
  const { call, client, caseId } = await withTruth(stub, {
    context: { ...context, destination: { country: 'US', postalCode: '92780' } },
  });
  t.after(() => client.close());
  for (const path of ['92%25780', '92%780', '92%2525780']) {
    const claim = 'Laptop https://shop.example/product/' + path;
    const preview = await call('case_check_claim', { caseId, claim });
    const send = await call('case_check_claim', { caseId, claim, approved: claim });
    assert.deepEqual(stub.sent, []);
    assert.equal(preview.data.error, 'invalid_input');
    assert.equal(send.data.error, 'invalid_input');
  }
});

test('matching notes are withheld as a unit while unrelated evidence keeps its original spelling', () => {
  for (const [postalCode, text] of [
    ['92780', 'Paid $9.27, 80 items.'], ['92780–1234', 'Paid $927.80 (1,234 units).'],
    ['2026', 'Paid $20.26 today.'], ['2026', 'Date 2026-12-12 and Dec 20, 26'], ['2026', 'Note 12/20/26'],
    ['92780', 'Deliver to 92, 780'], ['92780', 'Model é92780 and Ω92780'],
  ]) {
    const c = JSON.parse(readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8'));
    c.context.destination.postalCode = postalCode;
    c.evidence['e-notes'].text = 'Private field ' + text;
    c.evidence['e-notes'].url = 'https://shop.example/%F0%9F%9B%92';
    const html = renderCase('book', c);
    assert.doesNotMatch(html, /Private field/);
    assert.ok(html.includes('Withheld: this may contain your postal code'));
    assert.ok(html.includes('href="https://shop.example/%F0%9F%9B%92"'));
    assert.equal(c.evidence['e-notes'].text, 'Private field ' + text);
  }
});
