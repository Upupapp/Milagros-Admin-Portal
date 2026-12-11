import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, Person } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiClient } from '../core/api-client';
import { StaffChatRow } from '../core/chat';
import { until } from '../../testing/until';
import { ChatInbox } from './chat-inbox';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

async function local(who: string, url = '/chats') {
  TestBed.resetTestingModule();
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  access.signIn(who);
  await harness.navigateByUrl(url);
  const body = document.body;
  const tick = () => harness.detectChanges();
  const rows = () => Array.from(body.querySelectorAll<HTMLAnchorElement>('main a.row'));
  const refs = () => rows().map((a) => /(DOK|TUL)-\d{4}-\d{4}/.exec(text(a))![0]);
  const chip = (label: string) =>
    Array.from(body.querySelectorAll<HTMLButtonElement>('main button.filter')).find((b) => text(b).startsWith(label))!;
  return { harness, body, tick, rows, refs, chip, access, router: TestBed.inject(Router) };
}

describe('the request chat inbox (sample-data build)', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('lists every chat the Super Admin can open, newest first, with unread counts and the closed one marked', async () => {
    const t = await local('sa');
    await until(() => t.rows().length === 6, t.tick);
    expect(t.refs()).toEqual(['TUL-2026-0236', 'TUL-2026-0241', 'DOK-2026-1188', 'DOK-2026-1192', 'TUL-2026-0231', 'TUL-2026-0198']);
    const first = text(t.rows()[0]);
    for (const part of [
      'Sample Resident 08',
      'TUL-2026-0236',
      'Brgy. Tawad',
      'Burial AICS',
      'Municipal Social Welfare and Development Office',
      'Salamat po. How many days before it is released?',
    ])
      expect(first).toContain(part);
    expect(text(t.rows()[0].querySelector('.badge'))).toBe('1');
    expect(text(t.rows()[1])).toContain('Sent a photo');
    expect(text(t.rows()[5].querySelector('.pill'))).toBe('Closed');
    expect(text(t.chip('Unread'))).toBe('Unread (4)');
    // The top bar's chat entry carries the same count.
    await until(() => text(t.body.querySelector('header a[href="/chats"]')) === '4', t.tick);
  });

  it("filters to unread chats, and opens a row on the request's Chat tab", async () => {
    const t = await local('sa');
    await until(() => t.rows().length === 6, t.tick);
    t.chip('Unread').click();
    await until(() => t.rows().length === 3, t.tick);
    expect(t.refs()).toEqual(['TUL-2026-0236', 'TUL-2026-0241', 'DOK-2026-1188']);
    t.chip('All').click();
    await until(() => t.rows().length === 6, t.tick);
    expect(t.rows()[0].getAttribute('href')).toBe('/requests/tulong/TUL-2026-0236?panel=chat');
    await t.harness.navigateByUrl(t.rows()[0].getAttribute('href')!);
    await until(() => !!t.body.querySelector('main [role=log]'), t.tick);
    expect(t.body.querySelector('main [role=tab][aria-selected=true]')!.textContent).toContain('Chat');
  });

  it('lists only the chats of requests the person can open: their barangays and items', async () => {
    const mswdo = await local('mswdo2');
    // Tawad and Bacolod; Medical and Burial AICS, and the two Dokyu certified copies they process (FE-19). Not TUL-2026-0231 (Poblacion East).
    await until(() => mswdo.rows().length === 5, mswdo.tick);
    expect(mswdo.refs()).toEqual(['TUL-2026-0236', 'TUL-2026-0241', 'DOK-2026-1188', 'DOK-2026-1192', 'TUL-2026-0198']);
    // The Dokyu chats keep the issuing office: the Civil Registrar's.
    expect(text(mswdo.rows()[3])).toContain("Municipal Civil Registrar's Office");
    // MSWDO Staff 2 works Burial and Medical AICS, so they set up the MSWDO's chat tools.
    expect(mswdo.body.querySelector('main a[href="/chats/settings"]')).not.toBeNull();
    const viewer = await local('viewer');
    await until(() => viewer.rows().length === 6, viewer.tick);
    expect(viewer.body.querySelector('main a[href="/chats/settings"]')).toBeNull();

    const tawad = await local('tawad1');
    // Only the barangay documents, all switched off (owner, 17 Nov 2026): no sample request, so no chat.
    await until(() => text(tawad.body.querySelector('main')).includes('No conversations yet'), tawad.tick);
    expect(tawad.rows()).toHaveLength(0);
    // The top-bar barangay filter narrows the list too.
    const sa = await local('sa');
    await until(() => sa.rows().length === 6, sa.tick);
    sa.access.scopeFilter.set('Bacolod');
    await until(() => sa.rows().length === 3, sa.tick);
    expect(sa.refs()).toEqual(['TUL-2026-0241', 'DOK-2026-1188', 'TUL-2026-0198']);
  });

  it('is not open to someone with no request queue, and the top bar shows them no chat entry', async () => {
    const t = await local('editor1', '/balita/balita-posts');
    t.tick();
    expect(t.body.querySelector('header a[href="/chats"]')).toBeNull();
    await t.harness.navigateByUrl('/chats');
    expect(t.router.url).toBe('/no-access');
    await t.harness.navigateByUrl('/chats/settings');
    expect(t.router.url).toBe('/no-access');
  });

  describe('filters (owner, 23 Nov 2026)', () => {
    // One bar per page (11 Dec 2026): Type is a dropdown on the Show bar's row.
    const typeSelect = (t: Awaited<ReturnType<typeof local>>) => t.body.querySelector<HTMLSelectElement>('main select[aria-label=Type]');
    const types = (t: Awaited<ReturnType<typeof local>>) => Array.from(typeSelect(t)?.options ?? []).map(text);
    /** The type now chosen in the dropdown, by its text. */
    const chosenType = (t: Awaited<ReturnType<typeof local>>) => text(typeSelect(t)!.selectedOptions[0]);
    const pickType = (t: Awaited<ReturnType<typeof local>>, label: string) => {
      const sel = typeSelect(t)!;
      sel.value = Array.from(sel.options).find((o) => text(o).startsWith(label))!.value;
      sel.dispatchEvent(new Event('change'));
      t.tick();
    };
    const office = (t: Awaited<ReturnType<typeof local>>) => t.body.querySelector<HTMLSelectElement>('main select[aria-label=Office]');
    const pickOffice = (t: Awaited<ReturnType<typeof local>>, name: string) => {
      const sel = office(t)!;
      sel.value = name;
      sel.dispatchEvent(new Event('change'));
      t.tick();
    };

    it('offers Dokyu and Tulong only (no incident chat in this build), combines a type with Unread and with an office, and says when nothing matches', async () => {
      const t = await local('sa');
      await until(() => t.rows().length === 6, t.tick);
      expect(types(t)).toEqual(['All types', 'Dokyu (1)', 'Tulong (3)']);
      expect(chosenType(t)).toBe('All types');
      pickType(t, 'Tulong');
      await until(() => t.rows().length === 4, t.tick);
      expect(t.refs()).toEqual(['TUL-2026-0236', 'TUL-2026-0241', 'TUL-2026-0231', 'TUL-2026-0198']);
      expect(chosenType(t)).toMatch(/^Tulong/);
      expect(text(t.chip('Unread'))).toBe('Unread (3)');
      t.chip('Unread').click();
      await until(() => t.rows().length === 2, t.tick);
      expect(t.refs()).toEqual(['TUL-2026-0236', 'TUL-2026-0241']);
      // The rows name more than one office, so the office filter is there.
      const offices = Array.from(office(t)!.options).map((o) => o.value);
      expect(offices).toContain("Municipal Civil Registrar's Office");
      pickOffice(t, "Municipal Civil Registrar's Office");
      await until(() => t.rows().length === 0, t.tick);
      expect(text(t.body.querySelector('main'))).toContain("No unread Tulong chats for Municipal Civil Registrar's Office.");
      // The empty state's one control leads back to the list.
      Array.from(t.body.querySelectorAll<HTMLButtonElement>('main button'))
        .find((b) => text(b) === 'Show all chats')!
        .click();
      await until(() => t.rows().length === 3, t.tick);
      expect(chosenType(t)).toBe('All types');
      t.chip('All').click();
      await until(() => t.rows().length === 6, t.tick);
      pickType(t, 'Dokyu');
      await until(() => t.rows().length === 2, t.tick);
      expect(t.refs()).toEqual(['DOK-2026-1188', 'DOK-2026-1192']);
    });

    it('shows no type filter to someone who opens one type only', async () => {
      const t = await local('tawad1');
      await until(() => text(t.body.querySelector('main')).includes('No conversations yet'), t.tick);
      expect(typeSelect(t)).toBeNull();
      expect(office(t)).toBeNull();
    });
  });

  it('is not offered to the MDRRMO here: the sample-data build has no incident report chat', async () => {
    const t = await local('mdrrmo1', '/sakuna/command-and-response');
    t.tick();
    expect(t.body.querySelector('header a[href="/chats"]')).toBeNull();
    await t.harness.navigateByUrl('/chats');
    expect(t.router.url).toBe('/no-access');
  });
});

