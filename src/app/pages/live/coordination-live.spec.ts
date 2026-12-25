import { BehaviorSubject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { LiveCoordinationPage } from './coordination-live';
import { CoordinationApi, emptyCoordinationData, emptyCoordinationScope } from '../../core/coordination-api';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { OfficeAccessApi } from '../../core/office-access-api';
import { apiMode } from '../../core/guards';
import { SEARCH_PAUSE_MS } from '../../core/search-as-you-type';
import { sourceLabel, sourceRoom } from '../../core/coordination-words';
import { routes } from '../../app.routes';
import { until } from '../../../testing/until';
import { leaveContactEdit } from './coordination-leave';
const contact = (version = 1) => ({
  id: 'contact',
  version,
  // A saved contact has its required boxes filled; Save with any of them empty is refused on the page (test matrix A10).
  state: {
    data: {
      ...emptyCoordinationData(),
      name: 'Sample hall desk',
      phone: '09170000000',
      office_id: 'o1',
      organization: 'Sample office',
      group: 'Agency' as const,
    },
    content_revision: 1,
    availability: { value: 'unknown' },
  },
  verification_current: false,
  publication_current: false,
});
type Fn = ReturnType<typeof vi.fn>;
async function setup(
  view = 'verify',
  opts: { query?: Record<string, string>; api?: { list?: Fn; audit?: Fn; history?: Fn; create?: Fn } } = {},
) {
  const params = new BehaviorSubject(new Map([['id', 'contact']]));
  const signedIn = signal({ id: 'actor', superAdmin: true });
  const viewingAs = signal(false);
  const current = signal({ id: 'actor', superAdmin: true });
  const api = {
    context: vi.fn().mockResolvedValue({
      actions: [
        'View',
        'Edit coordination contacts',
        'Verify coordination contacts',
        'Publish coordination contacts',
        'View coordination private',
      ],
    }),
    get: vi.fn().mockResolvedValue(contact()),
    list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    edit: vi.fn(),
    verify: vi.fn(),
    publish: vi.fn(),
    assignment: vi.fn(),
    assign: vi.fn(),
    audit: vi.fn(),
    ...opts.api,
  };
  const snapshot = { data: { view }, paramMap: new Map([['id', 'contact']]), queryParamMap: new Map(Object.entries(opts.query ?? {})) };
  TestBed.configureTestingModule({
    imports: [LiveCoordinationPage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot } },
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: CoordinationApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(LiveCoordinationPage);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  return { page: fixture.componentInstance, fixture, api, current, params, signedIn, viewingAs };
}
describe('S10 connected screen boundaries', () => {
  it('requires dedicated fine actions and private permission rather than generic Edit/Verify', async () => {
    const { page } = await setup();
    expect(page.allowed('Edit')).toBe(true);
    page.context.set({
      actions: ['Edit', 'Verify'],
      person_id: 'p',
      super_admin: false,
      scope: null,
      centre_authority: 'unavailable',
      server_time: '',
    });
    expect(page.allowed('Edit')).toBe(false);
    expect(page.allowed('Verify')).toBe(false);
  });
  it('retains an exact command UUID for an uncertain retry then separately reads current state', async () => {
    const { page, api, fixture } = await setup();
    api.edit
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockResolvedValueOnce({ entity_id: 'contact', version: 2, command_uuid: 'receipt', recorded_at: 'now', content_revision: 2 });
    page.reason.set('Retained retry reason');
    page.takeOut.set({ kind: 'withdraw', why: 'Other', other: 'Retained retry evidence' });
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.reason()).toBe('Retained retry reason');
    expect(page.takeOut()?.other).toBe('Retained retry evidence');
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.edit).toHaveBeenCalledTimes(2);
    expect(api.edit.mock.calls[0][1].client_uuid).toBe(api.edit.mock.calls[1][1].client_uuid);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(page.receipt()?.version).toBe(2);
  });
  it('keeps conflicting input until explicit compare/adopt without replaying a write', async () => {
    const { page, api, fixture } = await setup();
    page.setField('name', 'Retained');
    page.reason.set('Retained conflict reason');
    page.takeOut.set({ kind: 'withdraw', why: 'Other', other: 'Retained conflict evidence' });
    api.edit.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.conflict()).toBe(true);
    expect(page.draft().name).toBe('Retained');
    page.save();
    expect(api.edit).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValue(contact(3));
    page.compare();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.contact()?.version).toBe(1);
    expect(page.reason()).toBe('Retained conflict reason');
    expect(page.takeOut()?.other).toBe('Retained conflict evidence');
    page.adoptLatest();
    expect(page.reason()).toBe('');
    expect(page.takeOut()).toBeNull();
    expect(page.contact()?.version).toBe(3);
    expect(page.conflict()).toBe(false);
  });
  it('Keep what I typed puts this person’s boxes on the newer version, and Save sends that version (I2, 25 Dec 2026)', async () => {
    const { page, api, fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    const press = (label: string) =>
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === label)!
        .click();
    page.setField('name', 'Front desk');
    page.reason.set('Typed reason');
    api.edit.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    page.save();
    await until(() => page.conflict() && !page.busy());
    const theirs = contact(3);
    theirs.state.data = { ...theirs.state.data, phone: '09180000000' };
    api.get.mockResolvedValue(theirs);
    fixture.detectChanges();
    press('Compare with their version');
    await until(() => !!page.latest() && !page.busy());
    fixture.detectChanges();
    expect(el.textContent).toContain('Use their version instead');
    press('Keep what I typed');
    fixture.detectChanges();
    expect(page.conflict()).toBe(false);
    // Theirs where this person changed nothing, this person's where they typed.
    expect(page.draft()).toMatchObject({ name: 'Front desk', phone: '09180000000' });
    expect(page.reason()).toBe('Typed reason');
    expect(page.notice()).toContain('What you typed is kept');
    expect(api.edit).toHaveBeenCalledTimes(1);
    api.edit.mockResolvedValue({ entity_id: 'contact', version: 4, command_uuid: 'r', recorded_at: 'now', content_revision: 3 });
    page.save();
    await until(() => api.edit.mock.calls.length === 2 && !page.busy());
    expect(api.edit.mock.calls[1][1]).toMatchObject({ expected_version: 3, data: { name: 'Front desk', phone: '09180000000' } });
  });
  it('a phone another contact has marks Phone and keeps a new contact open to correct (X1, 25 Dec 2026)', async () => {
    const create = vi.fn();
    const { page, api, fixture, params } = await setup('verify', { api: { create } });
    const el = fixture.nativeElement as HTMLElement;
    params.next(new Map([['id', 'new']]));
    fixture.detectChanges();
    await fixture.whenStable();
    await until(() => !page.busy() && page.goodFor() === 6);
    page.setField('name', 'Second desk');
    page.setField('office_id', 'o1');
    page.setField('organization', 'Sample office');
    page.setChoice('group', 'MDRRMO');
    page.setField('phone', '09170000000');
    create.mockRejectedValueOnce(new ApiError(409, 'DIRECTORY_CHANNEL_CONFLICT', 'taken'));
    page.save();
    await until(() => page.refused() === 'phone' && !page.busy());
    fixture.detectChanges();
    expect(page.conflict()).toBe(false);
    expect(el.textContent).not.toContain('Someone saved a newer version');
    const phone = Array.from(el.querySelectorAll('label'))
      .find((l) => l.textContent!.trim().startsWith('Phone'))!
      .querySelector('input')!;
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    expect(phone.closest('fieldset')!.disabled).toBe(false);
    // Said once, under the box.
    const alerts = Array.from(el.querySelectorAll('[role=alert]')).map((x) => x.textContent!.trim());
    expect(alerts.length).toBe(1);
    expect(alerts[0]).toContain('already has this phone number');
    expect(page.draft().name).toBe('Second desk');
    // Corrected, the mark goes and the same form saves.
    phone.value = '09180000000';
    phone.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(page.refused()).toBeNull();
    expect(page.error()).toBe('');
    create.mockResolvedValue({ entity_id: 'contact', version: 1, command_uuid: 'r', recorded_at: 'now', content_revision: 1 });
    page.save();
    await until(() => create.mock.calls.length === 2 && !page.busy());
    expect(create.mock.calls[1][0].data).toMatchObject({ name: 'Second desk', phone: '09180000000' });
    expect(api.edit).not.toHaveBeenCalled();
  });
  it('a check that has run out, or is dated after today, marks Checked on and never says someone changed it (I18, 25 Dec 2026)', async () => {
    const { page, api, fixture } = await setup();
    const day = 86_400_000;
    // Dated after today: said at once, and Save sends nothing.
    page.setCheckedOn(new Date(Date.now() + 3 * day).toISOString().slice(0, 10));
    expect(page.refused()).toBe('source_checked_at');
    page.save();
    expect(api.edit).not.toHaveBeenCalled();
    expect(page.error()).toContain('can’t be later than today');
    const adopt = async (version: number, checked: number, until_: number) => {
      const c = contact(version);
      c.state.data = {
        ...c.state.data,
        source_checked_at: new Date(Date.now() + checked * day).toISOString(),
        source_expires_at: new Date(Date.now() + until_ * day).toISOString(),
      };
      api.get.mockResolvedValue(c);
      page.compare();
      await until(() => page.latest()?.version === version && !page.busy());
      page.adoptLatest();
      page.attested.set(true);
    };
    // Run out: Verify says when, and what to do.
    await adopt(2, -200, -10);
    await page.verify();
    expect(api.verify).not.toHaveBeenCalled();
    expect(page.error()).toContain('ran out on');
    // The server's own refusal of the dates is about the box too, never a clash.
    await adopt(3, -1, 100);
    api.verify.mockRejectedValue(new ApiError(409, 'DIRECTORY_SOURCE_NOT_CURRENT', 'dates'));
    await page.verify();
    await until(() => !page.busy());
    fixture.detectChanges();
    expect(page.refused()).toBe('source_checked_at');
    expect(page.conflict()).toBe(false);
  });
  it('discards a delayed response when the actual actor changes', async () => {
    const { page, api, current, fixture } = await setup('directory');
    let resolve!: (value: unknown) => void;
    api.list.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    page.refresh();
    current.set({ id: 'other', superAdmin: true });
    fixture.detectChanges();
    await Promise.resolve();
    resolve({ items: [contact()], next_cursor: null });
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.rows()).toEqual([]);
  });
  it('does not display an old person assignment after a changed person ID', async () => {
    const { page, api, fixture } = await setup('matrix');
    let resolve!: (value: unknown) => void;
    api.assignment.mockImplementation(() => new Promise((r) => (resolve = r)));
    page.person.set('old');
    page.loadAssignment();
    page.person.set('new');
    resolve({ person_id: 'old', version: 1, scope: emptyCoordinationScope() });
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.assignment()).toBeNull();
  });
  it('Directory access asks a Permissions-only person only for what the server lets them read (live test, 19 Dec 2026)', async () => {
    const officeApi = {
      staff: vi.fn().mockResolvedValue([]),
      references: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'Office 1' }],
        events: [],
        centres: [],
        warehouses: [],
        missing: ['events', 'receiving centers', 'warehouses'],
        partial: [],
      }),
    };
    TestBed.configureTestingModule({ providers: [{ provide: OfficeAccessApi, useValue: officeApi }] });
    const { page, api, current, fixture } = await setup('matrix');
    // The Super Admin: the staff list and the contacts context are read, as before.
    await vi.waitFor(() => expect(officeApi.staff).toHaveBeenCalledTimes(1));
    expect(api.context).toHaveBeenCalled();
    officeApi.staff.mockClear();
    officeApi.references.mockClear();
    api.context.mockClear();
    // Permissions only: no Admin users (the staff list) and no Sakuna › Coordination directory (the context).
    const clerk = { id: 'clerk', superAdmin: false, tabs: { access: { subs: ['permissions'], items: { Permissions: ['View'] } } } };
    current.set(clerk);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(officeApi.references).toHaveBeenCalledTimes(1));
    expect(officeApi.references.mock.calls[0][1]).toBe(clerk);
    expect(officeApi.staff).not.toHaveBeenCalled();
    expect(api.context).not.toHaveBeenCalled();
    // What the page shows when the staff list can't be read: the person's ID is typed; office names still come.
    expect(page.staffList()).toBeNull();
    expect(page.offices()).toEqual([{ id: 'o1', name: 'Office 1' }]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Staff person ID');
  });
  it.each([401, 403])('clears protected contact data on denied current read after a successful command (%s)', async (status) => {
    const { page, api, fixture } = await setup();
    api.edit.mockResolvedValue({ entity_id: 'contact', version: 2, command_uuid: 'receipt', recorded_at: 'now', content_revision: 2 });
    api.get.mockRejectedValue(new ApiError(status, 'NO_ACCESS', 'denied'));
    page.reason.set('Private denied reason');
    page.takeOut.set({ kind: 'withdraw', why: 'Other', other: 'Private denied evidence' });
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.contact()).toBeNull();
    expect(page.context()).toBeNull();
    expect(page.reason()).toBe('');
    expect(page.takeOut()).toBeNull();
    expect(page.receipt()?.version).toBe(2);
  });
  it('N13: an id the server cannot read reads as a link to no contact, not "enter a valid ID"', async () => {
    const { page, api, current, fixture } = await setup();
    api.get.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]));
    current.set({ id: 'other', superAdmin: false });
    fixture.detectChanges();
    await vi.waitFor(() => expect(page.notHere()).toBe(true));
    expect(page.notHereWhy()).toBe('It may have been removed, or the link may be wrong. Nothing was changed.');
  });
  it('a contact outside the scope still says what the person can see (live Flow 4, 15 Dec 2026)', async () => {
    const { page, api, current, fixture } = await setup();
    api.context.mockResolvedValue({
      actions: ['View'],
      person_id: 'other',
      super_admin: false,
      scope: { lgu: false, office_ids: ['o1'], barangay_ids: ['b1'], event_ids: [], centre_ids: [] },
    });
    api.get.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'denied'));
    current.set({ id: 'other', superAdmin: false });
    fixture.detectChanges();
    await vi.waitFor(() => expect(page.notHere()).toBe(true));
    expect(page.context()).toBeNull();
    expect(page.notHereWhy()).toBe('It belongs to a barangay outside your access. Nothing was changed.');
    expect(page.notHereCan()).toBe('You can see contacts for: Barangay b1 and 1 office.');
    fixture.detectChanges();
    const lines = Array.from(fixture.nativeElement.querySelectorAll('app-not-here p') as NodeListOf<HTMLElement>).map((p) =>
      p.textContent?.trim(),
    );
    expect(lines).toEqual([
      'It belongs to a barangay outside your access. Nothing was changed.',
      'You can see contacts for: Barangay b1 and 1 office.',
    ]);
  });
});

