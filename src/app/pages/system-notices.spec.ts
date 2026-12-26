import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { until } from '../../testing/until';
import { AccessService, Person } from '../core/access';
import { ApiClient, ApiError } from '../core/api-client';
import { NOTICE_CATEGORIES, NoticeCategory, StaffNotice, StaffNoticesApi, noticeLinkOpens } from '../core/staff-notices-api';
import { AnnounceNotice } from './announce-notice';
import { SystemNotices } from './system-notices';

// My work queue › System notices against the server's feed (contract "Staff notices", 27 Nov 2026). Synthetic data.
const person: Person = {
  id: 'staff-n',
  name: 'Synthetic staff',
  role: 'Not authority',
  superAdmin: false,
  scope: 'lgu',
  tabs: { dashboard: { subs: ['my-work-queue'], items: {} }, residents: { subs: ['resident-registry'], items: {} } },
};
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const make = (i: number, category: NoticeCategory, over: Partial<StaffNotice> = {}): StaffNotice => ({
  id: 'n-' + i,
  category,
  level: 'info',
  title: 'Synthetic notice ' + i,
  detail: '',
  link: null,
  link_label: null,
  created_at: minutesAgo(i * 10),
  read_at: i % 2 ? null : minutesAgo(1),
  ...over,
});

/** A fake server holding `rows`, newest first, `limit` a page with an opaque cursor. */
function server(rows: StaffNotice[] | 'missing') {
  const get = vi.fn((path: string, opts?: { query?: Record<string, string | number | boolean | undefined> }) => {
    if (rows === 'missing') return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Route GET /staff/notices not found'));
    const q = opts?.query ?? {};
    const list = rows.filter(
      (n) =>
        (!q['category'] || n.category === q['category']) &&
        (!q['unread'] || !n.read_at) &&
        (!q['q'] || n.title.toLowerCase().includes(String(q['q']).toLowerCase())) &&
        (!q['since'] || n.created_at >= String(q['since'])),
    );
    const from = Number(q['cursor'] ?? 0),
      limit = Number(q['limit'] ?? 30);
    const counts = Object.fromEntries(NOTICE_CATEGORIES.map((c) => [c, rows.filter((n) => n.category === c && !n.read_at).length]));
    return Promise.resolve({
      items: list.slice(from, from + limit),
      next_cursor: from + limit < list.length ? 'c' + (from + limit) : null,
      unread: rows.filter((n) => !n.read_at).length,
      counts,
    });
  });
  // The cursor is opaque to the portal; this fake one reads "c30" as 30.
  const wrapped = vi.fn((path: string, opts?: { query?: Record<string, string | number | boolean | undefined> }) =>
    get(path, { query: { ...opts?.query, cursor: opts?.query?.['cursor'] ? String(opts.query['cursor']).slice(1) : undefined } }),
  );
  const post = vi.fn((path: string, _body?: unknown) => {
    void _body;
    if (path === '/staff/notices/read-all') return Promise.resolve({ updated: 3 });
    if (path === '/staff/notices/announce') return Promise.resolve({ sent: 12 });
    return Promise.resolve({ notice: { ...(rows as StaffNotice[])[0], read_at: minutesAgo(0) } });
  });
  return { get: wrapped, post };
}

function setup(api: ReturnType<typeof server>, me: Person = person) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      { provide: AccessService, useValue: { mode: 'api', current: signal(me), signedIn: signal(me), all: signal([me]) } },
      { provide: ApiClient, useValue: api },
    ],
  });
  const f = TestBed.createComponent(SystemNotices);
  const el = f.nativeElement as HTMLElement;
  return { f, el, svc: TestBed.inject(StaffNoticesApi) };
}
const text = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const shown = (el: HTMLElement) => Array.from(el.querySelectorAll('li.notice')).map(text);

