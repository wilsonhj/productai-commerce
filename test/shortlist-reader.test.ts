import assert from 'node:assert/strict';
import test from 'node:test';
import { renderShortlist } from '../src/reader/shortlist.ts';

test('the shortlist introduces both local examples and labels them before JavaScript runs', () => {
  const page = renderShortlist();
  assert.match(page, /<span class="fixture-label">Example data<\/span>/);
  assert.match(page, /<h1[^>]*>Product shortlist<\/h1>/);
  assert.match(page, /<button[^>]*>Cinema camera rig<\/button>/);
  assert.match(page, /<button[^>]*>MacBook for AI<\/button>/);
  assert.match(page, /Changes stay in this tab\./);
  assert.match(page, /<noscript>.*Turn on JavaScript/s);
  assert.match(page, /<script type="module" src="\/reader\/shortlist\.js">/);
});

test('comparison columns identify each open-box unit distinctly and expose evidence by configuration', async () => {
  const { renderComparison } = await import('../src/reader/shortlist.js');
  const hardware = {
    name: 'Example laptop', partNumber: 'SAMPLE-48', configuration: '48 GB RAM · 1 TB SSD',
    includedItems: ['USB-C power adapter'],
  };
  const candidates = ['demo-01', 'demo-02'].map((unitId) => ({
    hardware,
    candidate: { id: unitId, condition: 'open-box', seller: { name: 'Example Shop', storeId: 'demo-store', unitId }, requiredAccessories: [] },
    fit: 'unverified',
  }));
  const memory = { id: 'memory', label: 'Local inference', priority: 'required' };
  const rows = [{
    requirement: memory,
    cells: [
      { candidateId: 'demo-01', status: 'unverified', value: '48 GB', reason: 'Benchmark pending' },
      { candidateId: 'demo-02', status: 'unmet', value: '48 GB', reason: 'Benchmark failed' },
    ],
  }];
  const result = { state: 'comparison', baselineCandidateId: 'demo-01', candidates, rows };
  const page = renderComparison(result);
  assert.match(page, /Baseline/);
  assert.match(page, /SAMPLE-48/);
  assert.match(page, /Open box · Unit demo-01/);
  assert.match(page, /Open box · Unit demo-02/);
  assert.match(page, /aria-label="Pin Example laptop \(Open box · Unit demo-02\) as baseline"/);
  assert.match(page, /aria-label="Local inference for Example laptop \(Open box · Unit demo-01\) — Unverified: 48 GB"/);
  assert.match(page, /Benchmark failed/);
});

test('evidence presents the source date and a concrete follow-up for an unresolved claim', async () => {
  const { renderEvidence } = await import('../src/reader/shortlist.js');
  const requirement = { label: 'Rig audio' };
  const cell = {
    status: 'unverified', value: 'Handle fit unknown', reason: 'The trial used another camera',
    evidence: { label: 'Example bench notes', observedAt: '2026-12-11T23:30:00-08:00', note: 'Different body tested' },
    question: 'Can this handle connect to the FX5 body?',
  };
  const page = renderEvidence({ requirement, cell, name: 'FX5 body' });
  assert.match(page, /Rig audio/);
  assert.match(page, /FX5 body/);
  assert.match(page, /Unverified/);
  assert.match(page, /The trial used another camera/);
  assert.match(page, /Example bench notes/);
  assert.match(page, /<time datetime="2026-12-11T23:30:00-08:00">Dec 12, 2026<\/time>/);
  assert.match(page, /Different body tested/);
  assert.match(page, /Can this handle connect to the FX5 body\?/);

  const missing = renderEvidence({ requirement, cell: { ...cell, evidence: null }, name: 'FX5 body' });
  assert.doesNotMatch(missing, /<time/);
  assert.match(missing, /No source on record/);
  assert.match(missing, /Can this handle connect to the FX5 body\?/);
});

test('evidence treats source text, questions and addresses as inert text', async () => {
  const { renderEvidence } = await import('../src/reader/shortlist.js');
  const label = '<b>Example & text</b>';
  const page = renderEvidence({
    requirement: { label }, name: label,
    cell: {
      status: 'unverified', value: label, reason: label, question: label,
      evidence: { label, note: label, observedAt: '2026-12-11T23:30:00Z', url: 'https://example.org/kit' },
    },
  });
  assert.doesNotMatch(page, /<b>|<a\b/);
  assert.match(page, /&lt;b&gt;Example &amp; text&lt;\/b&gt;/);
  assert.match(page, /https:\/\/example\.org\/kit/);
});
