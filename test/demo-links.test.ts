import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the README poster and text open the same playable demo with a separate download', () => {
  const readme = readFileSync('README.md', 'utf8');
  const player = readme.match(/\]\((https:\/\/cdn\.jsdelivr\.net\/gh\/wilsonhj\/productai-commerce@([a-f0-9]{40})\/docs\/media\/commerce-tour\.mp4)\)/);
  assert.ok(player, 'link to the MP4 stream instead of the repository file viewer');
  assert.ok(readme.includes('](docs/media/commerce-tour.png)](' + player[1] + ')'));
  assert.equal(readme.split('](' + player[1] + ')').length, 3);
  assert.ok(readme.includes('https://github.com/wilsonhj/productai-commerce/raw/' + player[2] + '/docs/media/commerce-tour.mp4'));
  for (const guide of ['README', 'tour', 'demo-runbook']) {
    assert.ok(readFileSync('docs/' + guide + '.md', 'utf8').includes(player[1]), guide);
  }
});
