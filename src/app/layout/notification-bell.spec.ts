import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../testing/until';
import { AccessService, Person } from '../core/access';
import { ApiClient, ApiError } from '../core/api-client';
import { PageData } from '../core/page-data';
import { NOTICE_CATEGORIES, StaffNotice } from '../core/staff-notices-api';
import type { StaffWorkItem, StaffWorkQueue } from '../pages/live/work-queue';
import { NotificationBell, ago, groupImportNotices } from './notification-bell';

// The top bar's bell (Kim, 25 Nov 2026; filters and system notices, owner, 27 Nov 2026): a panel of what waits for me
// and my system notices, and a red count of what I have not seen or read. Synthetic data.
const person: Person = {
  id: 'staff-bell',
  name: 'Synthetic staff',
  role: 'Not authority',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dashboard: { subs: ['my-work-queue'], items: {} }, residents: { subs: ['resident-registry'], items: {} } },
};
const work = (over: Partial<StaffWorkItem>): StaffWorkItem => ({
  kind: 'verification',
  id: 'v-1',
  ref: 'MM-RES-0001',
  title: 'Verify a resident',
  who: 'Synthetic Resident',
  barangay: 'Tawad',
  status: 'Pending Review',
  since: '2026-11-25T01:00:00Z',
  action: 'Verify',
  link: '',
  ...over,
});
const queue = (items: StaffWorkItem[]): StaffWorkQueue => ({ total: items.length, counts: {}, items });
const now = new Date().toISOString();
const notice = (over: Partial<StaffNotice>): StaffNotice => ({
  id: 'n-1',
  category: 'imports',
  level: 'warning',
  title: 'Synthetic import finished',
  detail: '18 rows saved · 2 need fixing',
  link: '/residents/resident-registry',
  link_label: 'Open the registry',
  created_at: now,
  read_at: null,
  ...over,
});
/** Three notices: an import with a link this person can open, an access change whose link they cannot, an old read one. */
const NOTICES = [
  notice({}),
  notice({
    id: 'n-2',
    category: 'access',
    level: 'info',
    title: 'Your access changed',
    detail: 'by Super Admin',
    link: '/access/permissions',
    link_label: 'See the permissions',
  }),
  notice({
    id: 'n-3',
    category: 'advisories',
    level: 'success',
    title: 'Synthetic advisory sent',
    detail: '',
    link: null,
    link_label: null,
    created_at: '2026-11-01T00:00:00Z',
    read_at: '2026-11-01T01:00:00Z',
  }),
];

/** A fake server: the work queue, and the notices with their filters, read marks and unread counts. */
function server(items: StaffWorkItem[], notices: StaffNotice[] | 'missing' = []) {
  let rows = notices === 'missing' ? [] : notices.map((n) => ({ ...n }));
  const get = vi.fn((path: string, opts?: { query?: Record<string, unknown> }) => {
    const q = opts?.query ?? {};
    // As the server does: the oldest first (as the spec lists them), cut off at the limit asked for, with the full count.
    if (path === '/staff/work-queue') return Promise.resolve({ ...queue(items.slice(0, Number(q['limit'] ?? 100))), total: items.length });
    if (notices === 'missing') return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Route GET /staff/notices not found'));
    const counts = Object.fromEntries(NOTICE_CATEGORIES.map((c) => [c, rows.filter((n) => n.category === c && !n.read_at).length]));
    const list = rows.filter((n) => (!q['category'] || n.category === q['category']) && (!q['unread'] || !n.read_at));
    return Promise.resolve({
      items: list,
      next_cursor: null,
      unread: rows.filter((n) => !n.read_at).length,
      counts,
    });
  });
  const post = vi.fn((path: string) => {
    const read = /^\/staff\/notices\/(.+)\/read$/.exec(path);
    if (read) {
      rows = rows.map((n) => (n.id === read[1] ? { ...n, read_at: now } : n));
      return Promise.resolve({ notice: rows.find((n) => n.id === read[1]) });
    }
    if (path === '/staff/notices/read-all') {
      const updated = rows.filter((n) => !n.read_at).length;
      rows = rows.map((n) => ({ ...n, read_at: n.read_at ?? now }));
      return Promise.resolve({ updated });
    }
    return Promise.reject(new ApiError(404, 'NOT_FOUND', ''));
  });
  /** One more notice, sent while the portal is open. */
  const arrive = (n: StaffNotice) => (rows = [{ ...n }, ...rows]);
  return { get, post, arrive };
}

