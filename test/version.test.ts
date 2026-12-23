import assert from 'node:assert/strict';
import test from 'node:test';
import semver from 'semver';
import manifest from '../package.json' with { type: 'json' };
import lock from '../package-lock.json' with { type: 'json' };

test('Commerce has one canonical SemVer across the manifest and lockfile', () => {
  const { version } = manifest;
  const parsed = new semver.SemVer(version);
  // npm accepts a leading v and whitespace. Only the Git tag gets a prefix.
  const build = parsed.build.length ? '+' + parsed.build.join('.') : '';
  assert.equal(version, parsed.version + build);
  assert.equal(lock.version, version, 'package-lock.json version');
  assert.equal(lock.packages[''].version, version, 'package-lock.json root package version');
});

if (process.env.GITHUB_REF?.startsWith('refs/tags/v')) {
  test('the release tag matches the package version', () => {
    assert.equal(process.env.GITHUB_REF, 'refs/tags/v' + manifest.version);
  });
}
