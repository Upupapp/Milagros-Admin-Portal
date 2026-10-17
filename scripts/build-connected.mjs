// Explicit local artifact preparation only. Never provisions, uploads or deploys.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, lstatSync, copyFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { validatePortalConfig } from '../src/app/core/portal-config.ts';

function buildConnected() {
assert(Number(process.versions.node.split('.')[0]) >= 24, 'Node.js 24 or newer is required');
const setting = process.env.MILAGROS_API_BASE_URL;
assert(typeof setting === 'string' && setting, 'Set the public MILAGROS_API_BASE_URL explicitly, for example /api/v1');
const config = validatePortalConfig({ schemaVersion: 1, apiBaseUrl: setting });
const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
assert.equal(git('status', '--porcelain'), '', 'Build from a clean committed worktree for traceable artifacts');
const revision = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
execFileSync(process.execPath, [join(root, 'node_modules/@angular/cli/bin/ng.js'), 'build', '--configuration', 'production-connected', '--output-path', 'dist/production-connected'], { cwd: root, stdio: 'inherit', windowsHide: true });
assert.equal(git('rev-parse', 'HEAD'), revision, 'Source revision changed during build');
assert.equal(git('status', '--porcelain'), '', 'Source changed during build');
const output = resolve(root, 'dist/production-connected/browser');
// Angular emits extracted notices beside browser/. Include them in the distributable itself.
const licenses = resolve(root, 'dist/production-connected/3rdpartylicenses.txt');
assert(lstatSync(licenses).isFile(), 'Extracted dependency license notice is required');
copyFileSync(licenses, join(output, '3rdpartylicenses.txt'));
writeFileSync(join(output, 'portal-config.json'), JSON.stringify(config, null, 2) + '\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const files = {};
function walk(directory, prefix = '') {
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name), relative = prefix + name, stat = lstatSync(path);
    assert(!stat.isSymbolicLink(), 'Unexpected artifact link');
    if (stat.isDirectory()) walk(path, relative + '/');
    else { assert(stat.isFile()); assert(!relative.endsWith('.map'), 'Connected artifacts must not contain source maps'); files[relative] = sha(readFileSync(path)); }
  }
}
walk(output);
assert(files['index.html'] && files['portal-config.json'] && files['3rdpartylicenses.txt']);
assert(Object.keys(files).some(name => /^main-[A-Za-z0-9]+\.js$/.test(name)), 'Hashed entry artifact required');
const manifest = { schemaVersion: 1, buildTarget: 'production-connected', sourceRevision: revision, sourceTree: tree, nodeVersion: process.versions.node, lockfileSha256: sha(readFileSync(join(root, 'package-lock.json'))), configSha256: files['portal-config.json'], files, deploymentPerformed: false };
writeFileSync(join(output, 'portal-build.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Connected artifact prepared at ${output}; revision ${revision}; ${Object.keys(files).length} files. No deployment performed.`);
}

try { buildConnected(); }
catch (error) { console.error(error instanceof Error ? error.message : 'Connected artifact preparation failed'); process.exitCode = 1; }