async function render(
  api: { get: ReturnType<typeof vi.fn>; post?: ReturnType<typeof vi.fn> },
  who: Person = person,
  refresh = vi.fn(() => Promise.resolve(true)),
) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { mode: 'api', current: signal(who), signedIn: signal(who), refresh } },
      { provide: ApiClient, useValue: { post: vi.fn(), ...api } },
      { provide: PageData, useValue: { workQueue: () => [] } },
    ],
  });
  const f = TestBed.createComponent(NotificationBell);
  const el = f.nativeElement as HTMLElement;
  // Without My work queue, its list is never asked for: the bell is ready once the notices are read.
  const asked = (path: string) => api.get.mock.calls.some((c) => c[0] === path);
  await until(
    () =>
      (who.tabs['dashboard']?.subs.includes('my-work-queue') ? asked('/staff/work-queue') : asked('/staff/notices')) &&
      !!(f.componentInstance as unknown as { loaded: () => boolean }).loaded(),
    () => f.detectChanges(),
  );
  f.detectChanges();
  return { f, el };
}
const text = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
function openPanel(f: { detectChanges: () => void }, el: HTMLElement) {
  (el.querySelector('button.bell') as HTMLButtonElement).click();
  f.detectChanges();
}
const rows = (el: HTMLElement) => Array.from(el.querySelectorAll('#bell-panel li')).map(text);
function pickView(f: { detectChanges: () => void }, el: HTMLElement, label: string) {
  Array.from(el.querySelectorAll<HTMLButtonElement>('#bell-panel .seg button'))
    .find((b) => text(b) === label)!
    .click();
  f.detectChanges();
}
function choose(f: { detectChanges: () => void }, el: HTMLElement, value: string) {
  const sel = el.querySelector<HTMLSelectElement>('#bell-panel .filters select')!;
  sel.value = value;
  sel.dispatchEvent(new Event('change'));
  f.detectChanges();
}