it('clears lifecycle evidence across contact route and actor changes without a write', async () => {
  const { page, api, fixture, current, params } = await setup();
  const fill = () => {
    page.reason.set('Private previous reason');
    page.takeOut.set({ kind: 'revoke', why: 'Other', other: 'Private previous evidence' });
    page.attested.set(true);
  };
  const cleared = () => {
    expect(page.reason()).toBe('');
    expect(page.takeOut()).toBeNull();
    expect(page.attested()).toBe(false);
  };
  fill();
  params.next(new Map([['id', 'new']]));
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  cleared();
  expect(page.contact()).toBeNull();
  // A new contact starts empty, its source read as checked now and good for six months (Flow 4, 17 Dec 2026), the
  // Source at LGU website and the line that does not answer at Call 911 (section 33, 18 Dec 2026).
  expect(page.draft()).toEqual({
    ...emptyCoordinationData(),
    source_checked_at: expect.any(String),
    source_expires_at: expect.any(String),
    public_source_label: 'Municipality of Milagros website',
    source_evidence: 'Municipality of Milagros website',
    fallback: 'If this line does not answer, call 911.',
  });
  expect(page.goodFor()).toBe(6);
  fill();
  current.set({ id: 'different', superAdmin: true });
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  cleared();
  expect(api.edit).not.toHaveBeenCalled();
  expect(api.verify).not.toHaveBeenCalled();
  expect(api.publish).not.toHaveBeenCalled();
});
it('clears action evidence on signed-in session identity refresh and view-as changes', async () => {
  const { page, fixture, signedIn, viewingAs } = await setup();
  const fill = () => {
    page.reason.set('Private session reason');
    page.takeOut.set({ kind: 'withdraw', why: 'Other', other: 'Private session evidence' });
  };
  const cleared = () => {
    expect(page.reason()).toBe('');
    expect(page.takeOut()).toBeNull();
  };
  fill();
  signedIn.set({ id: 'actor', superAdmin: true });
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  cleared();
  fill();
  viewingAs.set(true);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  cleared();
  expect(page.allowed('Verify')).toBe(false);
  expect(page.allowed('Publish')).toBe(false);
});

