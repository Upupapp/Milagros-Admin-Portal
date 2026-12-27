import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, Person } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiClient, ApiError } from '../core/api-client';
import { ChatSettings, QuickReply } from '../core/chat';
import { until } from '../../testing/until';
import { ChatSettingsPage } from './chat-settings';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const MSWDO = 'Municipal Social Welfare and Development Office';

describe('chat settings (sample-data build)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  async function open(who: string, url: string) {
    TestBed.resetTestingModule();
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn(who);
    await harness.navigateByUrl(url);
    const body = document.body;
    const tick = () => harness.detectChanges();
    const button = (label: string) =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('main button')).find((b) => text(b).startsWith(label));
    const fill = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
      el.value = v;
      el.dispatchEvent(new Event('input'));
      tick();
    };
    return { harness, body, tick, button, fill, router: TestBed.inject(Router) };
  }

  it('adds a quick reply to an office and says the default hours are not confirmed until saved', async () => {
    const t = await open('sa', '/chats/settings?office=' + encodeURIComponent(MSWDO));
    await until(() => text(t.body.querySelector('main')).includes('Bring the original'), t.tick);
    expect((t.body.querySelector('main select') as HTMLSelectElement).value).toBe(MSWDO);
    expect(text(t.button('Quick replies'))).toBe('Quick replies (4 of 30)');
    const [title] = Array.from(t.body.querySelectorAll<HTMLInputElement>('main .add input'));
    t.fill(title, 'Release schedule');
    t.fill(t.body.querySelector<HTMLTextAreaElement>('main .add textarea')!, 'Assistance is released on weekdays at the office.');
    t.button('Add the quick reply')!.click();
    await until(() => text(t.button('Quick replies')) === 'Quick replies (5 of 30)', t.tick);
    expect(text(t.body.querySelector('main .did-note'))).toContain('Quick reply added.');

    t.button('After-hours reply')!.click();
    await until(() => !!t.body.querySelector('main fieldset.hours'), t.tick);
    expect(text(t.body.querySelector('main .note.warn'))).toContain('These hours are not confirmed yet.');
    expect(text(t.body.querySelector('main'))).toContain('Open: Mon to Fri, 8:00 AM to 5:00 PM.');
    // Saturday morning too, then save: the hours are the office's own from then on.
    const sat = t.body.querySelectorAll<HTMLInputElement>('main fieldset.hours .day input[type=checkbox]')[5];
    sat.checked = true;
    sat.dispatchEvent(new Event('change'));
    t.tick();
    const [opens, closes] = Array.from(
      t.body.querySelectorAll<HTMLElement>('main fieldset.hours .day')[5].querySelectorAll<HTMLInputElement>('input[type=time]'),
    );
    t.fill(opens, '08:00');
    t.fill(closes, '12:00');
    t.button('Save the automatic reply')!.click();
    await until(() => text(t.body.querySelector('main .did-note')).includes('Automatic reply saved.'), t.tick);
    expect(text(t.body.querySelector('main'))).not.toContain('These hours are not confirmed yet.');
    const saved = JSON.parse(localStorage.getItem('milagros-admin.request-chats.v1')!);
    expect(saved.settings[MSWDO].auto_reply.sample).toBe(false);
    expect(saved.settings[MSWDO].auto_reply.hours.days).toContainEqual({ day: 6, open: '08:00', close: '12:00' });
    expect(saved.replies[MSWDO].map((r: QuickReply) => r.title)).toContain('Release schedule');
  });

  it("offers each person only the offices whose services they work at the office's own level", async () => {
    const mswdo = await open('mswdo2', '/chats/settings?office=' + encodeURIComponent(MSWDO));
    await until(() => text(mswdo.body.querySelector('main')).includes('Received'), mswdo.tick);
    // The MSWDO's own tools only: since 25 Dec 2026 its staff no longer process the Civil Registrar's certified copies.
    expect(text(mswdo.body.querySelector('main'))).toContain(MSWDO);
    expect(Array.from(mswdo.body.querySelectorAll('main select option')).map(text)).not.toContain("Municipal Civil Registrar's Office");
    const tawad = await open('tawad1', '/chats/settings');
    await until(() => !!tawad.body.querySelector('main select'), tawad.tick);
    // The barangay documents: the Barangay Hall's, and Residency's office. Not the MSWDO's (its Indigency is worked at the barangay, but the MSWDO keeps its tools).
    expect(Array.from(tawad.body.querySelectorAll('main select option')).map(text)).toEqual(['Barangay Hall', 'Civil Registrar']);
    const viewer = await open('viewer', '/chats');
    await viewer.harness.navigateByUrl('/chats/settings');
    expect(viewer.router.url).toBe('/no-access');
  });
});