describe('the notification bell', () => {
  afterEach(() => localStorage.clear());

  it('counts what I have not seen, lists it newest first, and clears the count when closed', async () => {
    const api = server([
      work({}),
      work({
        kind: 'command_incident',
        id: 'c-1',
        ref: 'IR-2026-0001',
        title: 'Flooded road',
        since: '2026-11-25T03:00:00Z',
        action: 'Dispatch',
      }),
    ]);
    const { f, el } = await render(api);
    expect(api.get).toHaveBeenCalledWith('/staff/work-queue', { query: { limit: 500, sort: 'newest' } });
    expect(el.querySelector('.count')!.textContent).toBe('2');
    openPanel(f, el);
    const lines = el.querySelectorAll('#bell-panel li');
    expect(lines).toHaveLength(2);
    expect(lines[0].textContent).toContain('Sakuna');
    expect(lines[0].textContent).toContain('Flooded road: Synthetic Resident');
    expect(lines[1].textContent).toContain('Verification');
    expect(el.querySelectorAll('#bell-panel .dot')).toHaveLength(2);
    // UI review FE-08: while the panel is open, the badge and the header say the same number.
    expect(el.querySelector('.count')!.textContent).toBe('2');
    expect(text(el.querySelector('#bell-panel header'))).toContain('2 new');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('.count')).toBeNull();
    expect(JSON.parse(localStorage.getItem('milagros.bell.seen.staff-bell')!)).toEqual([
      'command_incident:c-1@2026-11-25T03:00:00Z',
      'verification:v-1@2026-11-25T01:00:00Z',
    ]);
  });

  it('counts a record again when it comes back, and leaves out what waits for the resident (dash-06, dash-16, 25 Dec 2026)', async () => {
    const key = 'milagros.bell.seen.staff-bell';
    // Seen when it first came in; the resident answered later, so its time moved.
    localStorage.setItem(key, JSON.stringify(['verification:v-1@2026-11-25T01:00:00Z']));
    const back = work({ since: '2026-11-26T01:00:00Z' });
    const asked = work({ id: 'v-2', who: 'Waiting Resident', waiting_for: 'resident' });
    const { f, el } = await render(server([back, asked]));
    expect(el.querySelector('.count')!.textContent).toBe('1');
    openPanel(f, el);
    expect(text(el.querySelector('#bell-panel'))).not.toContain('Waiting Resident');
  });

  it('lists a new SOS first, however many older records wait (desk check O1)', async () => {
    const old = Array.from({ length: 130 }, (_, i) => work({ id: 'v-' + i, ref: 'MM-RES-' + (1000 + i) }));
    const sos = work({ kind: 'command_incident', id: 'c-9', ref: 'IR-2026-0031', title: 'SOS', since: '2026-11-26T03:00:00Z' });
    const { f, el } = await render(server([...old, sos]));
    openPanel(f, el);
    expect(rows(el)[0]).toContain('IR-2026-0031');
    // The panel draws the newest hundred; the others are one press away.
    expect(rows(el)).toHaveLength(100);
    expect(text(el.querySelector('#bell-panel .list'))).toContain('31 older ones are in My work queue.');
    expect(text(el.querySelector('#bell-panel'))).not.toContain('too many to list here');
  });

  it('says the newest may be missing when more records wait than the server lists', async () => {
    const { f, el } = await render(server(Array.from({ length: 503 }, (_, i) => work({ id: 'v-' + i }))));
    openPanel(f, el);
    expect(text(el.querySelector('#bell-panel'))).toContain('503 records are waiting, too many to list here');
    pickView(f, el, 'System');
    expect(text(el.querySelector('#bell-panel'))).not.toContain('too many to list here');
  });

  it('opens a record from the panel and closes on Escape', async () => {
    const { f, el } = await render(server([work({})]));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    openPanel(f, el);
    (el.querySelector('#bell-panel li button') as HTMLButtonElement).click();
    f.detectChanges();
    expect(navigate).toHaveBeenCalledWith(['/residents/verification', 'v-1'], {});
    expect(el.querySelector('#bell-panel')).toBeNull();
    openPanel(f, el);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('#bell-panel')).toBeNull();
  });

  it('Escape with a list open in the panel closes only the list; the next one closes the panel and is back on the bell', async () => {
    const { f, el } = await render(server([work({})]));
    openPanel(f, el);
    const press = (at: Element) => {
      at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      f.detectChanges();
    };
    const kinds = el.querySelector<HTMLSelectElement>('#bell-panel select')!;
    kinds.focus();
    // The portal draws the list itself, so the key comes from the line the person is on.
    press(kinds.options[1]);
    expect(el.querySelector('#bell-panel')).not.toBeNull();
    expect(el.querySelector('.count')!.textContent).toBe('1');
    press(kinds);
    expect(el.querySelector('#bell-panel')).toBeNull();
    expect(el.querySelector('.count')).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('button.bell'));
  });

  it('adds unread system notices to the red count, and lists them with the work under Today and Earlier', async () => {
    const { f, el } = await render(server([work({})], NOTICES));
    expect(text(el.querySelector('.count'))).toBe('3'); // one record not seen, two notices not read
    openPanel(f, el);
    // UI review FE-08: one number on the badge and in the header; the panel opens on Needs action when work waits.
    expect(text(el.querySelector('#bell-panel header'))).toContain('3 new');
    expect(text(el.querySelector('.count'))).toBe('3');
    expect(el.querySelector('#bell-panel .seg button.on')!.textContent!.trim()).toBe('Needs action');
    // With My work queue: the three views, as before the bell was given to every staff member (19 Dec 2026).
    expect(Array.from(el.querySelectorAll('#bell-panel .seg button')).map(text)).toEqual(['All', 'Needs action', 'System']);
    pickView(f, el, 'All');
    expect(Array.from(el.querySelectorAll('#bell-panel h3')).map(text)).toEqual(['Today', 'Earlier']);
    const all = rows(el);
    expect(all).toHaveLength(4);
    expect(all.filter((r) => r.startsWith('System ·'))).toHaveLength(3);
    // The panel is 480 px wide (at most the screen less 32 px), with its two ways out.
    expect(Array.from(el.querySelectorAll('#bell-panel footer a')).map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/my-work-queue?tab=system',
      '/dashboard/my-work-queue',
    ]);
    // After closing, only the unread notices are left on the bell.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(text(el.querySelector('.count'))).toBe('2');
  });

  it('switches between All, Needs action and System', async () => {
    const { f, el } = await render(server([work({})], NOTICES));
    openPanel(f, el);
    pickView(f, el, 'Needs action');
    expect(rows(el)).toHaveLength(1);
    expect(rows(el)[0]).toContain('Verify a resident');
    pickView(f, el, 'System');
    await until(
      () => rows(el).length === 3,
      () => f.detectChanges(),
    );
    expect(rows(el).every((r) => !r.includes('Verify a resident'))).toBe(true);
    expect(rows(el)[0]).toMatch(/^Imports · /);
    expect(el.querySelector('#bell-panel .seg button.on')!.getAttribute('aria-pressed')).toBe('true');
    pickView(f, el, 'All');
    expect(rows(el)).toHaveLength(4);
  });

  it('narrows by kind (with counts) in All, and by category (with unread counts) in System', async () => {
    const api = server(
      [work({}), work({ kind: 'dokyu', id: 'd-1', ref: 'DOK-2026-0001', title: 'Live Birth copy', action: 'Approve' })],
      NOTICES,
    );
    const { f, el } = await render(api);
    openPanel(f, el);
    const options = () => Array.from(el.querySelectorAll('#bell-panel .filters option')).map(text);
    expect(options()).toEqual(['All', 'Verification (1)', 'Dokyu (1)']);
    choose(f, el, 'Dokyu');
    expect(rows(el)).toHaveLength(1);
    expect(rows(el)[0]).toContain('Live Birth copy');
    pickView(f, el, 'System');
    expect(options()).toEqual([
      'All',
      'Imports and exports (1)',
      'Advisories and broadcasts',
      'Access and accounts (1)',
      'Sakuna reports',
      'Requests and applications',
      'System updates',
    ]);
    choose(f, el, 'files');
    await until(
      () => rows(el).length === 1,
      () => f.detectChanges(),
    );
    expect(rows(el)[0]).toContain('Synthetic import finished');
    // Imports and exports are two categories on the server: both are read.
    const asked = api.get.mock.calls.filter((c) => c[0] === '/staff/notices').map((c) => c[1]?.query?.['category']);
    expect(asked).toEqual(expect.arrayContaining(['imports', 'exports']));
  });

  it('shows only what is unread with Unread', async () => {
    const api = server([work({})], NOTICES);
    const { f, el } = await render(api);
    openPanel(f, el);
    pickView(f, el, 'System');
    await until(
      () => rows(el).length === 3,
      () => f.detectChanges(),
    );
    const box = el.querySelector<HTMLInputElement>('#bell-panel .chk input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await until(
      () => rows(el).length === 2,
      () => f.detectChanges(),
    );
    expect(rows(el).some((r) => r.includes('Synthetic advisory sent'))).toBe(false);
    expect(api.get).toHaveBeenCalledWith('/staff/notices', expect.objectContaining({ query: expect.objectContaining({ unread: true }) }));
  });

  it('marks a notice read when clicked, and opens its link only when the person can open it', async () => {
    const api = server([], NOTICES);
    const { f, el } = await render(api);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    openPanel(f, el);
    pickView(f, el, 'System');
    await until(
      () => rows(el).length === 3,
      () => f.detectChanges(),
    );
    const row = (title: string) => Array.from(el.querySelectorAll<HTMLElement>('#bell-panel li')).find((li) => text(li).includes(title))!;
    // Access control is not this person's: the link is not offered, and clicking only marks the notice read.
    expect(text(row('Your access changed'))).not.toContain('See the permissions');
    row('Your access changed').querySelector('button')!.click();
    await until(
      () => !row('Your access changed').querySelector('.dot'),
      () => f.detectChanges(),
    );
    expect(api.post).toHaveBeenCalledWith('/staff/notices/n-2/read');
    expect(navigate).not.toHaveBeenCalled();
    expect(el.querySelector('#bell-panel')).not.toBeNull();
    // A read notice with no link to open is plain text, not a button.
    expect(row('Synthetic advisory sent').querySelector('button')).toBeNull();
    // The import's registry link is theirs: it opens, and the notice is read.
    expect(text(row('Synthetic import finished'))).toContain('Open the registry');
    row('Synthetic import finished').querySelector('button')!.click();
    f.detectChanges();
    expect(api.post).toHaveBeenCalledWith('/staff/notices/n-1/read');
    expect(navigate).toHaveBeenCalledWith('/residents/resident-registry');
    expect(el.querySelector('#bell-panel')).toBeNull();
    await until(
      () => !el.querySelector('.count'),
      () => f.detectChanges(),
    );
  });

  it('marks everything read with Mark all as read', async () => {
    const api = server([work({})], NOTICES);
    const { f, el } = await render(api);
    openPanel(f, el);
    pickView(f, el, 'All');
    Array.from(el.querySelectorAll<HTMLButtonElement>('#bell-panel header button'))
      .find((b) => text(b) === 'Mark all as read')!
      .click();
    await until(
      () => !el.querySelector('#bell-panel .dot'),
      () => f.detectChanges(),
    );
    expect(api.post).toHaveBeenCalledWith('/staff/notices/read-all', {});
    expect(el.querySelector('.count')).toBeNull();
    expect(text(el.querySelector('#bell-panel header'))).not.toContain('new');
  });

  it('gives staff without My work queue their own notices, with no work-queue rows or links (live test, 19 Dec 2026)', async () => {
    // Resident registry and no Dashboard: the import's link opens for them, the access notice's does not.
    const noQueue: Person = { ...person, id: 'staff-no-queue', tabs: { residents: { subs: ['resident-registry'], items: {} } } };
    const api = server([work({})], NOTICES);
    const { f, el } = await render(api, noQueue);
    const askedQueue = () => api.get.mock.calls.some((c) => c[0] === '/staff/work-queue');
    expect(askedQueue()).toBe(false);
    // The two unread notices; the waiting record is not theirs to see here.
    expect(text(el.querySelector('.count'))).toBe('2');
    openPanel(f, el);
    await until(
      () => rows(el).length === 3,
      () => f.detectChanges(),
    );
    // System is the only view: no view buttons, the category filter, and no "System ·" before each category.
    expect(el.querySelector('#bell-panel .seg')).toBeNull();
    expect(Array.from(el.querySelectorAll('#bell-panel .filters option')).map(text)).toContain('Imports and exports (1)');
    expect(rows(el).every((r) => !r.startsWith('System ·'))).toBe(true);
    expect(rows(el).some((r) => r.includes('Verify a resident'))).toBe(false);
    // No way to My work queue, which they can't open.
    expect(el.querySelector('#bell-panel footer')).toBeNull();
    expect(el.querySelectorAll('#bell-panel a')).toHaveLength(0);
    const row = (title: string) => rows(el).find((r) => r.includes(title))!;
    expect(row('Synthetic import finished')).toContain('Open the registry');
    expect(row('Your access changed')).not.toContain('See the permissions');
    expect(text(el.querySelector('#bell-panel'))).not.toContain('Nothing is waiting for you');
    expect(askedQueue()).toBe(false);
  });

  it('a new notice about my access reads my access again at once, so its page is in the menu when I read it (26 Dec 2026)', async () => {
    const access = NOTICES.find((n) => n.category === 'access')!;
    const api = server([], [access]);
    const refresh = vi.fn(() => Promise.resolve(true));
    const { f, el } = await render(api, person, refresh);
    // One that was waiting already is no change.
    openPanel(f, el);
    await until(
      () => rows(el).length === 1,
      () => f.detectChanges(),
    );
    expect(refresh).not.toHaveBeenCalled();
    openPanel(f, el);
    api.arrive({ ...access, id: 'n-9' });
    openPanel(f, el);
    await until(
      () => rows(el).length === 2,
      () => f.detectChanges(),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('an empty list sends whoever acts on Sakuna records to their own list, and says "nothing" to nobody else (25 Dec 2026)', async () => {
    const sakuna = (actions: string[]): Person => ({
      ...person,
      tabs: { ...person.tabs, sakuna: { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': actions } } },
    });
    const empty = async (who: Person) => {
      const { f, el } = await render(server([]), who);
      openPanel(f, el);
      const note = el.querySelector('#bell-panel p.note.muted')!;
      return { f, el, note, words: text(note), link: note.querySelector('a')?.getAttribute('href') ?? null };
    };
    // My work queue holds no advisories: one waits for this person all the same.
    const head = await empty(sakuna(['View', 'Approve advisory']));
    expect(head.words).toBe(
      'Nothing in My work queue is waiting for you. Advisories to approve and other Sakuna work have their own list. See Waiting for me in Sakuna',
    );
    expect(head.link).toBe('/sakuna/overview?part=mine');
    // A filter that matches nothing says only that.
    pickView(head.f, head.el, 'System');
    expect(text(head.el.querySelector('#bell-panel p.note.muted'))).toBe('No system notices.');
    for (const who of [person, sakuna(['View'])]) {
      TestBed.resetTestingModule();
      const other = await empty(who);
      expect(other.words).toBe('Nothing is waiting for you.');
      expect(other.link).toBeNull();
    }
  });

  it('keeps working on an older server with no notices feed', async () => {
    const { f, el } = await render(server([work({})], 'missing'));
    expect(text(el.querySelector('.count'))).toBe('1');
    openPanel(f, el);
    expect(rows(el)).toHaveLength(1);
    expect(el.querySelector('#bell-panel [role=alert]')).toBeNull();
    pickView(f, el, 'System');
    expect(text(el.querySelector('#bell-panel'))).toContain('System notices need the latest server.');
    expect(rows(el)).toHaveLength(0);
    pickView(f, el, 'Needs action');
    expect(rows(el)).toHaveLength(1);
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');
    expect(ago('2026-11-25T11:59:40Z', now)).toBe('just now');
    expect(ago('2026-11-25T11:30:00Z', now)).toBe('30 min ago');
    expect(ago('2026-11-25T09:00:00Z', now)).toBe('3 h ago');
    expect(ago('2026-11-24T12:00:00Z', now)).toBe('Yesterday');
    expect(ago('2026-11-22T12:00:00Z', now)).toBe('22 Nov');
    expect(ago('2025-11-22T12:00:00Z', now)).toBe('22 Nov 2025');
  });
});

describe('UI review FE-08: one row per import', () => {
  it('joins notices about one import that follow each other, oldest step first', () => {
    const undone = notice({ id: 'u', title: 'Import IMP-2026-0009 was undone', created_at: '2026-12-01T09:40:00Z', read_at: null });
    const done = notice({
      id: 'f',
      title: 'Import IMP-2026-0009 finished',
      created_at: '2026-12-01T09:34:00Z',
      read_at: '2026-12-01T09:35:00Z',
    });
    const other = notice({ id: 'o', title: 'Import IMP-2026-0008 finished', created_at: '2026-12-01T08:00:00Z' });
    const rows = groupImportNotices([undone, done, other]);
    expect(rows.map((r) => r.notice.title)).toEqual(['IMP-2026-0009 finished, then undone', 'Import IMP-2026-0008 finished']);
    expect(rows[0].all.map((n) => n.id)).toEqual(['u', 'f']);
    expect(rows[0].notice.read_at).toBeNull();
  });
  it('leaves other notices as they are', () => {
    const a = notice({ id: 'a', category: 'access', title: 'Your access changed' });
    expect(groupImportNotices([a])).toEqual([{ notice: a, all: [a] }]);
  });
});
