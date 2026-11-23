import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { NormalTransferApi } from '../../core/normal-transfer-api';
import { NormalTransferInbox } from './normal-transfer-inbox';
import { provideRouter } from '@angular/router';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { until } from '../../../testing/until';
import type { Context, Inbox } from '../../core/normal-transfer-types';
const actor = { user_id: '00000000-0000-4000-8000-000000000080', person_id: 'generated-staff' },
  centre = '00000000-0000-4000-8000-000000000005';
const cap = { allowed: true, reasons: [] };
const context: Context = {
  contract: 'S06-TRANSFER-1',
  actor,
  office_ids: [],
  receiving_centre_ids: [centre],
  receiving_centres: [{ id: centre, label: 'Generated receiving centre' }],
  capabilities: { view: cap, reserve: cap, depart: cap, receive: cap, cancel: cap },
  server_time: '2026-10-18T00:00:00Z',
};
const empty: Inbox = {
  contract: 'S06-TRANSFER-1',
  actor,
  centre_id: centre,
  items: [],
  next_cursor: null,
  complete_page: true,
  server_time: '2026-10-18T00:00:00Z',
};
describe('receiving inbox assignment and completeness', () => {
  async function setup(assign = true) {
    const p: Person = { id: actor.person_id, name: 'Generated staff', role: 'Test', superAdmin: true, scope: 'lgu', tabs: {} };
    const viewingAs = signal<string | null>(null),
      api = {
        context: vi
          .fn()
          .mockResolvedValue(assign ? structuredClone(context) : { ...context, receiving_centre_ids: [], receiving_centres: [] }),
        inbox: vi.fn().mockResolvedValue(structuredClone(empty)),
      };
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        {
          provide: AccessService,
          useValue: { current: signal(p), signedIn: signal<Person | null>(p), scopeFilter: signal('ALL'), viewingAs },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
      ],
    }).overrideComponent(NormalTransferInbox, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
    return { fixture, page: fixture.componentInstance, api, viewingAs };
  }
  it('does not interpret super admin as an implicit receiving assignment', async () => {
    const { page, api } = await setup(false);
    expect(page.context()?.receiving_centre_ids).toEqual([]);
    expect(api.inbox).not.toHaveBeenCalled();
    expect(page.page()).toBeNull();
  });
  it('loads a genuinely empty complete page only for an explicitly assigned centre', async () => {
    const { page, api } = await setup();
    expect(page.page()?.items).toEqual([]);
    expect(page.error()).toBe('');
    expect(api.inbox).toHaveBeenCalledWith({ contract: 'S06-TRANSFER-1', centre_id: centre, limit: 20 }, expect.any(AbortSignal));
  });
  it('refuses to query a client-selected unassigned centre', async () => {
    const { page, api } = await setup();
    api.inbox.mockClear();
    await page.selectCentre('unassigned-centre');
    expect(api.inbox).not.toHaveBeenCalled();
    expect(page.page()).toBeNull();
  });
  it.each(['wrong-centre', 'incomplete', 'wrong-actor'])('does not show %s as an empty queue', async (mode) => {
    const { page, api } = await setup();
    const value = structuredClone(empty);
    if (mode === 'wrong-centre') value.centre_id = 'other';
    if (mode === 'incomplete') value.complete_page = false as true;
    if (mode === 'wrong-actor') value.actor = { ...actor, user_id: 'other' };
    api.inbox.mockResolvedValue(value);
    await page.load();
    expect(page.page()).toBeNull();
    expect(page.error()).toContain('could not be verified');
  });
  it('clears previously visible receiving rows on viewed-as identity change', async () => {
    const { page, fixture, viewingAs } = await setup();
    expect(page.page()).not.toBeNull();
    viewingAs.set('other-person');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.context()).toBeNull();
    expect(page.page()).toBeNull();
  });
});

