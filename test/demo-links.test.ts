import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readme = readFileSync('README.md', 'utf8');

test('the first screen of the README links demo screenshots to visible players', () => {
  const intro = readme.split(/^## /m)[1];
  assert.ok(intro.startsWith('Watch the app in action\n'));
  assert.doesNotMatch(intro, /<details\b/i);
  for (const [preview, title, file] of [
    ['shortlist', 'Compare MacBooks', 'Commerce-Shortlist'],
    ['landed-cost', 'Price a Sony import', 'Commerce-Landed-cost'],
    ['approval', 'Review seller checks', 'Commerce-Approval'],
    ['axioms-oauth', 'Connect Axioms', 'Commerce-Axioms-OAuth'],
  ]) {
    const anchor = '#' + title.toLowerCase().replaceAll(' ', '-');
    const path = 'docs/media/demo-' + preview + '.png';
    assert.ok(intro.includes('](' + path + ')](' + anchor + ')'), 'clickable preview for ' + file);
    assert.equal(intro.split('](' + anchor + ')').length - 1, 2, 'text and image links for ' + file);
    assert.equal(readFileSync(path).toString('ascii', 1, 4), 'PNG');
    const player = readme.split('### ' + title + '\n')[1]?.split('\n#')[0];
    assert.ok(player?.includes('/' + file + '.mp4)'), 'target for ' + anchor);
  }
  assert.ok(intro.includes('](#compare-nikon-quotes)'));
  assert.ok(readme.includes('### Compare Nikon quotes\n'));
});

test('each demo has its verified GitHub player, disclosure and matching download', () => {
  // Keep these offline checks tied to the player and file pairs verified in a signed-out browser.
  const revision = '444004a684b72f97946ecae19b4bce74d28f6545';
  const demos = [
    ['Commerce-Shortlist',
      'https://github.com/user-attachments/assets/7b8b6554-1f54-411a-90a4-20b7b2019615', 'Example configurations', revision],
    ['Commerce-Landed-cost',
      'https://github.com/user-attachments/assets/f877e1e0-8068-44f7-b210-18f899a924f7', 'Example charges', revision],
    ['Commerce-Approval',
      'https://github.com/user-attachments/assets/52977e13-21e2-4e59-8fb5-77a25f4f2b2f', 'Simulated assistant', revision],
    ['Commerce-Axioms-OAuth',
      'https://github.com/user-attachments/assets/d9bfbae7-9d77-400c-952a-4fadb1190c9c', 'Simulated OAuth', revision],
    ['commerce-preview',
      'https://github.com/user-attachments/assets/b756fef3-adc2-4688-9d88-5a80abf2f741', 'example prices and charges',
      '51f9803ae93354171e0b7b3945d48a56124f62da'],
  ];
  const videos = readme.split('## Demo videos\n')[1];
  assert.ok(videos, 'missing video section');
  const tours = videos.split(/^## /m)[0];
  assert.doesNotMatch(tours, /<details\b/i, 'keep every demo visible without expanding a section');
  const sections = tours.split(/^### /m).slice(1);
  assert.equal(sections.length, demos.length);
  for (const [file, player, label, commit] of demos) {
    const path = 'docs/media/' + file + '.mp4';
    const download = 'https://raw.githubusercontent.com/wilsonhj/productai-commerce/' + commit + '/' + path;
    const section = sections.find(block => block.includes('](' + download + ')'));
    assert.ok(section, 'missing verified download for ' + file);
    assert.deepEqual(section.match(/\]\([^)]*\.mp4\)/g), ['](' + download + ')'], 'unexpected download for ' + file);
    assert.ok(section.includes(label), 'missing disclosure for ' + file);
    assert.deepEqual(section.match(/^https:\/\/github\.com\/user-attachments\/assets\/\S+$/gm),
      [player], 'wrong player for ' + file);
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
