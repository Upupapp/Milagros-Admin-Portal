// One command to put `main` live: the portal on Netlify first, then the backend on staging.
//   npm run release              both
//   npm run release -- --check   only say what would change
// The order matters: a new server may answer in a way only the new portal understands, so staging is never updated
// when the portal step failed. See docs/DEPLOY.md.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE_ID = 'c2f2086b-fa06-4c62-9626-c7027b1aceac';
const SITE = 'https://milagros-admin.netlify.app';
const API = 'https://milagros-api.staging.lguids.com.ph';
const BUILD = 'dist/milagros-admin-portal/browser';
const BACKEND = 'https://github.com/Upupapp/Milagros-Backend.git';

/** The main script a page loads. Its name changes whenever the portal changes, so it tells one build from another. */
export const mainFile = (html) => /main-[A-Za-z0-9_-]+\.js/.exec(html)?.[0] ?? null;

/** Whether a build commit reported by the server (short or full) is this commit. */
export const sameCommit = (reported, full) => /^[0-9a-f]{7,40}$/.test(reported ?? '') && full.startsWith(reported);

/** Why this folder may not be released, or null. */
export function refusal({ dirty, head, main }) {
  if (dirty) return 'There are changes here that are not committed. Release from a clean copy of main.';
  if (head !== main) return 'This folder is not at the latest main. Run: git checkout main && git pull && npm ci';
  return null;
}

/**
 * The release itself, with every outside action passed in so the test can run it without a network.
 * Portal first; staging only when the live portal is the one just built.
 */
export async function release(io, { check = false } = {}) {
  const why = refusal(await io.repo());
  if (why) throw new Error(why);

  io.log('Building the portal...');
  await io.build();
  const built = io.builtMain();
  if (!built) throw new Error('The build has no main file. Nothing was changed.');
  const portalIsNew = (await io.liveMain()) !== built;
  const backend = await io.backendMain();
  const serverIsNew = !sameCommit(await io.liveCommit(), backend);
  io.log(`Portal: ${portalIsNew ? 'will be updated' : 'already up to date'}.`);
  io.log(`Staging: ${serverIsNew ? `will be updated to ${backend.slice(0, 7)}` : 'already up to date'}.`);
  if (check) return;

  // Ask before anything changes, so a missing token never leaves the work half done.
  const token = serverIsNew ? await io.token() : null;
  if (serverIsNew && !token) throw new Error('No token was given. Nothing was changed.');

  // One Netlify deploy costs credits, so an unchanged portal is not uploaded again.
  if (portalIsNew) {
    await io.deployPortal();
    if ((await io.liveMain()) !== built)
      throw new Error('The live portal is not the new one yet. Staging was NOT updated. Check Netlify, then run this again.');
    io.log('Portal: live.');
  }
  if (serverIsNew) {
    io.log('Updating staging. This takes a few minutes...');
    const answer = await io.deployStaging(backend, token);
    if (!sameCommit(await io.liveCommit(), backend)) throw new Error(`Staging was not updated. The server answered:\n${answer}`);
    io.log('Staging: live.');
  }
  io.log('Done.');
}

function askHidden(question) {
  const input = process.stdin;
  if (!input.isTTY) throw new Error('Set MILAGROS_DEPLOY_TOKEN first (docs/DEPLOY.md), then run this again. Nothing was changed.');
  return new Promise((resolve, reject) => {
    let value = '';
    process.stdout.write(question);
    input.setRawMode(true);
    input.setEncoding('utf8');
    const finish = (then) => {
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      process.stdout.write('\n');
      then();
    };
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\u0003') return finish(() => reject(new Error('Stopped. Nothing was changed.')));
        if (c === '\r' || c === '\n') return finish(() => resolve(value.trim()));
        value = c === '\u007f' || c === '\b' ? value.slice(0, -1) : value + c;
      }
    };
    input.on('data', onData);
    input.resume();
  });
}

const read = (command) => execSync(command, { encoding: 'utf8' }).trim();
const run = (command) => execSync(command, { stdio: 'inherit' });

export const live = {
  log: (line) => console.log(`release: ${line}`),
  repo: () => {
    run('git fetch --quiet origin main');
    return {
      dirty: read('git status --porcelain --untracked-files=no') !== '',
      head: read('git rev-parse HEAD'),
      main: read('git rev-parse origin/main'),
    };
  },
  build: () => run('npm run build'),
  builtMain: () => mainFile(readFileSync(`${BUILD}/index.html`, 'utf8')),
  liveMain: async () => mainFile(await (await fetch(`${SITE}/`, { cache: 'no-store' })).text()),
  liveCommit: async () => (await (await fetch(`${API}/api/v1/health/live`)).json()).build?.commit ?? null,
  backendMain: () => {
    const sha = read(`git ls-remote ${BACKEND} refs/heads/main`).split(/\s/)[0];
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Could not read the backend main from GitHub. Nothing was changed.');
    return sha;
  },
  token: async () => process.env.MILAGROS_DEPLOY_TOKEN?.trim() || askHidden('Paste the staging deploy token (it is not shown): '),
  deployPortal: () =>
    run(
      `npx netlify-cli deploy --prod --no-build --dir ${BUILD} --site ${SITE_ID} --message "Portal ${read('git rev-parse --short HEAD')}"`,
    ),
  deployStaging: async (commit, token) => {
    const r = await fetch(`${API}/hooks/deploy-staging`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ commit }),
    });
    return `${r.status} ${(await r.text()).trim()}`;
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await release(live, { check: process.argv.includes('--check') });
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exit(1);
  }
}