describe('System notices (API builds)', () => {
  it('reads the last 7 days, 30 at a time, and Load more follows the cursor', async () => {
    const rows = Array.from({ length: 45 }, (_, i) => make(i + 1, 'imports'));
    const api = server(rows);
    const { f, el } = setup(api);
    await until(
      () => shown(el).length === 30,
      () => f.detectChanges(),
    );
    const first = api.get.mock.calls[0][1]!.query!;
    expect(first['limit']).toBe(30);
    expect(Date.now() - Date.parse(String(first['since']))).toBeGreaterThan(6.9 * 86_400_000);
    const more = Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b) === 'Load more')!;
    more.click();
    await until(
      () => shown(el).length === 45,
      () => f.detectChanges(),
    );
    expect(Array.from(el.querySelectorAll('button')).some((b) => text(b) === 'Load more')).toBe(false);
  });

  it('keeps a card with the bell when there are no notices (owner, 18 Dec 2026)', async () => {
    const { f, el } = setup(server([]));
    await until(
      () => !!el.querySelector('.nil'),
      () => f.detectChanges(),
    );
    const nil = el.querySelector('.nil')!;
    expect(nil.querySelector('app-icon')).not.toBeNull();
    expect(text(nil.querySelector('strong'))).toBe('No new notices');
    expect(text(nil.querySelector('.hint'))).toBe('Nothing in this time. New notices show here.');
  });

  it('sends each filter to the server and lists what comes back', async () => {
    const rows = [
      make(1, 'imports', { title: 'Import finished' }),
      make(2, 'exports', { title: 'Export ready' }),
      make(3, 'access', { title: 'Your access changed' }),
      make(4, 'advisories', { title: 'Advisory sent', created_at: minutesAgo(60 * 24 * 12) }),
    ];
    const api = server(rows);
    const { f, el } = setup(api);
    await until(
      () => shown(el).length === 3,
      () => f.detectChanges(),
    );
    const select = (label: string, value: string) => {
      const s = Array.from(el.querySelectorAll('label.fl'))
        .find((l) => text(l).startsWith(label))!
        .querySelector('select')!;
      s.value = value;
      s.dispatchEvent(new Event('change'));
      f.detectChanges();
    };
    select('Date', 'all');
    await until(
      () => shown(el).length === 4,
      () => f.detectChanges(),
    );
    // Imports and exports: both categories are read and merged, newest first.
    select('Category', 'files');
    await until(
      () => shown(el).length === 2,
      () => f.detectChanges(),
    );
    expect(shown(el)[0]).toContain('Import finished');
    expect(shown(el)[1]).toContain('Export ready');
    select('Category', 'access');
    await until(
      () => shown(el).length === 1,
      () => f.detectChanges(),
    );
    expect(api.get).toHaveBeenLastCalledWith(
      '/staff/notices',
      expect.objectContaining({ query: expect.objectContaining({ category: 'access' }) }),
    );
    select('Category', '');
    const box = el.querySelector<HTMLInputElement>('label.chk input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await until(
      () => shown(el).length === 2,
      () => f.detectChanges(),
    );
    expect(api.get).toHaveBeenLastCalledWith(
      '/staff/notices',
      expect.objectContaining({ query: expect.objectContaining({ unread: true }) }),
    );
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    const search = el.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'export';
    search.dispatchEvent(new Event('input'));
    await until(
      () => shown(el).length === 1,
      () => f.detectChanges(),
    );
    expect(api.get).toHaveBeenLastCalledWith(
      '/staff/notices',
      expect.objectContaining({ query: expect.objectContaining({ q: 'export' }) }),
    );
  });

  it('marks everything read on the server with Mark all as read', async () => {
    const api = server([make(1, 'imports'), make(3, 'access')]);
    const { f, el, svc } = setup(api);
    await until(
      () => el.querySelectorAll('li.notice.unread').length === 2,
      () => f.detectChanges(),
    );
    expect(svc.summary()!.unread).toBe(2);
    el.querySelector<HTMLButtonElement>('button.linkish')!.click();
    await until(
      () => !el.querySelectorAll('li.notice.unread').length,
      () => f.detectChanges(),
    );
    expect(api.post).toHaveBeenCalledWith('/staff/notices/read-all', {});
    expect(svc.summary()!.unread).toBe(0);
  });

  it('shows a link only where the person can go, and opening it marks the notice read', async () => {
    const api = server([
      make(1, 'imports', { link: '/residents/resident-registry', link_label: 'Open the registry' }),
      make(3, 'access', { link: '/access/permissions', link_label: 'See the permissions' }),
      make(5, 'exports', { link: 'https://example.test/file.csv', link_label: 'Download' }),
    ]);
    const { f, el } = setup(api);
    await until(
      () => shown(el).length === 3,
      () => f.detectChanges(),
    );
    const links = Array.from(el.querySelectorAll('li.notice a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/residents/resident-registry']);
    expect(text(el)).not.toContain('See the permissions');
    expect(text(el)).not.toContain('Download');
    (links[0] as HTMLAnchorElement).click();
    expect(api.post).toHaveBeenCalledWith('/staff/notices/n-1/read');
  });

  it('says calmly that an older server has no notices', async () => {
    const { f, el } = setup(server('missing'));
    await until(
      () => text(el).includes('System notices need the latest server.'),
      () => f.detectChanges(),
    );
    expect(el.querySelector('[role=alert]')).toBeNull();
    expect(el.querySelector('.filters')).toBeNull();
  });
});

