// Netlify Drop package. The milagros-admin site is NOT linked to this repository: a push publishes nothing
// (found 11 Dec 2026). The live site changes only when someone uploads a build on the site's Deploys page.
// This script makes that upload folder from an existing build: `npm run build`, then `npm run drop`.
// See docs/DEPLOY.md.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const BUILD = 'dist/milagros-admin-portal/browser';
const OUT = 'dist/netlify-drop';

/**
 * The netlify.toml a drop may carry: only its [[redirects]] and [[headers]] blocks (and the comments inside them).
 * A drop that still has [build] makes Netlify run `npm run build` on the uploaded files, which fails.
 */
export function dropToml(toml) {
  const out = [];
  let keep = false;
  for (const line of toml.split(/\r?\n/)) {
    if (/^\[\[(redirects|headers)\]\]/.test(line)) keep = true;
    else if (/^\[[^[]/.test(line) || /^\[\[(?!redirects|headers)/.test(line)) keep = false;
    if (keep) out.push(line);
  }
  return out.join('\n').trimEnd() + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dirty = execSync('git status --porcelain --untracked-files=no', { encoding: 'utf8' }).trim();
  if (dirty) {
    console.error('netlify-drop: commit or stash your changes first; a drop must match a commit.');
    process.exit(1);
  }
  if (!existsSync(join(BUILD, 'index.html'))) {
    console.error(`netlify-drop: no build in ${BUILD}. Run \`npm run build\` first.`);
    process.exit(1);
  }
  const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  rmSync(OUT, { recursive: true, force: true });
  cpSync(BUILD, OUT, { recursive: true });
  writeFileSync(join(OUT, 'netlify.toml'), dropToml(readFileSync('netlify.toml', 'utf8')));
  console.log(`netlify-drop: ${OUT} is ready for commit ${commit}.`);
  console.log('Upload that folder on app.netlify.com > milagros-admin > Deploys ("choose a folder" or drag and drop).');
  console.log('Make sure the build was made from this commit; then check the live site (docs/DEPLOY.md).');
}
