import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readme = readFileSync('README.md', 'utf8');

test('the walkthrough has a GitHub player and a separate, self-contained MP4 download', () => {
  // GitHub embeds an attachment URL on its own line, outside the Markdown link syntax.
  assert.match(readme, /^https:\/\/github\.com\/user-attachments\/assets\/[a-f0-9-]{36}$/m);
  const download = readme.match(/\]\(https:\/\/raw\.githubusercontent\.com\/wilsonhj\/productai-commerce\/[0-9a-f]{40}\/(docs\/media\/[\w-]+\.mp4)\)/);
  assert.ok(download, 'provide a download from a stable revision of this repository');
  const movie = readFileSync(download[1]);
  assert.equal(movie.toString('ascii', 4, 8), 'ftyp');
  assert.ok(movie.includes('avc1'), 'use H.264 for browser playback');
  assert.ok(movie.indexOf('moov') > 0 && movie.indexOf('moov') < movie.indexOf('mdat'), 'put playback metadata first');
});

test('the guides point to a single demo and the linked screenshots exist', () => {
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
