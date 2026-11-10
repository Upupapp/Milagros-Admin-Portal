// The original viewer. The portal opens this page with noopener (no copy of its session), as
// original-viewer.html#<owner>.<nonce>, then hands it the checked bytes over a same-origin BroadcastChannel.
// The protocol and the portal side are in src/app/core/original-viewer.ts. Nothing here is stored: the bytes live in
// one blob URL, revoked when the page closes or the portal revokes it, and the nonce is removed from the address.
'use strict';
(function () {
  var CHANNEL = 'milagros-originals';
  /** How often the page asks for its file until the portal answers. */
  var READY_EVERY_MS = 1000;
  /** No answer at all from the portal tab within this time: the original is no longer there. */
  var FIRST_REPLY_MS = 10000;
  /** The portal said it is still checking the bytes: wait this long for them. */
  var WAIT_MS = 90000;
  /** The portal tab says it is alive every 15 s; after this long without it, every portal tab is gone. */
  var HEARTBEAT_LOST_MS = 60000;
  var ID = /^[0-9a-f]{32}$/;
  var COPY = {
    opening: 'Opening the original from the Milagros portal…',
    checking: 'The portal is checking the original…',
    shown: 'Original from the Milagros portal. This tab clears itself when you sign out, when your access changes, or when the portal tab is closed.',
    unavailable: 'This original is no longer available. Open it again from the portal.',
    failed: 'This original could not be opened. Go back to the portal tab for the reason.',
    'signed-out': 'This original was closed because you signed out.',
    access: 'This original was closed because your access changed.',
    gone: 'This original was closed because the portal tab it came from is no longer open.',
    other: 'This file type is not shown here. Download it to open it on this computer.',
  };

  var status = document.getElementById('status');
  var content = document.getElementById('content');
  var parts = location.hash.slice(1).split('.');
  var owner = parts[0], nonce = parts[1];
  // The nonce is not kept in the address bar, the history or a bookmark: a reload cannot ask for the file again.
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* the page works without it */ }

  var channel = null, url = null, ended = false, received = false;
  var readyTimer = null, replyTimer = null, aliveTimer = null;

  function say(text, end) {
    status.textContent = text;
    status.className = end ? 'ended' : '';
  }
  function stopTimers() {
    clearInterval(readyTimer); clearTimeout(replyTimer); clearTimeout(aliveTimer);
    readyTimer = replyTimer = aliveTimer = null;
  }
  function clearFile() {
    if (url) { URL.revokeObjectURL(url); url = null; }
    while (content.firstChild) content.removeChild(content.firstChild);
  }
  /** Clears the file and says why. On a revoke the tab also tries to close; the message stands if it may not. */
  function end(text, close) {
    if (ended) return;
    ended = true;
    stopTimers();
    clearFile();
    document.title = 'Original closed · Milagros Admin';
    say(text, true);
    if (channel) { channel.onmessage = null; channel.close(); channel = null; }
    if (close) { try { window.close(); } catch (e) { /* refused: the message stays */ } }
  }
  function alive() {
    clearTimeout(aliveTimer);
    aliveTimer = setTimeout(function () { end(COPY.gone, true); }, HEARTBEAT_LOST_MS);
  }
  function answered(ms) {
    received = true;
    clearInterval(readyTimer); readyTimer = null;
    clearTimeout(replyTimer);
    replyTimer = ms ? setTimeout(function () { end(COPY.unavailable, false); }, ms) : null;
  }
  function render(m) {
    if (typeof m.mime !== 'string' || typeof m.name !== 'string' || !(m.bytes instanceof ArrayBuffer)) return end(COPY.failed, false);
    answered(0);
    url = URL.createObjectURL(new Blob([m.bytes], { type: m.mime }));
    var el;
    if (/^image\//.test(m.mime)) {
      el = document.createElement('img');
      el.alt = m.name;
    } else if (m.mime === 'application/pdf') {
      el = document.createElement('iframe');
      el.title = m.name;
    } else {
      el = document.createElement('a');
      el.download = m.name;
      el.textContent = 'Download ' + m.name;
    }
    if (el.tagName === 'A') { el.href = url; say(COPY.other, false); }
    else { el.src = url; say(COPY.shown, false); }
    // E2E1-18: the browser's own PDF toolbar names a blob only from the file's metadata (often about:blank), so the page
    // names the file itself, above it.
    var heading = document.createElement('h1');
    heading.id = 'doc-name';
    heading.textContent = m.name;
    content.parentNode.insertBefore(heading, content);
    content.appendChild(el);
    document.title = m.name + ' · Original · Milagros Admin';
  }
  function receive(e) {
    var m = e.data;
    if (ended || !m || m.owner !== owner) return;
    alive();
    if (m.type === 'revoke') {
      if (m.scope === 'all' || m.scope === nonce) end(COPY[m.reason] || COPY.access, true);
      return;
    }
    if (m.nonce !== nonce || url) return;
    if (m.type === 'file') render(m);
    else if (m.type === 'wait' && !received) { answered(WAIT_MS); say(COPY.checking, false); }
    else if (m.type === 'fail') end(COPY.failed, false);
  }

  if (!ID.test(owner || '') || !ID.test(nonce || '') || typeof BroadcastChannel === 'undefined') {
    say(COPY.unavailable, true);
    ended = true;
    return;
  }
  say(COPY.opening, false);
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = receive;
  function ask() { if (channel) channel.postMessage({ type: 'ready', owner: owner, nonce: nonce }); }
  ask();
  readyTimer = setInterval(ask, READY_EVERY_MS);
  replyTimer = setTimeout(function () { end(COPY.unavailable, false); }, FIRST_REPLY_MS);
  alive();
  window.addEventListener('pagehide', function () {
    if (channel) channel.postMessage({ type: 'closed', owner: owner, nonce: nonce });
    clearFile();
  });
})();