describe('which notice links are shown', () => {
  it('allows only in-portal pages the person can open in this build', () => {
    const open = (link: string | null, mode: 'api' | 'local' = 'api', p = person) => noticeLinkOpens(p, link, mode);
    expect(open('/residents/resident-registry')).toBe(true);
    expect(open('/residents/resident-registry?imported=true')).toBe(true);
    expect(open('/access/permissions')).toBe(false);
    // content-20: the notice about new comments opens the post.
    expect(open('/balita/balita-posts/post-1', 'api', { ...person, superAdmin: true })).toBe(true);
    expect(open(null)).toBe(false);
    expect(open('https://example.test/x')).toBe(false);
    expect(open('//evil.test/residents/resident-registry')).toBe(false);
    expect(open('/residents/../access/permissions')).toBe(false);
    expect(open('/no-such-tab/page')).toBe(false);
    // Imports pages exist only in API builds, for people who may import there.
    const sa = { ...person, superAdmin: true };
    expect(open('/residents/imports/IMP-2026-0001', 'api', sa)).toBe(true);
    expect(open('/residents/imports/IMP-2026-0001', 'local', sa)).toBe(false);
    // The server's other links: a disaster, an advisory's review, broadcasts and the delivery log.
    expect(open('/sakuna/disasters/d-1', 'api', sa)).toBe(true);
    expect(open('/sakuna/disasters/d-1', 'local', sa)).toBe(false);
    expect(open('/sakuna/disasters/d-1')).toBe(false);
    expect(open('/sakuna/advisories-and-alerts/review/a-1', 'api', sa)).toBe(true);
    expect(open('/sakuna/advisories-and-alerts/review/a-1')).toBe(false);
    expect(open('/notifications/delivery-log', 'api', sa)).toBe(true);
    expect(open('/notifications/broadcasts')).toBe(false);
    // A center waiting for approval: its page, or Center readiness for someone with only that (16 Dec 2026).
    expect(open('/sakuna/centre-profiles/profile/c-1', 'api', sa)).toBe(true);
    expect(open('/sakuna/centre-readiness/c-1', 'api', sa)).toBe(true);
    expect(open('/sakuna/centre-readiness/c-1', 'local', sa)).toBe(false);
    expect(open('/sakuna/centre-readiness/c-1')).toBe(false);
    // A page an API build does not show is never linked there.
    expect(open('/dashboard/reports-and-exports', 'api', sa)).toBe(false);
    expect(open('/dashboard/reports-and-exports', 'local', sa)).toBe(true);
  });
});

describe('Post a notice to all staff (API builds)', () => {
  const mount = (me: Person, api: ReturnType<typeof server>) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { mode: 'api', current: signal(me), signedIn: signal(me), all: signal([me]) } },
        { provide: ApiClient, useValue: api },
      ],
    });
    const f = TestBed.createComponent(AnnounceNotice);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  };

  it('sends the title, details and link, and names a refused field', async () => {
    const api = server([]);
    const { f, el } = mount({ ...person, superAdmin: true, role: 'Super Admin' }, api);
    const set = (sel: string, v: string) => {
      const i = el.querySelector<HTMLInputElement>(sel)!;
      i.value = v;
      i.dispatchEvent(new Event('input'));
    };
    /** The notice is written in a pop-up that the "Notice to all staff" button opens. */
    const openPop = () => {
      Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent!.trim() === 'Notice to all staff')!
        .click();
      f.detectChanges();
    };
    openPop();
    expect(el.querySelector('[role=dialog] h2')!.textContent).toBe('Post a notice to all staff');
    set('input[name=title]', 'Planned maintenance');
    set('textarea[name=detail]', 'Slow for an hour on Sunday night.');
    set('input[name=link]', '/sakuna/hotlines');
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await until(
      () => api.post.mock.calls.length === 1 && !el.querySelector('[role=dialog]'),
      () => f.detectChanges(),
    );
    const first = api.post.mock.calls[0][1] as { client_uuid: string };
    expect(first).toEqual({
      title: 'Planned maintenance',
      detail: 'Slow for an hour on Sunday night.',
      link: '/sakuna/hotlines',
      client_uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    // A refusal names the field; sending the same words again reuses the id, a new notice gets a new one.
    api.post.mockRejectedValueOnce(new ApiError(400, 'VALIDATION_FAILED', 'bad', [{ path: '/title', message: 'Required' }]));
    openPop();
    expect(el.querySelector<HTMLInputElement>('input[name=title]')!.value).toBe('');
    set('input[name=title]', ' x ');
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await until(
      () => !!el.querySelector('[role=alert]'),
      () => f.detectChanges(),
    );
    expect(text(el.querySelector('[role=alert]'))).toContain('Title: fill this in.');
    el.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await until(
      () => api.post.mock.calls.length === 3,
      () => f.detectChanges(),
    );
    const [, second, third] = api.post.mock.calls.map((c) => (c[1] as { client_uuid: string }).client_uuid);
    expect(third).toBe(second);
    expect(second).not.toBe(first.client_uuid);
  });

  it('is not shown to anyone but the Super Admin, nor while the Super Admin views the portal as someone else', () => {
    const { el } = mount(person, server([]));
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('button')).toBeNull();
    TestBed.resetTestingModule();
    const sa = { ...person, id: 'sa', superAdmin: true, role: 'Super Admin' };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { mode: 'api', current: signal(person), signedIn: signal(sa), all: signal([sa, person]) } },
        { provide: ApiClient, useValue: server([]) },
      ],
    });
    const f = TestBed.createComponent(AnnounceNotice);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('form')).toBeNull();
  });
});