describe('chat settings against the API', () => {
  const head: Person = {
    id: 'head',
    name: 'MSWDO Head',
    role: 'Municipal Social Welfare and Development Officer',
    superAdmin: false,
    scope: 'lgu',
    tabs: { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Process', 'Approve'], 'PWD Registration': ['View'] } } },
  };
  const reply = (id: string, title: string, version = 1): QuickReply => ({ id, office: MSWDO, title, body: title + ' body', version });
  /** `GET /staff/chat-quick-replies`: without an office, every office the person reads, with can_edit (two here, one editable). */
  const replies = (path: string, o: { query?: { office?: string } } | undefined, items: QuickReply[]) =>
    o?.query?.office
      ? { items, offices: [{ office: MSWDO, can_edit: true }] }
      : {
          items: [],
          offices: [
            { office: MSWDO, can_edit: true },
            { office: 'Persons with Disability Affairs Office', can_edit: false },
          ],
        };
  const settings = (version: number, sample: boolean): ChatSettings => ({
    office: MSWDO,
    auto_reply: {
      enabled: true,
      message: 'The office is closed right now.',
      hours: { tz: 'Asia/Manila', days: [1, 2, 3, 4, 5].map((day) => ({ day, open: '08:00', close: '17:00' })) },
      sample,
    },
    version,
  });

  function setup(api: Partial<Record<'get' | 'post' | 'patch' | 'put' | 'delete', (...a: never[]) => unknown>>) {
    const client = {
      enabled: true,
      get: vi.fn(api.get ?? (async () => ({}))),
      post: vi.fn(api.post ?? (async () => ({}))),
      patch: vi.fn(api.patch ?? (async () => ({}))),
      put: vi.fn(api.put ?? (async () => ({}))),
      delete: vi.fn(api.delete ?? (async () => undefined)),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
        { provide: AccessService, useValue: { mode: 'api', current: signal(head), signedIn: signal(head) } },
        { provide: ApiClient, useValue: client },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
      ],
    });
    const f = TestBed.createComponent(ChatSettingsPage);
    const el = f.nativeElement as HTMLElement;
    const tick = () => f.detectChanges();
    const button = (label: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => text(b).startsWith(label));
    const fill = (e: HTMLInputElement | HTMLTextAreaElement, v: string) => {
      e.value = v;
      e.dispatchEvent(new Event('input'));
      tick();
    };
    return { f, el, tick, button, fill, client };
  }

  it('saves an edited quick reply with its version, and shows the latest one after a version conflict', async () => {
    let list = [reply('q1', 'Received', 3)];
    const t = setup({
      get: (async (path: string, o?: { query?: { office?: string } }) =>
        path === '/staff/chat-quick-replies' ? replies(path, o, list) : settings(1, true)) as never,
      patch: (async () => {
        list = [reply('q1', 'Received (changed elsewhere)', 4)];
        throw new ApiError(409, 'VERSION_CONFLICT', 'Version conflict');
      }) as never,
    });
    await until(() => text(t.el).includes('Received'), t.tick);
    // One office: shown by name, no picker.
    expect(t.el.querySelector('select')).toBeNull();
    expect(text(t.el)).toContain(MSWDO);
    expect(t.client.get).toHaveBeenCalledWith('/staff/chat-quick-replies');
    expect(t.client.get).toHaveBeenCalledWith('/staff/chat-quick-replies', { query: { office: MSWDO } });
    t.button('Edit')!.click();
    t.tick();
    t.fill(t.el.querySelector<HTMLInputElement>('.replies input')!, 'Received today');
    t.button('Save')!.click();
    await until(() => text(t.el).includes('Received (changed elsewhere)'), t.tick);
    expect(t.client.patch).toHaveBeenCalledWith('/staff/chat-quick-replies/q1', {
      title: 'Received today',
      body: 'Received body',
      expected_version: 3,
    });
    expect(text(t.el.querySelector('.note.warn'))).toContain('Someone else changed this while you were editing.');
    expect(t.el.querySelector('.replies input')).toBeNull();
  });

  it('deletes with the version it read, after asking', async () => {
    let list = [reply('q1', 'Received', 2), reply('q2', 'Bring the original', 5)];
    const t = setup({
      get: (async (path: string, o?: { query?: { office?: string } }) =>
        path === '/staff/chat-quick-replies' ? replies(path, o, list) : settings(1, true)) as never,
      delete: (async () => {
        list = list.filter((r) => r.id !== 'q2');
      }) as never,
    });
    await until(() => text(t.el).includes('Bring the original'), t.tick);
    Array.from(t.el.querySelectorAll<HTMLButtonElement>('.replies button'))
      .filter((b) => text(b).startsWith('Delete'))[1]
      .click();
    t.tick();
    expect(text(t.el.querySelector('[role=alertdialog]'))).toContain('"Bring the original" is removed for everyone in ' + MSWDO);
    Array.from(t.el.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button'))
      .find((b) => text(b) === 'Delete')!
      .click();
    await until(() => !text(t.el).includes('Bring the original'), t.tick);
    expect(t.client.delete).toHaveBeenCalledWith('/staff/chat-quick-replies/q2', { query: { expected_version: 5 } });
  });

  it('stops at 30 quick replies', async () => {
    const t = setup({
      get: (async (path: string, o?: { query?: { office?: string } }) =>
        path === '/staff/chat-quick-replies'
          ? replies(
              path,
              o,
              Array.from({ length: 30 }, (_, i) => reply('q' + i, 'Reply ' + i)),
            )
          : settings(1, true)) as never,
    });
    await until(() => text(t.el).includes('Reply 29'), t.tick);
    expect(text(t.el)).toContain('This office has 30 quick replies, the most it can have.');
    expect(t.button('Add the quick reply')).toBeUndefined();
  });

  it('saves the automatic reply with expected_version, which clears the sample flag', async () => {
    let now = settings(0, true);
    const t = setup({
      get: (async (path: string, o?: { query?: { office?: string } }) =>
        path === '/staff/chat-quick-replies' ? replies(path, o, []) : now) as never,
      put: (async (_p: string, body: { auto_reply: ChatSettings['auto_reply'] }) =>
        (now = { office: MSWDO, auto_reply: { ...body.auto_reply, sample: false }, version: 1 })) as never,
    });
    await until(() => !!t.button('After-hours reply'), t.tick);
    t.button('After-hours reply')!.click();
    await until(() => text(t.el).includes('These hours are not confirmed yet.'), t.tick);
    t.fill(t.el.querySelector<HTMLTextAreaElement>('textarea')!, 'The MSWDO is closed now. Staff will answer on the next working day.');
    t.button('Save the automatic reply')!.click();
    await until(() => text(t.el).includes('Automatic reply saved.'), t.tick);
    expect(t.client.put).toHaveBeenCalledWith('/staff/chat-settings', {
      office: MSWDO,
      auto_reply: {
        enabled: true,
        message: 'The MSWDO is closed now. Staff will answer on the next working day.',
        hours: { tz: 'Asia/Manila', days: [1, 2, 3, 4, 5].map((day) => ({ day, open: '08:00', close: '17:00' })) },
        sample: false,
      },
      expected_version: 0,
    });
    expect(text(t.el)).not.toContain('These hours are not confirmed yet.');
  });

  it('reloads the automatic reply after a version conflict and names a refused field by its label', async () => {
    let now = settings(3, true);
    let puts = 0;
    const t = setup({
      get: (async (path: string, o?: { query?: { office?: string } }) =>
        path === '/staff/chat-quick-replies' ? replies(path, o, []) : now) as never,
      put: (async () => {
        if (++puts === 1) {
          now = { ...settings(4, false), auto_reply: { ...settings(4, false).auto_reply, message: 'Saved by someone else.' } };
          throw new ApiError(409, 'VERSION_CONFLICT', 'Version conflict');
        }
        throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
          { path: '/auto_reply/hours/days/0/close', message: 'Close must be after open' },
        ]);
      }) as never,
    });
    await until(() => !!t.button('After-hours reply'), t.tick);
    t.button('After-hours reply')!.click();
    await until(() => !!t.el.querySelector('textarea'), t.tick);
    t.button('Save the automatic reply')!.click();
    await until(() => text(t.el.querySelector('.note.warn[role=alert]')).includes('Someone else changed this'), t.tick);
    expect(t.el.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('Saved by someone else.');
    expect(text(t.el)).not.toContain('These hours are not confirmed yet.');
    t.button('Save the automatic reply')!.click();
    await until(() => text(t.el.querySelector('.note.bad')).includes('Closing time, row 1: close must be after open.'), t.tick);
    expect((t.client.put.mock.calls[1] as unknown[])[1]).toMatchObject({ expected_version: 4 });
  });
});

