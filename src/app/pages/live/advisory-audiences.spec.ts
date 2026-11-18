import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { AlertReviewStore, communitiesFor } from '../../core/alert-review';
import { AlertCommunity, AlertsApi } from '../../core/alerts-api';
import { ApiError } from '../../core/api-client';
import { SampleAudiences, canManageAudiences } from '../../core/audiences';
import { ResidentStore } from '../../core/resident-store';
import { until } from '../../../testing/until';
import { AdvisoryAudiences } from './advisory-audiences';

const person = (actions: string[], scope: Person['scope'] = 'lgu'): Person => ({ id: 'mdrrmo1', name: 'MDRRMO Staff 1', role: 'MDRRMO staff', superAdmin: false, scope, tabs: { sakuna: { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': actions } } } });
const later = new Date(Date.now() + 60 * 86400000).toISOString();
const community = (over: Partial<AlertCommunity> = {}): AlertCommunity => ({ id: 'c1', version: 1, created_at: '', updated_at: '', office_id: 'o1', barangay_id: 'b-tawad', name: 'Tawad creekside households (sample)', provenance: { source: 'Sample list', checked_at: new Date().toISOString(), expires_at: later }, active: true, member_count: 1, ...over });

describe('Advisory audiences (FE-24), API build', () => {
  function setup(actions = ['View', 'Manage advisory targeting']) {
    const api = {
      context: vi.fn().mockResolvedValue({ offices: [{ id: 'o1', name: 'MDRRMO' }], barangays: [{ id: 'b-tawad', name: 'Tawad' }], provider: 'unavailable', server_time: new Date().toISOString(), notice: '' }),
      communities: vi.fn().mockResolvedValue({ items: [community(), community({ id: 'c2', name: 'Old list (sample)', active: false, member_count: 0 })], next_cursor: null }),
      members: vi.fn().mockResolvedValue({ items: [{ user_id: 'u1', membership_id: 'm1', version: 3, display_name: 'Sample Resident One', purok: 'Purok 1', resident_no: 'MM-RES-1', current: true, checked_at: '', expires_at: later }], next_cursor: null, total: 1 }),
      candidates: vi.fn().mockResolvedValue({ items: [
        { user_id: 'u2', display_name: 'Sample Resident Two', purok: 'Purok 2', resident_no: 'MM-RES-2', account_status: 'Approved', membership: null },
        { user_id: 'u3', display_name: 'Sample Resident Three', purok: null, resident_no: 'MM-RES-3', account_status: 'Approved', membership: { community_id: 'c9', community_name: 'Riverside (sample)', version: 4, active: true } },
      ] }),
      setMembership: vi.fn().mockResolvedValue({}),
      createCommunity: vi.fn(),
      editCommunity: vi.fn(),
    };
    const me = signal(person(actions));
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AccessService, useValue: { current: me, signedIn: me, mode: 'api' } }, { provide: AlertsApi, useValue: api }, { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ back: 'compose' }) } } }] });
    const f = TestBed.createComponent(AdvisoryAudiences);
    const el = f.nativeElement as HTMLElement;
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    const button = (label: string, root: ParentNode = el) => [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!;
    return { f, el, api, text, button };
  }

  it('lists active audiences with their counts, archived ones apart, and goes back to the composer', async () => {
    const { f, el, text, button } = setup();
    await until(() => text().includes('Tawad creekside households (sample)'), () => f.detectChanges());
    expect(text()).toContain('Active · 1');
    expect(text()).not.toContain('Old list (sample)');
    expect(el.querySelector('a.back')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose');
    expect(el.querySelector('a.back')!.textContent).toContain('Back to the advisory');
    button('Archived · 1').click();
    f.detectChanges();
    expect(text()).toContain('Old list (sample)');
  });

  it('adds with the membership version the resident holds, and removes only after the confirm step', async () => {
    const { f, el, api, text, button } = setup();
    await until(() => text().includes('Tawad creekside households (sample)'), () => f.detectChanges());
    button('Tawad creekside households (sample)').click();
    await until(() => text().includes('Sample Resident One'), () => f.detectChanges());
    const input = el.querySelector<HTMLInputElement>('aside input[type=search]')!;
    input.value = 'sample';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    button('Find').click();
    await until(() => text().includes('Sample Resident Three'), () => f.detectChanges());
    expect(text()).toContain('In Riverside (sample). Adding moves them here.');
    button('Move here').click();
    await until(() => api.setMembership.mock.calls.length === 1, () => f.detectChanges());
    expect(api.setMembership.mock.calls[0][0]).toBe('u3');
    expect(api.setMembership.mock.calls[0][1]).toMatchObject({ expected_version: 4, community_id: 'c1', active: true, provenance: { source: 'Sample list', expires_at: later } });
    await until(() => text().includes('was added') && !button('Remove').disabled, () => f.detectChanges());
    button('Remove').click();
    f.detectChanges();
    expect(api.setMembership).toHaveBeenCalledTimes(1);
    const dialog = el.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Remove Sample Resident One?');
    button('Remove', dialog).click();
    await until(() => api.setMembership.mock.calls.length === 2, () => f.detectChanges());
    expect(api.setMembership.mock.calls[1][1]).toMatchObject({ expected_version: 3, active: false });
  });

  it('names the field a VALIDATION_FAILED points at', async () => {
    const { f, el, api, text, button } = setup();
    await until(() => text().includes('Tawad creekside households (sample)'), () => f.detectChanges());
    api.createCommunity.mockRejectedValue(new ApiError(400, 'VALIDATION_FAILED', 'bad', [{ path: '/data/provenance/source', message: 'Targeting source is required' }]));
    button('New audience').click();
    f.detectChanges();
    const set = (label: string, value: string) => {
      const field = [...el.querySelectorAll('aside label.field')].find((l) => l.textContent!.trim().startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
      field.value = value;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
    };
    set('Name', 'Sample audience');
    set('Barangay', 'b-tawad');
    set('Checked against', 'x');
    f.detectChanges();
    button('Create audience').click();
    await until(() => text().includes('Checked against: targeting source is required.'), () => f.detectChanges());
  });

  it('says so, and loads nothing, without Manage advisory targeting', async () => {
    const { f, api, text } = setup(['View', 'Edit advisory']);
    f.detectChanges();
    expect(text()).toContain('Audiences are not in your access');
    expect(api.communities).not.toHaveBeenCalled();
  });
});