describe('AC 1.3 office assignment hint on the receiving inbox', () => {
  async function render(assign: boolean, scope: { offices: number | null; extra: number | null }) {
    const p: Person = {
      id: actor.person_id,
      name: 'Generated staff',
      role: 'Test',
      superAdmin: false,
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } } },
    };
    const hint = officeHint(scope),
      api = {
        context: vi
          .fn()
          .mockResolvedValue(assign ? structuredClone(context) : { ...context, receiving_centre_ids: [], receiving_centres: [] }),
        inbox: vi.fn().mockResolvedValue(structuredClone(empty)),
      };
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        hint.provider,
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () =>
        !fixture.componentInstance.busy() &&
        text().includes(assign ? 'No matching transfers on this page' : 'No receiving centre assigned'),
      () => fixture.detectChanges(),
    );
    if (!assign) await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => vi.restoreAllMocks());
  it('explains an inbox with no receiving centre to staff who hold Evacuee monitoring', async () => {
    const { fixture, hint } = await render(false, { offices: 1, extra: 0 });
    expect(hint.asked).toEqual(['evacuation']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain(
      'Transfers arrive in your receiving inbox only for receiving centres assigned to you, and you have none yet.',
    );
  });
  it("stays hidden when the person's own scope has an office and a centre", async () => {
    const { fixture } = await render(false, { offices: 1, extra: 1 });
    expect(hintText(fixture)).toBe('');
  });
  it('is not on the inbox of an assigned centre', async () => {
    const { fixture, hint } = await render(true, { offices: 0, extra: 0 });
    expect(hint.asked).toEqual([]);
    expect(hintText(fixture)).toBe('');
  });
});

describe("I-13 other offices' incoming transfers on the receiving inbox", () => {
  async function render(page: Inbox) {
    const p: Person = {
      id: actor.person_id,
      name: 'Generated staff',
      role: 'Test',
      superAdmin: false,
      scope: 'lgu',
      tabs: { sakuna: { subs: ['evacuee-monitoring'], items: { 'Evacuee monitoring': ['View'] } } },
    };
    const api = { context: vi.fn().mockResolvedValue(structuredClone(context)), inbox: vi.fn().mockResolvedValue(page) };
    TestBed.configureTestingModule({
      imports: [NormalTransferInbox],
      providers: [
        provideRouter([]),
        {
          provide: AccessService,
          useValue: {
            current: signal(p),
            signedIn: signal<Person | null>(p),
            scopeFilter: signal('ALL'),
            viewingAs: signal<string | null>(null),
            mode: 'api',
          },
        },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: '/api/v1' } },
        { provide: NormalTransferApi, useValue: api },
        officeHint({ offices: 1, extra: 1 }).provider,
      ],
    });
    const fixture = TestBed.createComponent(NormalTransferInbox);
    await until(
      () => !fixture.componentInstance.busy() && !!fixture.componentInstance.page(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { el, note: el.querySelector('.restricted') };
  }
  afterEach(() => vi.restoreAllMocks());
  it('says how many transfers from other offices are held back, with no names and no link', async () => {
    const { el, note } = await render({ ...structuredClone(empty), restricted_incoming: { families: 1, transfers: 2 } });
    expect(note?.textContent?.trim()).toBe('2 transfers from other offices (details restricted)');
    expect(note?.querySelector('a')).toBeNull();
    expect(el.textContent).toContain('No matching transfers on this page.');
  });
  it('uses the singular for one transfer', async () => {
    const { note } = await render({ ...structuredClone(empty), restricted_incoming: { families: 1, transfers: 1 } });
    expect(note?.textContent?.trim()).toBe('1 transfer from other offices (details restricted)');
  });
  it('shows nothing when the count is zero or the backend does not send it', async () => {
    const zero = await render({ ...structuredClone(empty), restricted_incoming: { families: 0, transfers: 0 } });
    expect(zero.note).toBeNull();
    TestBed.resetTestingModule();
    const older = await render(structuredClone(empty));
    expect(older.note).toBeNull();
    expect(older.el.textContent).not.toContain('other offices');
  });
});