describe('chat settings for the MDRRMO (incident report chats, API builds, 23 Nov 2026)', () => {
  const MDRRMO = 'Municipal Disaster Risk Reduction Management Office';
  const responder: Person = {
    id: 'mdrrmo1',
    name: 'MDRRMO Staff 1',
    role: 'MDRRMO staff',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } } },
  };
  const reader: Person = {
    ...responder,
    id: 'reader',
    tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } },
  };

  function providers(who: Person, get: (path: string, o?: { query?: { office?: string } }) => unknown) {
    return [
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
      { provide: AccessService, useValue: { mode: 'api', current: signal(who), signedIn: signal(who) } },
      {
        provide: ApiClient,
        useValue: {
          enabled: true,
          get: vi.fn(async (p: string, o?: { query?: { office?: string } }) => get(p, o)),
          post: vi.fn(),
          patch: vi.fn(),
          put: vi.fn(),
          delete: vi.fn(),
        },
      },
    ];
  }

  it("offers the MDRRMO's quick replies and automatic reply to someone with Respond on Command & response", async () => {
    const get = (path: string, o?: { query?: { office?: string } }) => {
      if (path === '/staff/chat-settings')
        return {
          office: MDRRMO,
          auto_reply: { enabled: false, message: 'The office is closed right now.', hours: { tz: 'Asia/Manila', days: [] }, sample: true },
          version: 0,
        };
      return o?.query?.office
        ? {
            items: [{ id: 'q1', office: MDRRMO, title: 'Received', body: 'We received your report.', version: 1 }],
            offices: [{ office: MDRRMO, can_edit: true }],
          }
        : { items: [], offices: [{ office: MDRRMO, can_edit: true }] };
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...providers(responder, get),
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
      ],
    });
    const f = TestBed.createComponent(ChatSettingsPage);
    const el = f.nativeElement as HTMLElement;
    await until(
      () => text(el).includes('We received your report.'),
      () => f.detectChanges(),
    );
    expect(text(el.querySelector('.office'))).toBe(MDRRMO);
    expect(text(el)).toContain('Quick replies and the after-hours reply.');
  });

  it('opens the page for Respond on Command & response, and not for View alone (the guard)', async () => {
    const { chatSettingsGuard, chatsGuard } = await import('../core/guards');
    const run = async (who: Person) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter([]), ...providers(who, () => ({ items: [], offices: [] }))] });
      const guard = (g: typeof chatsGuard) => TestBed.runInInjectionContext(() => g({} as never, {} as never));
      const open = await guard(chatsGuard);
      const settings = await guard(chatSettingsGuard);
      return { inbox: open === true, settings: settings === true };
    };
    expect(await run(responder)).toEqual({ inbox: true, settings: true });
    expect(await run(reader)).toEqual({ inbox: true, settings: false });
  });
});
