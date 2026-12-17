import { BehaviorSubject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { LiveCoordinationPage } from './coordination-live';
import { CoordinationApi, emptyCoordinationData, emptyCoordinationScope } from '../../core/coordination-api';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
const contact = (version = 1) => ({
  id: 'contact',
  version,
  state: { data: emptyCoordinationData(), content_revision: 1, availability: { value: 'unknown' } },
  verification_current: false,
  publication_current: false,
});
async function setup(view = 'verify') {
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
  };
  TestBed.configureTestingModule({
    imports: [LiveCoordinationPage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { data: { view }, paramMap: new Map([['id', 'contact']]) } } },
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
    page.availabilityEvidence.set('Retained retry evidence');
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.reason()).toBe('Retained retry reason');
    expect(page.availabilityEvidence()).toBe('Retained retry evidence');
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
    page.availabilityEvidence.set('Retained conflict evidence');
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
    expect(page.availabilityEvidence()).toBe('Retained conflict evidence');
    page.adoptLatest();
    expect(page.reason()).toBe('');
    expect(page.availabilityEvidence()).toBe('');
    expect(page.contact()?.version).toBe(3);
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
  it.each([401, 403])('clears protected contact data on denied current read after a successful command (%s)', async (status) => {
    const { page, api, fixture } = await setup();
    api.edit.mockResolvedValue({ entity_id: 'contact', version: 2, command_uuid: 'receipt', recorded_at: 'now', content_revision: 2 });
    api.get.mockRejectedValue(new ApiError(status, 'NO_ACCESS', 'denied'));
    page.reason.set('Private denied reason');
    page.availabilityEvidence.set('Private denied evidence');
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.contact()).toBeNull();
    expect(page.context()).toBeNull();
    expect(page.reason()).toBe('');
    expect(page.availabilityEvidence()).toBe('');
    expect(page.receipt()?.version).toBe(2);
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
    page.availabilityValue.set('reported_available');
    page.availabilityEvidence.set('Private previous evidence');
    page.availabilityChecked.set('2026-10-16T00:00:00Z');
    page.availabilityExpires.set('2026-10-16T01:00:00Z');
    page.evidence.set('Private attestation');
    page.attested.set(true);
  };
  const cleared = () => {
    expect(page.reason()).toBe('');
    expect(page.availabilityValue()).toBe('unknown');
    expect(page.availabilityEvidence()).toBe('');
    expect(page.availabilityChecked()).toBe('');
    expect(page.availabilityExpires()).toBe('');
    expect(page.evidence()).toBe('');
    expect(page.attested()).toBe(false);
  };
  fill();
  params.next(new Map([['id', 'new']]));
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(page.busy()).toBe(false));
  cleared();
  expect(page.contact()).toBeNull();
  // A new contact starts empty, its source read as checked now and good for six months (Flow 4, 17 Dec 2026).
  expect(page.draft()).toEqual({
    ...emptyCoordinationData(),
    source_checked_at: expect.any(String),
    source_expires_at: expect.any(String),
  });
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
    page.availabilityValue.set('reported_available');
    page.availabilityEvidence.set('Private session evidence');
    page.availabilityChecked.set('2026-10-16T00:00:00Z');
    page.availabilityExpires.set('2026-10-16T01:00:00Z');
  };
  const cleared = () => {
    expect(page.reason()).toBe('');
    expect(page.availabilityValue()).toBe('unknown');
    expect(page.availabilityEvidence()).toBe('');
    expect(page.availabilityChecked()).toBe('');
    expect(page.availabilityExpires()).toBe('');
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
