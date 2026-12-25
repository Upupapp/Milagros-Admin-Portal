import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, convertToParamMap, provideRouter, RedirectCommand, Router, UrlTree } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, Person, PEOPLE, canOpenChatKind, canOpenChats } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiClient } from '../core/api-client';
import { INCIDENT_OFFICE, StaffChatRow } from '../core/chat';
import { RequestChats } from '../core/chat-api';
import { chatSettingsGuard, chatsGuard, subGuard } from '../core/guards';
import { until } from '../../testing/until';
import { ChatInbox } from './chat-inbox';

/**
 * Owner, 23 Nov 2026: "officer accounts that do not have access with sakuna will have no access to sakuna chats too,
 * and do the same for the dokyu and tulong". Each chat type follows the person's access to its service, down to the
 * item and the barangay: no rows, chips, counts, tabs, chat tools or routes beyond it.
 */
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const by = (id: string) => PEOPLE.find((p) => p.id === id)!;
const MSWDO = 'Municipal Social Welfare and Development Office';

describe('who opens which chats (sample people)', () => {
  it('gives each person only the chat types of the services they open', () => {
    // MSWDO Staff 2: Tulong items only since 25 Dec 2026 (the Civil Registrar documents went back), no Command & response.
    expect(['dokyu', 'tulong', 'incident'].filter((k) => canOpenChatKind(by('mswdo2'), k, true))).toEqual(['tulong']);
    // MDRRMO Staff 1: Command & response, no Dokyu or Tulong: incident chats only, and only where the build has them.
    expect(['dokyu', 'tulong', 'incident'].filter((k) => canOpenChatKind(by('mdrrmo1'), k, true))).toEqual(['incident']);
    expect(canOpenChats(by('mdrrmo1'), false)).toBe(false);
    // A Barangay Secretary works barangay documents only: Dokyu, no Tulong, no incident chats (Incident reports is not Command & response).
    expect(['dokyu', 'tulong', 'incident'].filter((k) => canOpenChatKind(by('tawad1'), k, true))).toEqual(['dokyu']);
    // The Content editor opens no chat at all.
    expect(canOpenChats(by('editor1'), true)).toBe(false);
    // A queue without View on any of its items opens no chat of it.
    const queueOnly: Person = { ...by('mswdo2'), tabs: { dokyu: { subs: ['request-queue'], items: {} } } };
    expect(canOpenChatKind(queueOnly, 'dokyu')).toBe(false);
    expect(canOpenChats(queueOnly, true)).toBe(false);
  });
});

describe('the sample-data build follows the person (and view-as)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('drops the chat icon and the chat pages when the Super Admin views the portal as someone with no chat', async () => {
    TestBed.resetTestingModule();
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    const access = TestBed.inject(AccessService);
    access.signIn('sa');
    await harness.navigateByUrl('/chats');
    const icon = () => document.body.querySelector('header a[href="/chats"]');
    await until(
      () => !!icon(),
      () => harness.detectChanges(),
    );
    for (const id of ['editor1', 'mdrrmo1']) {
      await access.viewAs(id);
      await harness.navigateByUrl('/dashboard');
      await until(
        () => !icon(),
        () => harness.detectChanges(),
      );
      await harness.navigateByUrl('/chats');
      expect(TestBed.inject(Router).url, id).toBe('/no-access');
      await harness.navigateByUrl('/chats/settings');
      expect(TestBed.inject(Router).url, id).toBe('/no-access');
    }
    // Back to someone with chats: the icon returns.
    await access.viewAs('mswdo2');
    await harness.navigateByUrl('/chats');
    await until(
      () => !!icon() && document.body.querySelectorAll('main a.row').length > 0,
      () => harness.detectChanges(),
    );
  });

  it("offers no incident chat address in this build: the report's chat screen is not a page here", async () => {
    TestBed.resetTestingModule();
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('mdrrmo-head');
    await harness.navigateByUrl('/sakuna/command-and-response/chat/INC-EX-001');
    harness.detectChanges();
    const main = text(document.body.querySelector('main'));
    expect(main.length).toBeGreaterThan(0);
    expect(document.body.querySelector('app-request-chat')).toBeNull();
  });
});

