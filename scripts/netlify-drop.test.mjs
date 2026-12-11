import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dropToml } from './netlify-drop.mjs';

test('a drop keeps every redirect and header rule, and no build settings', () => {
  const full = readFileSync('netlify.toml', 'utf8');
  const drop = dropToml(full);
  const count = (s, re) => (s.match(re) ?? []).length;
  assert.equal(count(drop, /^\[\[redirects\]\]/gm), count(full, /^\[\[redirects\]\]/gm));
  assert.equal(count(drop, /^\[\[headers\]\]/gm), count(full, /^\[\[headers\]\]/gm));
  assert.ok(count(full, /^\[\[redirects\]\]/gm) > 0);
  assert.doesNotMatch(drop, /^\[build/m);
  assert.doesNotMatch(drop, /^\[context/m);
  assert.doesNotMatch(drop, /^\s*command\s*=/m);
});

test('a [build] block after the rules is dropped too', () => {
  const toml = '[[redirects]]\n  from = "/a"\n  to = "/b"\n\n[build]\n  command = "npm run build"\n';
  assert.equal(dropToml(toml), '[[redirects]]\n  from = "/a"\n  to = "/b"\n');
});
