import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { test } from 'node:test';
import { SKIPPABLE, canSkip } from './netlify-ignore.mjs';

test('builds by default', () => {
  assert.equal(canSkip([]), false);
  assert.equal(canSkip(undefined), false);
  assert.equal(canSkip(['src/app/app.ts']), false);
  assert.equal(canSkip(['README.md', 'src/styles.css']), false);
  assert.equal(canSkip(['netlify.toml']), false);
  assert.equal(canSkip(['package.json']), false);
  assert.equal(canSkip(['public/img/hero.jpg']), false);
});

test('skips only when every path is documentation', () => {
  assert.equal(canSkip(['README.md']), true);
  assert.equal(canSkip(['docs/notes.md', 'PENDING.md']), true);
});

test('every skippable pattern matches a committed file, so none is misspelt', () => {
  const files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const re of SKIPPABLE)
    assert.ok(
      files.some((f) => re.test(f)),
      'no committed file matches ' + re,
    );
});
