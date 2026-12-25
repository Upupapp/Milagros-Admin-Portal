import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mainFile, release, sameCommit } from './release.mjs';

const NEW = 'b'.repeat(40);
/** A pretend Netlify, GitHub and staging. `steps` records what was changed, in order. */
function world(over = {}) {
  const w = { portal: 'main-OLD.js', server: 'aaaaaaa', steps: [], lines: [] };
  const io = {
    log: (l) => w.lines.push(l),
    repo: () => ({ dirty: false, head: 'x', main: 'x' }),
    build: () => {},
    builtMain: () => 'main-NEW.js',
    liveMain: async () => w.portal,
    liveCommit: async () => w.server,
    backendMain: () => NEW,
    token: async () => 'secret-token',
    deployPortal: () => {
      w.steps.push('portal');
      w.portal = 'main-NEW.js';
    },
    deployStaging: async (sha) => {
      w.steps.push('staging');
      w.server = sha.slice(0, 7);
      return '200 ok';
    },
    ...over,
  };
  return { w, io };
}

test('the portal goes live before staging', async () => {
  const { w, io } = world();
  await release(io);
  assert.deepEqual(w.steps, ['portal', 'staging']);
  assert.ok(!w.lines.join().includes('secret-token'));
});

test('staging is not touched when the portal step fails or the live portal is still the old one', async () => {
  const failed = world({
    deployPortal: () => {
      throw new Error('netlify said no');
    },
  });
  await assert.rejects(release(failed.io), /netlify said no/);
  assert.deepEqual(failed.w.steps, []);

  const stale = world({ deployPortal: () => {} });
  await assert.rejects(release(stale.io), /Staging was NOT updated/);
  assert.deepEqual(stale.w.steps, []);
});

test('nothing is uploaded again when it is already live', async () => {
  const { w, io } = world();
  w.portal = 'main-NEW.js';
  w.server = NEW.slice(0, 7);
  await release(io);
  assert.deepEqual(w.steps, []);
});

test('--check, a missing token, changed files or an old copy change nothing', async () => {
  const checked = world();
  await release(checked.io, { check: true });
  assert.deepEqual(checked.w.steps, []);
  for (const [over, why] of [
    [{ token: async () => '' }, /No token/],
    [{ repo: () => ({ dirty: true, head: 'x', main: 'x' }) }, /not committed/],
    [{ repo: () => ({ dirty: false, head: 'x', main: 'y' }) }, /latest main/],
  ]) {
    const { w, io } = world(over);
    await assert.rejects(release(io), why);
    assert.deepEqual(w.steps, []);
  }
});

test('a refused staging update is reported with the answer of the server', async () => {
  const { io } = world({ deployStaging: async () => '403 Hook rules were not satisfied.' });
  await assert.rejects(release(io), /not updated[^]*403/);
});

test('reads the main file name and compares commits', () => {
  assert.equal(mainFile('<script src="main-2J7QQTYL.js">'), 'main-2J7QQTYL.js');
  assert.equal(mainFile('<html>'), null);
  assert.ok(sameCommit('bbbbbbb', NEW));
  assert.ok(!sameCommit(null, NEW));
  assert.ok(!sameCommit('', NEW));
});