describe('Advisory audiences (FE-24), sample-data build', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('a new audience and its residents are kept, and the sample composer offers it at once', async () => {
    const access = TestBed.inject(AccessService);
    access.signIn('sa');
    const store = TestBed.inject(SampleAudiences);
    expect(canManageAudiences(access.current(), 'local')).toBe(true);
    const tawad = (await store.context()).barangays.find((b) => b.name === 'Tawad')!;
    const made = await store.createCommunity({ client_uuid: crypto.randomUUID(), data: { office_id: 'sample-mdrrmo', barangay_id: tawad.id, name: 'Tawad creekside households (sample)', provenance: { source: 'Sample list', checked_at: new Date().toISOString(), expires_at: later }, active: true } });
    const two = TestBed.inject(ResidentStore).everyone().filter((r) => r.barangay === 'Tawad' && !r.blocked).slice(0, 2);
    expect(two.length).toBe(2);
    const found = { items: (await Promise.all(two.map((r) => store.candidates(made.id, r.name)))).map((x) => x.items[0]) };
    expect(found.items.map((r) => r.display_name)).toEqual(two.map((r) => r.name));
    for (const r of found.items) await store.setMembership(r.user_id, { client_uuid: crypto.randomUUID(), expected_version: r.membership?.version ?? 0, community_id: made.id, provenance: made.provenance, active: true });
    expect((await store.members(made.id)).total).toBe(2);
    expect((await store.communities()).items.find((c) => c.id === made.id)!.member_count).toBe(2);
    // One audience per resident: the same resident again needs the version they now hold.
    await expect(store.setMembership(found.items[0].user_id, { client_uuid: crypto.randomUUID(), expected_version: 0, community_id: made.id, provenance: made.provenance, active: false })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    // The sample composer lists it (scope applied) and accepts it as an advisory's audience.
    expect(communitiesFor(access.current(), store.affected()).some((c) => c.id === made.id)).toBe(true);
    const review = TestBed.inject(AlertReviewStore);
    review.known = () => store.affected();
    expect(communitiesFor(person(['View', 'Publish'], ['Bacolod']), store.affected()).some((c) => c.id === made.id)).toBe(false);
    // Kept across a reload (persist.ts).
    TestBed.resetTestingModule();
    TestBed.inject(AccessService).signIn('sa');
    expect((await TestBed.inject(SampleAudiences).communities()).items.some((c) => c.id === made.id)).toBe(true);
  });

  it('a resident search needs at least two letters', async () => {
    const access = TestBed.inject(AccessService);
    access.signIn('sa');
    const store = TestBed.inject(SampleAudiences);
    await expect(store.members('exercise-tawad-a')).resolves.toBeTruthy();
    await expect(store.candidates('exercise-tawad-a', 'x')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
