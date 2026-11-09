import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService, Person } from './access';
import {
  HEARTBEAT_MS,
  ORIGINALS_CHANNEL,
  OriginalViewer,
  PENDING_MS,
  ViewerMessage,
} from './original-viewer';

/** Same-origin BroadcastChannels in one test: a post reaches every other open channel of that name. */
class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  closed = false;
  constructor(readonly name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all)
      if (c !== this && !c.closed && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    this.closed = true;
  }
}

const person = (
  tabs: Person['tabs'] = {
    sakuna: { subs: ['damage-and-needs'], items: { 'Damage & needs': ['View'] } },
  },
): Person => ({
  id: 'staff',
  name: 'Synthetic staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs,
});
const file = {
  mime: 'image/png',
  name: 'synthetic.png',
  bytes: new TextEncoder().encode('SYNTHETIC').buffer,
};

function setup() {
  FakeChannel.all = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  const clicked: HTMLAnchorElement[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this);
  });
  const me = signal<Person | null>(person()),
    current = signal(person());
  TestBed.configureTestingModule({
    providers: [{ provide: AccessService, useValue: { signedIn: me, current } }],
  });
  const viewer = TestBed.inject(OriginalViewer);
  TestBed.tick();
  // The test plays the viewer page: it listens on the channel and posts as the page would.
  const page = new FakeChannel(ORIGINALS_CHANNEL),
    heard: ViewerMessage[] = [];
  page.onmessage = (e) => heard.push(e.data as ViewerMessage);
  const ask = (nonce: string, owner = viewer.owner) =>
    page.postMessage({ type: 'ready', owner, nonce });
  const of = (type: string) => heard.filter((m) => m.type === type);
  return { viewer, me, current, clicked, page, heard, ask, of };
}

describe('original viewer: the portal side of the handshake (I-15)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('opens the viewer page with noopener, naming this tab and a fresh nonce in the hash only', () => {
    const { viewer, clicked } = setup();
    const h = viewer.open();
    expect(clicked).toHaveLength(1);
    expect(clicked[0].target).toBe('_blank');
    expect(clicked[0].rel).toBe('noopener noreferrer');
    const url = new URL(clicked[0].href);
    expect(url.pathname).toBe('/original-viewer.html');
    expect(url.search).toBe('');
    expect(url.hash).toBe('#' + viewer.owner + '.' + h.nonce);
    expect(h.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(viewer.owner).toMatch(/^[0-9a-f]{32}$/);
    expect(viewer.open().nonce).not.toBe(h.nonce);
  });

  it('answers a ready viewer once: wait while reading, then the bytes, then nothing more', () => {
    const { viewer, ask, of } = setup();
    const h = viewer.open();
    ask(h.nonce);
    expect(of('wait')).toEqual([{ type: 'wait', owner: viewer.owner, nonce: h.nonce }]);
    ask(h.nonce);
    expect(of('wait')).toHaveLength(1);
    h.deliver(file);
    expect(of('file')).toEqual([{ type: 'file', owner: viewer.owner, nonce: h.nonce, ...file }]);
    ask(h.nonce);
    h.deliver(file);
    expect(of('file')).toHaveLength(1);
  });

  it('keeps bytes read before the viewer asked, and sends them on its first ready', () => {
    const { viewer, ask, of } = setup();
    const h = viewer.open();
    h.deliver(file);
    expect(of('file')).toEqual([]);
    ask(h.nonce);
    expect(of('file')).toHaveLength(1);
    expect(of('wait')).toEqual([]);
  });

  it("ignores a ready for another nonce or from another tab's viewer", () => {
    const { viewer, ask, of } = setup();
    const h = viewer.open();
    h.deliver(file);
    ask('f'.repeat(32));
    ask(h.nonce, 'e'.repeat(32));
    expect(of('file')).toEqual([]);
    expect(of('wait')).toEqual([]);
  });

  it('tells the viewer when the read failed, and forgets the nonce', () => {
    const { viewer, ask, of } = setup();
    const h = viewer.open();
    h.fail();
    expect(of('fail')).toEqual([{ type: 'fail', owner: viewer.owner, nonce: h.nonce }]);
    ask(h.nonce);
    h.deliver(file);
    expect(of('wait')).toEqual([]);
    expect(of('file')).toEqual([]);
  });

  it('closes every viewer of this tab on sign-out, and drops bytes still waiting', () => {
    const { viewer, me, ask, of } = setup();
    const shown = viewer.open(),
      waiting = viewer.open();
    ask(shown.nonce);
    shown.deliver(file);
    waiting.deliver(file);
    me.set(null);
    TestBed.tick();
    expect(of('revoke')).toEqual([
      { type: 'revoke', owner: viewer.owner, scope: 'all', reason: 'signed-out' },
    ]);
    ask(waiting.nonce);
    expect(of('file')).toHaveLength(1);
  });

  it("closes every viewer when the person's access changes, but not on an identical refresh of it", () => {
    const { viewer, current, ask, of } = setup();
    const h = viewer.open();
    ask(h.nonce);
    h.deliver(file);
    current.set(person());
    TestBed.tick();
    expect(of('revoke')).toEqual([]);
    current.set(person({}));
    TestBed.tick();
    expect(of('revoke')).toEqual([
      { type: 'revoke', owner: viewer.owner, scope: 'all', reason: 'access' },
    ]);
  });

  it('closes one viewer by its nonce', () => {
    const { viewer, ask, of } = setup();
    const a = viewer.open(),
      b = viewer.open();
    ask(a.nonce);
    a.deliver(file);
    ask(b.nonce);
    b.deliver(file);
    viewer.revoke(a.nonce, 'access');
    expect(of('revoke')).toEqual([
      { type: 'revoke', owner: viewer.owner, scope: a.nonce, reason: 'access' },
    ]);
    viewer.revoke('f'.repeat(32), 'access');
    expect(of('revoke')).toHaveLength(1);
  });

  it('says it is alive every 15 s while a viewer is open, and stops once none is', () => {
    vi.useFakeTimers();
    const { viewer, page, ask, of } = setup();
    const h = viewer.open();
    expect(of('alive')).toEqual([{ type: 'alive', owner: viewer.owner }]);
    ask(h.nonce);
    h.deliver(file);
    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(of('alive')).toHaveLength(4);
    page.postMessage({ type: 'closed', owner: viewer.owner, nonce: h.nonce });
    vi.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(of('alive')).toHaveLength(4);
  });

  it('drops bytes nobody asked for after PENDING_MS, and tells a late viewer it failed', () => {
    vi.useFakeTimers();
    const { viewer, ask, of } = setup();
    const h = viewer.open();
    h.deliver(file);
    vi.advanceTimersByTime(PENDING_MS);
    expect(of('fail')).toEqual([{ type: 'fail', owner: viewer.owner, nonce: h.nonce }]);
    ask(h.nonce);
    expect(of('file')).toEqual([]);
    const alive = of('alive').length;
    vi.advanceTimersByTime(HEARTBEAT_MS * 2);
    expect(of('alive')).toHaveLength(alive);
  });
});
