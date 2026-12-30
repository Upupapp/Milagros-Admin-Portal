import { TestBed } from '@angular/core/testing';
import { Component, input, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { CentreProfilesApi, blankCentreProfile, unknownReportedServices } from '../../core/centre-profiles-api';
import { LiveCentreProfiles, centreCommandCopy, centreSharerText } from './centre-profiles';
import { API_CONFIG } from '../../core/api-config';
import { Toasts } from '../../core/toast';
import { CentreSummary } from './centre-summary';
import { until } from '../../../testing/until';
const centre = (version = 1) => ({
  id: 'centre',
  version,
  // A saved profile has its required boxes filled; Save with any empty is refused on the page (test matrix B2.1).
  state: {
    profile: {
      ...blankCentreProfile(),
      name: 'Sample center',
      barangay_id: 'barangay',
      address: 'Sample address',
      manager: 'Sample manager',
      source_evidence: 'Sample source',
    },
    content_revision: 1,
    sample_origin: true,
  },
  sharing_current: false,
  location_review: 'unconfirmed',
  operational_authority: 'unavailable',
});
async function setup(read?: ApiError) {
  const params = new BehaviorSubject(new Map([['id', 'centre']])),
    current = signal({ id: 'actor', superAdmin: true }),
    signedIn = signal({ id: 'actor', superAdmin: true }),
    viewingAs = signal(false);
  const api = {
    context: vi.fn().mockResolvedValue({
      actions: ['View', 'Edit centre profiles', 'Share centre profiles', 'View centre private', 'View centre history'],
    }),
    barangays: vi.fn().mockResolvedValue({ items: [{ id: 'barangay', name: 'Test barangay' }] }),
    get: read ? vi.fn().mockRejectedValue(read) : vi.fn().mockResolvedValue(centre()),
    edit: vi.fn(),
    share: vi.fn(),
    withdraw: vi.fn(),
    publicDetail: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [LiveCentreProfiles],
    providers: [
      provideRouter([]),
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
      {
        provide: ActivatedRoute,
        // The setup opens inside this page and reads the address's query too.
        useValue: {
          paramMap: params,
          queryParamMap: new BehaviorSubject(new Map()),
          snapshot: { data: { view: 'profile' }, paramMap: new Map([['id', 'centre']]) },
        },
      },
      { provide: AccessService, useValue: { current, signedIn, viewingAs } },
      { provide: CentreProfilesApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(LiveCentreProfiles);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  return { page: fixture.componentInstance, fixture, api, params, current, signedIn, viewingAs };
}
describe('S05-A1 connected center screens', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  /** 10 Dec 2026, 4:00 PM in Milagros: Share with residents compares its two dates with the time now (J11). */
  const pin = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
  };
  it.each(['actual actor', 'permission', 'version', 'draft', 'sharing evidence'])(
    'does not dispatch after %s changes during token refresh',
    async (change) => {
      const { page, api, signedIn } = await setup(),
        real = TestBed.runInInjectionContext(() => new CentreProfilesApi()),
        client = TestBed.inject(ApiClient);
      let release!: (v: boolean) => void,
        calls = 0;
      client.token = () => 'token';
      client.tokenExpiring = () => true;
      client.refreshSession = () => new Promise<boolean>((r) => (release = r));
      api.edit.mockImplementation((id, profile, key, guard) => real.edit(id, profile, key, guard));
      vi.stubGlobal('fetch', async () => {
        calls++;
        return new Response(JSON.stringify({ entity_id: 'centre', version: 2 }));
      });
      page.setText('name', 'Synthetic reviewed');
      page.save();
      if (change === 'actual actor') signedIn.set({ id: 'another-actual', superAdmin: true });
      if (change === 'permission') page.context.update((c) => ({ ...c!, actions: [] }));
      if (change === 'version') page.record.set(centre(3) as any);
      if (change === 'draft') page.setText('name', 'Changed');
      if (change === 'sharing evidence') page.shareEvidence.set('Changed');
      release(true);
      await vi.waitFor(() => expect(page.busy()).toBe(false));
      expect(calls).toBe(0);
    },
  );
  it("shares with date-time pickers: checked defaults to now, and Manila picks are sent with Manila's offset (D2.5)", async () => {
    pin();
    const { page, fixture, api } = await setup();
    // Sharing is a switch on the summary (owner, 15 Dec 2026); turning it on opens the sharing dialog.
    page.dialog.set('share');
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const pickers = Array.from(el.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]'));
    const labelText = (i: HTMLElement) => {
      const label = i.closest('label')!.cloneNode(true) as HTMLElement;
      label.querySelectorAll('.req-mark').forEach((mark) => mark.remove());
      return label.textContent!.trim();
    };
    expect(pickers.map(labelText)).toEqual(['Details checked on', 'Share until']);
    expect(pickers.every((i) => i.closest('label')!.querySelector('.req-mark') && i.getAttribute('aria-required') === 'true')).toBe(true);
    expect(el.textContent).not.toContain('ISO date');
    expect(Math.abs(Date.parse(page.checked()) - Date.now())).toBeLessThan(120000);
    expect(pickers[0].value).toBe(page.local(page.checked()));
    pickers[0].value = '2026-12-10T15:31';
    pickers[0].dispatchEvent(new Event('input'));
    pickers[1].value = '2026-12-17T15:31';
    pickers[1].dispatchEvent(new Event('input'));
    expect(page.checked()).toBe('2026-12-10T07:31:00.000Z');
    expect(page.expires()).toBe('2026-12-17T07:31:00.000Z');
    api.share.mockResolvedValue({ entity_id: 'centre', version: 2 });
    page.shareEvidence.set('Synthetic evidence');
    page.attested.set(true);
    page.share();
    await vi.waitFor(() => expect(api.share).toHaveBeenCalled());
    expect(api.share.mock.calls[0][2]).toEqual({
      attested: true,
      evidence: 'Synthetic evidence',
      checked_at: '2026-12-10T15:31:00+08:00',
      expires_at: '2026-12-17T15:31:00+08:00',
    });
  });
  it('names the empty boxes of Share with residents by their labels and sends nothing (test matrix D2.5, D2.6)', async () => {
    pin();
    const { page, fixture, api } = await setup();
    page.dialog.set('share');
    page.checked.set('');
    page.attested.set(true);
    page.share();
    fixture.detectChanges();
    expect(api.share).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Details checked on, Share until, How you checked. Nothing was saved.');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('[aria-invalid="true"]').length).toBe(3);
    // A refusal from the server names the fields as the dialog labels them, never "Evidence" or "Invalid ISO datetime".
    api.share.mockRejectedValue(
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
        { path: '/expires_at', message: 'Invalid ISO datetime' },
        { path: '/evidence', message: 'Required' },
      ]),
    );
    page.checked.set('2026-12-10T07:31:00.000Z');
    page.expires.set('2026-12-17T07:31:00.000Z');
    page.shareEvidence.set('Called the barangay captain');
    page.attested.set(true);
    page.share();
    await until(() => !page.busy() && api.share.mock.calls.length === 1);
    expect(page.error()).toBe('Some details need fixing. Share until: choose a date and time. How you checked: fill this in.');
  });
  it('offers what was typed in Share with residents again in the same visit; only the tick is asked again (D2.9)', async () => {
    pin();
    const { page, api } = await setup();
    page.shareEvidence.set('Called the barangay captain');
    page.expires.set('2026-12-17T07:31:00.000Z');
    page.attested.set(true);
    api.share.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockResolvedValue(centre(2));
    page.share();
    await until(() => !page.busy() && page.record()?.version === 2);
    expect(page.shareEvidence()).toBe('Called the barangay captain');
    expect(page.expires()).toBe('2026-12-17T07:31:00.000Z');
    expect(page.attested()).toBe(false);
  });
  // E2E 10 Dec 2026: saving as MDRRMO Staff ended sharing silently, nothing said who shares again, and sharing read "saved".
  const sharedCentre = (version = 1) => ({
    ...centre(version),
    sharing_current: true,
    state: {
      ...centre(version).state,
      sharing: {
        content_revision: 1,
        shared_by: null,
        recorded_at: '2026-12-10T07:31:00.000Z',
        checked_at: '2026-12-10T07:31:00.000Z',
        expires_at: '2026-12-17T07:31:00.000Z',
        evidence: '',
      },
    },
  });
  const staffActions = ['View', 'Edit centre profiles', 'View centre private', 'View centre history'];
  it('tells MDRRMO staff who shares: in the sharing step, before saving a shared center, and after the save ended sharing', async () => {
    const { page, fixture, api } = await setup();
    page.context.update((c) => ({ ...c!, actions: staffActions }));
    page.record.set(sharedCentre() as any);
    page.dialog.set('profile');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="switch"]')!.hasAttribute('disabled')).toBe(true);
    expect(el.textContent).toContain('Shared with residents until 17 Dec 2026');
    expect(el.textContent).toContain('Only the Local Disaster Risk Reduction and Management Officer');
    expect(el.textContent).toContain('This center is shared with residents now. Saving any change ends sharing.');
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2, public_share_ended: true });
    api.get.mockResolvedValue(centre(2));
    page.setText('name', 'Synthetic reviewed');
    page.save();
    await vi.waitFor(() => expect(page.notice()).toContain('Saving ended public sharing'));
    expect(page.notice()).toContain('can share it again');
    expect(page.notice()).not.toContain('Share it again below');
  });
  it('says before a profile save that it ends the readiness approval, with the people inside (test matrix D2.11)', async () => {
    const { page } = await setup();
    expect(page.saveEndsNote()).toBe('');
    page.readiness.set({
      declaration: { state: 'approved', decision: { kind: 'approved' } },
      applicability: { available: true, reasons: [] },
      basis: null,
      counter: { counts: { present: 3, present_families: 1, reserved: 0, reserved_families: 0, rooms: [] } },
    } as any);
    // 26 Dec 2026: a corrected name, manager, phone number or map pin leaves the approval alone; the number of people does not.
    page.record.set(centre() as any);
    page.draft.set(structuredClone(centre().state.profile) as any);
    page.setText('name', 'Synthetic corrected');
    page.setText('manager', 'Synthetic new manager');
    page.setText('contact', 'Synthetic number');
    expect(page.saveEndsNote()).toBe('');
    page.draft.update((p) => ({ ...p, reported_capacity: 77 }));
    expect(page.saveEndsNote()).toBe(
      'Saving this change ends its readiness approval: check-in stops until it is approved again. 3 people are inside now.',
    );
    page.record.set(sharedCentre() as any);
    expect(page.saveEndsNote()).toContain('inside now. This center is shared with residents now. Saving any change ends sharing.');
  });
  it('FI-1 (24 Dec 2026): a save that ends the readiness approval asks first, and says what comes after it', async () => {
    const { page, fixture, api } = await setup();
    page.readiness.set({
      declaration: { state: 'approved', decision: { kind: 'approved' } },
      applicability: { available: true, reasons: [] },
      basis: null,
      counter: { counts: { present: 3, present_families: 1, reserved: 0, reserved_families: 0, rooms: [] } },
    } as any);
    page.setText('address', 'Synthetic other address');
    page.save();
    expect(api.edit).not.toHaveBeenCalled();
    expect(page.confirmEnds()).toBe(true);
    fixture.detectChanges();
    const dlg = (fixture.nativeElement as HTMLElement).querySelector('app-confirm-dialog')!;
    expect(dlg.textContent).toContain('Check-in at Sample center stops');
    expect(dlg.textContent).toContain('3 people are inside now. People inside stay recorded.');
    // EC-5 (25 Dec 2026): what works next is in Setup; the readiness page could send nothing until then.
    expect(dlg.textContent).toContain('Save and open Setup');
    expect(dlg.textContent).toContain('After saving, its Setup opens. Press Link to the new profile,');
    expect(dlg.textContent).toContain('Don’t save');
  });
  it('after sharing, says it is shared and until when, not "saved"', async () => {
    pin();
    const { page, api } = await setup();
    api.share.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockResolvedValue(sharedCentre(2));
    page.shareEvidence.set('Synthetic evidence');
    page.expires.set('2026-12-17T07:31:00.000Z');
    page.attested.set(true);
    page.share();
    await vi.waitFor(() => expect(page.notice()).toContain('Shared with residents until 17 Dec 2026'));
    expect(page.notice()).not.toContain('saved');
  });
  it('edge check J11 (25 Dec 2026): each wrong sharing date is named by its box, and nothing is sent', async () => {
    pin();
    const { page, fixture, api } = await setup();
    page.dialog.set('share');
    const share = (checked: string, until: string) => {
      page.checked.set(checked);
      page.expires.set(until);
      page.shareEvidence.set('Called the barangay captain');
      page.attested.set(true);
      page.share();
      fixture.detectChanges();
    };
    const red = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('input[type="datetime-local"]')).map((i) =>
        i.getAttribute('aria-invalid'),
      );
    share('2026-12-11T08:00:00.000Z', '2026-12-17T07:31:00.000Z');
    expect(page.error()).toBe('Details checked on: it can’t be later than now. Nothing was saved.');
    expect(red()).toEqual(['true', null]);
    share('2026-12-10T07:31:00.000Z', '2026-12-09T07:31:00.000Z');
    expect(page.error()).toBe('Share until: choose a time after now. Nothing was saved.');
    expect(red()).toEqual([null, 'true']);
    share('2026-12-10T07:31:00.000Z', '2036-12-17T07:31:00.000Z');
    expect(page.error()).toBe('Share until: 366 days from now at most. Check the year. Nothing was saved.');
    // One minute past the limit is refused here, as the server would; the limit itself is sent.
    share('2026-12-10T07:31:00.000Z', '2027-12-11T08:01:00.000Z');
    expect(page.error()).toContain('Share until: 366 days from now at most.');
    expect(api.share).not.toHaveBeenCalled();
    api.share.mockResolvedValue({ entity_id: 'centre', version: 2 });
    share('2026-12-10T07:31:00.000Z', '2027-12-11T08:00:00.000Z');
    await vi.waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));
  });
  it('says how far ahead Share until goes, and its picker stops there (25 Dec 2026)', async () => {
    pin();
    const { page, fixture } = await setup();
    page.dialog.set('share');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      [checked, until] = Array.from(el.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]'));
    // Pinned at 10 Dec 2026, 4:00 PM in Milagros.
    expect(checked.max).toBe('2026-12-10T16:00');
    expect([until.min, until.max]).toEqual(['2026-12-10T16:00', '2027-12-11T16:00']);
    const hint = el.querySelector('#' + until.getAttribute('aria-describedby'))!.textContent!;
    expect(hint).toContain('at most 366 days from now');
    expect(hint).toContain('11 Dec 2027');
  });
  it.each([
    ['CENTRE_SHARING_CHECKED_IN_FUTURE', 'Details checked on: it can’t be later than now.', ['true', null]],
    ['CENTRE_SHARING_ENDED', 'Share until: choose a time after now.', [null, 'true']],
    ['CENTRE_SHARING_TOO_LONG', 'Share until: 366 days from now at most.', [null, 'true']],
    // An older server: one code for all three, so both dates are pointed at.
    ['CENTRE_SHARING_WINDOW', 'Check the two dates:', ['true', 'true']],
  ])('a sharing date the server refuses turns its own box red: %s (25 Dec 2026)', async (code, words, boxes) => {
    pin();
    const { page, fixture, api } = await setup();
    page.dialog.set('share');
    page.checked.set('2026-12-10T07:31:00.000Z');
    page.expires.set('2026-12-17T07:31:00.000Z');
    page.shareEvidence.set('Called the barangay captain');
    page.attested.set(true);
    api.share.mockRejectedValue(new ApiError(422, code, 'server words'));
    page.share();
    await vi.waitFor(() => expect(page.error()).toContain(words));
    const red = () => {
      fixture.detectChanges();
      return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('input[type="datetime-local"]')).map((i) =>
        i.getAttribute('aria-invalid'),
      );
    };
    expect(red()).toEqual(boxes);
    // Picking another date clears it.
    page.expires.set('2026-12-18T07:31:00.000Z');
    expect(red()).toEqual([null, null]);
  });
  it('edge check J9 (25 Dec 2026): a capacity slip is named and not sent; a large number already on record can stay', async () => {
    const { page, api } = await setup();
    page.setNumber('reported_capacity', 999999999);
    page.save();
    expect(page.error()).toBe('Number of places: enter a whole number, up to 100,000. Nothing was saved.');
    expect(page.saveBad().has('capacity')).toBe(true);
    page.setNumber('reported_capacity', 2.5);
    page.save();
    expect(page.error()).toContain('Number of places: enter a whole number');
    expect(api.edit).not.toHaveBeenCalled();
    const saved = centre() as any;
    saved.state.profile.reported_capacity = 999999999;
    page.record.set(saved);
    page.setNumber('reported_capacity', 999999999);
    page.setText('name', 'Synthetic corrected');
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    page.save(true);
    await until(() => api.edit.mock.calls.length === 1);
  });
  it('words each command by what it did to sharing', () => {
    const shared = sharedCentre() as any,
      off = centre() as any;
    expect(centreCommandCopy('share', {}, shared, false, true).toast).toMatch(/^Center profile shared until 17 Dec 2026/);
    expect(centreCommandCopy('withdraw', {}, off, true, true).toast).toBe('Public sharing withdrawn.');
    expect(centreCommandCopy('save', { public_share_ended: true }, off, true, true).notice).toContain('Share it again below.');
    expect(centreCommandCopy('save', { public_share_ended: false }, off, true, true).toast).toBe('Center profile saved.');
    // A replayed edit without the field falls back to whether the center was shared before the save.
    expect(centreCommandCopy('save', {}, off, true, false).toast).toBe('Center profile saved. Public sharing ended.');
    expect(centreSharerText()).toContain('Local Disaster Risk Reduction and Management Officer');
  });
  it('renders nine facility rows, unknown by default, without backfilling a legacy profile and invalidates sharing on a service edit', async () => {
    const { page, fixture } = await setup();
    page.dialog.set('profile');
    fixture.detectChanges();
    // Add a center B (owner, 10 Dec 2026): one row of three labelled choices per facility, "Not confirmed" until chosen.
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('table.fmatrix input[type="radio"][value="unavailable"]').length).toBe(9);
    expect(Array.from(el.querySelectorAll<HTMLInputElement>('table.fmatrix input[value="unknown"]')).every((r) => r.checked)).toBe(true);
    expect(el.querySelector('table.fmatrix input[name="service-water"][value="available"]')!.getAttribute('aria-label')).toMatch(
      /: Available$/,
    );
    expect(page.draft()).not.toHaveProperty('reported_services');
    page.attested.set(true);
    page.setService('water', 'available');
    page.setService('generator', 'unavailable');
    fixture.detectChanges();
    expect(page.draft().reported_services).toEqual({ ...unknownReportedServices(), water: 'available', generator: 'unavailable' });
    expect(page.dirty()).toBe(true);
    expect(page.attested()).toBe(false);
    // FE-17: the 'staff-reported, not independently verified' note is a Sakuna FAQ answer now (#centre-profile).
    expect(el.querySelector('#cp-fac')!.textContent).toBe('Facilities');
    expect((el.querySelector('table.fmatrix input[name="service-water"][value="available"]') as HTMLInputElement).checked).toBe(true);
    expect(fixture.nativeElement.textContent).not.toContain('not independently verified or certified');
  });
  it('does not claim service availability without the explicit sharing check timestamp', async () => {
    const { page } = await setup(),
      facts = { ...unknownReportedServices(), water: 'available' as const },
      p = { reported_services: facts, server_time: '2026-11-04T05:00:00Z' } as any;
    expect(page.publicServices(p)).toEqual(unknownReportedServices());
    expect(page.publicServices({ ...p, services_checked_at: '2026-11-04T04:00:00Z' })).toEqual(facts);
    expect(page.publicServices({ ...p, services_checked_at: '2026-11-04T06:00:00Z' })).toEqual(unknownReportedServices());
  });
  it('rechecks current shared location and requires new review when its point changes', async () => {
    const { page, api } = await setup();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const now = Date.now(),
      p = {
        id: 'centre',
        version: 1,
        content_revision: 1,
        name: 'Synthetic',
        barangay: 'Test',
        address: 'Synthetic address',
        latitude: 0,
        longitude: 0,
        location_state: 'supplied_unconfirmed' as const,
        reported_capacity: null,
        reported_status: 'Standby' as const,
        occupancy: null,
        usable_capacity: null,
        admission: 'unavailable' as const,
        navigation_authority: 'unavailable' as const,
        shared_at: new Date(now - 1000).toISOString(),
        expires_at: new Date(now + 60000).toISOString(),
        server_time: new Date(now).toISOString(),
        valid_until: new Date(now + 30000).toISOString(),
      };
    page.publicRecord.set(p);
    api.publicDetail.mockResolvedValue(p);
    expect(await page.recheckDestination()).toBe(true);
    api.publicDetail.mockResolvedValue({ ...p, version: 2, longitude: 1 });
    expect(await page.recheckDestination()).toBe(false);
    expect(page.publicRecord()?.longitude).toBe(1);
    api.publicDetail.mockRejectedValue(new ApiError(404, 'CENTRE_UNAVAILABLE', 'withdrawn'));
    expect(await page.recheckDestination()).toBe(false);
    expect(page.publicRecord()).toBeNull();
    vi.restoreAllMocks();
  });
  it('requires fine actions/private grant and actual actor rather than generic historical grants', async () => {
    const { page, viewingAs } = await setup();
    expect(page.canEdit()).toBe(true);
    viewingAs.set(true);
    expect(page.canEdit()).toBe(false);
    expect(page.canShare()).toBe(false);
    viewingAs.set(false);
    page.context.set({ person_id: 'p', actions: ['View', 'Edit', 'Publish'], operational_authority: 'unavailable', server_time: '' });
    expect(page.canEdit()).toBe(false);
  });
  it('retains exact UUID and input for uncertain retry then explicitly reads current state', async () => {
    const { page, api, fixture } = await setup();
    api.edit.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline')).mockResolvedValueOnce({ entity_id: 'centre', version: 2 });
    page.setText('name', 'Retained');
    page.shareEvidence.set('Retained private evidence');
    page.save();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.draft().name).toBe('Retained');
    expect(page.shareEvidence()).toBe('Retained private evidence');
    page.save();
    await fixture.whenStable();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(api.edit.mock.calls[0][2].client_uuid).toBe(api.edit.mock.calls[1][2].client_uuid);
    expect(api.get).toHaveBeenCalledTimes(2);
    // Test matrix D2.9: the sharing details typed in this visit stay for the next Share.
    expect(page.shareEvidence()).toBe('Retained private evidence');
  });
  it('holds a409 draft and sharing inputs through compare until explicit discard/adopt', async () => {
    const { page, api } = await setup();
    page.setText('name', 'Retained');
    page.shareEvidence.set('Private');
    api.edit.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    page.save();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    page.save();
    expect(api.edit).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValue(centre(3));
    page.compare();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.record()?.version).toBe(1);
    expect(page.shareEvidence()).toBe('Private');
    page.adoptLatest();
    expect(page.record()?.version).toBe(3);
    expect(page.shareEvidence()).toBe('');
    expect(page.conflict()).toBe(false);
  });
  it('26 Dec 2026: with a newer version saved by someone else, the boxes for status and sharing are grey, not dead', async () => {
    const { page, fixture } = await setup();
    for (const [box, label] of [
      ['open', 'Mark Open'],
      ['close', 'Mark Closed'],
      ['stop', 'Stop sharing'],
    ] as const) {
      page.dialog.set(box);
      fixture.detectChanges();
      const go = () =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(
          (b) => b.textContent!.trim() === label,
        )!;
      expect(go().disabled, label).toBe(false);
      page.conflict.set(true);
      fixture.detectChanges();
      expect(go().disabled, label).toBe(true);
      expect(fixture.nativeElement.querySelector('[role=dialog]').textContent).toContain('Someone saved a newer version');
      page.conflict.set(false);
    }
  });
  it('a clash shows its card inside the open dialog, and Keep what I typed saves on the newer version (I2, 25 Dec 2026)', async () => {
    const { page, api, fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    const inDialog = (label: string) =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('[role=dialog] button')).find((b) => b.textContent!.trim() === label);
    page.dialog.set('profile');
    page.setText('manager', 'Typed manager');
    page.shareEvidence.set('Typed evidence');
    page.typed.touch();
    api.edit.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    page.save();
    await until(() => page.conflict() && !page.busy());
    fixture.detectChanges();
    expect(el.querySelector('[role=dialog]')!.textContent).toContain('Someone saved a newer version');
    expect(el.textContent!.split('Someone saved a newer version').length).toBe(2);
    // Said aloud as it appears, without reading both versions out.
    const said = Array.from(el.querySelectorAll('[role=dialog] [role=alert]')).map((x) => x.textContent!);
    expect(said.some((x) => x.includes('Someone saved a newer version') && x.includes('What you typed is kept.'))).toBe(true);
    const theirs = centre(3);
    theirs.state.profile.address = 'Their address';
    api.get.mockResolvedValue(theirs);
    inDialog('Compare with their version')!.click();
    await until(() => !!page.latest() && !page.busy());
    fixture.detectChanges();
    inDialog('Keep what I typed')!.click();
    fixture.detectChanges();
    expect(page.conflict()).toBe(false);
    expect(page.draft()).toMatchObject({ manager: 'Typed manager', address: 'Their address' });
    expect(page.shareEvidence()).toBe('Typed evidence');
    expect(page.dialog()).toBe('profile');
    expect(el.querySelector('[role=dialog]')!.textContent).toContain('What you typed is kept');
    // Still not saved, so closing the box or leaving the page still asks.
    expect(page.typed.dirty()).toBe(true);
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 4 });
    page.save();
    await until(() => api.edit.mock.calls.length === 2 && !page.busy());
    expect(api.edit.mock.calls[1][1]).toMatchObject({ manager: 'Typed manager', address: 'Their address' });
    expect(api.edit.mock.calls[1][2].expected_version).toBe(3);
  });
  it('a name another center has marks Center name and leaves the form open to correct (X1, 25 Dec 2026)', async () => {
    const { page, api, fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    page.dialog.set('profile');
    page.setText('name', 'Taken name');
    page.setText('manager', 'Typed manager');
    // The center that has the name already, on the second page of the list, is one press away (26 Dec 2026).
    const other = { ...centre(), id: 'other', state: { ...centre().state, profile: { ...centre().state.profile, name: 'TAKEN name ' } } };
    Object.assign(api, {
      list: vi
        .fn()
        .mockResolvedValueOnce({ items: [centre()], next_cursor: 'more' })
        .mockResolvedValue({ items: [other], next_cursor: null }),
    });
    api.edit.mockRejectedValueOnce(new ApiError(409, 'CENTRE_DUPLICATE', 'may already exist'));
    page.save();
    await until(() => page.nameTaken() && !page.busy() && !!page.twin());
    fixture.detectChanges();
    expect(el.querySelector('#cp-name-taken a')!.getAttribute('href')).toBe('/sakuna/centre-profiles/profile/other');
    expect(page.conflict()).toBe(false);
    const name = Array.from(el.querySelectorAll('label'))
      .find((l) => l.textContent!.trim().startsWith('Center name'))!
      .querySelector('input')!;
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.closest('fieldset')!.disabled).toBe(false);
    expect(el.querySelector('[role=dialog] [role=alert]')!.textContent).toContain('Another center already has this name');
    name.value = 'Free name';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(page.nameTaken()).toBe(false);
    expect(page.error()).toBe('');
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    page.save();
    await until(() => api.edit.mock.calls.length === 2 && !page.busy());
    expect(api.edit.mock.calls[1][1]).toMatchObject({ name: 'Free name', manager: 'Typed manager' });
  });
  it.each([401, 403])('clears protected profile and action input on denied current read (%s)', async (status) => {
    const { page, api } = await setup();
    page.shareEvidence.set('Private');
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockRejectedValue(new ApiError(status, 'NO_ACCESS', 'denied'));
    page.save();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.record()).toBeNull();
    expect(page.draft()).toEqual(blankCentreProfile());
    expect(page.shareEvidence()).toBe('');
    expect(page.readRequired()).toBe(true);
  });
  it('clears every contextual action input on route, actual actor, session identity and view-as change', async () => {
    const { page, fixture, params, current, signedIn, viewingAs } = await setup();
    for (const change of [
      () => params.next(new Map([['id', 'new']])),
      () => current.set({ id: 'other', superAdmin: true }),
      () => signedIn.set({ id: 'actor', superAdmin: true }),
      () => viewingAs.set(true),
    ]) {
      page.shareEvidence.set('Private previous evidence');
      page.checked.set('2026-10-16T00:00:00Z');
      page.expires.set('2026-10-17T00:00:00Z');
      page.attested.set(true);
      change();
      fixture.detectChanges();
      await fixture.whenStable();
      await vi.waitFor(() => expect(page.busy()).toBe(false));
      expect(page.shareEvidence()).toBe('');
      expect(page.checked()).not.toBe('2026-10-16T00:00:00Z');
      expect(page.expires()).toBe('');
      expect(page.attested()).toBe(false);
      expect(page.record()).toBeNull();
    }
  });
  it('does not fabricate a public fallback or operational data after404', async () => {
    const { page, api } = await setup();
    api.publicDetail.mockRejectedValue(new ApiError(404, 'CENTRE_UNAVAILABLE', 'withheld'));
    page.previewPublic();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.publicRecord()).toBeNull();
    expect(page.publicNotice()).toContain('No older or sample copy');
    expect(api.publicDetail).toHaveBeenCalledTimes(1);
  });
  it('blocks further mutation when immutable receipt succeeded but current read failed', async () => {
    const { page, api } = await setup();
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    page.save();
    await vi.waitFor(() => expect(page.busy()).toBe(false));
    expect(page.readRequired()).toBe(true);
    expect(page.notice()).toBe(
      'Saved, but the center couldn’t be read again. Press Read the saved center before you change anything else.',
    );
    expect(page.receipt()?.version).toBe(2);
    page.save();
    expect(api.edit).toHaveBeenCalledTimes(1);
    // Read again: the page never says that the input was discarded and nothing was saved.
    api.get.mockResolvedValue(centre(2));
    page.compare();
    await vi.waitFor(() => expect(page.latest()?.version).toBe(2));
    page.adoptLatest();
    expect(page.readRequired()).toBe(false);
    expect(page.notice()).toBe('Your change was saved. This is the center as it is now.');
  });
});

