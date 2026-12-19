import assert from 'node:assert/strict';
import test from 'node:test';

import { shortlistExamples } from '../src/shortlist/examples.js';
import { compareShortlist, removeCandidate } from '../src/shortlist/model.js';

test('camera examples compare the body and kit and expose an actual accessory hold', () => {
  const example = shortlistExamples.find(example => example.id === 'cameras')!;
  assert.equal(example.label, 'Example data');
  const catalog = example.create();
  assert.deepEqual(example.defaultCandidateIds, ['fx5-kit', 'fx5-body', 'nikon-zr']);
  const { candidates, rows } = compareShortlist(catalog, { candidateIds: example.defaultCandidateIds });
  const [kit, body, zr] = candidates;
  assert.notEqual(kit!.hardware.partNumber, body!.hardware.partNumber);
  assert.match(kit!.hardware.includedItems.join(' '), /XLR/);
  assert.doesNotMatch(body!.hardware.includedItems.join(' '), /XLR/);
  assert.match(body!.candidate.requiredAccessories.map(item => item.name).join(' '), /XLR-H2/);
  assert.equal(body!.fit, 'unmet');
  assert.equal(zr!.fit, 'unmet');
  const audio = rows.find(row => row.requirement.id === 'audio')!;
  assert.deepEqual(audio.cells.map(cell => cell.status), ['met', 'unmet', 'unverified']);
  assert.match(audio.cells[2]!.question!, /sync/i);
  assert.equal(catalog.candidates.length, 5);
});

test('laptop examples distinguish memory and two units at the same store and reopen independently', () => {
  const example = shortlistExamples.find(example => example.id === 'macbooks')!;
  assert.equal(example.label, 'Example data');
  const { candidates } = compareShortlist(example.create());
  assert.deepEqual(example.defaultCandidateIds, ['m5-24', 'm6-24', 'm5-48']);
  const new24 = candidates.find(({ candidate }) => candidate.id === 'm5-24')!;
  const new48 = candidates.find(({ candidate }) => candidate.id === 'm5-48')!;
  assert.notEqual(new24.hardware.id, new48.hardware.id);
  assert.notEqual(new24.hardware.name, new48.hardware.name);
  assert.match(new24.hardware.configuration, /24 GB/);
  assert.match(new48.hardware.configuration, /48 GB/);
  const openBox = candidates.filter(({ candidate }) => candidate.condition === 'open-box');
  assert.deepEqual(openBox.map(({ hardware, candidate }) => [
    hardware.id, candidate.seller?.storeId, candidate.seller?.unitId,
  ]), [
    [new24.hardware.id, 'notebook-outlet-tustin', 'A42'],
    [new24.hardware.id, 'notebook-outlet-tustin', 'B12'],
  ]);
  const shortened = removeCandidate(example.create(), new24.candidate.id);
  assert.equal(shortened.candidates.some(candidate => candidate.id === new24.candidate.id), false);
  assert.equal(example.create().baselineCandidateId, new24.candidate.id);
});

test('the AI development example asks about workloads without assuming benchmark results', () => {
  const catalog = shortlistExamples.find(example => example.id === 'macbooks')!.create();
  const { rows } = compareShortlist(catalog);
  for (const workload of [/inference/i, /parallel builds/i, /API agents/i, /battery/i]) {
    const row = rows.find(({ requirement }) => workload.test(requirement.label));
    assert.ok(row, String(workload));
    assert.equal(row.requirement.priority, 'optional');
    assert.equal(row.cells[0]!.status, 'unverified');
    assert.match(row.cells[0]!.question!, /\?$/);
  }
});
