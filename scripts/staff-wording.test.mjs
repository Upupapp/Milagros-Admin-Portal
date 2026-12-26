// Staff read the live pages, so their visible text must not carry ticket codes or internal wording
// (owner, 19 Nov 2026: "remove developer notes and internal technical wording from user-facing interfaces").
// Checks the text between tags in src/app/pages/live/*.html; bindings, control flow and comments are skipped.
// The practice pages (synthetic-*) are test tools and are left out.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = 'src/app/pages/live';
const pages = readdirSync(dir).filter((f) => f.endsWith('.html') && !f.startsWith('synthetic-'));

/** Visible text of a template: no comments, tags, {{ bindings }} or @if/@for/@switch syntax. */
export const visibleText = (html) =>
  html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\{\{[\s\S]*?\}\}/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/@(?:if|else if|for|switch|case|default|empty|else)\b[^{]*\{/g, ' ')
    .replace(/[{}]/g, ' ');

const CODES = /\b(?:OE0\d|S0\d-[A-Z]+|(?:Q|BE|FE|MB|QA|INV)-\d+)\b/g;
// E2E 11 Dec 2026 ("a normal person wouldn't understand that"): no "retained input", "attestation", "unverified",
// "citizen-safe", "ledger" or typed "ISO with timezone" times; pages say "your changes are kept", "in-person check",
// "not checked yet", "the resident sees", "stock record" and use date-time pickers.
const WORDS =
  /\b(?:canonical|scoped|actor|allowlist|projection|denominator|noncommit|Test-stage|retained|attest(?:ed|ation|ing)?|unverified|citizen-safe|ledger|ISO with)\b/gi;

test('live pages show no ticket codes', () => {
  const found = pages.flatMap((f) => [...visibleText(readFileSync(join(dir, f), 'utf8')).matchAll(CODES)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(found, []);
});

test('live pages show no internal wording', () => {
  const found = pages.flatMap((f) => [...visibleText(readFileSync(join(dir, f), 'utf8')).matchAll(WORDS)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(found, []);
});

// 26 Dec 2026: the screens say "center" and the reasons after an error said "centre". The access keys keep their spelling.
test('one spelling: a reason or a live page never says "centre"', () => {
  const words = (text) => [...text.matchAll(/\b[Cc]entres?\b/g)].map((m) => m[0]);
  const copy = readFileSync('src/app/core/error-copy.ts', 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
  assert.deepEqual(words(copy), []);
  const found = pages.flatMap((f) => words(visibleText(readFileSync(join(dir, f), 'utf8'))).map((w) => `${f}: ${w}`));
  assert.deepEqual(found, []);
});

test('the sidebar names the practice tools plainly', () => {
  assert.doesNotMatch(readFileSync('src/app/layout/shell.ts', 'utf8'), /Test-stage/);
});