/** Owner's pick (Profiles B, 8 Dec 2026): one header row of actions, the summary as a bar, the centers as a table 10 a page. */
describe('center status in one click (Kim, 16 Dec 2026)', () => {
  const marked = (status: string, version = 1) => {
    const c = centre(version);
    return { ...c, sharing_current: true, state: { ...c.state, profile: { ...c.state.profile, reported_status: status } } } as any;
  };
  async function page() {
    const s = await setup(),
      setStatus = vi.fn().mockResolvedValue({});
    (s.api as any).setStatus = setStatus;
    s.page.record.set(marked('Open'));
    return { ...s, setStatus, toasts: TestBed.inject(Toasts) };
  }
  it('saves the status alone, says sharing stayed, and Undo puts it back', async () => {
    const { page: p, api, setStatus, toasts } = await page();
    api.get.mockResolvedValue(marked('Full', 2));
    p.pickStatus('Full');
    await until(() => !p.busy() && toasts.list().length > 0);
    expect(setStatus.mock.calls[0].slice(0, 2)).toEqual(['centre', 'Full']);
    expect(api.edit).not.toHaveBeenCalled();
    expect(toasts.list()[0].text).toBe('Marked Full. Still shared with residents.');
    api.get.mockResolvedValue(marked('Open', 3));
    toasts.list()[0].action!.run();
    await until(() => !p.busy() && setStatus.mock.calls.length === 2 && p.record()!.version === 3);
    expect(setStatus.mock.calls[1][1]).toBe('Open');
  });
  it('a newer status takes the older toast and its Undo away (test matrix D2.4)', async () => {
    const { page: p, api, setStatus, toasts } = await page();
    api.get.mockResolvedValue(marked('Full', 2));
    p.pickStatus('Full');
    await until(() => !p.busy() && toasts.list().length > 0);
    const older = toasts.list()[0].action!;
    api.get.mockResolvedValue(marked('Standby', 3));
    p.pickStatus('Standby');
    await until(() => !p.busy() && toasts.list().some((t) => t.text.startsWith('Marked Standby')));
    expect(toasts.list().map((t) => t.text)).toEqual(['Marked Standby. Still shared with residents.']);
    older.run();
    expect(setStatus).toHaveBeenCalledTimes(2);
    expect(p.busy()).toBe(false);
  });
  it('asks before Closed while people are inside, and does nothing for the status it already has', async () => {
    const { page: p, setStatus } = await page();
    p.pickStatus('Open');
    vi.spyOn(p as any, 'insideNow').mockReturnValue({ present: 3, present_families: 1 });
    p.pickStatus('Closed');
    expect(p.dialog()).toBe('close');
    expect(p.dialogTitle()).toBe('Close with people inside?');
    expect(setStatus).not.toHaveBeenCalled();
  });
  it('live run H1.9: opening or closing a center asks first, and saves only from the question', async () => {
    const { page: p, api, setStatus, fixture } = await page();
    const el = fixture.nativeElement as HTMLElement;
    const press = (label: string) =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent!.trim() === label)!;
    p.pickStatus('Closed');
    fixture.detectChanges();
    expect(p.dialogTitle()).toBe('Close this center?');
    expect(setStatus).not.toHaveBeenCalled();
    press('Cancel').click();
    expect(p.dialog()).toBe('');
    p.record.set(marked('Closed'));
    p.pickStatus('Open');
    fixture.detectChanges();
    expect(p.dialogTitle()).toBe('Open this center?');
    expect(el.querySelector('[role="dialog"]')!.textContent).toContain('Residents see it as Open right away and may go there.');
    expect(setStatus).not.toHaveBeenCalled();
    api.get.mockResolvedValue(marked('Open', 2));
    press('Mark Open').click();
    await until(() => !p.busy() && setStatus.mock.calls.length === 1);
    expect(setStatus.mock.calls[0].slice(0, 2)).toEqual(['centre', 'Open']);
    await until(() => p.dialog() === '');
  });
  it('keeps a status someone else just set', async () => {
    const { page: p, api, setStatus, toasts } = await page();
    setStatus.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    api.get.mockResolvedValue(marked('Closed', 2));
    p.pickStatus('Full');
    await until(() => !p.busy() && toasts.list().length > 0);
    expect(setStatus).toHaveBeenCalledTimes(1);
    expect(p.record()!.state.profile.reported_status).toBe('Closed');
    expect(toasts.list()[0].text).toBe('Someone else just marked it Closed. Nothing was changed.');
  });
});
describe('Evacuation-center profiles registry table', () => {
  @Component({ selector: 'app-centre-summary', template: '<ng-content select="[summaryStart]" />' })
  class SummaryStub {
    readonly layout = input('card');
  }
  async function registry(n: number, nextCursor: string | null, down = false) {
    const listed = Array.from({ length: n }, (_, i) => ({
      ...centre(),
      id: 'centre-' + i,
      state: { ...centre().state, profile: { ...blankCentreProfile(), name: 'Sample center ' + i, address: 'Sample address ' + i } },
    }));
    const api = {
      context: vi.fn().mockResolvedValue({
        actions: ['View', 'Edit centre profiles', 'Import centre profiles', 'View centre private'],
      }),
      barangays: vi.fn().mockResolvedValue({ items: [] }),
      list: vi
        .fn()
        .mockResolvedValueOnce({ items: listed, next_cursor: nextCursor })
        .mockResolvedValue({ items: [{ ...listed[0], id: 'centre-more' }], next_cursor: null }),
    };
    if (down) api.context.mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'x'));
    const me = { id: 'actor', superAdmin: true };
    TestBed.configureTestingModule({
      imports: [LiveCentreProfiles],
      providers: [
        provideRouter([]),
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: new BehaviorSubject(new Map()), snapshot: { data: { view: 'registry' }, paramMap: new Map() } },
        },
        { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), viewingAs: signal(false) } },
        { provide: CentreProfilesApi, useValue: api },
      ],
    }).overrideComponent(LiveCentreProfiles, { remove: { imports: [CentreSummary] }, add: { imports: [SummaryStub] } });
    const fixture = TestBed.createComponent(LiveCentreProfiles);
    fixture.detectChanges();
    await until(
      () => !fixture.componentInstance.busy() && (down ? !!fixture.componentInstance.error() : fixture.componentInstance.rows().length > 0),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page: fixture.componentInstance, api, el: fixture.nativeElement as HTMLElement };
  }
  it('30 Dec 2026: a list that could not be read is not "No center profiles in your area"', async () => {
    const { el } = await registry(3, null, true);
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(el.textContent).not.toContain('No center profiles in your area');
  });
  const names = (el: HTMLElement) => Array.from(el.querySelectorAll('table.plist tbody tr b')).map((b) => b.textContent);
  it('has one set of header actions: Add center, Upload center profiles and Refresh', async () => {
    const { el } = await registry(3, null);
    const head = el.querySelector('header nav.hact')!;
    expect(Array.from(head.querySelectorAll('a,button')).map((b) => b.textContent!.trim())).toEqual([
      'Add center',
      'Upload center profiles',
      'Refresh',
    ]);
  });
  it('shows 10 centers a page, pages through them, and each row opens its profile', async () => {
    const { fixture, el } = await registry(23, null);
    expect(names(el)).toHaveLength(10);
    expect(names(el)[0]).toBe('Sample center 0');
    expect(el.querySelector('app-pager')!.textContent).toContain('1–10 of 23');
    const next = Array.from(el.querySelectorAll('app-pager button')).find((b) => b.textContent === 'Next') as HTMLButtonElement;
    next.click();
    fixture.detectChanges();
    expect(names(el)[0]).toBe('Sample center 10');
    next.click();
    fixture.detectChanges();
    expect(names(el)).toEqual(['Sample center 20', 'Sample center 21', 'Sample center 22']);
    expect(next.disabled).toBe(true);
    const review = el.querySelector('table.plist tbody a[aria-label="Review Sample center 20"]') as HTMLAnchorElement;
    expect(review.getAttribute('href')).toBe('/sakuna/centre-profiles/profile/centre-20');
    expect(Array.from(el.querySelectorAll('table.plist tbody tr')).every((r) => r.textContent!.includes('Not shared'))).toBe(true);
  });
  it('loads more centers from the server only when there are more, and keeps one page shown', async () => {
    const { fixture, page, api, el } = await registry(10, 'cursor-2');
    const more = Array.from(el.querySelectorAll('.pfoot button')).find((b) => b.textContent === 'More centers') as HTMLButtonElement;
    more.click();
    await until(
      () => page.rows().length === 11,
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(api.list.mock.calls[1][0]).toBe('cursor-2');
    expect(names(el)).toHaveLength(10);
    expect(Array.from(el.querySelectorAll('.pfoot button')).some((b) => b.textContent === 'More centers')).toBe(false);
  });
});
// Readiness is a status summary and Setup holds the facts (owner, 15 Dec 2026): Send fills itself in from Setup.
describe('center page: Readiness sends what Setup holds', () => {
  const basis = {
    basis_hash: 'b'.repeat(64),
    population_hash: 'p'.repeat(64),
    rooms: [
      { room_id: 'r1', zone_id: 'z1', name: 'Hall' },
      { room_id: 'r2', zone_id: 'z1', name: 'Room 2' },
    ],
    counts: {
      present: 3,
      present_families: 1,
      reserved: 0,
      reserved_families: 0,
      rooms: [
        { room_id: 'r1', present: 3, present_families: 1, reserved: 0, reserved_families: 0 },
        { room_id: 'r2', present: 0, present_families: 0, reserved: 0, reserved_families: 0 },
      ],
    },
    present: [],
    evidence: [
      {
        id: 'cap',
        version: 2,
        kind: 'capacity',
        room_id: null,
        subject: 'Building check',
        source: 'MDRRMO building check (sample)',
        source_revision: 'Rev 1',
        effective: '2026-12-01T00:00:00.000Z',
        expires: '2027-06-30T00:00:00.000Z',
        withdrawn: false,
        current: true,
        reasons: [],
      },
      {
        id: 'ass',
        version: 1,
        kind: 'assessment',
        room_id: null,
        subject: 'Fire safety',
        source: 'BFP visit (sample)',
        source_revision: 'Rev 1',
        effective: '2026-12-02T00:00:00.000Z',
        expires: '2027-03-31T00:00:00.000Z',
        withdrawn: false,
        current: true,
        reasons: [],
      },
      {
        id: 'svc',
        version: 1,
        kind: 'service',
        room_id: null,
        subject: 'Water',
        source: 'x',
        source_revision: 'x',
        effective: null,
        expires: null,
        withdrawn: false,
        current: true,
        reasons: [],
      },
    ],
  };
  const readiness = (over: object = {}) =>
    ({
      centre: { id: 'centre', name: 'C', profile_revision: 1, configuration_id: 'cfg' },
      actor: { user_id: 'u', person_id: 'actor', viewing_as: false },
      assignment: null,
      capabilities: { prepare: true, submit: true, approve: false, view_private: true, view_history: true, assign: false },
      basis,
      declaration: null,
      counter: null,
      applicability: { available: false, reasons: [], source_authority: 'unavailable', physical_execution: 'unavailable' },
      server_time: '2026-12-15T00:00:00.000Z',
      ...over,
    }) as any;
  const setupOf = (r2: { people: number | null; accessible: string }) =>
    ({
      id: 'cfg',
      inventory: {
        zones: [{ id: 'z1', name: 'Main building', archived: false }],
        rooms: [
          { id: 'r1', zone_id: 'z1', name: 'Hall', people: 100, accessible: 'Yes', restrictions: '', archived: false },
          { id: 'r2', zone_id: 'z1', name: 'Room 2', ...r2, restrictions: '', archived: false },
        ],
      },
      evidence: [{ id: 'cap', kind: 'capacity', room_id: null, limit: 150, withdrawn: false }],
      policy: null,
      approval: { reasons: [] },
    }) as any;
  async function page() {
    const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
    const { CentreConfigurationApi } = await import('../../core/centre-configuration-api');
    const s = await setup();
    const rApi = TestBed.inject(CentreReadinessApi),
      cApi = TestBed.inject(CentreConfigurationApi);
    vi.spyOn(rApi, 'get').mockResolvedValue(readiness());
    vi.spyOn(cApi, 'centres').mockResolvedValue({ items: [], next_cursor: null } as any);
    vi.spyOn(cApi, 'get').mockResolvedValue(setupOf({ people: 50, accessible: 'No' }));
    return { ...s, rApi };
  }
  it('names what Setup is missing, with the part that fixes it, and sends nothing until it is fixed', async () => {
    const { page: p, fixture } = await page();
    p.readiness.set(readiness());
    p.setupView.set(setupOf({ people: null, accessible: 'Unknown' }));
    expect(p.sendBlockers()).toEqual([
      { text: 'Room 2 has no limit.', part: 'rooms' },
      { text: 'Not known if Room 2 is accessible.', part: 'rooms' },
    ]);
    expect(p.readyHead()).toBe('Not sent for approval yet');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.rstat')!.textContent).toContain('Room 2 has no limit.');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.rstat .linkish'))
      .find((b) => b.textContent!.includes('Fix in Setup'))!
      .click();
    expect(p.dialog()).toBe('setup');
    expect(p.setupPart()).toBe('rooms');
  });
  it('Setup is a stepper: a part opens only when every part before it is saved (owner, 15 Dec 2026)', async () => {
    const { page: p } = await page();
    p.readiness.set(readiness());
    const saved = setupOf({ people: 50, accessible: 'No' });
    // EC-7 (25 Dec 2026): Draft policy comes before the evidence: saving it afterwards put the evidence out of date.
    p.setupView.set({ ...saved, inventory: { zones: [], rooms: [] }, evidence: [] });
    expect(p.setupRows().map((u) => u.label)).toEqual(['Rooms and zones', 'Draft policy', 'Capacity evidence', 'Assessments']);
    expect(p.setupRows().map((u) => u.open)).toEqual([true, false, false, false]);
    expect(p.setupRows()[2].note).toBe('After Rooms and zones');
    // Rooms saved, and no draft policy (or one this person isn't shown): that holds the evidence back no more.
    p.setupView.set({ ...saved, evidence: [] });
    expect(p.setupRows().map((u) => u.open)).toEqual([true, true, true, false]);
    expect(p.setupRows()[3].note).toBe('After Capacity evidence');
    p.openSetup('assessment');
    expect(p.setupPart()).toBe('capacity');
    // Rooms and capacity evidence saved; no assessment yet.
    p.setupView.set(saved);
    expect(p.setupRows().map((u) => u.open)).toEqual([true, true, true, true]);
    p.openSetup();
    expect(p.setupPart()).toBe('assessment');
    expect(p.setupNext()).toBeNull();
    p.openSetup('rooms');
    expect(p.setupNext()).toEqual({ key: 'policy', label: 'Draft policy' });
    p.openSetup(p.setupNext()!.key);
    expect(p.setupPart()).toBe('policy');
    expect(p.setupNext()).toEqual({ key: 'capacity', label: 'Capacity evidence' });
  });
  it('EC-7: blank draft rules read Optional, not Saved', async () => {
    const { page: p } = await page();
    const saved = setupOf({ people: 50, accessible: 'No' });
    p.setupView.set({ ...saved, policy: { source: '' } });
    expect(p.setupRows()[1].note).toBe('Optional');
    p.setupView.set({ ...saved, policy: { source: 'Memo 1 (sample)' } });
    expect(p.setupRows()[1].note).toBe('Saved');
  });
  it.each([
    ['a room', { inventory_revision: 1 }, 'was saved for an older room list. Save it again.'],
    ['the profile', { profile_revision: 1 }, 'was saved before the center’s profile changed. Save it again.'],
    ['the draft policy', { policy_revision: 1 }, 'was saved before the Draft policy changed. Save it again.'],
  ])('EC-7: evidence saved before %s changed names that as the cause', async (_what, older, words) => {
    const { page: p } = await page();
    const now = { profile_revision: 2, inventory_revision: 2, policy_revision: 2 };
    const old = { ...basis.evidence[1], current: false, reasons: ['EVIDENCE_NOT_CURRENT'], bindings: { ...now, ...older } };
    p.readiness.set(readiness({ basis: { ...basis, ...now, evidence: [basis.evidence[0], old] } }));
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    expect(p.sendBlockers()).toEqual([{ text: '“Fire safety” ' + words, part: 'assessment', evidence: 'ass' }]);
  });
  it('28 Dec 2026: rooms are listed 1, 2, 10, not as they were saved', async () => {
    const { page: p } = await page();
    const room = (name: string) => ({ ...basis.rooms[0], room_id: name, name });
    p.readiness.set(readiness({ basis: { ...basis, rooms: ['Room 10', 'Room 2', 'Room 1'].map(room) } }));
    expect(p.readyRooms().map((r) => r.name)).toEqual(['Room 1', 'Room 2', 'Room 10']);
  });
  it('never says both that readiness is approved and that no center can be (owner, 16 Dec 2026)', async () => {
    const { page: p } = await page();
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    p.readiness.set(readiness());
    expect(p.approvalNote()).toContain('Setup is kept as a draft');
    const r = readiness();
    p.readiness.set({ ...r, declaration: { ...r.declaration, state: 'approved' } } as typeof r);
    expect(p.approvalNote()).toBe('');
  });
  it('sends the rooms, limits, evidence and the two ticks from Setup, then submits', async () => {
    const { page: p, fixture, rApi } = await page();
    p.readiness.set(readiness());
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    expect(p.sendBlockers()).toEqual([]);
    expect(p.readyHead()).toBe('Ready to send for approval');
    expect(p.readyAction()!.label).toBe('Send for approval');
    p.openSend();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.stbl tbody tr').length).toBe(2);
    p.tickRoom('medical', 'r1', true);
    p.sendChecked.set(true);
    const draft = readiness({ declaration: { id: 'd', version: 1, material_version: 1, state: 'draft', material: null } });
    const save = vi.spyOn(rApi, 'save').mockResolvedValue({ original: {}, current: draft } as any);
    const submit = vi.spyOn(rApi, 'submit').mockResolvedValue({
      original: {},
      current: readiness({
        declaration: { ...draft.declaration, version: 2, state: 'submitted', submission: { recorded_at: '2026-12-15T01:00:00.000Z' } },
      }),
    } as any);
    await p.send();
    const body = save.mock.calls[0][1];
    expect(body).toMatchObject({ expected_version: 0, expected_material_version: 0, expected_basis_hash: basis.basis_hash });
    expect(body.material).toEqual({
      source: 'MDRRMO building check (sample)',
      source_revision: 'Rev 1',
      evidence: [
        { id: 'cap', version: 2 },
        { id: 'ass', version: 1 },
      ],
      effective: '2026-12-01T00:00:00.000Z',
      expires: '2027-03-31T00:00:00.000Z',
      centre_limit: 150,
      ready: 'yes',
      rooms: [
        { room_id: 'r1', limit: 100, ready: 'yes', accessible: 'yes', medical: 'yes', assisted: 'no' },
        { room_id: 'r2', limit: 50, ready: 'yes', accessible: 'no', medical: 'no', assisted: 'no' },
      ],
      opening: {
        intent: 'establish',
        source: 'MDRRMO building check (sample)',
        remaining_present: 0,
        remaining_reserved: 0,
        basis_reviewed: true,
        non_overlap: true,
      },
    });
    expect(submit.mock.calls[0][1]).toMatchObject({ expected_version: 1, expected_material_version: 1 });
    expect(p.readyState()).toBe('submitted');
    expect(p.dialog()).toBe('');
  });
  it('a refused send names what to fix in words', async () => {
    const { page: p, rApi } = await page();
    p.readiness.set(readiness());
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    p.openSend();
    p.sendChecked.set(true);
    vi.spyOn(rApi, 'save').mockRejectedValue(
      new ApiError(409, 'READINESS_NOT_APPLICABLE', '', { reasons: ['PERSON_SUPPORT_UNAVAILABLE'] }),
    );
    await p.send();
    expect(p.sendReasons()).toEqual(['Someone inside needs help their room isn’t ready for.']);
  });
  it('the approver reviews: their own submission can’t be approved, and a decision needs the tick and a reason', async () => {
    const { page: p, fixture, rApi } = await page();
    const sent = readiness({
      capabilities: { prepare: false, submit: false, approve: true, view_private: true, view_history: true, assign: false },
      declaration: {
        id: 'd',
        version: 3,
        material_version: 2,
        state: 'submitted',
        submission: { id: 's1', preparer_person_id: 'someone-else', recorded_at: '2026-12-15T01:00:00.000Z' },
        material: {
          source: 'S',
          source_revision: 'R',
          evidence: [{ id: 'cap', version: 2 }],
          effective: '2026-12-01T00:00:00.000Z',
          expires: null,
          centre_limit: 150,
          ready: 'yes',
          rooms: [{ room_id: 'r1', limit: 100, ready: 'yes', accessible: 'yes', medical: 'no', assisted: 'no' }],
          opening: {},
        },
      },
    });
    p.readiness.set(sent);
    expect(p.readyAction()!.label).toBe('Review');
    p.openReview();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Building check');
    const decide = vi
      .spyOn(rApi, 'decide')
      .mockResolvedValue({ original: {}, current: readiness({ declaration: { ...sent.declaration, state: 'approved' } }) } as any);
    await p.decide('approved');
    expect(decide).not.toHaveBeenCalled();
    p.reviewChecked.set(true);
    p.reviewReason.set('Matches the building check.');
    await p.decide('approved');
    expect(decide.mock.calls[0][1]).toMatchObject({
      expected_version: 3,
      expected_material_version: 2,
      submission_id: 's1',
      decision: 'approved',
      reason: 'Matches the building check.',
    });
    p.readiness.set({
      ...sent,
      declaration: { ...sent.declaration, submission: { ...sent.declaration.submission, preparer_person_id: 'actor' } },
    });
    expect(p.ownSubmission()).toBe(true);
    // The card says who decides and how to go on, never "Review it to approve" (D1, 25 Dec 2026).
    expect(p.readySub()).toContain('You sent this, so another approver decides it. If you are its only approver, ask the center’s manager');
    // Data review (24 Dec 2026): the one who sent it neither approves nor asks for changes (403 READINESS_SELF_DECISION).
    decide.mockClear();
    p.openReview();
    p.reviewChecked.set(true);
    p.reviewReason.set('Matches the building check.');
    await p.decide('changes_requested');
    await p.decide('approved');
    expect(decide).not.toHaveBeenCalled();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const button = (t: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent!.trim() === t);
    expect(button('Ask for changes')!.disabled).toBe(true);
    expect(el.textContent).toContain('You sent this, so someone else approves it or asks for changes.');
  });
  // FI-26 (24 Dec 2026): a re-approval with people inside is right the first time (live test D3.0).
  const onRecord = (placement: string) =>
    ({
      id: 'k',
      version: 1,
      centre_id: 'centre',
      generation: 1,
      population_hash: basis.population_hash,
      placement_hash: placement,
      counts: basis.counts,
    }) as any;
  it('FI-26: sends the opening plan the server approves: keep the count on record, or a new checked one once people moved', async () => {
    const { page: p, rApi } = await page();
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    const save = vi.spyOn(rApi, 'save').mockRejectedValue(new ApiError(409, 'STALE', ''));
    // Same people, same rooms: keep it.
    p.readiness.set(readiness({ counter: onRecord('placed'), basis: { ...basis, placement_hash: 'placed', opening_generation: 1 } }));
    p.openSend();
    p.sendChecked.set(true);
    await p.send();
    expect(save.mock.calls[0][1].material.opening.intent).toBe('preserve');
    // Same head count, but someone moved rooms: the server wants a new, checked count (it was sent as "keep" before).
    p.readiness.set(readiness({ counter: onRecord('placed'), basis: { ...basis, placement_hash: 'moved', opening_generation: 1 } }));
    p.openSend();
    p.sendChecked.set(true);
    await p.send();
    expect(save.mock.calls[1][1].material.opening.intent).toBe('reconcile');
  });
  it('FI-26: greys Approve, with the reason beside it, for a submission that sets the first opening count again', async () => {
    const { page: p, fixture, rApi } = await page();
    p.readiness.set(
      readiness({
        capabilities: { prepare: false, submit: false, approve: true, view_private: true, view_history: true, assign: false },
        counter: onRecord('placed'),
        basis: { ...basis, placement_hash: 'placed', opening_generation: 1 },
        declaration: {
          id: 'd',
          version: 3,
          material_version: 2,
          state: 'submitted',
          submission: { id: 's1', preparer_person_id: 'someone-else', recorded_at: '2026-12-15T01:00:00.000Z' },
          material: {
            source: 'S',
            source_revision: 'R',
            evidence: [{ id: 'cap', version: 2 }],
            effective: '2026-12-01T00:00:00.000Z',
            expires: null,
            centre_limit: 150,
            ready: 'yes',
            rooms: [{ room_id: 'r1', limit: 100, ready: 'yes', accessible: 'yes', medical: 'no', assisted: 'no' }],
            opening: { intent: 'establish' },
          },
        },
      }),
    );
    p.openReview();
    p.reviewChecked.set(true);
    p.reviewReason.set('Matches the building check.');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const approve = Array.from(el.querySelectorAll<HTMLButtonElement>('.dfoot button')).find((b) => b.textContent!.trim() === 'Approve')!;
    expect(approve.disabled).toBe(true);
    const notes = Array.from(el.querySelectorAll('p.note.bad')).map((n) => n.textContent);
    expect(notes).toContainEqual(expect.stringContaining('This can’t be approved: it was sent as the first opening count'));
    expect(p.reviewApproveBlock()).toContain('“Keep the opening count on record”');
    const decide = vi.spyOn(rApi, 'decide');
    await p.decide('approved');
    expect(decide).not.toHaveBeenCalled();
  });
  it('FI-26: "Fix in Setup" for evidence saved for an older room list opens Setup on it, where it can be saved again', async () => {
    const { page: p } = await page();
    const older = { ...basis.evidence[1], current: false, reasons: ['EVIDENCE_NOT_CURRENT'] },
      ended = { ...basis.evidence[0], id: 'old-cap', current: false, reasons: ['EVIDENCE_ENDED'] };
    p.readiness.set(readiness({ basis: { ...basis, evidence: [basis.evidence[0], older, ended] } }));
    p.setupView.set(setupOf({ people: 50, accessible: 'No' }));
    expect(p.sendBlockers()).toContainEqual({
      text: '“Fire safety” was saved for an older room list. Save it again.',
      part: 'assessment',
      evidence: 'ass',
    });
    // Out-of-date evidence needs new dates, not the same again.
    expect(p.redoEvidence()).toEqual(['ass']);
    p.fixIn('assessment', 'ass');
    expect(p.dialog()).toBe('setup');
    expect(p.setupPart()).toBe('assessment');
    expect(p.setupFocus()).toBe('ass');
    p.openSetup('rooms');
    expect(p.setupFocus()).toBe('');
  });

  // Center review of 25 Dec 2026: the page as it opens on a center whose readiness reads like this, or is refused.
  afterEach(() => vi.restoreAllMocks());
  async function opened(view: unknown, saved = setupOf({ people: 50, accessible: 'No' })) {
    const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
    const { CentreConfigurationApi } = await import('../../core/centre-configuration-api');
    const read = vi.spyOn(CentreReadinessApi.prototype, 'get');
    if (view instanceof ApiError) read.mockRejectedValue(view);
    else read.mockResolvedValue(view as any);
    vi.spyOn(CentreConfigurationApi.prototype, 'centres').mockResolvedValue({
      items: [{ id: 'centre', configuration_id: 'cfg' }],
      next_cursor: null,
    } as any);
    vi.spyOn(CentreConfigurationApi.prototype, 'get').mockResolvedValue(saved);
    const s = await setup(),
      el = s.fixture.nativeElement as HTMLElement;
    await until(
      () => s.page.setupKnown(),
      () => s.fixture.detectChanges(),
    );
    s.fixture.detectChanges();
    const button = (label: string, within: Element = el) =>
      Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === label);
    return { ...s, el, read, button };
  }
  /** What the server says of applicability, with these reasons. */
  const applies = (...reasons: string[]) => ({
    available: !reasons.length,
    reasons,
    source_authority: 'unavailable',
    physical_execution: 'unavailable',
  });
  it('EC-2: after a profile change the page still counts the people inside, and leads to their names and to Setup', async () => {
    const {
      page: p,
      el,
      button,
      current,
    } = await opened(
      readiness({
        basis: null,
        counter: { ...onRecord('placed'), counts: { ...basis.counts, present: 60, present_families: 14 } },
        declaration: { id: 'd', version: 3, material_version: 2, state: 'approved', decision: { kind: 'approved' }, material: null },
        applicability: applies('READINESS_SOURCE_CHANGED'),
      }),
    );
    const inside = el.querySelector('#inside')!;
    expect(inside.textContent).toContain('14 families, 60 people');
    expect(inside.textContent).toContain('by the saved count');
    expect(inside.textContent).not.toContain('No one is inside');
    expect(inside.querySelector('a.btn')!.getAttribute('href')).toBe('/sakuna/evacuee-monitoring?center=centre&status=inside');
    button('Open Setup', inside)!.click();
    expect(p.dialog()).toBe('setup');
    expect(p.setupPart()).toBe('rooms');
    // The way to Evacuees is only for someone who can open it.
    current.set({ id: 'actor', superAdmin: false, tabs: { sakuna: { subs: ['centre-readiness'], items: {} } } } as any);
    expect(p.canOpenEvacuees()).toBe(false);
  });
  /** What was sent for approval, or approved: both rooms as Setup holds them, Hall ready for medical care. */
  const material = {
    source: 'S',
    source_revision: 'R',
    evidence: [{ id: 'cap', version: 2 }],
    effective: '2026-12-01T00:00:00.000Z',
    expires: null,
    centre_limit: 150,
    ready: 'yes',
    rooms: [
      { room_id: 'r1', limit: 100, ready: 'yes', accessible: 'yes', medical: 'yes', assisted: 'no' },
      { room_id: 'r2', limit: 50, ready: 'yes', accessible: 'no', medical: 'no', assisted: 'no' },
    ],
    opening: { intent: 'establish' },
  };
  /** A center someone else sent for approval, when it read as `hash`. */
  const sentFor = (hash: string, over: object = {}) =>
    readiness({
      declaration: {
        id: 'd',
        version: 3,
        material_version: 2,
        state: 'submitted',
        decision: null,
        submission: { id: 's1', preparer_person_id: 'someone-else', basis_hash: hash, recorded_at: '2026-12-15T01:00:00.000Z' },
        material,
      },
      applicability: applies('EXPLICIT_MDRRMO_APPROVAL_REQUIRED'),
      ...over,
    });
  const approver = { prepare: false, submit: false, approve: true, view_private: true, view_history: true, assign: false };
  /** The review box with its tick and reason filled in: only the center itself can grey its buttons now. */
  async function reviewing(view: unknown) {
    const s = await opened(view);
    s.button('Review')!.click();
    s.page.reviewChecked.set(true);
    s.page.reviewReason.set('Two families left since.');
    s.fixture.detectChanges();
    return { ...s, box: s.el.querySelector('[role="dialog"]')! };
  }
  it('EC-3: a center that changed after it was sent can be sent again by its manager, not only waited for', async () => {
    const { page: p, fixture, el, button } = await opened(sentFor('a'.repeat(64)));
    expect(el.querySelector('.rstat')!.className).toContain('warn');
    expect(el.querySelector('.rstat')!.textContent).toContain('so it can’t be approved as sent. Send it again.');
    button('Send again')!.click();
    expect(p.dialog()).toBe('send');
    // As it was sent: nothing to do but wait for the approver.
    p.dialog.set('');
    p.readiness.set(sentFor(basis.basis_hash));
    fixture.detectChanges();
    expect(button('Send again')).toBeUndefined();
    expect(p.readySub()).toBe('Waiting for the center’s approver (see Manager and approver).');
  });
  it('EC-3: its approver reads why it can’t be approved as it is, and asks for changes instead', async () => {
    // Someone who may also send it keeps Review: once they sent it, they could no longer approve it.
    const both = { ...approver, prepare: true, submit: true };
    const { page: p, box, button } = await reviewing(sentFor('a'.repeat(64), { capabilities: both }));
    expect(p.readySub()).toContain('Ask for changes, so its manager sends it again.');
    expect(box.querySelector('.note.bad')!.textContent).toBe(p.reviewApproveBlock());
    expect(p.reviewApproveBlock()).toContain('The center changed after this was sent, so it can’t be approved as it is.');
    expect(button('Approve', box)!.disabled).toBe(true);
    expect(button('Ask for changes', box)!.disabled).toBe(false);
  });
  it('EC-3: after a profile change neither button can be pressed, and the box says what has to happen first', async () => {
    const { box, button } = await reviewing(
      sentFor('a'.repeat(64), { basis: null, capabilities: approver, applicability: applies('READINESS_SOURCE_CHANGED') }),
    );
    expect(box.textContent).toContain('Its Setup has to be linked to the new profile, then it has to be sent again.');
    expect(button('Approve', box)!.disabled).toBe(true);
    expect(button('Ask for changes', box)!.disabled).toBe(true);
  });
  const approvedOne = (reasons: string[], over: object = {}) =>
    readiness({
      declaration: {
        id: 'd',
        version: 3,
        material_version: 2,
        state: 'approved',
        decision: { kind: 'approved', recorded_at: '2026-12-12T01:00:00.000Z' },
        material,
      },
      applicability: applies(...reasons),
      ...over,
    });
  it('EC-5: a profile save that ends the approval opens Setup, once its newer record is read', async () => {
    const { page: p, api, current } = await opened(approvedOne([]));
    const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    let answer!: (v: any) => void;
    const read = vi.spyOn(CentreReadinessApi.prototype, 'get').mockReturnValue(new Promise((r) => (answer = r)));
    const before = read.mock.calls.length;
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockResolvedValue(centre(2));
    p.setText('address', 'Synthetic new address');
    p.save();
    expect(p.confirmEnds()).toBe(true);
    p.save(true);
    await until(() => read.mock.calls.length > before);
    expect(p.dialog()).toBe('');
    answer(approvedOne(['READINESS_SOURCE_CHANGED'], { basis: null }));
    await until(() => p.dialog() === 'setup');
    expect(p.setupPart()).toBe('rooms');
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(nav).not.toHaveBeenCalled();
    // The card names the same step, not "Start its setup first".
    expect(p.readyHead()).toBe('Profile changed since the last approval');
    expect(p.sendBlockers()).toEqual([
      { text: 'The center’s profile changed after its Setup was made. Open Setup and press Link to the new profile.', part: 'rooms' },
    ]);
    // Seeing the setup is not enough to link it.
    const items = { 'Centre configuration': ['View'] };
    expect(p.canLinkSetup()).toBe(true);
    current.set({ id: 'actor', superAdmin: false, tabs: { sakuna: { subs: ['centre-configuration'], items } } } as any);
    expect(p.canOpenSetup()).toBe(true);
    expect(p.canLinkSetup()).toBe(false);
  });
  it('W8 (25 Dec 2026): a family in a room taken out of use is named, instead of "Start its setup first"', async () => {
    const { page: p } = await opened(approvedOne(['READINESS_ROOM_UNAVAILABLE'], { basis: null }));
    expect(p.sendBlockers()).toEqual([
      {
        text: 'Someone is in, or on the way to, a room that was taken out of use. Put that room back in use in Setup, or check them out in Evacuees.',
        part: 'rooms',
      },
    ]);
  });
  it('EC-5: someone who can’t link the setup reads who has to, and stays on the page', async () => {
    const { page: p, fixture, el, api } = await opened(approvedOne([]));
    vi.spyOn(p, 'canLinkSetup').mockReturnValue(false);
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2 });
    api.get.mockResolvedValue(centre(2));
    p.setText('address', 'Synthetic new address');
    p.save();
    fixture.detectChanges();
    const ask = el.querySelector('app-confirm-dialog')!.textContent!;
    expect(ask).toContain('After saving, someone who can change its Setup has to link it to the new profile');
    expect(ask).not.toContain('open Setup');
    p.save(true);
    await until(() => !p.busy() && p.record()?.version === 2);
    expect(p.dialog()).toBe('');
  });
  it.each([
    [403, 'READINESS_MEMBER_SCOPE', 'Your access doesn’t cover every family at this center.'],
    [403, 'OUT_OF_SCOPE', 'Your access doesn’t cover every family at this center.'],
    [404, 'NOT_FOUND', 'This center has no readiness record you can see.'],
  ])('EC-8: a readiness refused with %s %s says why', async (status, code, words) => {
    const { el } = await opened(new ApiError(status, code, 'x'));
    expect(el.querySelector('.cempty')!.textContent).toContain(words);
  });
  it('EC-6: rooms that add up to more than the center limit are said before sending and before approving, and stop neither', async () => {
    const setupLimit = (limit: number, people: number | null = 50) => ({
      ...setupOf({ people, accessible: 'No' }),
      evidence: [{ id: 'cap', kind: 'capacity', room_id: null, limit, withdrawn: false }],
    });
    const { page: p, fixture, el, button } = await opened(readiness(), setupLimit(60));
    const words = 'The rooms add up to 150 places, but the center limit is 60, so only 60 people can be checked in.';
    p.openSend();
    p.sendChecked.set(true);
    fixture.detectChanges();
    const box = el.querySelector('[role="dialog"]')!;
    expect(box.textContent).toContain(words + ' If rooms were added, change the limit in Capacity evidence first.');
    expect(button('Send for approval', box)!.disabled).toBe(false);
    button('Fix in Setup', box)!.click();
    expect([p.dialog(), p.setupPart(), p.setupFocus()]).toEqual(['setup', 'capacity', 'cap']);
    p.setupView.set(setupLimit(150));
    expect(p.sendOver()).toBe('');
    p.setupView.set(setupLimit(60, null));
    expect(p.sendOver()).toBe('');
  });
  it('EC-6: the approver reads it too, and can still approve', async () => {
    const sent = sentFor('b'.repeat(64), { capabilities: approver });
    sent.declaration.material = { ...material, centre_limit: 60 };
    const { box, button } = await reviewing(sent);
    expect(box.textContent).toContain(
      'but the center limit is 60, so only 60 people can be checked in. If that isn’t meant, ask for changes.',
    );
    expect(button('Approve', box)!.disabled).toBe(false);
  });
  it('an approval refused because something changed takes the tick off, so one more press can’t approve it unread (25 Dec 2026)', async () => {
    const { page: p } = await reviewing(sentFor(basis.basis_hash, { capabilities: approver }));
    const decide = vi
      .spyOn(TestBed.inject((await import('../../core/centre-readiness-api')).CentreReadinessApi), 'decide')
      .mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    await p.decide('approved');
    expect(decide).toHaveBeenCalledTimes(1);
    expect(p.reviewChecked()).toBe(false);
    expect(p.sendError()).toContain('The tick was taken off: tick it again once you have checked.');
    // The reason typed stays.
    expect(p.reviewReason()).toBe('Two families left since.');
    await p.decide('approved');
    expect(decide).toHaveBeenCalledTimes(1);
  });
  it('26 Dec 2026: a colleague answered while the box was open: it says so, and neither button stays to do nothing', async () => {
    const { page: p, fixture, box, button } = await reviewing(sentFor(basis.basis_hash, { capabilities: approver }));
    p.sendError.set('This changed. The tick was taken off: tick it again once you have checked.');
    p.readiness.set(approvedOne([], { capabilities: approver }) as never);
    fixture.detectChanges();
    expect(box.textContent).toContain('This was approved already, so there is nothing left to decide.');
    // Never "tick it again" beside it.
    expect(box.textContent).not.toContain('tick it again');
    expect(button('Approve', box)!.disabled).toBe(true);
    expect(button('Ask for changes', box)!.disabled).toBe(true);
    expect(p.answeredMeanwhile()).not.toBe('');
    p.readiness.set(sentFor(basis.basis_hash, { capabilities: approver }) as never);
    fixture.detectChanges();
    expect(p.answeredMeanwhile()).toBe('');
    expect(button('Approve', box)!.disabled).toBe(false);
  });
  it('EC-4: a need of someone inside reads as check-in stopped for now, and a send the server would refuse isn’t sent', async () => {
    const rosa = { member_id: 'm1', room_id: 'r2', label: 'Rosa Sample', mobility: 'none', medical: 'required', assisted: 'none' };
    const {
      page: p,
      fixture,
      el,
      button,
    } = await opened(
      readiness({
        basis: { ...basis, present: [rosa] },
        declaration: {
          id: 'd',
          version: 3,
          material_version: 2,
          state: 'approved',
          decision: { kind: 'approved', recorded_at: '2026-12-12T01:00:00.000Z' },
          material,
        },
        applicability: applies('PERSON_SUPPORT_UNAVAILABLE'),
      }),
    );
    // It was green, beside "Check-in opens once its readiness is approved."
    const card = el.querySelector('.rstat')!;
    expect(card.className).toContain('warn');
    expect(card.textContent).toContain(', but check-in is stopped');
    expect(card.textContent).toContain('Rosa Sample needs medical support, which Room 2 doesn’t have.');
    expect(el.querySelector('.ciwait')!.textContent).toBe('Check-in is stopped for now. See Readiness below.');
    // Sending saves a draft first, which ends the approval, and the server then refuses it: nothing goes out.
    const save = vi.spyOn(TestBed.inject((await import('../../core/centre-readiness-api')).CentreReadinessApi), 'save');
    button('Send again')!.click();
    p.sendChecked.set(true);
    fixture.detectChanges();
    const box = el.querySelector('[role="dialog"]')!;
    expect(box.textContent).toContain('Rosa Sample needs medical support, but Room 2 isn’t ticked for it.');
    expect(button('Send for approval', box)!.disabled).toBe(true);
    await p.send();
    expect(save).not.toHaveBeenCalled();
    p.tickRoom('medical', 'r2', true);
    p.sendChecked.set(true);
    fixture.detectChanges();
    expect(box.textContent).not.toContain('It can’t be sent yet');
    expect(button('Send for approval', box)!.disabled).toBe(false);
  });
  it('EC-4: someone who isn’t shown the private details of an approved center still gets Check in', async () => {
    const { page: p, el } = await opened(
      readiness({
        basis: null,
        declaration: { id: 'd', version: 3, material_version: 2, state: 'approved', decision: null, material: null },
        applicability: applies('READINESS_PRIVATE_REQUIRED'),
      }),
    );
    expect(p.readyState()).toBe('approved');
    expect(el.querySelector('.ciwait')).toBeNull();
    expect(el.querySelector('.statusbar a')!.textContent).toBe('Check in a family');
    // 28 Dec 2026: a newer server tells them that the approval has ended, without saying why.
    p.readiness.set(
      readiness({
        basis: null,
        declaration: { id: 'd', version: 3, material_version: 2, state: 'approved', decision: null, material: null },
        in_force: null,
        applicability: applies('READINESS_PRIVATE_REQUIRED', 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED'),
      }),
    );
    expect(p.checkInShut()).toBe('approval');
    expect(p.readyHead()).toBe('Check-in is stopped');
    expect(p.readySub()).toBe('The approval no longer applies. The center has to be approved again.');
  });
  it('EC-3: a newer server that says what was sent still holds is believed, and so is one that says it doesn’t', async () => {
    const { page: p, box, button } = await reviewing(sentFor('a'.repeat(64), { submission_current: true, capabilities: approver }));
    expect(button('Approve', box)!.disabled).toBe(false);
    p.readiness.set(sentFor(basis.basis_hash, { submission_current: false, capabilities: approver }));
    expect(p.reviewApproveBlock()).toContain('Ask for changes, so its manager sends it again.');
  });

  /** An approved center that takes people in, as today's server answers it; `newer` as the next one does. */
  const inForce = {
    approved_at: '2026-12-12T01:00:00.000Z',
    expires: null,
    centre_limit: 120,
    rooms: material.rooms.map((r) => ({ ...r, name: r.room_id, usable: true })),
  };
  const openOne = (over: object = {}) =>
    readiness({
      declaration: {
        id: 'd',
        version: 3,
        material_version: 2,
        state: 'approved',
        decision: { kind: 'approved', recorded_at: '2026-12-12T01:00:00.000Z' },
        material,
      },
      applicability: applies(),
      ...over,
    });
  it('28 Dec 2026: Send again at an open center says that check-in stops, and who opens it again; a newer server goes on', async () => {
    const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
    vi.spyOn(CentreReadinessApi.prototype, 'team').mockResolvedValue({
      managers: [],
      approvers: [{ person_id: 'a', name: 'MDRRMO Staff 1', role: 'MDRRMO', version: 1, sees_inside: true, has_access: true }],
      candidates: [],
      can_assign: false,
      revision: 'r',
    });
    const { page: p, fixture, el, button } = await opened(openOne());
    await until(
      () => el.querySelector('app-centre-team')!.textContent!.includes('MDRRMO Staff 1'),
      () => fixture.detectChanges(),
    );
    button('Send again')!.click();
    fixture.detectChanges();
    const box = () => el.querySelector('[role="dialog"]')!.textContent!;
    expect(box()).toContain('Check-in stops as soon as you send this. It opens again when MDRRMO Staff 1 approves it.');
    expect(box()).toContain('3 people inside stay on record.');
    p.readiness.set(openOne({ in_force: inForce, newer_reasons: null }));
    fixture.detectChanges();
    expect(box()).not.toContain('Check-in stops');
    expect(box()).toContain('Check-in goes on with the last approval until this one is approved.');
    // A center that isn't open yet has nothing to stop.
    p.readiness.set(readiness());
    expect(p.sendEffect()).toBeNull();
  });
  it('28 Dec 2026: with a newer server a sent center keeps Check in and its approved places while it waits', async () => {
    const { page: p, el } = await opened(
      sentFor(basis.basis_hash, { applicability: applies(), in_force: inForce, newer_reasons: [], submission_current: true }),
    );
    expect(el.querySelector('.ciwait')).toBeNull();
    expect(el.querySelector('.statusbar a')!.textContent).toBe('Check in a family');
    expect(p.readyHead()).toContain('Sent for approval');
    expect(p.readySub()).toMatch(/^Check-in goes on with what was approved .*2026\. Waiting for the center’s approver/);
    expect(p.readyOf()).toContain('of 120 approved places');
    // Today's server closed the door with the sending.
    p.readiness.set(sentFor(basis.basis_hash));
    expect(p.checkInShut()).toBe('approval');
    expect(p.readySub()).not.toContain('goes on');
  });
  it('28 Dec 2026: a family that arrived while the box was open doesn’t stop the sending; a changed setup does', async () => {
    const { page: p, read } = await opened(openOne({ basis: { ...basis, source_hash: 's1' }, in_force: inForce }));
    const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
    const save = vi.spyOn(CentreReadinessApi.prototype, 'save').mockRejectedValue(new ApiError(409, 'READINESS_BASIS_CHANGED', ''));
    const press = async (now: object) => {
      p.openSend();
      p.sendChecked.set(true);
      read.mockResolvedValue(openOne({ basis: { ...basis, ...now }, in_force: inForce }));
      p.readiness.set(openOne({ basis: { ...basis, source_hash: 's1' }, in_force: inForce }));
      await p.send();
      return (save.mock.lastCall![1] as { expected_basis_hash: string }).expected_basis_hash;
    };
    expect(await press({ source_hash: 's1', basis_hash: 'n'.repeat(64) })).toBe('n'.repeat(64));
    expect(await press({ source_hash: 's2', basis_hash: 'n'.repeat(64) })).toBe(basis.basis_hash);
  });
  it('28 Dec 2026: a room that isn’t accessible has no tick for people who need help, and an old tick isn’t sent', async () => {
    const ticked = { ...material, rooms: material.rooms.map((r) => ({ ...r, assisted: 'yes' })) };
    const { page: p, fixture, el } = await opened(openOne({ declaration: { ...openOne().declaration, material: ticked } }));
    p.openSend();
    fixture.detectChanges();
    const help = Array.from(el.querySelectorAll('.stbl td[data-label="Assisted"]'));
    expect(help.map((c) => !!c.querySelector('input'))).toEqual([true, false]);
    expect(help[1].textContent).toContain('Not accessible: change it in Setup if this is wrong');
    expect(p.sendAssisted()).toEqual({ r1: true, r2: false });
  });
  it('28 Dec 2026: a new center reads "No rooms yet", not a fault', async () => {
    const { page: p } = await opened(readiness({ basis: null, applicability: applies('READINESS_CONFIGURATION_REQUIRED') }));
    expect(p.sendBlockers()).toEqual([{ text: 'No rooms yet. Set up the rooms first.', part: 'rooms' }]);
  });
  describe('28 Dec 2026: what a new center needs next is one button', () => {
    /** The center's two people as the server names them: nobody yet, and this person may choose them. */
    async function nobodyChosen(canAssign = true) {
      const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
      vi.spyOn(CentreReadinessApi.prototype, 'team').mockResolvedValue({
        managers: [],
        approvers: [],
        candidates: [],
        can_assign: canAssign,
        revision: 'r1',
      } as any);
    }
    const noRooms = () => ({ ...setupOf({ people: 50, accessible: 'No' }), inventory: { zones: [], rooms: [] } });
    const bar = (el: HTMLElement) => el.querySelector<HTMLElement>('.nextbar');

    it('first the rooms: the button opens Setup on them', async () => {
      await nobodyChosen();
      const {
        page: p,
        fixture,
        el,
      } = await opened(readiness({ basis: null, applicability: applies('READINESS_CONFIGURATION_REQUIRED') }), noRooms());
      fixture.detectChanges();
      expect(bar(el)!.textContent).toContain('Next: set up the rooms');
      const buttons = bar(el)!.querySelectorAll('button');
      expect(Array.from(buttons).map((b) => b.textContent!.trim())).toEqual(['Set up the rooms']);
      buttons[0].click();
      expect(p.dialog()).toBe('setup');
      expect(p.setupPart()).toBe('rooms');
    });
    it('then the manager and approver: the typed manager is only the contact person, and the button opens the choice', async () => {
      await nobodyChosen();
      const { page: p, fixture, el } = await opened(readiness());
      await until(
        () => !!bar(el),
        () => fixture.detectChanges(),
      );
      expect(bar(el)!.textContent).toContain('Next: choose the manager and approver');
      expect(el.querySelector('app-centre-team')!.textContent).toContain(
        'Sample manager is the contact person written in the profile. Who sends for approval is a staff account, chosen here.',
      );
      bar(el)!.querySelector('button')!.click();
      expect(p.nextStep()!.key).toBe('team');
      fixture.detectChanges();
      expect(el.querySelector('[role="dialog"]')!.getAttribute('aria-labelledby')).toBe('ct-t');
    });
    it('once it is approved: still on Standby, so it asks for Open, which is confirmed first; only from someone who may', async () => {
      const { page: p, fixture, el } = await opened(openOne());
      expect(bar(el)!.textContent).toContain('Next: set it to Open when its doors open');
      bar(el)!.querySelector('button')!.click();
      expect(p.dialog()).toBe('open');
      p.closeDialog();
      // Nothing is asked before the approval, at a center that is stopped, or once it is open.
      p.readiness.set(sentFor(basis.basis_hash));
      expect(p.nextStep()?.key).not.toBe('open');
      p.readiness.set(openOne({ applicability: applies('SOURCE_ENDED') }));
      expect(p.nextStep()).toBeNull();
      p.readiness.set(openOne());
      const c = centre();
      p.record.set({ ...c, state: { ...c.state, profile: { ...c.state.profile, reported_status: 'Open' } } } as any);
      expect(p.nextStep()).toBeNull();
      p.record.set(c as any);
      expect(p.nextStep()!.key).toBe('open');
      p.context.set({ person_id: 'p', actions: ['View', 'View centre private'], operational_authority: 'unavailable', server_time: '' });
      fixture.detectChanges();
      expect(bar(el)).toBeNull();
    });
    it('the list beside Add a center says so too, after the approval, unless Open was chosen in the form', async () => {
      const { page: p } = await opened(readiness());
      const steps = () => p.afterSaving().map((s) => s[0]);
      expect(steps()).toEqual([
        'Set up the rooms',
        'Choose the manager and approver',
        'Send it for approval',
        'Set it to Open when its doors open',
        'Share it with residents',
      ]);
      p.setStatus('Open');
      expect(steps()).not.toContain('Set it to Open when its doors open');
    });
    it('no button for someone who can’t choose the two', async () => {
      await nobodyChosen(false);
      const { fixture, el } = await opened(readiness());
      await until(
        () => !!el.querySelector('app-centre-team ul'),
        () => fixture.detectChanges(),
      );
      expect(bar(el)).toBeNull();
    });
  });

  describe('P3-7 (26 Dec 2026): Refresh', () => {
    const down = () => new ApiError(503, 'UNAVAILABLE', 'x');
    const fail = (read: { mockRejectedValue(e: unknown): unknown }) => read.mockRejectedValue(down());
    const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const counted = (present: number) => readiness({ basis: { ...basis, counts: { ...basis.counts, present } } });
    const saved = () => setupOf({ people: 50, accessible: 'No' });
    afterEach(() => vi.restoreAllMocks());

    async function open() {
      const { CentreReadinessApi } = await import('../../core/centre-readiness-api');
      const { CentreConfigurationApi } = await import('../../core/centre-configuration-api');
      const inside = vi.spyOn(CentreReadinessApi.prototype, 'get').mockResolvedValue(counted(3)),
        insideHistory = vi.spyOn(CentreReadinessApi.prototype, 'history').mockResolvedValue({ items: [], next_cursor: null } as any),
        two = vi.spyOn(CentreReadinessApi.prototype, 'team').mockResolvedValue({
          managers: [{ person_id: 'm', name: 'Staff One', role: 'Sample staff', version: 1, sees_inside: true, has_access: true }],
          approvers: [],
          candidates: [],
          can_assign: false,
          revision: 'r1',
        } as any),
        setupRead = vi.spyOn(CentreConfigurationApi.prototype, 'get').mockResolvedValue(saved());
      vi.spyOn(CentreConfigurationApi.prototype, 'history').mockResolvedValue({ items: [], next_cursor: null } as any);
      const t = await setup(),
        el = t.fixture.nativeElement as HTMLElement,
        settle = (ready: () => boolean) => until(ready, () => t.fixture.detectChanges()),
        again = () => el.querySelector<HTMLButtonElement>('button[aria-label="Refresh this center"]')!,
        /** The name, the people inside, the setup, and the manager and approver. */
        seen = () =>
          ['h1', '[aria-labelledby="cp-ready"]', '[aria-labelledby="cp-setup"]', 'app-centre-team'].map((s) => words(el.querySelector(s))),
        alerts = () => Array.from(el.querySelectorAll('[role="alert"]')).map(words),
        press = async () => {
          again().click();
          await settle(() => !again().disabled);
        };
      await settle(() => !!el.querySelector('.rnum') && seen()[2].includes(' done') && seen()[3].includes('Staff One'));
      return { ...t, el, inside, insideHistory, two, setupRead, settle, again, seen, alerts, press };
    }

    it('two columns share the height: Setup under Profile, or under Readiness where the manager’s card is missing (28 Dec 2026)', async () => {
      const t = await open(),
        page = t.fixture.componentInstance as any,
        columns = () =>
          Array.from(t.el.querySelectorAll('.ccol')).map((c) =>
            Array.from(c.children).map((x) => words(x.querySelector('h2')).split(' ·')[0]),
          );
      expect(columns()).toEqual([
        ['Profile', 'Setup'],
        ['Readiness', 'Manager and approver'],
      ]);
      page.readiness.set(null);
      page.readinessError.set('The people inside could not be read.');
      t.fixture.detectChanges();
      expect(columns()).toEqual([['Profile'], ['Readiness', 'Setup']]);
      expect(t.el.querySelectorAll('[aria-labelledby="cp-setup"]').length).toBe(1);
    });

    it('shows the center as it is now; what was read before stays while it reads', async () => {
      const t = await open(),
        before = t.seen(),
        newer = centre(2);
      newer.state.profile.name = 'Renamed center';
      expect(words(t.el.querySelector('app-as-of'))).toMatch(/^As of \d{1,2}:\d\d [AP]M$/);
      let answer!: () => void;
      const held = new Promise<void>((done) => (answer = done));
      t.api.get.mockImplementation(async () => {
        await held;
        return newer;
      });
      t.inside.mockImplementation(async () => {
        await held;
        return counted(44);
      });
      t.again().click();
      await t.settle(() => t.again().disabled);
      expect(t.seen()).toEqual(before);
      answer();
      await t.settle(() => !t.again().disabled);
      expect(t.seen()[0]).toBe('Renamed center');
      expect(words(t.el.querySelector('.rnum b'))).toBe('44');
      expect(t.alerts()).toEqual([]);
    });

    it('that fails keeps every card, and one line says from when they are, with a "Try again" that works', async () => {
      const t = await open(),
        before = t.seen();
      [t.api.get, t.inside, t.setupRead, t.two].forEach(fail);
      await t.press();
      expect(t.seen()).toEqual(before);
      expect(t.alerts()).toEqual([
        expect.stringMatching(/^This center could not be read again\. .+ What you see is from .+ [AP]M\. Try again$/),
      ]);
      t.api.get.mockResolvedValue(centre());
      t.inside.mockResolvedValue(counted(5));
      t.setupRead.mockResolvedValue(saved());
      t.two.mockResolvedValue({ managers: [], approvers: [], candidates: [], can_assign: false, revision: 'r2' } as any);
      Array.from(t.el.querySelectorAll('button'))
        .find((b) => words(b) === 'Try again')!
        .click();
      await t.settle(() => !t.again().disabled && !t.alerts().length);
      expect(words(t.el.querySelector('.rnum b'))).toBe('5');
    });

    it('names the one part that could not be read; what the person may no longer see goes', async () => {
      const t = await open();
      fail(t.setupRead);
      await t.press();
      expect(t.alerts()).toEqual([
        expect.stringMatching(/^The setup could not be read again\. .+ What you see is from .+ [AP]M\. Try again$/),
      ]);
      expect(t.seen()[2]).toContain(' done');
      t.setupRead.mockResolvedValue(saved());
      t.inside.mockRejectedValue(new ApiError(403, 'READINESS_MEMBER_SCOPE', 'x'));
      await t.press();
      expect(t.alerts()).toEqual([]);
      expect(t.el.querySelector('.rnum')).toBeNull();
      expect(t.el.querySelector('app-centre-inside')).toBeNull();
    });

    it('an answer that comes while the profile box is open is not put under it', async () => {
      const t = await open();
      let answer!: () => void;
      const held = new Promise<void>((done) => (answer = done));
      t.api.get.mockImplementation(async () => {
        await held;
        return centre(2);
      });
      t.again().click();
      t.page.openBox('profile');
      t.page.setText('name', 'Typed name');
      answer();
      await t.settle(() => !t.page.refreshing());
      expect(t.page.record()!.version).toBe(1);
      expect(t.page.draft().name).toBe('Typed name');
    });

    it('History that can’t be read says so, never "No changes on record", and keeps its rows on Refresh', async () => {
      const t = await open(),
        history = vi.fn().mockRejectedValue(down()),
        rows = () => t.el.querySelectorAll('.htable tbody tr').length;
      Object.assign(t.api, { history });
      void t.page.openHistory();
      await t.settle(() => t.alerts().length > 0);
      expect(t.alerts()).toEqual([expect.stringMatching(/^Some of the history could not be read\. .+ Try again$/)]);
      expect(words(t.el)).not.toContain('No changes on record');
      history.mockResolvedValue({ items: [{ id: 'h1', action: 'create', created_at: '2026-12-25T00:00:00.000Z' }], next_cursor: null });
      Array.from(t.el.querySelectorAll('.htable button'))
        .map((b) => b as HTMLButtonElement)
        .find((b) => words(b) === 'Try again')!
        .click();
      await t.settle(() => rows() === 1 && !t.alerts().length);
      fail(history);
      await t.press();
      expect(rows()).toBe(1);
      expect(t.alerts()).toEqual([
        expect.stringMatching(/^Some of the history could not be read\. .+ What you see is from .+ [AP]M\. Try again$/),
      ]);
    });
  });
});

