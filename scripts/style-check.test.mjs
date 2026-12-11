// The portal uses one scale for spacing, type, controls and corners (src/styles.css, docs/STYLE.md).
// This fails when a raw px value appears where a token belongs.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const files = [...walk('src/app').filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')), 'src/styles.css'];
const tokens = readFileSync('src/styles.css', 'utf8');

const find = (re) =>
  files.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(re)]
      .filter((m) => !(f === 'src/styles.css' && /^\s*--/.test(m.input.slice(m.input.lastIndexOf('\n', m.index) + 1, m.index))))
      .map((m) => f + ': ' + m[0]),
  );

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
  for (const t of ['--s-0', '--s-8', '--fs-xs', '--fs-3xl', '--ctl-sm', '--ctl-xl', '--r-sm', '--r-lg'])
    assert.equal(tokens.split(t + ':').length - 1 >= 1, true, t);
});

// WCAG 2.2 AA (owner, 23 Nov 2026). The page CSS files count too (centre-configuration.css and the like).
const cssFiles = [...files, ...walk('src/app').filter((f) => f.endsWith('.css') || f.endsWith('.html'))];
/** Each `selector { body }` rule (innermost), with its file. */
const rules = () =>
  cssFiles.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      f,
      sel: m[1].trim().split('\n').pop().trim(),
      body: m[2],
    })),
  );
const control = /\b(input|select|textarea)\b|(^|[\s,>])\.(fp|srch|psel|finput|select|viewas|time)\b(?![-\w])/;

test('a form control is outlined in --muted or darker, never the pale lines (1.4.11, 3:1)', () => {
  const pale = /border(-color)?\s*:\s*(1px\s+solid\s+)?(#e2e8f0|var\(--line\)|var\(--brand-100\)|var\(--border)/;
  const bad = rules()
    .filter((r) => control.test(r.sel) && !/:disabled|::/.test(r.sel) && pale.test(r.body))
    .map((r) => r.f + ': ' + r.sel);
  assert.deepEqual(bad, []);
});

test('no focus rule takes the ring off a control (2.4.7), except where its wrapper draws the ring', () => {
  // These controls sit inside a pill whose :focus-within draws the 2px ring instead.
  const wrapped = /^\.(fp|datepill|psel|srch|vfield) (select|input)/;
  const bad = rules()
    .filter(
      (r) => /:focus/.test(r.sel) && /\b(input|select|textarea|button|a)\b|\.btn/.test(r.sel) && /outline\s*:\s*(none|0)\b/.test(r.body),
    )
    .filter((r) => !r.sel.split(',').every((s) => wrapped.test(s.trim())))
    .map((r) => r.f + ': ' + r.sel);
  assert.deepEqual(bad, []);
});

// Table columns (designer, 9 Dec 2026; docs/STYLE.md): every column and its header is left aligned, numbers included.
// Only a row's own buttons sit at the right end: `.go` and `.act` cells, and the two `.r` action columns below.
test('table columns are left aligned; only row actions sit at the right', () => {
  const right = /text-align\s*:\s*(right|end)\b/;
  const cell = /(^|[\s,>+~(])(td|th)\b|\.(num|r)(?![-\w])/;
  const actions = /\.(go|act)(?![-\w])/;
  const notCells = ['centre-profiles.ts: .plist .r', 'practice.css: .tbl .r', 'normal-arrival.css: .r', 'normal-checkout.css: .r'];
  const bad = rules()
    .map((r) => ({ ...r, sel: r.sel.replace(/\/\*[\s\S]*?\*\//g, '').trim() }))
    .filter((r) => !/[<@]/.test(r.sel) && !r.body.includes('<') && right.test(r.body) && cell.test(r.sel))
    .filter((r) => !r.sel.split(',').every((s) => actions.test(s)))
    .map((r) => r.f + ': ' + r.sel)
    .filter((x) => !notCells.some((n) => x.endsWith(n)));
  const inline = cssFiles.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/<t[dh]\b[^>]*style="[^"]*text-align\s*:\s*(?:right|end)[^"]*"[^>]*>([\s\S]*?)<\/t[dh]>/g)]
      .filter((m) => !/\bbtn\b|<button/.test(m[1]))
      .map((m) => f + ': ' + m[0].slice(0, 80)),
  );
  assert.deepEqual([...bad, ...inline], []);
});

// A table ignores a set height, so a table carrying .sr-only keeps its full height and can hang below the page as a grey
// strip (designer, 10 Dec 2026). A hidden table goes inside a div with .sr-only instead.
test('a hidden table sits inside an .sr-only box, never carries the class itself', () => {
  const bad = cssFiles.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/<table\b[^>]*(class="[^"]*\bsr-only\b|\[class\.sr-only\])[^>]*>/g)].map((m) => f + ': ' + m[0]),
  );
  assert.deepEqual(bad, []);
});
