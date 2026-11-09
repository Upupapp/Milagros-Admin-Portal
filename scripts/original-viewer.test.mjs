// The original viewer (public/original-viewer.*): rendering, revocation, the first-reply timeout and the heartbeat,
// run in jsdom with a fake BroadcastChannel and a fake clock. The portal side is src/app/core/original-viewer.spec.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

const read = (f) => readFileSync('public/' + f, 'utf8').replace(/\r\n/g, '\n');
const html = read('original-viewer.html'),
  js = read('original-viewer.js'),
  css = read('original-viewer.css');
const OWNER = 'a'.repeat(32),
  NONCE = 'b'.repeat(32);

/** A page on its own fake clock and channel bus. `portal` posts as the portal tab; `heard` is what the page posted. */
function viewer(hash = OWNER + '.' + NONCE) {
  const dom = new JSDOM(html, {
    url: 'http://portal.test/original-viewer.html#' + hash,
    runScripts: 'outside-only',
  });
  const w = dom.window;
  let now = 0,
    seq = 0;
  const timers = new Map();
  const add = (fn, ms, every) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + ms, every });
    return id;
  };
  w.setTimeout = (fn, ms) => add(fn, ms, 0);
  w.setInterval = (fn, ms) => add(fn, ms, ms);
  w.clearTimeout = w.clearInterval = (id) => timers.delete(id);
  const advance = (ms) => {
    const until = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      const [id, t] = next;
      now = t.at;
      if (t.every) t.at += t.every;
      else timers.delete(id);
      t.fn();
    }
    now = until;
  };
  const heard = [],
    channels = [];
  w.BroadcastChannel = class {
    constructor(name) {
      this.name = name;
      this.closed = false;
      this.onmessage = null;
      channels.push(this);
    }
    postMessage(m) {
      if (!this.closed) heard.push(structuredClone(m));
    }
    close() {
      this.closed = true;
    }
  };
  const made = [],
    revoked = [];
  w.URL.createObjectURL = (blob) => {
    const u = 'blob:http://portal.test/' + made.length;
    made.push({ u, blob });
    return u;
  };
  w.URL.revokeObjectURL = (u) => revoked.push(u);
  let closeCalls = 0;
  w.close = () => {
    closeCalls++;
  };
  w.eval(js);
  // A BroadcastChannel delivers a structured clone made in the receiving page's realm: so are the bytes here.
  const inPage = (m) =>
    m.bytes ? { ...m, bytes: w.Uint8Array.from(new Uint8Array(m.bytes)).buffer } : m;
  const portal = (m) => {
    for (const c of channels)
      if (!c.closed && c.onmessage) c.onmessage({ data: inPage({ owner: OWNER, ...m }) });
  };
  const doc = w.document;
  return {
    w,
    doc,
    heard,
    made,
    revoked,
    advance,
    portal,
    channels,
    status: () => doc.getElementById('status').textContent,
    ended: () => doc.getElementById('status').className === 'ended',
    content: () => doc.getElementById('content'),
    closes: () => closeCalls,
  };
}
const file = (mime, name = 'synthetic-original') => ({
  type: 'file',
  nonce: NONCE,
  mime,
  name,
  bytes: new TextEncoder().encode('SYNTHETIC').buffer,
});

test('the page loads its script and styles as versioned files, with nothing inline', () => {
  const v = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
  assert.match(
    html,
    new RegExp('<script src="original-viewer\\.js\\?v=' + v(js) + '" defer></script>'),
  );
  assert.match(
    html,
    new RegExp('<link rel="stylesheet" href="original-viewer\\.css\\?v=' + v(css) + '">'),
  );
  assert.equal((html.match(/<script/g) || []).length, 1, 'one external script, no inline script');
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'no inline style or handler');
});

test('asks for its file, renders an image, and keeps the nonce out of the address bar', () => {
  const v = viewer();
  assert.equal(v.w.location.hash, '');
  assert.deepEqual(v.heard[0], { type: 'ready', owner: OWNER, nonce: NONCE });
  v.advance(2000);
  assert.equal(
    v.heard.filter((m) => m.type === 'ready').length,
    3,
    'asks again every second until answered',
  );
  v.portal(file('image/png', 'synthetic.png'));
  const img = v.content().querySelector('img');
  assert.equal(img.getAttribute('src'), 'blob:http://portal.test/0');
  assert.equal(img.alt, 'synthetic.png');
  assert.equal(v.made[0].blob.type, 'image/png');
  assert.match(v.doc.title, /^synthetic\.png/);
  v.advance(5000);
  assert.equal(
    v.heard.filter((m) => m.type === 'ready').length,
    3,
    'stops asking once it has the file',
  );
  v.portal(file('image/png', 'second.png'));
  assert.equal(v.content().children.length, 1, 'a second file for the same nonce is ignored');
});