describe('API builds: each chat type follows the service, the item and the barangay', () => {
  const row = (ref: string, kind: string, type: string, barangay: string, unread: number, office = MSWDO): StaffChatRow => ({
    request_id: 'id-' + ref,
    reference: ref,
    type_name: type,
    kind,
    status: 'Submitted',
    office_name: office,
    barangay,
    applicant_label: 'Synthetic Resident ' + ref.slice(-2),
    unread_count: unread,
    state: { open: true, closes_at: null, closed_reason: null },
    last_message: { from: 'resident', body_preview: 'Message about ' + ref, has_photo: false, at: '2026-11-23T01:00:00Z' },
  });
  const rows = [
    row('DOK-2026-0001', 'dokyu', 'Certificate of Live Birth (Certified Copy)', 'Tawad', 1, 'Office of the Municipal Civil Registrar'),
    row('DOK-2026-0002', 'dokyu', 'Certificate of Indigency', 'Tawad', 2),
    row('TUL-2026-0001', 'tulong', 'Burial Assistance (AICS)', 'Tawad', 1),
    row('TUL-2026-0002', 'tulong', 'Burial Assistance (AICS)', 'Poblacion', 4),
    row('IR-2026-0001', 'incident', 'Flooding', 'Matanglad', 1, INCIDENT_OFFICE),
  ];
  const catalogue = {
    dokyu: [
      { key: 'd1', kind: 'dokyu', item: 'Live Birth copy', name: 'Certificate of Live Birth (Certified Copy)' },
      { key: 'd2', kind: 'dokyu', item: 'Indigency', name: 'Certificate of Indigency' },
    ],
    tulong: [{ key: 't1', kind: 'tulong', item: 'Burial AICS', name: 'Burial Assistance (AICS)' }],
  };
  const mswdo: Person = {
    id: 'mswdo2',
    name: 'MSWDO Staff 2',
    role: 'MSWDO staff',
    superAdmin: false,
    scope: ['Tawad'],
    tabs: {
      dokyu: { subs: ['request-queue'], items: { 'Live Birth copy': ['View', 'Process'] } },
      tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Process'] } },
    },
  };
  const mdrrmo: Person = {
    id: 'mdrrmo1',
    name: 'MDRRMO Staff 1',
    role: 'MDRRMO staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['incident-reports', 'command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
  };
  const nobody: Person = {
    id: 'editor1',
    name: 'Content Editor 1',
    role: 'Content editor',
    superAdmin: false,
    scope: 'lgu',
    tabs: { balita: { subs: ['balita-posts'], items: { 'Balita posts': ['View', 'Write'] } } },
  };

  function setup(who: Person, quickReplyOffices: { office: string; can_edit: boolean }[] = []) {
    const get = vi.fn(async (path: string) =>
      path === '/catalog'
        ? catalogue
        : path === '/staff/chat-quick-replies'
          ? { items: [], offices: quickReplyOffices }
          : { items: structuredClone(rows), unread_total: 9 },
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
        {
          provide: AccessService,
          useValue: { mode: 'api', current: signal(who), signedIn: signal(who), scopeFilter: signal('ALL'), tabs: signal([]) },
        },
        { provide: ApiClient, useValue: { enabled: true, get } },
      ],
    });
    return { get, chats: TestBed.inject(RequestChats) };
  }
  const guard = (g: typeof chatsGuard) =>
    TestBed.runInInjectionContext(() => g({} as never, {} as never)) as Promise<boolean | UrlTree> | boolean | UrlTree;

  it('MSWDO staff: their Dokyu and Tulong items in their barangays only, never incident chats, and the counts leave the rest out', async () => {
    const t = setup(mswdo);
    const list = await t.chats.list('all');
    expect(list.items.map((r) => r.reference)).toEqual(['DOK-2026-0001', 'TUL-2026-0001']);
    expect(list.unread_total).toBe(2);
    // The top bar's count is the same list's.
    expect((await t.chats.list('unread')).unread_total).toBe(2);
    const f = TestBed.createComponent(ChatInbox);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('a.row').length === 2,
      () => f.detectChanges(),
    );
    expect(Array.from(el.querySelector<HTMLSelectElement>('select[aria-label=Type]')!.options).map(text)).toEqual([
      'All types',
      'Dokyu (1)',
      'Tulong (1)',
    ]);
    expect(text(el)).not.toContain('Incident');
    expect(text(el)).toContain('Unread (2)');
  });

  it('MSWDO staff: no MDRRMO chat tools, even if a list offered them', async () => {
    const t = setup(mswdo, [
      { office: MSWDO, can_edit: true },
      { office: INCIDENT_OFFICE, can_edit: true },
    ]);
    expect(await t.chats.offices()).toEqual([MSWDO]);
  });

  it('MDRRMO staff: incident chats only, never Dokyu or Tulong, and no type filter to choose from', async () => {
    const t = setup(mdrrmo, [{ office: INCIDENT_OFFICE, can_edit: true }]);
    const list = await t.chats.list('all');
    expect(list.items.map((r) => r.reference)).toEqual(['IR-2026-0001']);
    expect(list.unread_total).toBe(1);
    expect(await t.chats.offices()).toEqual([INCIDENT_OFFICE]);
    const f = TestBed.createComponent(ChatInbox);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => el.querySelectorAll('a.row').length === 1,
      () => f.detectChanges(),
    );
    expect(el.querySelector('select[aria-label=Type]')).toBeNull();
    expect(text(el)).not.toContain('DOK-');
    expect(text(el)).not.toContain('TUL-');
  });

  it('someone with no chat type: no chat pages (the top bar shows no icon by the same rule)', async () => {
    setup(nobody);
    expect(canOpenChats(nobody, true)).toBe(false);
    expect(await guard(chatsGuard)).toBeInstanceOf(UrlTree);
    expect(await guard(chatSettingsGuard)).toBeInstanceOf(UrlTree);
    setup(mswdo);
    expect(await guard(chatsGuard)).toBe(true);
  });

  it("guards the report's chat screen: Command & response with View, otherwise No access", () => {
    const route = routes.flatMap((r) => [r, ...(r.children ?? [])]).find((r) => r.path === 'sakuna/command-and-response/chat/:id')!;
    expect(route.data).toMatchObject({ tab: 'sakuna', sub: 'command-and-response', item: 'Command & response', action: 'View' });
    const snapshot = { paramMap: convertToParamMap({ id: 'x' }), data: route.data } as unknown as ActivatedRouteSnapshot;
    const run = (who: Person) => {
      setup(who);
      return TestBed.runInInjectionContext(() => subGuard(snapshot, {} as never));
    };
    expect(run(mdrrmo)).toBe(true);
    const noAccess = run(mswdo) as RedirectCommand;
    expect(TestBed.inject(Router).serializeUrl(noAccess.redirectTo)).toBe('/no-access');
    // The sub function without View on Command & response is not enough either.
    const subOnly = run({ ...mdrrmo, tabs: { sakuna: { subs: ['command-and-response'], items: {} } } }) as RedirectCommand;
    expect(TestBed.inject(Router).serializeUrl(subOnly.redirectTo)).toBe('/no-access');
  });
});
