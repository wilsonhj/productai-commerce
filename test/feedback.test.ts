import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DealsError } from '../src/contract.ts';
import type { Deals, Outcome } from '../src/contract.ts';
import { Feedback } from '../src/feedback.ts';

const start = Date.parse('2026-12-02T18:00:00Z');

function reporting(onReport: Deals['report'] = async () => {}) {
  const writes: [string, string, Outcome][] = [];
  const deals: Deals = {
    async lookup() {
      throw new Error('feedback never looks up offers');
    },
    async report(merchant, codeRef, outcome) {
      writes.push([merchant, codeRef, outcome]);
      await onReport(merchant, codeRef, outcome);
    },
  };
  return { deals, writes };
}

function setup(onReport?: Deals['report']) {
  const clock = { time: start };
  const feedback = new Feedback(() => clock.time);
  const calls = reporting(onReport);
  const token = feedback.issue('reader', 'card-1', 'example.com', 'ref-1');
  return { clock, feedback, token, ...calls };
}

const unavailable = { status: 'unavailable', recordedFor: null };
const conflict = { status: 'conflict', recordedFor: null };

test('submit refuses an unissued token, another reader, no reader and an expired token without writing', async () => {
  const { clock, feedback, token, deals, writes } = setup();
  assert.deepEqual(await feedback.submit('reader', 'unissued', 'worked', deals), unavailable);
  assert.deepEqual(await feedback.submit('another-reader', token, 'worked', deals), unavailable);
  assert.deepEqual(await feedback.submit(undefined, token, 'worked', deals), unavailable);
  clock.time += 30 * 60_000;
  assert.deepEqual(await feedback.submit('reader', token, 'worked', deals), unavailable);
  assert.deepEqual(writes, []);
});

test('submit records once, names the card only on the call that recorded, and refuses a different replay', async () => {
  const started = Promise.withResolvers<void>();
  const acknowledge = Promise.withResolvers<void>();
  const { feedback, token, deals, writes } = setup(async () => {
    started.resolve();
    await acknowledge.promise;
  });

  const first = feedback.submit('reader', token, 'worked', deals);
  await started.promise;
  assert.deepEqual(await feedback.submit('reader', token, 'worked', deals), conflict);
  acknowledge.resolve();

  assert.deepEqual(await first, { status: 'recorded', recordedFor: 'card-1' });
  assert.deepEqual(await feedback.submit('reader', token, 'worked', deals), { status: 'recorded', recordedFor: null });
  assert.deepEqual(await feedback.submit('reader', token, 'failed', deals), conflict);
  assert.deepEqual(writes, [['example.com', 'ref-1', 'worked']]);
});

test('submit reports a definitive access refusal without naming a card', async () => {
  const { feedback, token, deals, writes } = setup(async () => { throw new DealsError(403, 'access'); });
  assert.deepEqual(await feedback.submit('reader', token, 'failed', deals), { status: 'access', recordedFor: null });
  assert.deepEqual(await feedback.submit('reader', token, 'failed', deals), { status: 'access', recordedFor: null });
  assert.deepEqual(writes, [['example.com', 'ref-1', 'failed']]);
});

test('submit treats an ambiguous acknowledgment as unknown and never writes again', async () => {
  for (const failure of [new DealsError(504, 'unavailable'), new Error('socket hang up')]) {
    const { feedback, token, deals, writes } = setup(async () => { throw failure; });
    assert.deepEqual(await feedback.submit('reader', token, 'not_applicable', deals), { status: 'unknown', recordedFor: null });
    assert.deepEqual(await feedback.submit('reader', token, 'not_applicable', deals), { status: 'unknown', recordedFor: null });
    assert.deepEqual(await feedback.submit('reader', token, 'worked', deals), conflict);
    assert.deepEqual(writes, [['example.com', 'ref-1', 'not_applicable']]);
  }
});