it('FE-40: directory actions without a directory scope say why the list is empty and offer no Add contact', async () => {
  const { page, api, fixture } = await setup('directory');
  page.context.set({
    actions: ['View', 'Edit coordination contacts'],
    person_id: 'mdrrmo-head',
    super_admin: false,
    scope: null,
    centre_authority: 'unavailable',
    server_time: '2026-11-20T00:00:00Z',
  });
  page.rows.set([]);
  fixture.detectChanges();
  const text = (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
  expect(page.noScope()).toBe(true);
  expect(text).toContain('You have no contacts area yet');
  expect(text).not.toContain('No contacts match this search');
  expect(text).not.toContain('Add contact');
  page.context.set({
    actions: ['View', 'Edit coordination contacts'],
    person_id: 'mdrrmo-head',
    super_admin: false,
    scope: { lgu: true, office_ids: [], barangay_ids: [], event_ids: [], centre_ids: [] },
    centre_authority: 'unavailable',
    server_time: '2026-11-20T00:00:00Z',
  });
  fixture.detectChanges();
  expect(page.noScope()).toBe(false);
  expect((fixture.nativeElement as HTMLElement).textContent).toContain('Add contact');
  void api;
});

describe('Contact history (Access control › Audit log)', () => {
  const page0 = () => vi.fn().mockResolvedValue({ items: [], next_cursor: null });
  it("opens the contact named in the Audit log's link even when the contact list is refused (live test, 19 Dec 2026)", async () => {
    const audit = page0();
    const { page, fixture } = await setup('audit', {
      query: { contact: 'c-1' },
      api: { list: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'denied')), audit, history: page0() },
    });
    await vi.waitFor(() => expect(audit).toHaveBeenCalled());
    expect(audit.mock.calls[0][0]).toBe('c-1');
    expect(page.auditContact()?.id).toBe('c-1');
    expect(page.typedAudit()).toBe(false);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('paste the contact');
  });
  it('asks the Coordination directory what may be put back only of someone who may open it (live test, 19 Dec 2026)', async () => {
    const officeApi = { officeChoices: vi.fn().mockResolvedValue([{ id: 'o1', name: 'Office 1' }]) };
    TestBed.configureTestingModule({ providers: [{ provide: OfficeAccessApi, useValue: officeApi }] });
    const audit = page0();
    const { page, api, current, fixture } = await setup('audit', { query: { contact: 'c-1' }, api: { audit, history: page0() } });
    // The Super Admin: the context is read, as before, and Put back is offered.
    await vi.waitFor(() => expect(page.canPutBack()).toBe(true));
    expect(api.context).toHaveBeenCalled();
    expect(officeApi.officeChoices).not.toHaveBeenCalled();
    api.context.mockClear();
    // The Municipal Administrator: Access control, no Sakuna › Coordination directory. The server would refuse the
    // context, so it is not asked; Put back is not offered (they could not save it), and office names still come.
    const administrator = {
      id: 'administrator',
      superAdmin: false,
      tabs: { access: { subs: ['audit-log', 'permissions'], items: { 'Audit log': ['View'], Permissions: ['View'] } } },
    };
    current.set(administrator);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(officeApi.officeChoices).toHaveBeenCalledTimes(1));
    expect(officeApi.officeChoices.mock.calls[0][0]).toBe(administrator);
    await vi.waitFor(() => expect(page.offices()).toEqual([{ id: 'o1', name: 'Office 1' }]));
    expect(api.context).not.toHaveBeenCalled();
    expect(page.canPutBack()).toBe(false);
  });
  it('live run X6 (25 Dec 2026): the contact search follows what is typed, and an older answer never replaces a newer one', async () => {
    const answers = new Map<string, (v: object) => void>(),
      list = vi.fn((q: { search: string }) =>
        q.search ? new Promise((done) => answers.set(q.search, done)) : Promise.resolve({ items: [], next_cursor: null }),
      );
    const { page, fixture } = await setup('audit', { api: { list: list as unknown as Fn, audit: page0(), history: page0() } });
    await until(
      () => page.auditListed(),
      () => fixture.detectChanges(),
    );
    const type = async (words: string) => {
      const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[name="csearch"]')!;
      box.value = words;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await until(
        () => answers.has(words),
        () => fixture.detectChanges(),
      );
    };
    await type('sam');
    await type('sample');
    answers.get('sample')!({ items: [{ ...contact(), id: 'new' }], next_cursor: null });
    await until(
      () => page.auditListed(),
      () => fixture.detectChanges(),
    );
    answers.get('sam')!({ items: [{ ...contact(), id: 'old' }], next_cursor: null });
    await fixture.whenStable();
    expect(page.contactResults().map((c) => c.id)).toEqual(['new']);
  });
  it('Show history pressed right after a letter stays open, and Enter asks once (25 Dec 2026)', async () => {
    const list = vi.fn(async (_q: { search: string }) => ({ items: [contact()], next_cursor: null }));
    const { page, fixture } = await setup('audit', { api: { list: list as unknown as Fn, audit: page0(), history: page0() } });
    await until(
      () => page.auditListed() && page.contactResults().length === 1,
      () => fixture.detectChanges(),
    );
    const el = fixture.nativeElement as HTMLElement;
    /** Types with the pause after a letter in the spec's hands; `then` is what the person does before it is over. */
    const type = (words: string, then: () => void) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const box = el.querySelector<HTMLInputElement>('input[name="csearch"]')!;
        box.value = words;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        then();
        fixture.detectChanges();
        vi.advanceTimersByTime(SEARCH_PAUSE_MS);
        fixture.detectChanges();
      } finally {
        vi.useRealTimers();
      }
    };
    list.mockClear();
    type('sam', () => el.querySelector('form.dsearch')!.dispatchEvent(new Event('submit', { cancelable: true })));
    expect(list.mock.calls.map(([q]) => q.search)).toEqual(['sam']);
    await until(
      () => page.auditListed() && page.contactResults().length === 1,
      () => fixture.detectChanges(),
    );
    type('samp', () => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Show history')!.click());
    expect(page.auditContact()?.id).toBe('contact');
    expect(list).toHaveBeenCalledOnce();
  });
  it('asks for the link or ID only when none was given and the list is refused', async () => {
    const audit = page0();
    const { page, fixture } = await setup('audit', {
      api: { list: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'denied')), audit, history: page0() },
    });
    await vi.waitFor(() => expect(page.typedAudit()).toBe(true));
    expect(audit).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('paste the contact');
  });
});
describe('Test matrix A (23 Dec 2026): Save with empty boxes', () => {
  it('names each empty box, marks it red and saves nothing', async () => {
    const { page, api } = await setup();
    page.setField('name', ' ');
    page.setField('phone', '');
    page.setField('organization', '');
    await page.save();
    expect(api.edit).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Name, Phone (or a website), Organization. Nothing was saved.');
    expect([...page.bad()]).toEqual(['name', 'phone', 'organization']);
    page.setField('website', 'milagrosmasbate.gov.ph');
    expect([...page.bad()]).toEqual(['name', 'organization']);
  });
  it('asks for a new contact’s service: filed as MDRRMO by itself, the app’s Call MDRRMO button could ring it (25 Dec 2026)', async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ entity_id: 'contact', version: 1, command_uuid: 'r', recorded_at: 'now', content_revision: 1 });
    const { page, params, fixture } = await setup('verify', { api: { create } });
    params.next(new Map([['id', 'new']]));
    await until(
      () => page.id === 'new' && !page.busy() && !!page.draft().fallback,
      () => fixture.detectChanges(),
    );
    const el = fixture.nativeElement as HTMLElement;
    const services = () => Array.from(el.querySelectorAll<HTMLButtonElement>('[aria-labelledby="svc-l"] [role=radio]'));
    const chosen = () => services().filter((b) => b.getAttribute('aria-checked') === 'true');
    expect(services().length).toBe(6);
    expect(chosen()).toEqual([]);
    page.setField('name', 'Sample hospital desk');
    page.setField('phone', '09170000000');
    page.setField('office_id', 'o1');
    page.setField('organization', 'Sample hospital');
    await page.save();
    fixture.detectChanges();
    expect(create).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Service. Nothing was saved.');
    expect(el.textContent).toContain('Choose the service this number belongs to.');
    // Only MDRRMO says what it does in the app.
    page.setChoice('group', 'MDRRMO');
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Choose the service this number belongs to.');
    expect(el.textContent).toContain('the app’s “Call MDRRMO” button rings this number');
    services()
      .find((b) => b.textContent!.trim() === 'Hospital')!
      .click();
    fixture.detectChanges();
    expect(chosen().map((b) => b.textContent!.trim())).toEqual(['Hospital']);
    expect(el.textContent).not.toContain('Call MDRRMO');
    void page.save();
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].data.group).toBe('Hospital');
  });
});