test('shows a PDF in a frame of its own blob URL, and offers other types as a download', () => {
  const pdf = viewer();
  pdf.portal(file('application/pdf', 'synthetic.pdf'));
  const frame = pdf.content().querySelector('iframe');
  assert.equal(frame.getAttribute('src'), 'blob:http://portal.test/0');
  assert.equal(frame.title, 'synthetic.pdf');
  // E2E1-18: the page names the file above it, since the browser's PDF toolbar may say about:blank for a blob.
  assert.equal(pdf.content().parentNode.querySelector('#doc-name').textContent, 'synthetic.pdf');
  const other = viewer();
  other.portal(file('text/csv', 'synthetic.csv'));
  const a = other.content().querySelector('a');
  assert.equal(a.download, 'synthetic.csv');
  assert.equal(a.getAttribute('href'), 'blob:http://portal.test/0');
});

test('ignores another tab, another nonce and a revoke of another viewer', () => {
  const v = viewer();
  v.portal({ ...file('image/png'), owner: 'c'.repeat(32) });
  v.portal({ ...file('image/png'), nonce: 'd'.repeat(32) });
  v.portal({ type: 'revoke', scope: 'd'.repeat(32), reason: 'access' });
  v.portal({ type: 'revoke', owner: 'c'.repeat(32), scope: 'all', reason: 'signed-out' });
  assert.equal(v.content().children.length, 0);
  assert.equal(v.ended(), false);
  v.portal(file('image/png'));
  assert.equal(v.content().children.length, 1);
});

for (const [reason, words] of [
  ['signed-out', 'because you signed out'],
  ['access', 'because your access changed'],
]) {
  test(
    'on a revoke (' + reason + ') removes the file, revokes its URL, says why and tries to close',
    () => {
      const v = viewer();
      v.portal(file('image/png'));
      v.portal({ type: 'revoke', scope: reason === 'access' ? NONCE : 'all', reason });
      assert.equal(v.content().children.length, 0);
      assert.deepEqual(v.revoked, ['blob:http://portal.test/0']);
      assert.match(v.status(), new RegExp(words));
      assert.equal(v.ended(), true);
      assert.equal(v.closes(), 1);
      assert.equal(v.channels[0].closed, true);
    },
  );
}

test('says the original is no longer available when the portal does not answer within 10 s', () => {
  const v = viewer();
  v.advance(9999);
  assert.equal(v.ended(), false);
  v.advance(1);
  assert.equal(v.status(), 'This original is no longer available. Open it again from the portal.');
  assert.equal(v.closes(), 0, 'stays open so the message can be read');
  v.portal(file('image/png'));
  assert.equal(v.content().children.length, 0, 'nothing renders after it gave up');
});

test('waits longer once the portal says it is still checking, and reports a failed read', () => {
  const v = viewer();
  v.portal({ type: 'wait', nonce: NONCE });
  assert.match(v.status(), /checking/);
  v.advance(30000);
  v.portal({ type: 'alive' });
  v.portal({ type: 'alive' });
  assert.equal(v.ended(), false);
  v.portal({ type: 'fail', nonce: NONCE });
  assert.match(v.status(), /could not be opened/);
});

test('clears itself when the portal tab stops saying it is alive for 60 s', () => {
  const v = viewer();
  v.portal(file('image/png'));
  for (let i = 0; i < 6; i++) {
    v.advance(15000);
    v.portal({ type: 'alive' });
  }
  assert.equal(v.ended(), false, 'a steady heartbeat keeps it open');
  v.advance(59999);
  assert.equal(v.ended(), false);
  v.advance(1);
  assert.match(v.status(), /portal tab it came from is no longer open/);
  assert.deepEqual(v.revoked, ['blob:http://portal.test/0']);
  assert.equal(v.content().children.length, 0);
  assert.equal(v.closes(), 1);
});

test('tells the portal when its tab closes, and revokes its URL', () => {
  const v = viewer();
  v.portal(file('image/png'));
  v.w.dispatchEvent(new v.w.Event('pagehide'));
  assert.deepEqual(v.heard.at(-1), { type: 'closed', owner: OWNER, nonce: NONCE });
  assert.deepEqual(v.revoked, ['blob:http://portal.test/0']);
});

test('opens nothing without a well-formed owner and nonce', () => {
  for (const hash of ['', 'nope', OWNER, OWNER + '.' + 'B'.repeat(32)]) {
    const v = viewer(hash);
    assert.equal(v.channels.length, 0);
    assert.equal(
      v.status(),
      'This original is no longer available. Open it again from the portal.',
    );
  }
});
