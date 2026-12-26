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

// C10 (25 Dec 2026): the way back and other text links were 17 to 20 px high on a phone.
test('the way back and stand-alone text links reach the touch size under a finger', () => {
  const touch = [...tokens.matchAll(/@media \(pointer: coarse\) \{\n([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  const reached = [...touch.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /min-height:\s*var\(--ctl-sm\)/.test(m[2])).map((m) => m[1]);
  for (const link of ['a.back', '.backall', '.rlink', '.linkbtn', '.textlink', '.timeline a'])
    assert.ok(
      reached.some((sel) => sel.includes(link)),
      link,
    );
});

test('corners come from the --r scale', () => {
  assert.deepEqual(find(/border-radius:\s*(?:[4-9]|[1-9]\d)px/g), []);
});

test('the scale itself is defined once', () => {
  for (const t of ['--s-0', '--s-8', '--fs-xs', '--fs-3xl', '--ctl-sm', '--ctl-xl', '--r-sm', '--r-lg'])
    assert.equal(tokens.split(t + ':').length - 1 >= 1, true, t);
});

// B1 (26 Dec 2026): System settings › Branding says which colors the app and the portal have, so they must be the real ones.
test('the brand sheet shows the colors the portal has', () => {
  const sheet = [...readFileSync('src/app/pages/live/settings-live.ts', 'utf8').matchAll(/code: '(#[0-9A-F]{6})', token: '(--[\w-]+)'/g)];
  assert.equal(sheet.length, 4);
  for (const [, code, token] of sheet)
    assert.equal(tokens.match(new RegExp(`^\\s*${token}: (#[0-9a-f]{6});`, 'm'))?.[1].toUpperCase(), code, token);
});

// W70 (26 Dec 2026): "Live data" and the counts in the green top were white on a pale ground, 4.1 at the light end of the green.
test('the small white words in the green top can be read (1.4.3, 4.5:1)', () => {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ground = tokens.match(/\.banner \.pill\.on-brand \{\s*background: var\((--[\w-]+)\);/)?.[1];
  // A solid color, so what lies under it doesn't count.
  const hex = tokens.match(new RegExp(`^\\s*${ground}: (#[0-9a-f]{6});`, 'm'))?.[1];
  assert.ok(hex, 'no solid ground: ' + ground);
  assert.ok(1.05 / (light(hex) + 0.05) >= 4.5, ground);
});

// W3 (26 Dec 2026): Admin users, Roles and the like had an empty row between the green top and the page.
test('an Access control page without tabs has no empty row under its green top', () => {
  assert.match(tokens, /\.viewrow:has\(> app-access-tabs:only-child:empty\) \{\s*display: none;/);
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

// Live test X1 and X2 (25 Dec 2026): a table that turns into cards kept its columns' own widths (`max-width: 0`,
// `width: 1%`), so its words and numbers were squeezed until they could not be read.
test('a table row that became a card gives its cells the card’s width', () => {
  const blocks = [...readFileSync('src/styles.css', 'utf8').matchAll(/table\.as-cards(?:\.wide)? td \{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(blocks.length, 4);
  for (const b of blocks) {
    assert.match(b, /width: auto !important/);
    assert.match(b, /max-width: none !important/);
  }
});

// Live test L1.5 (25 Dec 2026): a box with only an aspect ratio grows with its words; a 4,000-letter message made the phone
// preview 3,987 px tall. Every phone frame keeps its one size, and its screen scrolls inside.
test('a phone preview keeps its size however long its words are', () => {
  const phones = rules().filter((r) => /aspect-ratio\s*:\s*var\(--phone-ratio\)/.test(r.body));
  assert.ok(phones.length >= 4);
  assert.deepEqual(
    phones.filter((r) => !/min-height\s*:\s*0|overflow\s*:\s*hidden/.test(r.body)).map((r) => r.f + ': ' + r.sel),
    [],
  );
});

// Owner (25 Dec 2026): no blank space under a short page. The menu was part of the page and 1,258 px tall, so every page was
// at least that long. It stays in place as tall as the window, and its list scrolls inside it.
test('the side menu never makes a page longer, and is not printed', () => {
  const shell = readFileSync('src/app/layout/shell.ts', 'utf8');
  const side = shell.match(/^ {4}\.side \{([^}]*)\}/m)[1];
  assert.match(side, /position: sticky; top: 0; align-self: flex-start;/);
  assert.match(side, /height: 100dvh/);
  // Folded, it opens over the page and keeps that height: with a height of its own it was as tall as all its links, nothing
  // scrolled, and the last 9 to 12 could not be reached.
  const folded = shell.match(/@media \(max-width: 1000px\) \{\s*\.side \{([^}]*)\}/)[1];
  assert.match(folded, /position: fixed; inset: 0 auto 0 0;/);
  assert.doesNotMatch(folded, /height/);
  const list = shell.match(/^ {4}\.sidelist \{([^}]*)\}/m)[1];
  // Positioned, or the hidden words for screen readers hang below the menu and lengthen the page all the same.
  assert.match(list, /position: relative/);
  assert.match(list, /min-height: 0; overflow: hidden auto/);
  // A link reached by Tab stops short of the list's edge.
  assert.match(list, /scroll-padding-block/);
  assert.match(shell, /@media print \{ \.side, \.side\.open, [^}]*display: none/);
  // Without its scrollbar a short page would be wider, and everything would move when its list arrives.
  assert.match(tokens, /html:has\(app-shell\) \{\s*scrollbar-gutter: stable;/);
});
