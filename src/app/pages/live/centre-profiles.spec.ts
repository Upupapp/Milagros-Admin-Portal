import { TestBed } from '@angular/core/testing';
import { Component, input, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { CentreProfilesApi, blankCentreProfile, unknownReportedServices } from '../../core/centre-profiles-api';
import { LiveCentreProfiles, centreCommandCopy, centreSharerText } from './centre-profiles';
import { API_CONFIG } from '../../core/api-config';
import { CentreSummary } from './centre-summary';
import { until } from '../../../testing/until';
const centre = (version = 1) => ({
  id: 'centre',
  version,
  state: { profile: blankCentreProfile(), content_revision: 1, sample_origin: true },
  sharing_current: false,
  location_review: 'unconfirmed',
  operational_authority: 'unavailable',
});
async function setup() {
  const params = new BehaviorSubject(new Map([['id', 'centre']])),
    current = signal({ id: 'actor', superAdmin: true }),
    signedIn = signal({ id: 'actor', superAdmin: true }),
    viewingAs = signal(false);
  const api = {
    context: vi.fn().mockResolvedValue({
      actions: ['View', 'Edit centre profiles', 'Share centre profiles', 'View centre private', 'View centre history'],
    }),
    barangays: vi.fn().mockResolvedValue({ items: [{ id: 'barangay', name: 'Test barangay' }] }),
    get: vi.fn().mockResolvedValue(centre()),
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
        useValue: { paramMap: params, snapshot: { data: { view: 'profile' }, paramMap: new Map([['id', 'centre']]) } },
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
  afterEach(() => vi.unstubAllGlobals());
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
  it('shares with date-time pickers: checked defaults to now, and Manila picks are sent as ISO instants', async () => {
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
      checked_at: '2026-12-10T07:31:00.000Z',
      expires_at: '2026-12-17T07:31:00.000Z',
    });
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
  it('after sharing, says it is shared and until when, not "saved"', async () => {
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
    expect(page.shareEvidence()).toBe('');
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
    expect(page.receipt()?.version).toBe(2);
    page.save();
    expect(api.edit).toHaveBeenCalledTimes(1);
  });
});

/** Owner's pick (Profiles B, 8 Dec 2026): one header row of actions, the summary as a bar, the centers as a table 10 a page. */
describe('Evacuation-center profiles registry table', () => {
  @Component({ selector: 'app-centre-summary', template: '<ng-content select="[summaryStart]" />' })
  class SummaryStub {
    readonly layout = input('card');
  }
  async function registry(n: number, nextCursor: string | null) {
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
      () => !fixture.componentInstance.busy() && fixture.componentInstance.rows().length > 0,
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page: fixture.componentInstance, api, el: fixture.nativeElement as HTMLElement };
  }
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
