// The site's security headers (netlify.toml, owner 23 Nov 2026) and what keeps the built portal inside them: no inline
// script in index.html (critical-CSS inlining adds one, so it is off in every deployed configuration) and no font or
// style from another site (Inter is served from public/fonts/inter).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const toml = readFileSync('netlify.toml', 'utf8');
/** The header values of the `[[headers]]` block for `/*`. */
function siteHeaders() {
  const block = toml.split('[[headers]]').find((b) => /for\s*=\s*"\/\*"/.test(b));
  assert.ok(block, 'netlify.toml has a [[headers]] block for "/*"');
  return Object.fromEntries(
    [...block.matchAll(/^\s*([A-Za-z-]+)\s*=\s*"(.*)"\s*$/gm)].filter((m) => m[1] !== 'for').map((m) => [m[1], m[2]]),
  );
}
const directives = (csp) =>
  Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [k, ...v] = d.split(/\s+/);
        return [k, v];
      }),
  );

test('every page gets the CSP, HSTS, Permissions-Policy and the older headers', () => {
  const h = siteHeaders();
  assert.equal(h['Strict-Transport-Security'], 'max-age=31536000; includeSubDomains');
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(h['X-Frame-Options'], 'DENY');
  assert.match(h['Permissions-Policy'], /(^|, )camera=\(self\)/);
  assert.match(h['Permissions-Policy'], /(^|, )microphone=\(\)/);
  assert.match(h['Permissions-Policy'], /(^|, )geolocation=\(\)/);
});

test('the CSP allows script only from the site, and nothing to frame the portal', () => {
  const d = directives(siteHeaders()['Content-Security-Policy']);
  assert.deepEqual(d['default-src'], ["'self'"]);
  assert.deepEqual(d['script-src'], ["'self'"]);
  assert.deepEqual(d['connect-src'], ["'self'"]);
  assert.deepEqual(d['font-src'], ["'self'"]);
  assert.deepEqual(d['object-src'], ["'none'"]);
  assert.deepEqual(d['base-uri'], ["'self'"]);
  assert.deepEqual(d['frame-ancestors'], ["'none'"]);
  for (const [k, v] of Object.entries(d)) assert.ok(!v.includes("'unsafe-eval'") && !v.includes('*'), k + ' allows eval or any host');
});

test('the deployed builds inline no script, and the page loads no font or style from another site', () => {
  const configs = JSON.parse(readFileSync('angular.json', 'utf8')).projects['milagros-admin-portal'].architect.build.configurations;
  for (const name of ['production', 'consolidated', 'staging']) {
    const o = configs[name].optimization;
    assert.equal(o?.styles?.inlineCritical, false, name + ': critical-CSS inlining adds an inline script');
    assert.equal(o?.fonts, false, name + ': font inlining fetches Google Fonts');
  }
  const index = readFileSync('src/index.html', 'utf8');
  assert.doesNotMatch(index, /<script(?![^>]*\bsrc=)/, 'no inline script in index.html');
  assert.doesNotMatch(index, /https?:\/\//, 'index.html loads nothing from another site');
  const css = readFileSync('src/styles.css', 'utf8');
  for (const m of css.matchAll(/url\('([^']+)'\)/g)) {
    if (!m[1].startsWith('/fonts/')) continue;
    assert.ok(existsSync('public' + m[1]), m[1] + ' is in public/');
  }
  assert.ok(existsSync('public/fonts/inter/OFL.txt'), 'the font licence travels with the font');
});