describe('the request chat inbox against the API', () => {
  const person: Person = {
    id: 'mswdo2',
    name: 'MSWDO Staff 2',
    role: 'MSWDO staff',
    superAdmin: false,
    scope: ['Tawad'],
    tabs: { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View', 'Process'] } } },
  };
  const row = (ref: string, unread: number): StaffChatRow => ({
    request_id: 'id-' + ref,
    reference: ref,
    type_name: 'Burial AICS',
    kind: 'tulong',
    status: 'Under Verification',
    office_name: 'Municipal Social Welfare and Development Office',
    barangay: 'Tawad',
    applicant_label: 'Synthetic Resident ' + ref.slice(-2),
    unread_count: unread,
    state: { open: true, closes_at: null, closed_reason: null },
    last_message: { from: 'resident', body_preview: 'Message about ' + ref, has_photo: false, at: '2026-11-12T01:00:00Z' },
  });

  it('asks the server for the whole list once and filters it here, All or Unread', async () => {
    const get = vi.fn(async (_p: string, o: { query: { filter: string } }) =>
      o.query.filter === 'unread'
        ? { items: [row('TUL-2026-0011', 2)], unread_total: 2 }
        : { items: [row('TUL-2026-0011', 2), row('TUL-2026-0012', 0)], unread_total: 2 },
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
        {
          provide: AccessService,
          useValue: { mode: 'api', current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') },
        },
        { provide: ApiClient, useValue: { enabled: true, get } },
      ],
    });
    const f = TestBed.createComponent(ChatInbox);
    const el = f.nativeElement as HTMLElement;
    const tick = () => f.detectChanges();
    await until(() => el.querySelectorAll('a.row').length === 2, tick);
    expect(get).toHaveBeenCalledWith('/staff/request-chats', { query: { filter: 'all', kind: undefined, office: undefined } });
    expect(text(el)).toContain('Live data');
    expect(el.querySelector('a.row')!.getAttribute('href')).toBe('/requests/tulong/TUL-2026-0011?panel=chat');
    Array.from(el.querySelectorAll<HTMLButtonElement>('button.filter'))
      .find((b) => text(b).startsWith('Unread'))!
      .click();
    await until(() => el.querySelectorAll('a.row').length === 1, tick);
    // Filtered here: the server is not asked again, and the count is the rows' own.
    expect(get.mock.calls.filter((c) => c[0] === '/staff/request-chats')).toHaveLength(1);
    expect(text(el)).toContain('Unread (2)');
    // One type and one office: no type or office filter to choose from.
    expect(el.querySelector('select[aria-label=Type]')).toBeNull();
    expect(el.querySelector('select')).toBeNull();
  });

  describe('with incident report chats (23 Nov 2026)', () => {
    const MDRRMO = 'Municipal Disaster Risk Reduction Management Office';
    const incident: StaffChatRow = {
      request_id: '80ee010a-0000-4000-8000-000000000001',
      reference: 'IR-2026-0001',
      type_name: 'Flooding',
      kind: 'incident',
      status: 'Submitted',
      office_name: MDRRMO,
      barangay: 'Matanglad',
      applicant_label: 'Synthetic Resident 01',
      unread_count: 1,
      state: { open: true, closes_at: null, closed_reason: null },
      can_reply: true,
      last_message: { from: 'resident', body_preview: 'The water is going down now.', has_photo: false, at: '2026-11-23T01:01:00Z' },
    };
    // A kind this portal does not know yet: the server may list it, the portal cannot open it.
    const later: StaffChatRow = { ...row('XX-2026-0001', 3), kind: 'later-kind', request_id: 'later-1' };
    function open(who: Person) {
      const get = vi.fn(async () => ({ items: [incident, row('TUL-2026-0011', 2), later], unread_total: 6 }));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
          { provide: AccessService, useValue: { mode: 'api', current: signal(who), signedIn: signal(who), scopeFilter: signal('ALL') } },
          { provide: ApiClient, useValue: { enabled: true, get } },
        ],
      });
      const f = TestBed.createComponent(ChatInbox);
      return { f, el: f.nativeElement as HTMLElement, tick: () => f.detectChanges(), get };
    }
    const mdrrmo: Person = {
      id: 'mdrrmo1',
      name: 'MDRRMO Staff 1',
      role: 'MDRRMO staff',
      superAdmin: false,
      scope: 'lgu',
      tabs: {
        sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View', 'Respond'] } },
        tulong: { subs: ['applications'], items: { 'Burial AICS': ['View'] } },
      },
    };

    it("lists an incident chat for a Command & response reader and opens it on the report's Chat screen; a kind it cannot open is left out", async () => {
      const t = open(mdrrmo);
      await until(() => t.el.querySelectorAll('a.row').length === 2, t.tick);
      const rows = Array.from(t.el.querySelectorAll<HTMLAnchorElement>('a.row'));
      expect(rows[0].getAttribute('href')).toBe('/sakuna/command-and-response/chat/80ee010a-0000-4000-8000-000000000001');
      for (const part of [
        'Synthetic Resident 01',
        'IR-2026-0001',
        'Brgy. Matanglad',
        'Incident report: Flooding',
        MDRRMO,
        'The water is going down now.',
      ])
        expect(text(rows[0])).toContain(part);
      expect(rows[1].getAttribute('href')).toBe('/requests/tulong/TUL-2026-0011?panel=chat');
      expect(text(t.el)).not.toContain('XX-2026-0001');
      // The unread count leaves out the row that is not shown.
      expect(text(t.el)).toContain('Unread (3)');
      expect(text(t.el)).toContain('Messages residents send about their requests.');
      // Respond on Command & response sets up the MDRRMO's chat tools.
      expect(t.el.querySelector('a[href="/chats/settings"]')).not.toBeNull();
    });

    it('filters by type (only the types the person opens) and office, keeping the unread counts right', async () => {
      const t = open(mdrrmo);
      await until(() => t.el.querySelectorAll('a.row').length === 2, t.tick);
      // One bar per page (11 Dec 2026): Type and Office are dropdowns.
      const typeSel = t.el.querySelector<HTMLSelectElement>('select[aria-label=Type]')!;
      // Tulong (View on an item) and Command & response: two types, never Dokyu.
      expect(Array.from(typeSel.options).map(text)).toEqual(['All types', 'Tulong (2)', 'Incident reports (1)']);
      const sel = t.el.querySelector<HTMLSelectElement>('select[aria-label=Office]')!;
      expect(Array.from(sel.options).map((o) => o.value)).toEqual(['', MDRRMO, 'Municipal Social Welfare and Development Office']);
      typeSel.value = typeSel.options[2].value;
      typeSel.dispatchEvent(new Event('change'));
      await until(() => t.el.querySelectorAll('a.row').length === 1, t.tick);
      expect(text(t.el.querySelector('a.row'))).toContain('IR-2026-0001');
      expect(text(t.el)).toContain('Unread (1)');
      sel.value = 'Municipal Social Welfare and Development Office';
      sel.dispatchEvent(new Event('change'));
      await until(() => t.el.querySelectorAll('a.row').length === 0, t.tick);
      expect(text(t.el)).toContain('No incident report chats for Municipal Social Welfare and Development Office.');
      expect(t.get.mock.calls.filter((c) => (c as unknown[])[0] === '/staff/request-chats')).toHaveLength(1);
    });

    it('shows neither filter to an MDRRMO person who opens incident chats only, all from one office', async () => {
      const only: Person = { ...mdrrmo, tabs: { sakuna: mdrrmo.tabs['sakuna'] } };
      const t = open(only);
      await until(() => t.el.querySelectorAll('a.row').length === 1, t.tick);
      expect(t.el.querySelector('select[aria-label=Type]')).toBeNull();
      expect(t.el.querySelector('select')).toBeNull();
    });

    it('leaves incident chats out for someone who does not read Command & response', async () => {
      const t = open(person);
      await until(() => t.el.querySelectorAll('a.row').length === 1, t.tick);
      expect(t.el.querySelector('a.row')!.getAttribute('href')).toBe('/requests/tulong/TUL-2026-0011?panel=chat');
      expect(text(t.el)).toContain('Unread (2)');
    });
  });
});
