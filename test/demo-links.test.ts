import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readme = readFileSync('README.md', 'utf8');

for (const [tour, guides] of [
  ['commerce', ['README', 'tour', 'demo-runbook']],
  ['shortlist', ['README', 'shortlist']],
] as const) {
  test(tour + ' poster and text open one MP4 stream with an independent download', () => {
    const path = 'docs/media/' + tour + '-tour';
    const player = [...readme.matchAll(/\]\((https:\/\/cdn\.jsdelivr\.net\/gh\/wilsonhj\/productai-commerce@([a-f0-9]{40})\/docs\/media\/[a-z-]+\.mp4)\)/g)]
      .find(match => match[1].endsWith('/' + path + '.mp4'));
    assert.ok(player, 'link to the MP4 stream instead of the repository file viewer');
    assert.ok(readme.includes('](' + path + '.png)](' + player[1] + ')'));
    assert.equal(readme.split('](' + player[1] + ')').length, 3);
    assert.ok(readme.includes('https://github.com/wilsonhj/productai-commerce/raw/' + player[2] + '/' + path + '.mp4'));
    assert.equal(readFileSync(path + '.mp4').toString('ascii', 4, 8), 'ftyp');
    assert.equal(readFileSync(path + '.png').toString('ascii', 1, 4), 'PNG');
    for (const guide of guides) {
      assert.ok(readFileSync('docs/' + guide + '.md', 'utf8').includes(player[1]), guide);
    }
  });
}
