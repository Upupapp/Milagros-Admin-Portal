// The portal uses one scale for spacing, type, controls and corners (src/styles.css, docs/STYLE.md).
// This fails when a raw px value appears where a token belongs.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = [...walk('src/app').filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')), 'src/styles.css'];
const tokens = readFileSync('src/styles.css', 'utf8');

const find = (re) => files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(re)].filter((m) => !(f === 'src/styles.css' && /^\s*--/.test(m.input.slice(m.input.lastIndexOf('\n', m.index) + 1, m.index)))).map((m) => f + ': ' + m[0]));

test('font sizes come from the --fs scale', () => {
  assert.deepEqual(find(/font-size:\s*\d+(\.\d+)?px/g), []);
});

test('gaps, padding and margins come from the --s scale', () => {
  const bad = find(/(?:gap|padding|margin)(?:-[a-z]+)?\s*:\s*[^;"`{}]*?(?<![\w.-])(?:[2-9]|\d{2,})px/g);
  assert.deepEqual(bad, []);
});

test('control heights come from the --ctl scale', () => {
  assert.deepEqual(find(/min-height:\s*(?:3[0-9]|4[0-9]|5[0-9]|6[0-9])px/g), []);
});

test('corners come from the --r scale', () => {
  assert.deepEqual(find(/border-radius:\s*(?:[4-9]|[1-9]\d)px/g), []);
});

test('the scale itself is defined once', () => {
  for (const t of ['--s-0', '--s-8', '--fs-xs', '--fs-3xl', '--ctl-sm', '--ctl-xl', '--r-sm', '--r-lg']) assert.equal(tokens.split(t + ':').length - 1 >= 1, true, t);
});