/** FI-50 (24 Dec 2026): the center page names who leads it for each open disaster, one click from its Center teams. */
describe('center page: the team for an open disaster', () => {
  it('names the leader and the team size, offers to name a team where there is none, and links to Center teams', async () => {
    const { PinnedDisasters, DisastersApi } = await import('../../core/disasters-api');
    const { page: p, fixture } = await setup();
    const pinned = TestBed.inject(PinnedDisasters),
      teams = TestBed.inject(DisastersApi);
    vi.spyOn(pinned, 'refresh').mockResolvedValue(undefined);
    pinned.known.set(true);
    pinned.items.set([
      { id: 'd1', name: 'TEST Typhoon Ada', state: 'active', started_on: '2026-12-20' },
      { id: 'd2', name: 'TEST Flood', state: 'monitoring', started_on: '2026-12-01' },
    ] as any);
    const centreRow = (team: unknown) => ({
      centre: { id: 'centre', name: 'Sample center', barangay: 'Test barangay', status: 'Open' },
      team,
    });
    vi.spyOn(teams, 'teams').mockImplementation(async (id: string) =>
      id === 'd1'
        ? ({
            disaster: { id: 'd1', name: 'TEST Typhoon Ada', state: 'active' },
            can_assign: false,
            centres: [
              centreRow({
                id: 't1',
                version: 1,
                updated_at: '2026-12-20T00:00:00.000Z',
                members: [
                  { kind: 'staff', person_id: 'p2', role: 'member', name: 'Brgy. Tawad Staff 1', title: '' },
                  { kind: 'staff', person_id: 'p1', role: 'leader', name: 'MDRRMO Staff 2', title: '' },
                ],
              }),
            ],
            staff: [],
          } as any)
        : ({
            disaster: { id: 'd2', name: 'TEST Flood', state: 'monitoring' },
            can_assign: true,
            centres: [centreRow(null)],
            staff: [],
          } as any),
    );
    await p.loadTeams((p as unknown as { generation: number }).generation, 'centre');
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('.teambar'),
      () => fixture.detectChanges(),
    );
    const rows = Array.from(el.querySelectorAll('.teambar .tmrow'));
    expect(rows.map((r) => r.querySelector('b')!.textContent)).toEqual(['Team for TEST Typhoon Ada', 'Team for TEST Flood']);
    expect(rows[0].textContent).toContain('Leader: MDRRMO Staff 2 · 1 more person on the team');
    expect(rows[1].textContent).toContain('No team named yet.');
    expect(rows.map((r) => [r.querySelector('a')!.textContent!.trim(), r.querySelector('a')!.getAttribute('href')])).toEqual([
      ['Open center teams', '/sakuna/disasters/d1/teams'],
      ['Name a team', '/sakuna/disasters/d2/teams'],
    ]);
  });
  it('28 Dec 2026: without a map pin the profile shows one line with its button, and the map once there is one', async () => {
    const { page: p, fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('.snone'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('.smap')).toBeNull();
    const add = el.querySelector<HTMLButtonElement>('.snone button')!;
    expect(add.textContent).toBe('Add the map pin');
    const open = vi.spyOn(p, 'openBox').mockImplementation(() => undefined);
    add.click();
    expect(open).toHaveBeenCalledWith('profile');
    const c = centre(2);
    p.record.set({ ...c, state: { ...c.state, profile: { ...c.state.profile, latitude: 12.2, longitude: 123.5 } } } as any);
    fixture.detectChanges();
    expect(el.querySelector('.snone')).toBeNull();
    expect(el.querySelector('.smap')!.getAttribute('aria-label')).toBe('Map around Sample center; location not confirmed');
  });
  it('teams that could not be read are said, with a Try again (30 Dec 2026)', async () => {
    const { PinnedDisasters, DisastersApi } = await import('../../core/disasters-api');
    const { page: p, fixture } = await setup();
    const pinned = TestBed.inject(PinnedDisasters),
      teams = vi.spyOn(TestBed.inject(DisastersApi), 'teams').mockRejectedValue(new Error('Down.'));
    vi.spyOn(pinned, 'refresh').mockResolvedValue(undefined);
    const el = fixture.nativeElement as HTMLElement;
    const said = () =>
      Array.from(el.querySelectorAll('p[role="status"]')).find((x) => x.textContent!.includes('Whether this center has a team'));
    const read = async () => {
      await p.loadTeams((p as unknown as { generation: number }).generation, 'centre');
      fixture.detectChanges();
    };
    // The list of disasters was never read: that is not "no open disaster".
    pinned.known.set(false);
    pinned.failed.set(new Error('Down.'));
    await read();
    expect(said()).toBeTruthy();
    // Refused: they may not see it, so no word about it.
    pinned.failed.set(new ApiError(403, 'FORBIDDEN', 'x'));
    await read();
    expect(said()).toBeUndefined();
    // The disasters are there, one of their teams is not.
    pinned.known.set(true);
    pinned.items.set([{ id: 'd1', name: 'TEST Typhoon Ada', state: 'active', started_on: '2026-12-20' }] as any);
    await read();
    expect(said()).toBeTruthy();
    expect(el.querySelector('.teambar')).toBeNull();
    teams.mockResolvedValue({
      disaster: { id: 'd1', name: 'TEST Typhoon Ada', state: 'active' },
      can_assign: true,
      centres: [{ centre: { id: 'centre', name: 'Sample center', barangay: 'Test barangay', status: 'Open' }, team: null }],
      staff: [],
    } as any);
    said()!.querySelector('button')!.click();
    await until(
      () => !!el.querySelector('.teambar'),
      () => fixture.detectChanges(),
    );
    expect(said()).toBeUndefined();
  });
  it('shows no team bar to someone who can’t list disasters', async () => {
    const { DisastersApi } = await import('../../core/disasters-api');
    const { page: p, current } = await setup();
    current.set({ id: 'actor', superAdmin: false, tabs: { sakuna: { subs: ['centre-profiles'], items: {} } } } as any);
    const teams = vi.spyOn(TestBed.inject(DisastersApi), 'teams');
    await p.loadTeams((p as unknown as { generation: number }).generation, 'centre');
    expect(p.openTeams()).toEqual([]);
    expect(teams).not.toHaveBeenCalled();
  });
});

