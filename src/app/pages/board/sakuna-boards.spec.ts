import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { appContactSections } from './sakuna-hotlines-board';
import { routes } from '../../app.routes';
import { AccessService, StaffMe } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { Call, fakeBackend } from '../../../testing/fake-api';
import { STAFF_ME } from '../../../testing/staff-me.fixtures';
import { until } from '../../../testing/until';
import { dateTime } from '../../core/dates';

/** FE-01 Sakuna A boards (API mode): what each shows from the server, and where its controls lead. All rows are synthetic. */
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('FE-01 Sakuna boards (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  async function open(url: string, handler: (c: Call) => { status: number; body: unknown } | undefined, who = 'sa') {
    api.on(handler, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const text = () => (body.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
    const hrefs = () => Array.from(body.querySelectorAll('main a[href]')).map((a) => a.getAttribute('href'));
    return { harness, body, settle, text, hrefs };
  }

  it('Advisories: one list, each row with its level, status and proven reach only, opening its own page', async () => {
    const now = Date.now();
    const content = {
      office_id: 'o1',
      title: 'TEST synthetic flood advisory',
      authority: 'MDRRMO',
      authority_source: 'x',
      level: 'danger',
      audience: 'municipality_public',
      community_ids: [],
      body: 'Synthetic: move to higher ground.',
      protective_action: 'Leave low areas now.',
      assistance: 'Call the hotline for pickup.',
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(now - HOUR),
      expires_at: iso(now + 5 * HOUR),
      push_text: 'Synthetic push',
      sms_text: 'unused',
    };
    const adv = {
      id: 'a1',
      version: 3,
      created_at: iso(now - 2 * HOUR),
      updated_at: iso(now - HOUR),
      advisory_id: 'a1',
      office_id: 'o1',
      content,
      content_revision: 1,
      state: 'Published',
      review: null,
      approval: null,
      published_at: iso(now - HOUR),
      published_by_user_id: 'u',
      withdrawal_reason: null,
      superseded_by: null,
      legacy_origin: null,
    };
    const draft = {
      ...adv,
      id: 'a2',
      advisory_id: 'a2',
      state: 'In_review',
      content: { ...content, title: 'TEST synthetic draft', level: 'info' },
    };
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [adv, draft], next_cursor: null } };
      if (c.path === '/staff/alert-advisories/a1')
        return {
          status: 200,
          body: {
            advisory: adv,
            audience: {
              captured_at: iso(now),
              fingerprint: 'f',
              current: true,
              complete_population: 'unknown',
              known_registered_eligible: 1590,
              unresolved_registered: 0,
              communities: [],
              template_paused: false,
              source: 's',
              provider: 'unavailable',
            },
            approval_current: true,
            outreach: [],
            outreach_history_complete: true,
            provider: { state: 'unavailable', delivery_proven: false },
            server_time: iso(now),
          },
        };
      return undefined;
    });
    await t.settle(() => t.text().includes('TEST synthetic flood advisory'));
    expect(t.body.querySelector('.banner p')!.textContent!.trim()).toBe('Advisories and alerts that reach residents.');
    // Owner (14 Dec 2026): one list in place of the cards, the preview and Advisory operations; a row opens the advisory.
    const rows = Array.from(t.body.querySelectorAll('.alist tbody tr'));
    expect(rows.length).toBe(1);
    const cells = Array.from(rows[0].querySelectorAll('td')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows[0].querySelector('.at')!.textContent!.trim()).toBe('TEST synthetic flood advisory');
    expect(rows[0].querySelector('small')!.textContent!.trim()).toBe('from MDRRMO');
    expect(cells.slice(1, 4)).toEqual(['Danger', 'In effect', 'Whole municipality']);
    // Only what the server proves: no publication record, so not "sent", and never "delivered".
    expect(cells[5]).toBe('Not sent yet');
    expect(t.text()).not.toMatch(/SMS|focal|delivered/i);
    expect(t.body.querySelector('.agrid, .acard, app-phone-frame')).toBeNull();
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/review/a1');
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/compose');
    expect(t.hrefs()).not.toContain('/sakuna/advisories-and-alerts/operations');
    expect(Array.from(t.body.querySelectorAll('.bfigs .bfig')).map((x) => x.textContent!.trim())).toEqual([
      'Danger1',
      'Warning0',
      'Information0',
    ]);
    // Sakuna review (23 Dec 2026): the blue "Information" tile drew as a squashed round button, because its tone
    // class was "info", the page frame's info-button class. Tones are now fig-*.
    const info = Array.from(t.body.querySelectorAll('.bfigs .bfig')).find((x) => x.textContent!.includes('Information'))!;
    expect(info.classList.contains('fig-info')).toBe(true);
    expect(info.classList.contains('info')).toBe(false);
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-board-tabs button'))
      .find((b) => b.textContent!.includes('Approvals'))!
      .click();
    await t.settle(() => t.text().includes('TEST synthetic draft'));
    expect(t.text()).not.toContain('TEST synthetic flood advisory');
  });

  it('FI-19: a level figure opens Live now with that level only, and Show all brings every level back', async () => {
    const now = Date.now();
    const base = {
      version: 1,
      created_at: iso(now - 2 * HOUR),
      updated_at: iso(now - HOUR),
      office_id: 'o1',
      content_revision: 1,
      state: 'Published',
      review: null,
      approval: null,
      published_at: iso(now - HOUR),
      published_by_user_id: 'u',
      withdrawal_reason: null,
      superseded_by: null,
      legacy_origin: null,
    };
    const content = {
      office_id: 'o1',
      authority: 'MDRRMO',
      authority_source: 'x',
      audience: 'municipality_public',
      community_ids: [],
      body: 'Synthetic.',
      protective_action: 'Synthetic.',
      assistance: 'Synthetic.',
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(now - HOUR),
      expires_at: iso(now + 5 * HOUR),
      push_text: 'Synthetic push',
      sms_text: 'unused',
    };
    const adv = (id: string, title: string, level: string) => ({ ...base, id, advisory_id: id, content: { ...content, title, level } });
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories')
        return {
          status: 200,
          body: {
            items: [adv('d1', 'TEST synthetic danger one', 'danger'), adv('w1', 'TEST synthetic warning one', 'warning')],
            next_cursor: null,
          },
        };
      return undefined;
    });
    await t.settle(() => t.text().includes('TEST synthetic warning one'));
    const figs = Array.from(t.body.querySelectorAll('.bfigs .bfig'));
    expect(figs.map((f) => f.querySelector('a')?.getAttribute('href') ?? null)).toEqual([
      '/sakuna/advisories-and-alerts?level=danger',
      '/sakuna/advisories-and-alerts?level=warning',
      null,
    ]);
    await t.harness.navigateByUrl('/sakuna/advisories-and-alerts?level=danger');
    await t.settle(() => t.text().includes('Showing Danger advisories only.') && !t.text().includes('TEST synthetic warning one'));
    expect(t.text()).toContain('TEST synthetic danger one');
    t.body.querySelector<HTMLButtonElement>('main p.bnote button')!.click();
    await t.settle(() => t.text().includes('TEST synthetic warning one') && !TestBed.inject(Router).url.includes('level='));
    expect(t.text()).not.toContain('Showing Danger advisories only.');
  });

  it('E2E (11 Dec 2026): History shows a withdrawn advisory as withdrawn, with its time, never a countdown or "ended"', async () => {
    const now = Date.now(),
      withdrawnAt = iso(now - 2 * HOUR),
      drillWithdrawnAt = iso(now - 30 * HOUR);
    const content = (title: string, issued: number, expires: number) => ({
      office_id: 'o1',
      title,
      authority: 'MDRRMO',
      authority_source: 'x',
      level: 'warning',
      audience: 'municipality_public',
      community_ids: [],
      body: 'Synthetic.',
      protective_action: 'Synthetic action.',
      assistance: 'Synthetic help.',
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(issued),
      expires_at: iso(expires),
      push_text: 'Synthetic push',
      sms_text: 'unused',
    });
    const row = (id: string, state: string, c: ReturnType<typeof content>) => ({
      id,
      version: 4,
      created_at: iso(now - 50 * HOUR),
      updated_at: iso(now - HOUR),
      advisory_id: id,
      office_id: 'o1',
      content: c,
      content_revision: 1,
      state,
      review: null,
      approval: null,
      published_at: iso(now - 40 * HOUR),
      published_by_user_id: 'u',
      withdrawal_reason: state === 'Withdrawn' ? 'Sample reason' : null,
      superseded_by: null,
      legacy_origin: null,
    });
    // Withdrawn while its times still ran (it would "end in 14 h"), withdrawn and since expired, and one that simply expired.
    const live = row('w1', 'Withdrawn', content('TEST synthetic withdrawn advisory', now - 3 * HOUR, now + 14 * HOUR));
    const drill = row('w2', 'Withdrawn', content('TEST synthetic advisory drill', now - 48 * HOUR, now - 20 * HOUR));
    const old = row('e1', 'Published', content('TEST synthetic expired advisory', now - 48 * HOUR, now - 10 * HOUR));
    const entry = (id: string, action: string, at: string) => ({
      id: 'h-' + id,
      advisory_id: id,
      action,
      reason: 'Sample',
      recorded_at: at,
    });
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [live, drill, old], next_cursor: null } };
      const history = /^\/staff\/alert-advisories\/(\w+)\/history$/.exec(c.path)?.[1];
      if (history === 'w1')
        return {
          status: 200,
          body: {
            items: [entry('w1', 'publish', iso(now - 3 * HOUR)), entry('w1', 'withdraw', withdrawnAt)],
            next_cursor: null,
            withheld_scopes: false,
          },
        };
      if (history === 'w2')
        return { status: 200, body: { items: [entry('w2', 'withdraw', drillWithdrawnAt)], next_cursor: null, withheld_scopes: false } };
      return undefined;
    });
    await t.settle(() => t.text().includes('All quiet'));
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-board-tabs button'))
      .find((b) => b.textContent!.includes('History'))!
      .click();
    await t.settle(
      () =>
        t.body.querySelectorAll('.alist tbody tr').length === 3 &&
        t.text().includes('Withdrawn ' + dateTime(drillWithdrawnAt)) &&
        t.text().includes('Withdrawn ' + dateTime(withdrawnAt)),
    );
    expect(Array.from(t.body.querySelectorAll('.alist th')).map((h) => h.textContent!.trim())[4]).toBe('Ended');
    // The list's Ended column: when each was withdrawn, or when it ended.
    const ended = (title: string) =>
      Array.from(t.body.querySelectorAll('.alist tbody tr'))
        .find((r) => r.textContent!.includes(title))!
        .querySelectorAll('td')[4]
        .textContent!.trim();
    expect(ended('TEST synthetic withdrawn advisory')).toBe('Withdrawn ' + dateTime(withdrawnAt));
    expect(ended('TEST synthetic advisory drill')).toBe('Withdrawn ' + dateTime(drillWithdrawnAt));
    expect(ended('TEST synthetic expired advisory')).toBe('Ended ' + dateTime(old.content.expires_at));
    expect(t.text()).not.toContain('ends in');
    // Edge matrix O11 (25 Dec 2026): the one that ended last is first, whatever its level or its planned end.
    const order = [
      ['TEST synthetic withdrawn advisory', withdrawnAt],
      ['TEST synthetic advisory drill', drillWithdrawnAt],
      ['TEST synthetic expired advisory', old.content.expires_at],
    ]
      .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
      .map((x) => x[0]);
    expect(Array.from(t.body.querySelectorAll('.alist tbody tr .at')).map((x) => x.textContent)).toEqual(order);
  });

  it('Edge matrix O11 (25 Dec 2026): History starts with the advisory that ended last, not the most serious one', async () => {
    const now = Date.now();
    const row = (id: string, title: string, level: string, ended: number) => ({
      id,
      version: 2,
      state: 'Published',
      office_id: 'o1',
      content_revision: 1,
      published_at: iso(now - 90 * HOUR),
      content: {
        office_id: 'o1',
        title,
        authority: 'MDRRMO',
        level,
        audience: 'municipality_public',
        community_ids: [],
        body: 'Synthetic.',
        issued_at: iso(now - 90 * HOUR),
        expires_at: iso(ended),
      },
    });
    const items = [
      row('a', 'TEST old danger', 'danger', now - 60 * HOUR),
      row('b', 'TEST newest information', 'info', now - 2 * HOUR),
      row('c', 'TEST middle warning', 'warning', now - 30 * HOUR),
    ];
    const t = await open('/sakuna/advisories-and-alerts?view=history', (c) =>
      c.path === '/staff/alert-advisories' ? { status: 200, body: { items, next_cursor: null } } : undefined,
    );
    await t.settle(() => t.body.querySelectorAll('.alist tbody tr').length === 3);
    expect(Array.from(t.body.querySelectorAll('.alist tbody tr .at')).map((x) => x.textContent)).toEqual([
      'TEST newest information',
      'TEST middle warning',
      'TEST old danger',
    ]);
  });

  /** `total` advisories an hour apart, n1 the oldest: all ended but the newest, paged as the server does, oldest first. */
  const manyAdvisories = (total: number) => {
    const now = Date.now(),
      at = (n: number) => now - (total - n) * HOUR;
    const rows = Array.from({ length: total }, (_, i) => i + 1).map((n) => ({
      id: 'n' + n,
      version: 1,
      // Every tenth one was withdrawn, so its end is read from its history.
      state: n % 10 === 5 ? 'Withdrawn' : 'Published',
      office_id: 'o1',
      content_revision: 1,
      published_at: iso(at(n) - 2 * HOUR),
      updated_at: iso(at(n)),
      content: {
        office_id: 'o1',
        title: 'TEST advisory ' + n,
        authority: 'MDRRMO',
        level: 'info',
        audience: 'municipality_public',
        community_ids: [],
        body: 'Synthetic.',
        issued_at: iso(at(n) - 2 * HOUR),
        expires_at: iso(n === total ? now + HOUR : at(n)),
      },
    }));
    return (c: Call) => {
      if (c.path === '/staff/alert-advisories') {
        const q = new URLSearchParams(c.search),
          from = Number(q.get('cursor') ?? 0),
          to = from + Math.min(50, Number(q.get('limit') ?? 25));
        return { status: 200, body: { items: rows.slice(from, to), next_cursor: to < total ? String(to) : null } };
      }
      const id = /^\/staff\/alert-advisories\/(n\d+)\/history$/.exec(c.path)?.[1];
      if (id) {
        const items = [{ id: 'h' + id, advisory_id: id, action: 'withdraw', reason: 'Sample', recorded_at: iso(at(Number(id.slice(1)))) }];
        return { status: 200, body: { items, next_cursor: null, withheld_scopes: false } };
      }
      return undefined;
    };
  };

  for (const total of [126, 600])
    it(
      'Advisories (25 Dec 2026): with ' +
        total +
        ' on record the newest is live, History starts with the latest, and the oldest can be reached',
      async () => {
        const t = await open('/sakuna/advisories-and-alerts', manyAdvisories(total));
        const titles = () => Array.from(t.body.querySelectorAll('.alist tbody tr .at')).map((x) => x.textContent),
          range = () => t.body.querySelector('.alist app-pager .range')?.textContent ?? '',
          router = TestBed.inject(Router);
        await t.settle(() => titles().length === 1);
        expect(titles()).toEqual(['TEST advisory ' + total]);
        await t.harness.navigateByUrl('/sakuna/advisories-and-alerts?view=history');
        await t.settle(() => titles().length === 20 && api.calls.filter((c) => c.path.endsWith('/history')).length === 2);
        expect(titles()).toEqual(Array.from({ length: 20 }, (_, i) => 'TEST advisory ' + (total - 1 - i)));
        expect(range()).toBe('1–20 of ' + (total - 1));
        // The next page is in the address, for Back from an advisory and a reload.
        t.body.querySelector<HTMLButtonElement>('.alist app-pager button:not(.back)')!.click();
        await t.settle(() => router.url === '/sakuna/advisories-and-alerts?view=history&page=2');
        expect(titles()[0]).toBe('TEST advisory ' + (total - 21));
        // An old one is found by its title, from the first page of what matches.
        const box = t.body.querySelector<HTMLInputElement>('.alist app-table-search input')!;
        box.value = 'advisory 3';
        box.dispatchEvent(new Event('input'));
        await t.settle(() => router.url === '/sakuna/advisories-and-alerts?view=history&q=advisory%203');
        expect(titles()[0]).toBe('TEST advisory ' + (total === 600 ? 399 : 39));
        box.value = 'nothing like it';
        box.dispatchEvent(new Event('input'));
        await t.settle(() => titles().length === 0);
        expect(t.text()).toContain('No advisory here has “nothing like it” in its title.');
        // Straight to the last page, as a copied link opens it: the very first advisory.
        const last = Math.ceil((total - 1) / 20);
        await t.harness.navigateByUrl('/sakuna/advisories-and-alerts?view=history&page=' + last);
        await t.settle(() => titles().at(-1) === 'TEST advisory 1');
        expect(router.url).toBe('/sakuna/advisories-and-alerts?view=history&page=' + last);
      },
    );

  it('Advisories (25 Dec 2026): a page past the last one opens the last one, and a short list has no search or pages', async () => {
    const t = await open('/sakuna/advisories-and-alerts?view=history&page=9', manyAdvisories(30));
    const titles = () => Array.from(t.body.querySelectorAll('.alist tbody tr .at')).map((x) => x.textContent);
    await t.settle(() => TestBed.inject(Router).url === '/sakuna/advisories-and-alerts?view=history&page=2');
    expect(titles()).toHaveLength(9);
    expect(titles().at(-1)).toBe('TEST advisory 1');
    await t.harness.navigateByUrl('/sakuna/advisories-and-alerts');
    await t.settle(() => titles().length === 1);
    expect(t.body.querySelector('.alist app-table-search')).toBeNull();
  });

  /** Barangay Tawad staff with View on advisories: the server gives them only the advisories that go to Tawad alone. */
  let town: unknown[] | null = [];
  const openAsTawad = (url: string, items: unknown[]) => {
    const me: StaffMe = structuredClone(STAFF_ME.tawad1);
    me.person.tabs['sakuna'].subs.push('advisories-and-alerts');
    me.person.tabs['sakuna'].items['Advisories & alerts'] = ['View'];
    me.sidebar.find((x) => x.key === 'sakuna')!.subs.push({ label: 'Advisories & alerts', slug: 'advisories-and-alerts' });
    return open(
      url,
      (c) => {
        if (c.path === '/staff/me') return { status: 200, body: me };
        if (c.path === '/staff/alert-advisories') return { status: 200, body: { items, next_cursor: null } };
        if (c.path === '/public/alert-feed')
          return town
            ? { status: 200, body: { items: town, next_cursor: null, server_time: iso(Date.now()), complete_population: 'unknown' } }
            : { status: 503, body: { error: { code: 'UNAVAILABLE', message: 'x' } } };
        return undefined;
      },
      'tawad1',
    );
  };

  it('Edge matrix M8 (25 Dec 2026): staff limited to Tawad never read that no advisory is in effect', async () => {
    const t = await openAsTawad('/sakuna/advisories-and-alerts', []);
    await t.settle(() => t.text().includes('No advisory only for Barangay Tawad is live'));
    expect(t.text()).toContain('What the whole municipality is told now is in the card below.');
    expect(t.text()).not.toContain('No advisory is in effect');
    expect(t.text()).not.toContain('All quiet');
  });

  it('26 Dec 2026: staff limited to Tawad read the advisories for the whole municipality that are in effect, and nothing else of them', async () => {
    const now = Date.now(),
      one = (id: string, over: object) => ({
        id,
        state: 'current',
        title: 'Synthetic ' + id,
        body: 'Synthetic words.',
        protective_action: 'Synthetic action.',
        assistance: null,
        authority: 'MDRRMO',
        source_url: null,
        issued_at: iso(now - HOUR),
        expires_at: iso(now + HOUR),
        level: 'warning',
        ...over,
      });
    town = [one('storm surge', { level: 'danger' }), one('old one', { state: 'expired' }), one('school day', { level: 'info' })];
    const t = await openAsTawad('/sakuna/advisories-and-alerts', []);
    await t.settle(() => t.text().includes('Synthetic storm surge'));
    const card = t.body.querySelector('app-town-advisories')!;
    expect(Array.from(card.querySelectorAll('summary b')).map((b) => b.textContent)).toEqual([
      'Synthetic storm surge',
      'Synthetic school day',
    ]);
    expect(card.textContent).toContain('What to do');
    expect(card.textContent).not.toContain('Synthetic old one');
    expect(card.querySelectorAll('a')).toHaveLength(0);
  });

  it('26 Dec 2026: when that list can’t be read, the card says there may be one, never "none"', async () => {
    town = null;
    const t = await openAsTawad('/sakuna/advisories-and-alerts', []);
    await t.settle(() => t.text().includes('Couldn’t be read, so there may be one in effect.'));
    expect(t.text()).not.toContain('None is in effect now.');
    town = [];
    t.body.querySelector<HTMLButtonElement>('app-town-advisories button')!.click();
    await t.settle(() => t.text().includes('None is in effect now.'));
  });

  it('Edge matrix M8 and M11 (25 Dec 2026): with one live, the board says what the list leaves out and that it doesn’t follow the barangay at the top', async () => {
    const now = Date.now();
    const content = {
      office_id: 'o1',
      title: 'TEST synthetic Tawad advisory',
      authority: 'MDRRMO',
      level: 'warning',
      audience: 'communities',
      community_ids: ['c1'],
      body: 'Synthetic.',
      issued_at: iso(now - HOUR),
      expires_at: iso(now + HOUR),
    };
    const row = { id: 'd1', version: 1, state: 'Published', office_id: 'o1', content_revision: 1, published_at: iso(now - HOUR), content };
    // Asking for another level than the one live doesn't read as none for the town either.
    const t = await openAsTawad('/sakuna/advisories-and-alerts?level=danger', [row]);
    await t.settle(() => t.text().includes('No Danger advisory that goes only to Barangay Tawad is in effect.'));
    expect(t.text()).toContain('Listed here: the advisories that go to Barangay Tawad and nowhere else.');
    // M11: the barangay chosen at the top doesn't change this page, and it says so.
    expect(t.text()).not.toContain('this page doesn’t filter by barangay');
    TestBed.inject(AccessService).scopeFilter.set('Tawad');
    await t.settle(() => t.text().includes('All your barangays: this page doesn’t filter by barangay'));
  });

  it('E2E round 9 (11 Dec 2026): History shows no level on a withdrawn advisory, and its time line names when it was withdrawn', async () => {
    const now = Date.now(),
      withdrawnAt = iso(now - 2 * HOUR);
    const content = (title: string, expires: number) => ({
      office_id: 'o1',
      title,
      authority: 'MDRRMO',
      authority_source: 'x',
      level: 'warning',
      audience: 'municipality_public',
      community_ids: [],
      body: 'Synthetic.',
      protective_action: 'Synthetic action.',
      assistance: 'Synthetic help.',
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(now - 48 * HOUR),
      expires_at: iso(expires),
      push_text: 'Synthetic push',
      sms_text: 'unused',
    });
    const row = (id: string, state: string, c: ReturnType<typeof content>) => ({
      id,
      version: 4,
      created_at: iso(now - 50 * HOUR),
      updated_at: iso(now - HOUR),
      advisory_id: id,
      office_id: 'o1',
      content: c,
      content_revision: 1,
      state,
      review: null,
      approval: null,
      published_at: iso(now - 40 * HOUR),
      published_by_user_id: 'u',
      withdrawal_reason: state === 'Withdrawn' ? 'Sample reason' : null,
      superseded_by: null,
      legacy_origin: null,
    });
    // The server lists the earlier one first; the board shows the one that ended last first (edge matrix O11).
    const later = row('w1', 'Withdrawn', content('TEST synthetic later withdrawn advisory', now + 14 * HOUR));
    const first = row('w2', 'Withdrawn', content('TEST synthetic first withdrawn advisory', now - 20 * HOUR));
    const old = row('e1', 'Published', content('TEST synthetic expired advisory', now - 10 * HOUR));
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [first, later, old], next_cursor: null } };
      const id = /^\/staff\/alert-advisories\/(\w+)\/history$/.exec(c.path)?.[1];
      if (id === 'w1' || id === 'w2')
        return {
          status: 200,
          body: {
            items: [
              {
                id: 'h-' + id,
                advisory_id: id,
                action: 'withdraw',
                reason: 'Sample',
                recorded_at: id === 'w2' ? withdrawnAt : iso(now - HOUR),
              },
            ],
            next_cursor: null,
            withheld_scopes: false,
          },
        };
      return undefined;
    });
    await t.settle(() => t.text().includes('All quiet'));
    Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-board-tabs button'))
      .find((b) => b.textContent!.includes('History'))!
      .click();
    await t.settle(
      () =>
        t.body.querySelectorAll('.alist tbody tr').length === 3 &&
        t.text().includes('Withdrawn ' + dateTime(withdrawnAt)) &&
        t.text().includes('Withdrawn ' + dateTime(iso(now - HOUR))),
    );
    // Each withdrawn advisory's time is asked for, once.
    const asked = api.calls.filter((c) => c.path.endsWith('/history')).map((c) => c.path);
    expect([...asked].sort()).toEqual(['/staff/alert-advisories/w1/history', '/staff/alert-advisories/w2/history']);
    const line = (title: string) => Array.from(t.body.querySelectorAll('.alist tbody tr')).find((r) => r.textContent!.includes(title))!;
    const cells = (title: string) => Array.from(line(title).querySelectorAll('td')).map((c) => c.textContent!.trim());
    for (const title of ['TEST synthetic first withdrawn advisory', 'TEST synthetic later withdrawn advisory']) {
      expect(cells(title)[1]).toBe('–');
      expect(line(title).querySelector('.tone-warning, .tone-danger, .tone-info')).toBeNull();
      expect(cells(title)[2]).toBe('Withdrawn');
    }
    // One that simply expired keeps its level.
    expect(cells('TEST synthetic expired advisory')[1]).toBe('Warning');
    expect(cells('TEST synthetic first withdrawn advisory')[4]).toBe('Withdrawn ' + dateTime(withdrawnAt));
    // The first row is the one that ended last, and the last row the one that ended first.
    expect(Array.from(t.body.querySelectorAll('.alist tbody tr .at')).map((x) => x.textContent)).toEqual([
      'TEST synthetic later withdrawn advisory',
      'TEST synthetic first withdrawn advisory',
      'TEST synthetic expired advisory',
    ]);
  });

  it('QA-04 H2: Advisories without an advisory office says so, never that nothing is reaching residents', async () => {
    const t = await open(
      '/sakuna/advisories-and-alerts',
      (c) => {
        if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [], next_cursor: null } };
        if (c.path === '/staff/alert-context')
          return { status: 200, body: { offices: [], barangays: [], provider: 'unavailable', server_time: iso(Date.now()), notice: '' } };
        return undefined;
      },
      'viewer',
    );
    await t.settle(() => t.text().includes('Why is this queue empty?'));
    // The banner says only what the page is for; the empty list says why it is empty.
    expect(t.text()).toContain('shows only records from the offices assigned to you, and you have none yet');
    expect(t.text()).not.toContain('No advisory is reaching residents');
    expect(t.text()).not.toContain('No advisory is in effect');
    // Nobody sets their own office (26 Dec 2026): whom to ask, and for what.
    expect(t.text()).toContain('Ask the Super Admin to set your office for Advisories & alerts, in Admin users under Offices.');
    expect(t.body.querySelectorAll('.bfigs .bfig').length).toBe(0);
  });

  it('Board Adv-B: Live now with nothing in effect is a quiet board whose quick actions all lead somewhere', async () => {
    const now = Date.now();
    const draft = {
      id: 'd1',
      version: 1,
      state: 'Draft',
      office_id: 'o1',
      content_revision: 1,
      published_at: null,
      content: {
        office_id: 'o1',
        title: 'TEST synthetic draft',
        authority: 'MDRRMO',
        level: 'info',
        audience: 'municipality_public',
        community_ids: [],
        body: 'Synthetic.',
        issued_at: iso(now),
        expires_at: iso(now + HOUR),
      },
    };
    const t = await open('/sakuna/advisories-and-alerts', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [draft], next_cursor: null } };
      if (c.path === '/staff/alert-context')
        return {
          status: 200,
          body: {
            offices: [{ id: 'o1', name: 'Sample office' }],
            barangays: [],
            provider: 'unavailable',
            server_time: iso(now),
            notice: '',
          },
        };
      return undefined;
    });
    await t.settle(() => t.text().includes('All quiet · 0 advisories live'));
    expect(t.text()).toContain('No advisory is in effect');
    const acts = Array.from(t.body.querySelectorAll<HTMLElement>('.qacts .qact'));
    expect(acts.map((a) => a.querySelector('b')!.textContent)).toEqual(['Write an advisory', 'Approvals', 'History', 'Audiences']);
    expect(acts[0].getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose');
    // Connected modules (23 Dec 2026): Audiences in place of an empty Print; with nothing live there is no Print at all.
    expect(acts[3].getAttribute('href')).toBe('/sakuna/advisories-and-alerts/audiences');
    expect(t.text()).not.toContain('Print live advisories');
    expect(acts[1].textContent).toContain('1 waiting');
    expect(acts[2].textContent).toContain('0 past advisories');
    expect(t.body.querySelector('.qhero app-icon')).not.toBeNull();
    (acts[1] as HTMLButtonElement).click();
    await t.settle(() => t.text().includes('TEST synthetic draft'));
    expect(t.body.querySelector('.quiet')).toBeNull();
  });

  it('FI-37 and test matrix F1.3 (24 Dec 2026): the view is in the address, Approvals splits by next step, and open follow-ups are counted with a link', async () => {
    const now = Date.now();
    const content = (title: string) => ({
      office_id: 'o1',
      title,
      authority: 'MDRRMO',
      authority_source: 'x',
      level: 'warning',
      audience: 'communities',
      community_ids: ['c1'],
      body: 'Synthetic.',
      protective_action: null,
      assistance: null,
      assistance_source: 'x',
      source_url: null,
      issued_at: iso(now - HOUR),
      expires_at: iso(now + 5 * HOUR),
      push_text: 'Synthetic push',
      sms_text: 'unused',
    });
    const row = (id: string, state: string, title: string) => ({
      id,
      version: 2,
      created_at: iso(now - 3 * HOUR),
      updated_at: iso(now - HOUR),
      advisory_id: id,
      office_id: 'o1',
      content: content(title),
      content_revision: 1,
      state,
      review: null,
      approval: null,
      published_at: null,
      published_by_user_id: null,
      withdrawal_reason: state === 'Withdrawn' ? 'Sample reason' : null,
      superseded_by: null,
      legacy_origin: null,
    });
    const rows = [
      row('d1', 'Draft', 'TEST synthetic draft to review'),
      row('r1', 'In_review', 'TEST synthetic reviewed one'),
      row('p1', 'Approved', 'TEST synthetic approved one'),
      row('w1', 'Withdrawn', 'TEST synthetic withdrawn with a follow-up'),
    ];
    const t = await open('/sakuna/advisories-and-alerts?view=approvals&step=approve', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: rows, next_cursor: null } };
      if (c.path === '/staff/alert-advisories/w1/followups')
        return {
          status: 200,
          body: {
            items: [
              { id: 't1', community_id: 'c1', state: 'open', due_on: '2020-01-01', finding: 'x', action: 'x' },
              { id: 't2', community_id: 'c1', state: 'open', due_on: '2999-01-01', finding: 'x', action: 'x' },
              { id: 't3', community_id: 'c1', state: 'completed', due_on: '2020-01-01', finding: 'x', action: 'x' },
            ],
            next_cursor: null,
          },
        };
      if (/^\/staff\/alert-advisories\/\w+\/followups$/.test(c.path)) return { status: 200, body: { items: [], next_cursor: null } };
      return undefined;
    });
    await t.settle(() => t.text().includes('TEST synthetic reviewed one') && t.text().includes('Open follow-ups'));
    // The address chose Approvals and its To approve step: only the reviewed one shows.
    expect(t.text()).not.toContain('TEST synthetic draft to review');
    expect(t.text()).not.toContain('TEST synthetic approved one');
    const chips = Array.from(t.body.querySelectorAll<HTMLButtonElement>('.steps .stepchip')).map((b) =>
      b.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(chips).toEqual(['All 3', 'To review 1', 'To approve 1', 'To publish 1']);
    t.body.querySelectorAll<HTMLButtonElement>('.steps .stepchip')[3].click();
    // The address follows the step once the router has moved, a moment after the list changes.
    await t.settle(() => t.text().includes('TEST synthetic approved one') && TestBed.inject(Router).url.includes('step=publish'));
    expect(t.text()).not.toContain('TEST synthetic reviewed one');
    // The withdrawn advisory's two open follow-ups (one overdue) are counted in the banner, which opens their list.
    const fig = Array.from(t.body.querySelectorAll('.bfigs .bfig')).find((x) => x.textContent!.includes('Open follow-ups'))!;
    expect(fig.textContent!.replace(/\s+/g, ' ').trim()).toBe('Open follow-ups, 1 overdue2');
    expect(fig.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts?view=followups');
    // Matrix S S2.13: the tab counts advisories, the banner counts follow-ups; one word, one number on the screen.
    const tab = Array.from(t.body.querySelectorAll<HTMLButtonElement>('app-board-tabs button')).find((b) =>
      b.textContent!.includes('Needs follow-up'),
    )!;
    // The count sits in its own span, set apart by the bar's gap (no space in the text).
    const count = tab.querySelector('.n')!.textContent!.trim();
    expect(count).toBe('1');
    expect(tab.textContent!.replace(/\s+/g, ' ').trim()).toBe('Needs follow-up' + count);
    expect(Array.from(t.body.querySelectorAll('app-board-tabs button')).some((b) => b.textContent!.includes('Follow-ups'))).toBe(false);
    tab.click();
    await t.settle(
      () => t.text().includes('TEST synthetic withdrawn with a follow-up') && TestBed.inject(Router).url.includes('view=followups'),
    );
    expect(t.text()).toContain('2 open · 1 overdue');
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/coverage/w1?step=Follow-up');
  });

  it('28 Dec 2026: an advisory that went out first waits under Needs follow-up until somebody creates it', async () => {
    const now = Date.now();
    const row = (id: string, title: string, expires: number) => ({
      id,
      version: 2,
      state: 'Published',
      office_id: 'o1',
      content_revision: 1,
      published_at: iso(now - HOUR),
      publication: {
        audience_fingerprint: 'f',
        recipient_count: 3,
        captured_at: iso(now - HOUR),
        source: 'publish',
        followup_needed: [{ community_id: 'c1', residents: 14 }],
      },
      content: {
        office_id: 'o1',
        title,
        authority: 'MDRRMO',
        level: 'warning',
        audience: 'communities',
        community_ids: ['c1'],
        body: 'Synthetic.',
        issued_at: iso(now - 2 * HOUR),
        expires_at: iso(expires),
      },
    });
    const t = await open('/sakuna/advisories-and-alerts?view=followups', (c) => {
      if (c.path === '/staff/alert-advisories')
        return {
          status: 200,
          body: {
            items: [row('a1', 'TEST synthetic went out first', now + HOUR), row('a2', 'TEST synthetic over', now - HOUR)],
            next_cursor: null,
          },
        };
      if (/^\/staff\/alert-advisories\/\w+\/followups$/.test(c.path)) return { status: 200, body: { items: [], next_cursor: null } };
      return undefined;
    });
    await t.settle(() => t.text().includes('TEST synthetic went out first'));
    expect(t.text()).toContain('1 to create');
    // One that is over has nobody left to tell.
    expect(t.text()).not.toContain('TEST synthetic over');
    const fig = Array.from(t.body.querySelectorAll('.bfigs .bfig')).find((x) => x.textContent!.includes('Open follow-ups'))!;
    expect(fig.textContent!.replace(/\s+/g, ' ').trim()).toBe('Open follow-ups, 1 to create1');
    expect(t.hrefs()).toContain('/sakuna/advisories-and-alerts/coverage/a1?step=Follow-up&for=c1');
  });

  it('WA3 (25 Dec 2026): To approve lists the advisory I reviewed and leaves out only the ones I wrote', async () => {
    const now = Date.now(),
      me = STAFF_ME.sa.person.id;
    const row = (id: string, title: string, reviewer: string) => ({
      id,
      version: 2,
      advisory_id: id,
      state: 'In_review',
      office_id: 'o1',
      content_revision: 1,
      published_at: null,
      review: { content_revision: 1, acting_person_id: reviewer, recorded_at: iso(now - HOUR) },
      approval: null,
      content: {
        office_id: 'o1',
        title,
        authority: 'MDRRMO',
        level: 'warning',
        audience: 'municipality_public',
        community_ids: [],
        body: 'Synthetic.',
        issued_at: iso(now - 2 * HOUR),
        expires_at: iso(now + 5 * HOUR),
      },
    });
    const items = [
      row('r1', 'TEST advisory I reviewed', me),
      row('r2', 'TEST advisory I wrote', 'someone-else'),
      row('r3', 'TEST advisory I wrote, by its history', 'someone-else'),
    ];
    const t = await open('/sakuna/advisories-and-alerts?view=approvals&step=approve', (c) => {
      if (c.path === '/staff/alert-advisories') return { status: 200, body: { items, next_cursor: null } };
      const of = /^\/staff\/alert-advisories\/(r\d)(\/history)?$/.exec(c.path),
        advisory = items.find((x) => x.id === of?.[1]);
      if (!of || !advisory) return undefined;
      // r3 stands for an older server: the advisory doesn't say who wrote it, its history does.
      if (!of[2]) return { status: 200, body: { advisory, ...(advisory.id === 'r3' ? {} : { written_by_me: advisory.id === 'r2' }) } };
      return {
        status: 200,
        body: {
          items: [{ id: 'h1', action: 'create', acting_person_id: me, reason: '', recorded_at: iso(now - 2 * HOUR), snapshot: advisory }],
          next_cursor: null,
          withheld_scopes: false,
        },
      };
    });
    await t.settle(() => t.text().includes('2 you wrote are left out: someone else approves them.'));
    expect(Array.from(t.body.querySelectorAll('.alist tbody .at')).map((x) => x.textContent!.trim())).toEqual(['TEST advisory I reviewed']);
    const chips = Array.from(t.body.querySelectorAll('.steps .stepchip')).map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(chips).toEqual(['All 3', 'To review 0', 'To approve 1', 'To publish 0']);
  });

  it('Edge matrix Q8 (25 Dec 2026): a draft past its end time says to change its dates and is not counted as waiting', async () => {
    const now = Date.now();
    const row = (id: string, state: string, title: string, expires: number) => ({
      id,
      version: 1,
      state,
      office_id: 'o1',
      content_revision: 1,
      published_at: null,
      content: {
        office_id: 'o1',
        title,
        authority: 'MDRRMO',
        level: 'info',
        audience: 'municipality_public',
        community_ids: [],
        body: 'Synthetic.',
        issued_at: iso(now - 5 * HOUR),
        expires_at: iso(expires),
      },
    });
    const items = [
      row('d1', 'Draft', 'TEST draft still in time', now + HOUR),
      row('d2', 'Draft', 'TEST draft past its end', now - HOUR),
      row('p1', 'Approved', 'TEST approved past its end', now - 2 * HOUR),
    ];
    const t = await open('/sakuna/advisories-and-alerts?view=approvals', (c) =>
      c.path === '/staff/alert-advisories' ? { status: 200, body: { items, next_cursor: null } } : undefined,
    );
    await t.settle(() => t.body.querySelectorAll('.alist tbody tr').length === 3);
    const statusOf = (title: string) =>
      Array.from(t.body.querySelectorAll('.alist tbody tr'))
        .find((r) => r.textContent!.includes(title))!
        .querySelectorAll('td')[2]
        .textContent!.trim();
    expect(statusOf('TEST draft still in time')).toBe('Draft');
    expect(statusOf('TEST draft past its end')).toBe('Expired, change the dates');
    expect(statusOf('TEST approved past its end')).toBe('Expired, change the dates');
    expect(t.text()).toContain('2 ended before they were published, so they aren’t counted as waiting. Open each one to change its dates.');
    const chips = Array.from(t.body.querySelectorAll<HTMLButtonElement>('.steps .stepchip'));
    expect(chips.map((b) => b.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['All 3', 'To review 1', 'To approve 0', 'To publish 0']);
    const tab = Array.from(t.body.querySelectorAll('app-board-tabs button')).find((b) => b.textContent!.includes('Approvals'))!;
    expect(tab.querySelector('.n')!.textContent!.trim()).toBe('1');
    chips[1].click();
    await t.settle(() => t.body.querySelectorAll('.alist tbody tr').length === 1);
    expect(t.text()).toContain('TEST draft still in time');
  });

  it('Edge check R2 (25 Dec 2026): a follow-up falls overdue on a board left open past midnight, with no reload', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime(new Date('2026-12-24T15:59:45Z')); // 24 Dec, 11:59:45 PM in Milagros
      const now = Date.now();
      const live = {
        id: 'a1',
        version: 1,
        state: 'Published',
        office_id: 'o1',
        content_revision: 1,
        published_at: iso(now - HOUR),
        content: {
          office_id: 'o1',
          title: 'TEST synthetic live advisory',
          authority: 'MDRRMO',
          level: 'info',
          audience: 'municipality_public',
          community_ids: [],
          body: 'Synthetic.',
          issued_at: iso(now - HOUR),
          expires_at: iso(now + 24 * HOUR),
        },
      };
      const task = { id: 't1', community_id: 'c1', state: 'open', due_on: '2026-12-24', finding: 'x', action: 'x' };
      let reads = 0;
      const t = await open('/sakuna/advisories-and-alerts', (c) => {
        if (c.path === '/staff/alert-advisories') return { status: 200, body: { items: [live], next_cursor: null } };
        if (c.path === '/staff/alert-advisories/a1/followups') {
          reads++;
          return { status: 200, body: { items: [task], next_cursor: null } };
        }
        return undefined;
      });
      const figure = () =>
        Array.from(t.body.querySelectorAll('.bfigs .bfig'))
          .find((x) => x.textContent!.includes('Open follow-ups'))
          ?.textContent!.replace(/\s+/g, ' ')
          .trim() ?? '';
      await t.settle(() => figure() !== '');
      expect(figure()).toBe('Open follow-ups1');
      const before = reads;
      vi.advanceTimersByTime(30_000);
      await t.settle(() => figure().includes('overdue'));
      expect(figure()).toBe('Open follow-ups, 1 overdue1');
      expect(reads).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('QA-04 L7: the advisory composer opens only with Edit advisory, even by typed address', async () => {
    const t = await open('/sakuna/advisories-and-alerts/compose', () => undefined, 'viewer');
    expect(TestBed.inject(Router).url).toBe('/no-access');
    expect(t.text()).not.toContain('Advisory office');
  });

  it('QA-04 L1: Hotlines without the Coordination directory does not call the staff contact list', async () => {
    const now = Date.now();
    const t = await open(
      '/sakuna/hotlines',
      (c) => {
        if (c.path === '/coordination-contacts')
          return {
            status: 200,
            body: { availability: 'available', next_cursor: null, server_time: iso(now), valid_until: iso(now + 30_000), items: [] },
          };
        if (c.path === '/hotlines') return { status: 200, body: { items: [], notice: 'x' } };
        return undefined;
      },
      'viewer',
    );
    await t.settle(() => t.text().includes('You are seeing the contacts residents see in the app.'));
    expect(api.calls.filter((c) => c.path === '/staff/coordination-context' || c.path === '/staff/coordination-contacts')).toEqual([]);
  });

  it('Evacuation centers: one card per center profile, with the readiness count and the Places used meter', async () => {
    const profile = (id: string, name: string, status: string, cap: number) => ({
      id,
      version: 1,
      created_at: iso(0),
      updated_at: iso(0),
      state: {
        profile: {
          name,
          barangay_id: 'b-tawad',
          address: '',
          manager: '',
          contact: '',
          reported_capacity: cap,
          reported_status: status,
          latitude: null,
          longitude: null,
          location_source: '',
          source_evidence: '',
        },
        content_revision: 1,
        supplied_by: null,
        supplied_at: iso(0),
        sample_origin: false,
        sharing: null,
      },
      sharing_current: false,
      location_review: 'unconfirmed',
      operational_authority: 'unavailable',
      server_time: iso(0),
    });
    const t = await open('/sakuna/evacuation-centres', (c) => {
      if (c.path === '/staff/centre-profiles')
        return {
          status: 200,
          body: {
            items: [profile('c1', 'TEST Center One', 'Open', 200), profile('c2', 'TEST Center Two', 'Standby', 100)],
            next_cursor: null,
          },
        };
      if (c.path === '/barangays') return { status: 200, body: { items: [{ id: 'b-tawad', name: 'Tawad' }] } };
      if (c.path === '/staff/centre-readiness-centres')
        return {
          status: 200,
          body: { items: [{ id: 'c1', name: 'TEST Center One', barangay: 'Tawad', profile_revision: 1 }], next_cursor: null },
        };
      if (c.path === '/staff/centre-readiness/c1')
        return {
          status: 200,
          body: {
            centre: { id: 'c1', name: 'TEST Center One', profile_revision: 1, configuration_id: 'cfg1' },
            basis: { counts: { present: 190, present_families: 50, reserved: 4, reserved_families: 1, rooms: [] } },
            declaration: { state: 'approved' },
            counter: null,
          },
        };
      if (c.path === '/staff/centre-configuration-centres')
        return { status: 200, body: { items: [{ id: 'c1', configuration_id: 'cfg1' }], next_cursor: null } };
      if (c.path === '/staff/centre-configurations/cfg1')
        return {
          status: 200,
          body: {
            id: 'cfg1',
            inventory: { zones: [], rooms: [{ id: 'r1' }] },
            evidence: [{ kind: 'capacity', withdrawn: false }],
            policy: null,
          },
        };
      return undefined;
    });
    await t.settle(() => t.text().includes('of 200 · 95%'));
    expect(t.text()).toContain('50 families · 4 places held for arrivals');
    expect(t.text()).toContain('Not counted');
    // Centers design (owner, 15 Dec 2026): Check in only where readiness is approved and the center is Open or Standby;
    // the setup chip counts the four setup parts saved (rooms and capacity evidence here).
    await t.settle(() => t.text().includes('Setup 2 of 4'));
    expect(t.body.querySelectorAll('.ccard a.soft').length).toBe(1);
    expect(t.text()).toContain('Readiness approved');
    expect(t.text()).toContain('Setup 0 of 4');
    expect(t.hrefs()).toContain('/sakuna/evacuation-centres/profile/c1');
    expect(t.body.querySelector('main nav.grouptabs')).toBeNull();
    // Centers design (owner, 15 Dec 2026): four tabs; Readiness and Configuration open from the center page.
    expect(Array.from(t.body.querySelectorAll('main app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim())).toEqual([
      'Centers',
      'Evacuees',
      'Receiving',
      'Family profiling',
    ]);
  });

  it('Evacuation centers (Sakuna review, 23 Dec 2026): with no assigned centers, each count is read from the center, against its approved limit', async () => {
    const profile = (id: string, name: string, cap: number) => ({
      id,
      version: 1,
      created_at: iso(0),
      updated_at: iso(0),
      state: {
        profile: { name, barangay_id: 'b-tawad', address: '', manager: '', contact: '', reported_capacity: cap, reported_status: 'Open' },
        content_revision: 1,
        supplied_by: null,
        supplied_at: iso(0),
        sample_origin: false,
        sharing: null,
      },
      sharing_current: false,
      location_review: 'unconfirmed',
      operational_authority: 'unavailable',
      server_time: iso(0),
    });
    const t = await open('/sakuna/evacuation-centres', (c) => {
      if (c.path === '/staff/centre-profiles')
        return { status: 200, body: { items: [profile('c1', 'Center One', 500), profile('c2', 'Center Two', 100)], next_cursor: null } };
      if (c.path === '/barangays') return { status: 200, body: { items: [{ id: 'b-tawad', name: 'Tawad' }] } };
      if (c.path === '/staff/centre-readiness-centres') return { status: 200, body: { items: [], next_cursor: null } };
      if (c.path === '/staff/centre-readiness/c1')
        return {
          status: 200,
          body: {
            centre: { id: 'c1', name: 'Center One', profile_revision: 1, configuration_id: null },
            basis: { counts: { present: 10, present_families: 3, reserved: 0, reserved_families: 0, rooms: [] } },
            declaration: { state: 'approved', material: { centre_limit: 40 } },
            counter: null,
          },
        };
      if (c.path === '/staff/centre-readiness/c2') return { status: 403, body: { error: { code: 'FORBIDDEN', message: 'x' } } };
      return undefined;
    });
    // The approved 40 places, as on the center's own page, not the 500 reported; Center Two cannot be read and says so.
    await t.settle(() => t.text().includes('of 40 · 25%'));
    expect(t.text()).not.toContain('500 places');
    expect(t.text()).toContain('Not counted · 100 places');
  });

  it("Hotlines (owner ruling c): the board is the public coordination contacts; Shown in app publishes and withdraws, and the phone is the app's Emergency contacts", async () => {
    const now = Date.now();
    const data = (name: string) => ({
      name,
      organization: 'Synthetic MDRRMO',
      group: 'Responder',
      office_id: 'o1',
      barangay_ids: [],
      event_ids: [],
      centre_ids: [],
      phone: '0917 000 0000',
      website: null,
      visibility: 'public',
      public_location: null,
      private_location: '',
      public_source_label: 'Synthetic source',
      source_evidence: 'x',
      source_checked_at: iso(now - HOUR),
      source_expires_at: iso(now + 24 * HOUR),
      fallback: 'Call 911',
      private_note: '',
    });
    const contact = (id: string, name: string, verified: boolean, published: boolean, version: number) => ({
      id,
      version,
      created_at: iso(now),
      updated_at: iso(now),
      verification_current: verified,
      publication_current: published,
      server_time: iso(now),
      state: {
        data: data(name),
        content_revision: 1,
        verification: null,
        publication: null,
        revoked_at: null,
        revoked_reason: null,
        availability: { value: 'unknown', source_evidence: '', checked_at: null, expires_at: null },
      },
    });
    const live = contact('c1', 'TEST live desk', true, true, 3),
      ready = contact('c2', 'TEST verified desk', true, false, 5),
      raw = contact('c3', 'TEST new desk', false, false, 1);
    const internal = { ...contact('c4', 'TEST internal desk', true, true, 1) };
    internal.state = { ...internal.state, data: { ...internal.state.data, visibility: 'internal' } };
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/coordination-context')
        return {
          status: 200,
          body: {
            person_id: 'p',
            super_admin: true,
            scope: null,
            actions: ['Edit coordination contacts', 'Publish coordination contacts', 'Verify coordination contacts'],
            centre_authority: 'unavailable',
            server_time: iso(now),
          },
        };
      if (c.path === '/staff/coordination-contacts' && c.method === 'GET')
        return { status: 200, body: { items: [live, ready, raw, internal], next_cursor: null, server_time: iso(now) } };
      if (c.path === '/coordination-contacts')
        return {
          status: 200,
          body: {
            availability: 'available',
            next_cursor: null,
            server_time: iso(now),
            valid_until: iso(now + 30_000),
            items: [
              {
                id: 'c1',
                version: 3,
                content_revision: 1,
                name: 'TEST live desk',
                organization: 'Synthetic MDRRMO',
                group: 'Responder',
                jurisdiction: [],
                phone: '0917 000 0000',
                website: null,
                public_location: null,
                public_source_label: 'Synthetic source',
                verification_statement: 'Channel verification recorded by authorized staff',
                checked_at: iso(now - HOUR),
                verification_expires_at: iso(now + 24 * HOUR),
                fallback: 'Call 911',
                availability: 'reported_available',
                availability_checked_at: iso(now - HOUR),
                availability_expires_at: iso(now + HOUR),
                server_time: iso(now),
                valid_until: iso(now + 30_000),
                dial_requires_fresh_detail: true,
              },
            ],
          },
        };
      if (c.path === '/hotlines')
        return {
          status: 200,
          body: {
            items: [
              { id: 'n1', name: 'National emergency hotline', office: 'National', number: '911', kind: 'emergency', source: 'EO 56' },
            ],
            notice: 'x',
          },
        };
      if (c.method === 'POST' && /\/staff\/coordination-contacts\/c[123]\/order$/.test(c.path))
        return { status: 200, body: { entity_id: 'x', version: 9, content_revision: 1, command_uuid: 'u', recorded_at: iso(now) } };
      if (c.method === 'POST' && /\/staff\/coordination-contacts\/c[12]\/(publish|withdraw)$/.test(c.path))
        return { status: 200, body: { entity_id: 'x', version: 9, content_revision: 1, command_uuid: 'u', recorded_at: iso(now) } };
      return undefined;
    });
    await t.settle(
      () => t.text().includes('TEST verified desk') && (t.body.querySelector('.phone')?.textContent ?? '').includes('TEST live desk'),
    );
    expect(t.body.querySelector('.banner p')!.textContent!.trim()).toBe('The emergency contacts residents see in the app.');
    // FE-03: the protected national 911 is a fixed first line, with no switch, edit or arrows.
    await t.settle(() => !!t.body.querySelector('.hcard.fixed'));
    const fixed = t.body.querySelector('.hcard.fixed')!;
    expect(fixed.textContent).toContain('National emergency hotline');
    expect(fixed.textContent).toContain('Always shown in the app');
    expect(fixed.querySelector('input, button, a')).toBeNull();
    // FE-03: arrows set the order (BE-03); with no order yet the shown list is numbered 1..n.
    t.body.querySelector<HTMLButtonElement>('button[aria-label="Move TEST live desk down"]')!.click();
    await t.settle(() => api.calls.filter((c) => c.path.endsWith('/order')).length === 3);
    expect(
      api.calls
        .filter((c) => c.path.endsWith('/order'))
        .map((c) => [c.path.split('/')[3], (c.body as { order: number }).order, (c.body as { expected_version: number }).expected_version]),
    ).toEqual([
      ['c2', 1, 5],
      ['c1', 2, 3],
      ['c3', 3, 1],
    ]);
    await t.settle(() => !t.body.querySelector<HTMLButtonElement>('button[aria-label="Move TEST live desk down"]')!.disabled);
    expect(t.text()).not.toContain('TEST internal desk');
    const phone = t.body.querySelector('.phone')!.textContent!;
    // Proposal section 2 (Kim, 19 Dec 2026): the app's grouped list (contact_list_parts.dart, 7d3d868), in its words.
    for (const words of [
      'Emergency contacts',
      'Life in danger?',
      'National emergency line',
      'Call 911',
      'Search office or service',
      'TEST live desk',
      'Responders · Reported available',
      'Availability is not confirmed. Tap a contact to check it before calling.',
    ])
      expect(phone).toContain(words);
    for (const old of ['Public contacts', 'Find verified local', 'View verified contact', 'Refresh contacts', 'Service'])
      expect(phone).not.toContain(old);
    expect([...t.body.querySelectorAll('.phone .psec')].map((s) => s.textContent)).toEqual(['Responders']);
    expect(phone).not.toContain('TEST verified desk');
    // Not verified: no switch, a link to verify it on the contact page.
    expect(t.hrefs()).toContain('/sakuna/hotlines/verify/c3');
    // A short list (test matrix A10): the room beside the phone says how a contact gets into the app, with Add contact.
    const how = t.body.querySelector('aside.howto')!;
    expect(how.textContent).toContain('How a contact gets into the app');
    expect(how.textContent).toContain('Switch on Show in app');
    expect(how.querySelector('a')!.getAttribute('href')).toContain('new');
    const card = (name: string) => [...t.body.querySelectorAll('.hcard')].find((x) => x.textContent!.includes(name))!;
    expect(card('TEST new desk').querySelector('input[role=switch]')).toBeNull();
    // Verified, not shown: switching on publishes it.
    const on = card('TEST verified desk').querySelector<HTMLInputElement>('input[role=switch]')!;
    // S4 (25 Dec 2026): each switch says whose contact it is, after the words shown beside it.
    expect(on.getAttribute('aria-label')).toBe('Show in app: TEST verified desk');
    expect(card('TEST live desk').querySelector('input[role=switch]')!.getAttribute('aria-label')).toBe('Shown in app: TEST live desk');
    on.checked = true;
    on.dispatchEvent(new Event('change'));
    await t.settle(() => api.calls.some((c) => c.path === '/staff/coordination-contacts/c2/publish'));
    expect(api.calls.find((c) => c.path === '/staff/coordination-contacts/c2/publish')!.body).toMatchObject({ expected_version: 5 });
    // The list read again here still says it isn't shown, and so does the switch: it stayed on after a refused one (26 Dec 2026).
    expect(on.checked).toBe(false);
    // Live: switching off asks why, then withdraws with the reason.
    await t.settle(() => !!card('TEST live desk').querySelector('input[role=switch]') && !t.text().includes('Checking current'));
    const off = card('TEST live desk').querySelector<HTMLInputElement>('input[role=switch]')!;
    off.checked = false;
    off.dispatchEvent(new Event('change'));
    await t.settle(() => !!t.body.querySelector('form.why input'));
    const why = t.body.querySelector<HTMLInputElement>('form.why input')!;
    why.value = 'Number moved to a new desk.';
    why.dispatchEvent(new Event('input'));
    await t.settle(() => !t.body.querySelector<HTMLButtonElement>('form.why button[type=submit]')!.disabled);
    t.body.querySelector('form.why')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await t.settle(() => api.calls.some((c) => c.path === '/staff/coordination-contacts/c1/withdraw'));
    expect(api.calls.find((c) => c.path === '/staff/coordination-contacts/c1/withdraw')!.body).toMatchObject({
      expected_version: 3,
      reason: 'Number moved to a new desk.',
    });
  });

  it('Hotlines without Coordination directory access: the public list read-only, not an error (audit 12 Nov)', async () => {
    const now = Date.now();
    const pub = (id: string, name: string, phone: string) => ({
      id,
      version: 1,
      content_revision: 1,
      name,
      organization: 'Synthetic MDRRMO',
      group: 'Responder',
      jurisdiction: [],
      phone,
      website: null,
      public_location: null,
      public_source_label: 'Synthetic source',
      verification_statement: 'Channel verification recorded by authorized staff',
      checked_at: iso(now - HOUR),
      verification_expires_at: iso(now + HOUR),
      fallback: 'Call 911',
      availability: 'unknown',
      availability_checked_at: null,
      availability_expires_at: null,
      server_time: iso(now),
      valid_until: iso(now + 30_000),
      dial_requires_fresh_detail: true,
    });
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/coordination-context' || c.path === '/staff/coordination-contacts')
        return { status: 403, body: { error: { code: 'NO_ACCESS', message: 'No access to Coordination directory' } } };
      if (c.path === '/coordination-contacts')
        return {
          status: 200,
          body: {
            availability: 'available',
            next_cursor: null,
            server_time: iso(now),
            valid_until: iso(now + 30_000),
            items: [pub('p1', 'TEST public desk', '+639171234567'), pub('p2', 'TEST second desk', '+63565782035')],
          },
        };
      if (c.path === '/hotlines')
        return {
          status: 200,
          body: {
            items: [{ id: 'n1', name: 'National emergency hotline', office: 'National', number: '911', kind: 'emergency', source: 'x' }],
            notice: 'x',
          },
        };
      return undefined;
    });
    await t.settle(() => [...t.body.querySelectorAll('.list .hcard')].some((x) => x.textContent!.includes('TEST second desk')));
    const list = t.body.querySelector('.list')!.textContent!.replace(/\s+/g, ' ');
    expect(list).toContain('You are seeing the contacts residents see in the app.');
    expect(list).toContain('TEST public desk');
    expect(list).toContain('0917 123 4567');
    expect(list).toContain('(056) 578-2035');
    expect(list).not.toContain('does not include');
    expect(list).not.toContain('Try again');
    // Read-only: no switch, arrows, edit or verify links.
    expect(t.body.querySelector('.list input[role=switch], .list button.arrow')).toBeNull();
    expect(t.hrefs().filter((h) => h!.startsWith('/sakuna/hotlines/verify/'))).toEqual([]);
  });

  it('owner, 21 Nov 2026: MDRRMO staff with the whole-LGU directory scope the backend now gives them edit and add contacts, but do not publish', async () => {
    const now = Date.now();
    const data = {
      name: 'TEST staff desk',
      organization: 'Synthetic MDRRMO',
      group: 'MDRRMO',
      office_id: 'o1',
      barangay_ids: [],
      event_ids: [],
      centre_ids: [],
      phone: '0917 000 0000',
      website: null,
      visibility: 'public',
      public_location: null,
      private_location: '',
      public_source_label: 'Synthetic source',
      source_evidence: 'x',
      source_checked_at: iso(now - HOUR),
      source_expires_at: iso(now + 24 * HOUR),
      fallback: 'Call 911',
      private_note: '',
    };
    const contact = {
      id: 'c9',
      version: 2,
      created_at: iso(now),
      updated_at: iso(now),
      verification_current: true,
      publication_current: false,
      server_time: iso(now),
      state: {
        data,
        content_revision: 1,
        verification: null,
        publication: null,
        revoked_at: null,
        revoked_reason: null,
        availability: { value: 'unknown', source_evidence: '', checked_at: null, expires_at: null },
      },
    };
    const actions = [
      'View',
      'Edit coordination contacts',
      'Verify coordination contacts',
      'Report contact availability',
      'View coordination private',
      'View coordination audit',
    ];
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/coordination-context')
        return {
          status: 200,
          body: {
            person_id: 'mdrrmo1',
            super_admin: false,
            scope: { lgu: true, office_ids: [], barangay_ids: [], event_ids: [], centre_ids: [] },
            actions,
            centre_authority: 'unavailable',
            server_time: iso(now),
          },
        };
      if (c.path === '/staff/coordination-contacts')
        return { status: 200, body: { items: [contact], next_cursor: null, server_time: iso(now) } };
      if (c.path === '/coordination-contacts')
        return {
          status: 200,
          body: { availability: 'available', next_cursor: null, server_time: iso(now), valid_until: iso(now + 30_000), items: [] },
        };
      if (c.path === '/hotlines') return { status: 200, body: { items: [], notice: 'x' } };
      return undefined;
    });
    await t.settle(() => [...t.body.querySelectorAll('.list .hcard')].some((x) => x.textContent!.includes('TEST staff desk')));
    expect(t.text()).toContain('Add contact');
    expect(t.text()).not.toContain('need a contacts area');
    expect(t.hrefs()).toContain('/sakuna/hotlines/verify/new');
    expect(t.hrefs()).toContain('/sakuna/hotlines/verify/c9');
    // Publishing stays the head's: no Shown in app switch for the staff.
    expect(t.body.querySelector('.list input[role=switch]')).toBeNull();
  });

  it('FE-40: directory actions but no directory scope (as the MDRRMO roles had before 21 Nov 2026) sees the live list read-only, never "No public contact yet", and no Add contact', async () => {
    const now = Date.now();
    const pub = (id: string, name: string) => ({
      id,
      version: 1,
      content_revision: 1,
      name,
      organization: 'Synthetic MDRRMO',
      group: 'MDRRMO',
      jurisdiction: [],
      phone: '+639171234567',
      website: null,
      public_location: null,
      public_source_label: 'Synthetic source',
      verification_statement: 'x',
      checked_at: iso(now - HOUR),
      verification_expires_at: iso(now + HOUR),
      fallback: 'Call 911',
      availability: 'unknown',
      availability_checked_at: null,
      availability_expires_at: null,
      server_time: iso(now),
      valid_until: iso(now + 30_000),
      dial_requires_fresh_detail: true,
    });
    const actions = [
      'View',
      'Edit coordination contacts',
      'Verify coordination contacts',
      'Publish coordination contacts',
      'View coordination private',
    ];
    const t = await open('/sakuna/hotlines', (c) => {
      if (c.path === '/staff/coordination-context')
        return {
          status: 200,
          body: {
            person_id: 'mdrrmo-head',
            super_admin: false,
            scope: null,
            actions,
            centre_authority: 'unavailable',
            server_time: iso(now),
          },
        };
      if (c.path === '/staff/coordination-contacts') return { status: 200, body: { items: [], next_cursor: null } };
      if (c.path === '/coordination-contacts')
        return {
          status: 200,
          body: {
            availability: 'available',
            next_cursor: null,
            server_time: iso(now),
            valid_until: iso(now + 30_000),
            items: [pub('p1', 'TEST MDRRMO desk')],
          },
        };
      if (c.path === '/hotlines') return { status: 200, body: { items: [], notice: 'x' } };
      return undefined;
    });
    await t.settle(() => [...t.body.querySelectorAll('.list .hcard')].some((x) => x.textContent!.includes('TEST MDRRMO desk')));
    const list = t.body.querySelector('.list')!.textContent!.replace(/\s+/g, ' ');
    expect(list).toContain('need a contacts area, which a Super Admin sets on your page in Access control › Admin users');
    expect(list).not.toContain('No public contact yet');
    expect(t.text()).not.toContain('Add contact');
    expect(t.hrefs().filter((h) => h!.startsWith('/sakuna/hotlines/verify/'))).toEqual([]);
  });
});

describe('Proposal section 2 (Kim, 19 Dec 2026): the hotlines phone groups contacts as the app does', () => {
  it('orders MDRRMO, Agencies, Hospitals, Responders; PNP and BFP sit under Agencies; empty groups are left out', () => {
    const list = [
      { id: 'r', group: 'Responder' as const },
      { id: 'p', group: 'PNP' as const },
      { id: 'h', group: 'Hospital' as const },
      { id: 'b', group: 'BFP' as const },
      { id: 'm', group: 'MDRRMO' as const },
      { id: 'a', group: 'Agency' as const },
    ];
    expect(appContactSections(list).map((s) => [s.name, s.rows.map((r) => r.id).join('')])).toEqual([
      ['MDRRMO', 'm'],
      ['Agencies', 'pba'],
      ['Hospitals', 'h'],
      ['Responders', 'r'],
    ]);
    expect(appContactSections([{ group: 'Hospital' as const }]).map((s) => s.name)).toEqual(['Hospitals']);
  });
});
