import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderCase, renderCaseIndex, renderCounter } from '../src/reader/case.ts';
import { redactPostal } from '../src/engine/postal.ts';
import { connect, context, item, truthStub, withTruth } from './fixtures/case-server.ts';

const spellings = [
  ['٩٢٧٨٠', '٩٢٧٨٠'], ['۹۲۷۸۰', '۹۲۷۸۰'], ['٩٢٧٨٠', '92780'], ['92780', '۹۲۷۸۰'],
  ['92780', '92%780'], ['92780', '92%25780'], ['92780', '92%2525780'],
  ['92780', '9२7𝟠0'], ['92780', '⁹²⁷⁸⁰'], ['92780-1234', '92780%251234'],
];

test('all case pages withhold postal digits and source links at each encoding depth', () => {
  for (const [postalCode, shown] of spellings) {
    const c = JSON.parse(readFileSync(new URL('./fixtures/cases/macbook-2026-12-12.json', import.meta.url), 'utf8'));
    c.context.destination = { country: 'US', postalCode };
    c.item.name = 'Laptop near ' + shown;
    const path = encodeURIComponent(shown);
    c.evidence['e-notes'].url = 'https://shop.example/' + path;
    for (const html of [renderCaseIndex([{ id: 'book', case: c }]), renderCase('book', c), renderCounter('book', c, 'bb-match')]) {
      assert.ok(html.includes('Laptop near [postal code]'));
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

test('redaction preserves unrelated dates, amounts, model names and encoded characters', () => {
  for (const [postalCode, text] of [
    ['92780', 'Paid $9.27, 80 items. Model é92780 and Ω92780.'],
    ['92780–1234', 'Paid $927.80 (1,234 units).'],
    ['2026', 'Paid $20.26 on 2026-12-12 and Dec 20, 26.'],
    ['92780', '%F0%9F%9B%92'],
  ]) assert.equal(redactPostal(text + ' near ' + postalCode, postalCode), text + ' near [postal code]');
});