/**
 * Section 3 of "Phone previews in the portal vs the app" (Kim approved, 19 Dec 2026): Public preview draws the app's
 * Center detail (connected_centres_screen.dart _detailPage, centre_detail_view.dart and app_en.arb at mobile 7d3d868).
 * When the app's words change, this test and the preview change with them.
 */
describe('Public preview is the app’s Center detail (section 3, 19 Dec 2026)', () => {
  const now = Date.parse('2026-12-19T02:00:00Z');
  const shared = (over: Record<string, unknown> = {}) =>
    ({
      id: 'centre',
      version: 1,
      content_revision: 1,
      name: 'Sample Centre: Matanglad',
      barangay: 'Matanglad',
      address: 'Sample address only',
      latitude: 12.2,
      longitude: 123.5,
      location_state: 'supplied_unconfirmed',
      reported_capacity: null,
      reported_status: 'Standby',
      occupancy: null,
      usable_capacity: null,
      admission: 'unavailable',
      navigation_authority: 'unavailable',
      reported_services: unknownReportedServices(),
      services_checked_at: '2026-12-18T10:00:00Z',
      shared_at: '2026-12-16T08:02:00Z',
      expires_at: '2027-03-16T08:02:00Z',
      server_time: new Date(now).toISOString(),
      valid_until: new Date(now + 30000).toISOString(),
      ...over,
    }) as any;
  async function open(p: unknown) {
    const s = await setup();
    s.page.dialog.set('preview');
    s.page.publicRecord.set(p as any);
    s.fixture.detectChanges();
    const el: HTMLElement = s.fixture.nativeElement,
      cd = () => el.querySelector('.dlg app-phone-frame')!,
      facts = () =>
        Array.from(el.querySelectorAll('.cd .cdfact')).map((r) =>
          Array.from(r.children)
            .map((c) => c.textContent!.trim())
            .join(' = '),
        ),
      click = (sel: string) => {
        el.querySelector<HTMLButtonElement>(sel)!.click();
        s.fixture.detectChanges();
      };
    return { ...s, el, cd, facts, click };
  }
  it('draws the header card, Reported by staff, the footnote, Sharing and Open in maps in the app’s words', async () => {
    const { cd, facts, el } = await open(shared());
    expect(cd().textContent).toContain('Center detail');
    expect(cd().textContent).not.toContain('Evacuation centers');
    expect(el.querySelector('.cdname')!.textContent).toBe('Sample Centre: Matanglad');
    expect(el.querySelector('.cdmeta')!.textContent).toBe('Matanglad, Milagros, Masbate');
    expect(el.querySelector('.cdchip')!.textContent).toBe('Reported standby');
    expect(el.querySelector('svg.cdmap image')).not.toBeNull();
    expect(el.querySelector('.cdosm')!.textContent).toBe('© OpenStreetMap contributors');
    expect(el.querySelector('.cdghead b')!.textContent).toBe('Reported by staff');
    expect(facts()).toEqual([
      'Status = Standby',
      'Capacity = Not recorded',
      'Address = Sample address only',
      'Services (9) = Not confirmed',
    ]);
    expect(el.querySelector('.cdfoot')!.textContent).toBe('Space and safe routes are not confirmed here. Ask center staff before you go.');
    expect(Array.from(el.querySelectorAll('.cdgroup .cdghead b')).map((b) => b.textContent)).toEqual(['Reported by staff', 'Sharing']);
    expect(el.querySelector('.cdsum')!.textContent).toBe('expires 16 Mar');
    expect(el.querySelector('.cdmaps')!.textContent).toBe('Open in maps');
    expect(cd().textContent).not.toContain('Reported closed');
  });
  it('opens Services and Sharing as the app does, counting only what staff reported', async () => {
    const { facts, click, el } = await open(
      shared({
        reported_capacity: 1250,
        reported_services: { ...unknownReportedServices(), water: 'available', generator: 'unavailable' },
      }),
    );
    expect(facts()).toContain('Capacity = 1,250');
    expect(facts()).toContain('Services (9) = 2 reported');
    expect(facts()).toContain('Services checked = 18 Dec 2026, 6:00 PM');
    expect(el.querySelector('.cdsvclist')).toBeNull();
    click('.cdsvc');
    const list = Array.from(el.querySelectorAll('.cdsvclist .cdfact')).map((r) => r.textContent);
    expect(list).toHaveLength(9);
    expect(list[0]).toBe('WaterReported available');
    expect(list[3]).toBe('GeneratorReported unavailable');
    expect(list[1]).toBe('HygieneNot confirmed');
    click('.cdgroup:last-of-type .cdghead');
    expect(facts()).toContain('Shared = 16 Dec 2026, 4:02 PM');
    expect(facts()).toContain('Sharing expires = 16 Mar 2027, 4:02 PM');
    expect(el.querySelector('.cdsum')).toBeNull();
  });
  it('says a closed center is closed and offers no directions; with no map point it shows no map', async () => {
    const closed = await open(shared({ reported_status: 'Closed' }));
    expect(closed.el.querySelector('.cdchip')!.textContent).toBe('Reported closed');
    expect(closed.el.querySelector('.cdchip')!.classList).toContain('bad');
    expect(closed.el.querySelector('.cdtext')!.textContent).toBe('Reported closed. Choose another center or contact local staff.');
    expect(closed.el.querySelector('.cdmaps')).toBeNull();
    TestBed.resetTestingModule();
    const nowhere = await open(shared({ latitude: null, longitude: null, reported_status: 'Open' }));
    expect(nowhere.el.querySelector('.cdchip')!.classList).toContain('good');
    expect(nowhere.facts()).toContain('Location = Not recorded');
    expect(nowhere.el.querySelector('svg.cdmap')).toBeNull();
    expect(nowhere.el.querySelector('.cdosm')).toBeNull();
    expect(nowhere.el.querySelector('.cdmaps')).toBeNull();
  });
  it('uses the app’s words when no current shared profile can be shown', async () => {
    const { el } = await open(null);
    expect(el.querySelector('.cdh3')!.textContent).toBe('Public center information unavailable');
    expect(el.querySelector('.cd .cdtext')!.textContent).toBe(
      'A current shared profile cannot be shown. This does not mean no evacuation support is available.',
    );
  });
});
describe('Test matrix B (23 Dec 2026): Save with empty boxes', () => {
  it('names each empty box as the form does, marks it red and saves nothing', async () => {
    const { page, api } = await setup();
    page.setText('name', ' ');
    page.setText('manager', '');
    page.save();
    expect(api.edit).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Center name, Manager. Nothing was saved.');
    expect([...page.saveBad()]).toEqual(['name', 'manager']);
    page.setText('name', 'Sample center');
    expect([...page.saveBad()]).toEqual(['manager']);
  });
});