describe('Test matrix E6.3 (24 Dec 2026): leaving a contact edit with unsaved changes', () => {
  it('asks first through the route guard, and leaves without asking when nothing changed or the change is saved', async () => {
    const { page, api, fixture } = await setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const guard = () => TestBed.runInInjectionContext(() => leaveContactEdit(page, null as never, null as never, null as never));
    // Nothing typed: leaving asks nothing.
    expect(guard()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    // A cleared name (as in the live test) is an unsaved change: No keeps the page and the input.
    page.setField('name', '');
    expect(guard()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('Your changes to Sample hall desk aren’t saved. Leave this page and discard them?');
    expect(page.draft().name).toBe('');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    ask.mockReturnValue(true);
    expect(guard()).toBe(true);
    // Saved: the page reads the contact again and leaving asks nothing.
    ask.mockClear();
    page.setField('name', 'Sample hall desk, night line');
    api.edit.mockResolvedValueOnce({ entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 2 });
    api.get.mockResolvedValueOnce({
      ...contact(2),
      state: { ...contact(2).state, data: { ...contact(2).state.data, name: 'Sample hall desk, night line' } },
    });
    void page.save();
    await until(
      () => !page.busy() && page.contact()?.version === 2,
      () => fixture.detectChanges(),
    );
    expect(page.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    ask.mockRestore();
  });

  it('live run L1.2 (25 Dec 2026): Take out of the app asks before a reason chosen in its box is lost', async () => {
    const { page } = await setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.spyOn(page, 'takeOutKinds').mockReturnValue(['withdraw', 'revoke']);
    page.openTakeOut();
    page.closeTakeOut();
    expect(page.takeOut()).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    page.openTakeOut();
    page.setTakeOut({ kind: 'revoke' });
    page.closeTakeOut();
    expect(ask).toHaveBeenCalledWith('Close and discard the reason you chose?');
    expect(page.takeOut()).not.toBeNull();
    // The page asks too, before a link leads away.
    expect(page.leave()).toBe(false);
    ask.mockReturnValue(true);
    page.closeTakeOut();
    expect(page.takeOut()).toBeNull();
    ask.mockRestore();
  });
  it('asks before a new contact with typed boxes is left, not for the boxes the page filled in itself', async () => {
    const { page, params, fixture } = await setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    params.next(new Map([['id', 'new']]));
    await until(
      () => page.id === 'new' && !page.busy() && !!page.draft().fallback,
      () => fixture.detectChanges(),
    );
    expect(page.leave()).toBe(true);
    page.setField('name', 'Sample barangay desk');
    expect(page.leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('This new contact isn’t saved. Leave this page and discard it?');
    ask.mockRestore();
  });

  it('is wired on the connected contact page only', () => {
    const shell = routes.find((r) => r.path === '' && r.children)!;
    const verify = shell.children!.filter((r) => r.path === 'sakuna/hotlines/verify/:id' && r.canMatch?.includes(apiMode));
    expect(verify.length).toBe(1);
    expect(verify[0].canDeactivate).toEqual([leaveContactEdit]);
    const directory = shell.children!.find((r) => r.path === 'sakuna/coordination-directory' && r.canMatch?.includes(apiMode))!;
    expect(directory.canDeactivate).toBeUndefined();
  });
});

it('edge check R12 (25 Dec 2026): Good for counts months on the Manila calendar, and still reads the old saved dates', async () => {
  const { page } = await setup();
  page.setGoodFor(6);
  page.setCheckedOn('2026-12-01');
  // Midnight on 1 Jun 2027 in Milagros, not 31 May.
  expect(page.draft().source_expires_at).toBe('2027-05-31T16:00:00.000Z');
  page.setCheckedOn('2026-03-01');
  expect(page.draft().source_expires_at).toBe('2026-08-31T16:00:00.000Z');
  // A month without that day ends on its last one: 31 Aug and 6 months is 28 Feb.
  page.setCheckedOn('2026-08-31');
  expect(page.draft().source_expires_at).toBe('2027-02-27T16:00:00.000Z');
  // Saved before the fix: 1 Mar and 6 months was kept as 29 Aug. It still reads as 6 months.
  page.draft.update((d) => ({ ...d, source_checked_at: '2026-02-28T16:00:00.000Z', source_expires_at: '2026-08-28T16:00:00.000Z' }));
  expect(page.goodFor()).toBe(6);
});

describe('Edge check, limits (25 Dec 2026): the contact form takes as much as the server does', () => {
  it('gives each box its limit, by its label', async () => {
    const { fixture, page } = await setup();
    for (const x of ['website', 'public_location', 'private_location', 'private_note'] as const) page.openExtra(x);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const box = (label: string) =>
      Array.from(el.querySelectorAll('label.field'))
        .find((l) => l.textContent!.replace(/\s+/g, ' ').trim().startsWith(label))!
        .querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')!;
    expect(box('Name').maxLength).toBe(120);
    expect(box('Phone').maxLength).toBe(40);
    expect(box('Website').maxLength).toBe(1000);
    expect(box('Location residents see').maxLength).toBe(300);
    expect(box('Location · staff only').maxLength).toBe(1000);
    expect(box('Staff note').maxLength).toBe(4000);
  });
  it('the source and its link share one line of 2,000 characters', () => {
    expect(sourceRoom({ key: 'other', other: 'x'.repeat(500), link: '' }, 'link')).toBe(1498);
    expect(sourceRoom({ key: 'other', other: '', link: 'y'.repeat(100) }, 'other')).toBe(1898);
    expect(sourceRoom({ key: 'other', other: '', link: '' }, 'other')).toBe(2000);
    const p = { key: 'called' as const, other: '', link: '' };
    expect(sourceLabel({ ...p, link: 'z'.repeat(sourceRoom(p, 'link')) })).toHaveLength(2000);
  });
});

describe('Edge matrix O6 (25 Dec 2026): the directory’s tiles count every contact', () => {
  /** A verified contact whose check runs out on that day. */
  const due = (n: number, until: string) => {
    const c = contact();
    return {
      ...c,
      id: 'c' + n,
      verification_current: true,
      state: {
        ...c.state,
        data: { ...c.state.data, name: 'Sample contact ' + n },
        verification: { expires_at: until, checked_at: '2026-01-01T00:00:00Z' },
      },
    };
  };
  const far = '2099-01-01T00:00:00Z';
  const tile = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('.dtile'))
      .find((t) => t.querySelector('small')!.textContent === label)!
      .querySelector('b')!.textContent;
  it('live run X6 (25 Dec 2026): the list follows what is typed, once typing pauses, with no Enter', async () => {
    const list = vi.fn(async (_q: { search: string }) => ({ items: [due(1, far)], next_cursor: null }));
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.dsearch input')!;
    list.mockClear();
    for (const words of ['s', 'sam', 'sample']) {
      box.value = words;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await until(
      () => list.mock.calls.length > 0 && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(list.mock.calls.map(([q]) => q.search)).toEqual(['sample']);
  });
  it('reads the pages after the first, so a check running out on the third page is counted', async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const pages: Record<string, unknown> = {
      '': { items: Array.from({ length: 30 }, (_, i) => due(i, far)), next_cursor: 'p2' },
      p2: { items: [due(30, far)], next_cursor: 'p3' },
      p3: { items: [due(31, soon)], next_cursor: null },
    };
    const list = vi.fn(async (q: { cursor?: string }) => pages[q.cursor ?? '']);
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => page.rows().length === 32 && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(list).toHaveBeenCalledTimes(3);
    expect([tile(el, 'All contacts'), tile(el, 'Check due in 30 days')]).toEqual(['32', '1']);
    // The table stays short: 25 at a time.
    expect(el.querySelectorAll('.dtable tbody tr.rowlink').length).toBe(25);
    expect(el.querySelector('.dfoot')!.textContent).toContain('1–25 of 32');
    // Look check (25 and 26 Dec 2026): a website breaks after a slash or before a dot in a narrow column, never inside a word.
    const web = { state: { data: { phone: null, website: 'https://example.gov.ph/department-offices/' } } };
    expect(page.phoneParts(web as never)).toEqual(['https://', 'example', '.gov', '.ph/', 'department-offices/']);
    const call = { state: { data: { phone: null, website: 'www.example.ph//a..b/' } } };
    expect(page.phoneParts(call as never).join('')).toBe('www.example.ph//a..b/');
  });
  it('P3-7 (26 Dec 2026): Read again that fails keeps every contact and says from when they are', async () => {
    let down = '';
    const list = vi.fn(async (q: { search: string; cursor?: string }) => {
      if (down === (q.cursor ?? 'first')) throw new ApiError(503, 'UNAVAILABLE', 'x');
      return q.cursor ? { items: [due(2, far)], next_cursor: null } : { items: [due(1, far)], next_cursor: 'p2' };
    });
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    page.context.update((c) => ({ ...c!, super_admin: true }));
    const el = fixture.nativeElement as HTMLElement,
      settle = (ready: () => boolean) =>
        until(
          () => ready() && !page.busy(),
          () => fixture.detectChanges(),
        ),
      again = () => el.querySelector<HTMLButtonElement>('button[aria-label="Read again"]')!.click();
    await settle(() => page.rows().length === 2);
    // The first page came and the second did not: the list is not cut to the first page.
    for (const part of ['first', 'p2']) {
      down = part;
      again();
      await settle(() => !!page.error());
      expect(page.error()).toMatch(/What you see is from .+ [AP]M\.$/);
      expect(el.querySelectorAll('.dtable tbody tr.rowlink').length).toBe(2);
      expect(tile(el, 'All contacts')).toBe('2');
      down = '';
      again();
      await settle(() => !page.error());
    }
  });
  it('words that can’t be searched are looked up in the contacts read before; an emptied box brings all of them back (26 Dec 2026)', async () => {
    let down = false;
    const list = vi.fn(async (q: { search: string }) => {
      if (down) throw new ApiError(0, 'NETWORK', 'x');
      return { items: [due(1, far), due(2, far)].filter((c) => c.state.data.name.includes(q.search)), next_cursor: null };
    });
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    page.context.update((c) => ({ ...c!, super_admin: true }));
    const el = fixture.nativeElement as HTMLElement,
      settle = (ready: () => boolean) =>
        until(
          () => ready() && !page.busy(),
          () => fixture.detectChanges(),
        ),
      type = (words: string) => {
        const box = el.querySelector<HTMLInputElement>('.dsearch input')!;
        box.value = words;
        box.dispatchEvent(new Event('input'));
      },
      names = () => Array.from(el.querySelectorAll('.dtable tbody tr.rowlink')).map((r) => /Sample contact \d/.exec(r.textContent!)?.[0]);
    await settle(() => page.rows().length === 2);
    down = true;
    type('SAMPLE  contact 2');
    await settle(() => !!page.error());
    expect(names()).toEqual(['Sample contact 2']);
    expect(page.error()).toMatch(/What you see is from .+ [AP]M\.$/);
    // Nothing by that name in them: said with from when they are, never as if it had been searched just now.
    type('nobody');
    await settle(() => names().length === 0);
    expect(el.textContent).toContain('No contacts match this search.');
    expect(page.error()).toContain('What you see is from');
    // Still no signal: emptying the box shows every contact again.
    type('');
    await settle(() => names().length === 2);
    expect(page.error()).toContain('What you see is from');
    down = false;
    type('contact 1');
    await settle(() => !page.error() && names().length === 1);
    expect(names()).toEqual(['Sample contact 1']);
  });
  it('contacts never read yet: a search that fails claims nothing, and an emptied box reads them (26 Dec 2026)', async () => {
    let down = true;
    const list = vi.fn(async () => {
      if (down) throw new ApiError(0, 'NETWORK', 'x');
      return { items: [due(1, far)], next_cursor: null };
    });
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    page.context.update((c) => ({ ...c!, super_admin: true }));
    const el = fixture.nativeElement as HTMLElement,
      settle = (ready: () => boolean) =>
        until(
          () => ready() && !page.busy(),
          () => fixture.detectChanges(),
        ),
      type = (words: string) => {
        const box = el.querySelector<HTMLInputElement>('.dsearch input')!;
        box.value = words;
        box.dispatchEvent(new Event('input'));
      };
    await settle(() => !!page.error());
    list.mockClear();
    type('hospital');
    await settle(() => list.mock.calls.length === 1);
    expect(page.rows()).toEqual([]);
    expect(page.error()).not.toContain('What you see is from');
    expect(tile(el, 'All contacts')).toBe('–');
    expect(el.textContent).toContain('The contacts could not be read.');
    expect(el.textContent).not.toMatch(/No contacts match|0 contacts/);
    down = false;
    type('');
    await settle(() => page.rows().length === 1);
    expect(page.error()).toBe('');
  });
  it('says so when the rest can’t be read: "30+", and what the numbers count', async () => {
    const list = vi.fn(async (q: { cursor?: string }) => {
      if (q.cursor) throw new ApiError(500, 'INTERNAL', 'down');
      return { items: Array.from({ length: 30 }, (_, i) => due(i, far)), next_cursor: 'p2' };
    });
    const { fixture, page } = await setup('directory', { api: { list: list as unknown as Fn } });
    await until(
      () => !!page.error() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(tile(el, 'All contacts')).toBe('30+');
    expect(el.querySelector('.dfoot')!.textContent!.replace(/\s+/g, ' ')).toContain(
      '30 contacts read so far; the numbers above count only these',
    );
    expect(Array.from(el.querySelectorAll('.dfoot button')).some((b) => b.textContent!.trim() === 'Load more contacts')).toBe(true);
  });
});
