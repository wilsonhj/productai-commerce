import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readme = readFileSync('README.md', 'utf8');

test('each walkthrough pairs its GitHub player with a different playable MP4', () => {
  const tours = readme.split('## Watch the app in action')[1].split('## Run it')[0];
  const player = /^https:\/\/github\.com\/user-attachments\/assets\/[a-f0-9-]{36}$/gm;
  const download = /\]\(https:\/\/raw\.githubusercontent\.com\/wilsonhj\/productai-commerce\/[0-9a-f]{40}\/(docs\/media\/[\w-]+\.mp4)\)/g;
  const files = [
    'Commerce-Shortlist', 'Commerce-Landed-cost', 'Commerce-Approval',
    'Commerce-Axioms-OAuth', 'commerce-preview',
  ];
  const players = [...tours.matchAll(player)];
  assert.equal(players.length, files.length);
  assert.equal(new Set(players.map(m => m[0])).size, files.length, 'duplicate player');
  const paths = players.map((match, i) => {
    const section = tours.slice(match.index, players[i + 1]?.index);
    const downloads = [...section.matchAll(download)];
    assert.equal(downloads.length, 1, 'one pinned download per player');
    return downloads[0][1];
  });
  assert.deepEqual(paths.sort(), files.map(name => 'docs/media/' + name + '.mp4').sort());
  for (const path of paths) {
    const movie = readFileSync(path);
    assert.equal(movie.toString('ascii', 4, 8), 'ftyp', path);
    assert.ok(movie.includes('avc1'), 'use H.264 for browser playback in ' + path);
    assert.ok(movie.indexOf('moov') > 0 && movie.indexOf('moov') < movie.indexOf('mdat'),
      'put playback metadata first in ' + path);
  }
});

test('the guides point to one demo section and the linked screenshots exist', () => {
  assert.match(readme, /^## Watch the app in action$/m);
  const pages = [readme];
  for (const guide of ['README', 'tour', 'shortlist', 'demo-runbook']) {
    const page = readFileSync('docs/' + guide + '.md', 'utf8');
    assert.ok(page.includes('](../README.md#watch-the-app-in-action)'), guide);
    pages.push(page);
  }
  for (const page of pages) {
    assert.doesNotMatch(page, /cdn\.jsdelivr\.net\/gh\/wilsonhj\/productai-commerce|(?:shortlist|commerce)-tour\.mp4/);
    for (const [, path] of page.matchAll(/\]\((?:docs\/)?(media\/[\w-]+\.png)\)/g)) {
      assert.equal(readFileSync('docs/' + path).toString('ascii', 1, 4), 'PNG', path);
    }
  }
  assert.ok([...readme.matchAll(/!\[[^\]]+\]\(docs\/media\/[\w-]+\.png\)/g)].length >= 2);
});