describe('Edge case N14 (25 Dec 2026): a link to a center that is not there', () => {
  it.each([
    new ApiError(404, 'NOT_FOUND', 'Not found'),
    new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]),
  ])('says so in place of the page, with the way back to the centers', async (error) => {
    const { page, fixture } = await setup(error);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.error()).toBe('');
    expect(el.querySelector('app-not-here')!.textContent).toContain('That center is not here');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/centre-profiles');
    expect(el.querySelectorAll('h1').length).toBe(1);
  });
  it('a center outside one’s access says so once, and whom to ask, without a Try again that does nothing (29 Dec 2026)', async () => {
    const { page, fixture } = await setup(new ApiError(403, 'OUT_OF_SCOPE', 'x'));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.error()).toBe('');
    const said = el.querySelector('app-not-here')!.textContent!;
    expect(said).toContain('It belongs to a barangay outside your access.');
    expect(said).toContain('The Super Admin gives access.');
    expect(el.textContent).not.toContain('couldn’t be read');
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Try again')).toBe(false);
  });
  it('a read that failed for another reason says it in plain words and offers Try again', async () => {
    const { fixture } = await setup(new ApiError(500, 'INTERNAL', 'x'));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-not-here')).toBeNull();
    expect(el.textContent).toContain('This center’s profile couldn’t be read just now.');
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Try again')).toBe(true);
  });
});

describe('Edge case N28 (25 Dec 2026): the profile box asks before typed changes are dropped', () => {
  afterEach(() => vi.restoreAllMocks());
  const button = (root: ParentNode, name: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name,
    )!;
  /** The box opened from Edit profile, and the center's name as its first text box holds it. */
  async function box() {
    const s = await setup();
    s.page.dialog.set('profile');
    s.fixture.detectChanges();
    await s.fixture.whenStable();
    const dlg = () => (s.fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[role="dialog"]');
    const name = Array.from(dlg()!.querySelectorAll('label'))
      .find((l) => l.textContent!.trim().startsWith('Center name'))!
      .querySelector('input')!;
    const type = (value: string) => {
      name.value = value;
      name.dispatchEvent(new Event('input', { bubbles: true }));
      s.fixture.detectChanges();
    };
    return { ...s, dlg, type };
  }
  it('takes the focus when it opens, and closes with no question when nothing was changed (S6)', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { page, dlg } = await box();
    expect(document.activeElement).toBe(button(dlg()!, 'Close'));
    dlg()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ask).not.toHaveBeenCalled();
    expect(page.dialog()).toBe('');
  });
  it('Update opens the box with no refusal of an earlier action in it (25 Dec 2026)', async () => {
    const { page, fixture } = await setup(),
      el = fixture.nativeElement as HTMLElement;
    page.error.set('An earlier refusal.');
    fixture.detectChanges();
    button(el, 'Update').click();
    fixture.detectChanges();
    expect(page.dialog()).toBe('profile');
    expect(el.querySelector('[role="dialog"]')!.textContent).not.toContain('An earlier refusal.');
  });
  it('Esc, X and Cancel ask once something was typed; staying keeps it, leaving puts the saved profile back', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { page, dlg, type } = await box();
    type('Sample center B');
    dlg()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    button(dlg()!, 'Close').click();
    button(dlg()!, 'Cancel').click();
    expect(ask).toHaveBeenCalledTimes(3);
    expect(page.dialog()).toBe('profile');
    expect(page.draft().name).toBe('Sample center B');
    ask.mockReturnValue(true);
    button(dlg()!, 'Close').click();
    expect(page.dialog()).toBe('');
    expect(page.draft().name).toBe('Sample center');
    expect(page.typed.dirty()).toBe(false);
  });
  it('A3 (25 Dec 2026): a save stopped by someone else’s takes the reader to its card, which says nothing was saved', async () => {
    const { page, api, dlg, type, fixture } = await box();
    api.edit.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    type('Sample center B');
    button(dlg()!, 'Save privately').click();
    await until(() => page.conflict() && !page.busy());
    fixture.detectChanges();
    const card = document.activeElement!;
    expect(dlg()!.contains(card)).toBe(true);
    expect(card.querySelector('h2')?.textContent).toBe('Someone saved a newer version');
    expect(card.textContent).toContain('Nothing was saved.');
    expect(page.draft().name).toBe('Sample center B');
  });
  it('leaving the page asks too, and a save leaves nothing to ask about', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { page, api, type } = await box();
    type('Sample center B');
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
    const saved = centre(2);
    saved.state.profile.name = 'Sample center B';
    api.edit.mockResolvedValue({ entity_id: 'centre', version: 2, recorded_at: '2026-12-25T01:00:00Z' });
    api.get.mockResolvedValue(saved);
    page.save();
    await until(() => !page.busy());
    expect(page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
  });
  it('an access refused while typing clears the page but gives the typed name back when the person opens it again', async () => {
    const { page, api, type, params } = await box();
    type('Sample center B');
    api.edit.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'No'));
    page.save();
    await until(() => !page.busy());
    expect(page.record()).toBeNull();
    expect(page.draft().name).toBe('');
    params.next(new Map([['id', 'other']]));
    TestBed.tick();
    await until(() => !page.busy());
    expect(page.draft().name).toBe('Sample center');
    params.next(new Map([['id', 'centre']]));
    TestBed.tick();
    await until(() => !page.busy());
    expect(page.draft().name).toBe('Sample center B');
    expect(page.dialog()).toBe('profile');
    expect(page.notice()).toBe('What you typed before is back. Check it, then save it.');
  });
});
describe('28 Dec 2026: Add a center on a typhoon night', () => {
  afterEach(() => vi.restoreAllMocks());
  async function adding() {
    const s = await setup(),
      el = s.fixture.nativeElement as HTMLElement,
      create = vi.fn();
    Object.assign(s.api, { create, list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) });
    s.params.next(new Map([['id', 'new']]));
    await until(
      () => !s.page.record() && !!s.page.context() && !s.page.busy() && !!el.querySelector('.cform'),
      () => s.fixture.detectChanges(),
    );
    const boxes = () => Array.from(el.querySelectorAll('.cform label.field')).map((l) => l.childNodes[0].textContent!.trim());
    const radios = () => el.querySelectorAll('.cform input[type="radio"]').length;
    const fill = () => {
      s.page.setText('name', 'Sample hall');
      s.page.setText('barangay_id', 'barangay');
      s.page.setText('address', 'Beside the sample chapel');
      s.page.setText('manager', 'Sample manager');
      s.page.setText('source_evidence', 'Sample call');
    };
    return { ...s, el, create, boxes, radios, fill };
  }
  it('asks for six boxes; the rest opens under More details', async () => {
    const { page, fixture, el, boxes, radios } = await adding();
    expect(boxes()).toEqual([
      'Center name',
      'Barangay',
      'Address or landmark',
      'Number of places',
      'Manager',
      'Where the information comes from',
    ]);
    expect(radios()).toBe(0);
    expect(el.querySelector('app-location-picker')).toBeNull();
    expect(el.querySelector('#cp-manager-h')!.textContent).toBe(
      'The contact person at the center. Who sends it for approval is chosen after saving.',
    );
    const more = el.querySelector<HTMLDetailsElement>('details.cmore')!;
    expect(more.open).toBe(false);
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(page.more()).toBe(true);
    expect(boxes().slice(-2)).toEqual(['Contact', 'Status']);
    expect(radios()).toBe(27);
    expect(el.querySelector('app-location-picker')).not.toBeNull();
  });
  it('Save with nothing typed names the five boxes the server needs, as the form does', async () => {
    const { page, create } = await adding();
    page.save();
    expect(create).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Fill in the boxes in red: Center name, Address or landmark, Barangay, Manager, Where the information comes from. Nothing was saved.',
    );
  });
  it('a box refused under More details opens that part', async () => {
    const { page, create, fill } = await adding();
    create.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/profile/contact', message: 'Too long' }]));
    fill();
    page.save();
    await until(() => !!page.error() && !page.busy());
    expect(page.error()).toContain('Contact');
    expect(page.more()).toBe(true);
    expect(page.draft().name).toBe('Sample hall');
  });
  it('the six boxes alone are saved, and the page goes to the new center', async () => {
    const { page, api, create, fill } = await adding();
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    create.mockResolvedValue({ entity_id: 'fresh', version: 1 });
    api.get.mockResolvedValue({ ...centre(), id: 'fresh' });
    fill();
    page.setNumber('reported_capacity', 80);
    page.save();
    await until(() => go.mock.calls.length === 1);
    expect(create.mock.calls[0][0]).toEqual({
      ...blankCentreProfile(),
      name: 'Sample hall',
      barangay_id: 'barangay',
      address: 'Beside the sample chapel',
      manager: 'Sample manager',
      source_evidence: 'Sample call',
      reported_capacity: 80,
    });
    expect(go.mock.calls[0][0]).toEqual(['/sakuna/centre-profiles/profile', 'fresh']);
  });
});
