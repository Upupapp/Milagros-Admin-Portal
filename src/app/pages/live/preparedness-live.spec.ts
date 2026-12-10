import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { PreparednessApi, PreparednessBundle } from '../../core/preparedness-api';
import { LivePreparednessPage } from './preparedness-live';
const actor: Person = {
  id: 'synthetic-staff',
  name: 'Synthetic staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['barangay-preparedness'], items: { 'Barangay preparedness': ['View', 'Edit', 'Publish'] } } },
};
const bundle = (): PreparednessBundle => ({
  freshness: 'unknown',
  group: 'unassessed',
  planning_only: true,
  assessment: {
    id: 'assessment',
    barangay_id: 'barangay',
    barangay: 'Synthetic barangay',
    version: 7,
    created_at: '2026-10-15T00:00:00Z',
    updated_at: '2026-10-15T00:00:00Z',
    hazard: '',
    risk: 'unassessed',
    source: '',
    method: '',
    assessed_on: null,
    expires_on: null,
    exposed_households: null,
    vulnerable_groups: '',
    household_refs: [],
    assets: '',
    assets_source: '',
    capacity: null,
    capacity_source: '',
    gaps: '',
    validation: { state: 'pending', source: '', actor_user_id: null, at: null },
    publication: null,
    actions: ['assistance', 'response', 'centres', 'relief', 'communication'].map((domain, i) => ({
      id: 'action' + i,
      domain: domain as 'assistance',
      owner: '',
      evidence: '',
      status: 'unknown',
      confirmed: null,
    })),
  },
});
async function setup(api: object) {
  const current = signal(actor);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'edit/:id', component: LivePreparednessPage, data: { view: 'edit' } }]),
      { provide: AccessService, useValue: { current } },
      { provide: PreparednessApi, useValue: api },
    ],
  });
  const h = await RouterTestingHarness.create();
  const page = await h.navigateByUrl('/edit/barangay', LivePreparednessPage);
  await h.fixture.whenStable();
  h.detectChanges();
  return { h, page, current };
}
describe('S02 versioned workflow boundaries', () => {
  it('preserves unknown counts and requires reload after evidence save before separate validation/publication', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn().mockResolvedValue(bundle()),
      publish: vi.fn(),
    };
    const { page } = await setup(api);
    expect(page.draft()!.capacity).toBeNull();
    await page.save('evidence');
    expect(api.save).toHaveBeenCalledWith(
      'barangay',
      expect.objectContaining({ expected_version: 7, fields: expect.objectContaining({ expires_on: null, capacity: null }) }),
    );
    expect(page.requiresReload()).toBe(true);
    page.source = 'Synthetic review';
    await page.save('validation');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.publish).not.toHaveBeenCalled();
    await page.load();
    expect(page.requiresReload()).toBe(false);
    await page.save('validation');
    expect(api.save).toHaveBeenLastCalledWith('barangay', {
      expected_version: 7,
      validation: { state: 'pending', source: 'Synthetic review' },
    });
  });
  it('does not silently discard the other edited form while saving evidence', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn(),
    };
    const { page } = await setup(api);
    page.draft()!.actions[0].owner = 'Unsaved planning owner';
    await page.save('evidence');
    expect(api.save).not.toHaveBeenCalled();
    expect(page.draft()!.actions[0].owner).toBe('Unsaved planning owner');
    expect(page.error()).toContain('other draft is preserved');
  });
  it('clears protected evidence on forbidden save', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', '')),
    };
    const { page, h } = await setup(api);
    await page.save('evidence');
    h.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(h.routeNativeElement!.textContent).not.toContain('Synthetic barangay');
  });
  it('ignores late reads after actor change removes access', async () => {
    let resolve!: (b: PreparednessBundle) => void;
    const pending = new Promise<PreparednessBundle>((r) => (resolve = r));
    const current = signal(actor);
    const api = { get: vi.fn().mockReturnValue(pending), history: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'edit/:id', component: LivePreparednessPage, data: { view: 'edit' } }]),
        { provide: AccessService, useValue: { current } },
        { provide: PreparednessApi, useValue: api },
      ],
    });
    const h = await RouterTestingHarness.create();
    const page = await h.navigateByUrl('/edit/barangay', LivePreparednessPage);
    current.set({ ...actor, tabs: {} });
    h.detectChanges();
    resolve(bundle());
    await h.fixture.whenStable();
    expect(page.bundle()).toBeNull();
    expect(api.history).not.toHaveBeenCalled();
  });
  it('keeps Publish off until the validation is saved, and shows the saved validation after saving', async () => {
    const ready = (state: 'pending' | 'validated', source: string): PreparednessBundle => {
      const b = bundle();
      b.freshness = 'current';
      Object.assign(b.assessment, {
        hazard: 'Sample flood',
        risk: 'moderate',
        source: 'Sample file',
        method: 'Sample desk review',
        assessed_on: '2026-12-01',
        expires_on: '2027-06-01',
      });
      b.assessment.validation = {
        state,
        source,
        actor_user_id: state === 'validated' ? 'synthetic' : null,
        at: state === 'validated' ? '2026-12-10T07:00:00Z' : null,
      };
      return b;
    };
    const api = {
      get: vi.fn().mockResolvedValue(ready('pending', '')),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      save: vi.fn().mockResolvedValue(ready('validated', 'Synthetic desk check')),
      publish: vi.fn(),
    };
    const { page, h } = await setup(api);
    page.go(3);
    h.detectChanges();
    // The form's controls register with their form a microtask after they are drawn.
    await h.fixture.whenStable();
    const publish = () =>
      [...h.routeNativeElement!.querySelectorAll('button')].find((b) => b.textContent!.includes('Publish current assessment'))!;
    const root = h.routeNativeElement!;
    const radio = root.querySelectorAll('input[name="validation"]')[2] as HTMLInputElement;
    radio.click();
    const field = root.querySelector('input[name="validation-source"]') as HTMLInputElement;
    field.value = 'Synthetic desk check';
    field.dispatchEvent(new Event('input'));
    h.detectChanges();
    expect(page.validation).toBe('validated');
    expect(page.publishBlock()).toBe('Save the validation first.');
    expect(publish().disabled).toBe(true);
    expect(h.routeNativeElement!.textContent).toContain('Picked, not saved yet');
    await page.save('validation');
    h.detectChanges();
    await h.fixture.whenStable();
    h.detectChanges();
    expect(page.validationDirty()).toBe(false);
    expect(page.publishBlock()).toBe('');
    expect(publish().disabled).toBe(false);
    expect(page.source).toBe('Synthetic desk check');
    expect(h.routeNativeElement!.textContent).toContain('Saved: Validated');
    expect(h.routeNativeElement!.textContent).toContain('Synthetic desk check');
  });
  it('reads the audit history in words, not the server reason', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: vi.fn().mockResolvedValue({
        items: [
          { id: 'h1', reason: 'publish', actor_user_id: 'synthetic', created_at: '2026-12-10T07:07:00Z' },
          { id: 'h2', reason: 'edit::reopened:', actor_user_id: 'synthetic', created_at: '2026-12-10T07:06:00Z' },
          { id: 'h3', reason: 'edit:hazard,assets_source:reopened:response', actor_user_id: null, created_at: '2026-12-10T07:05:00Z' },
        ],
        next_cursor: null,
      }),
    };
    const { page, h } = await setup(api);
    page.go(4);
    h.detectChanges();
    const text = h.routeNativeElement!.textContent!;
    expect(text).toContain('Published');
    expect(text).toContain('Saved, no evidence changed');
    expect(text).toContain('Evidence edited · 2 fields');
    expect(text).toContain('Asset source');
    expect(text).toContain('Reopened planning checks: Response.');
    expect(text).not.toContain('edit:');
    page.historyTab.set('publication');
    h.detectChanges();
    expect(h.routeNativeElement!.textContent).not.toContain('Evidence edited');
  });
});
describe('plain staff wording (flow 04, 10 Dec 2026)', () => {
  it('shows empty fields as Not recorded and dates as dates, with no time-zone sentence', async () => {
    const b = bundle();
    b.assessment.expires_on = '2027-06-10';
    b.assessment.assessed_on = '2026-12-01';
    const api = { get: vi.fn().mockResolvedValue(b), history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }) };
    const { h, page } = await setup(api);
    h.detectChanges();
    const text = (h.routeNativeElement as HTMLElement).textContent ?? '';
    expect(page.value(b.assessment, 'hazard')).toBe('Not recorded');
    expect(page.value(b.assessment, 'expires_on')).toBe('10 Jun 2027');
    expect(text).toContain('Assessed 1 Dec 2026 · review by 10 Jun 2027.');
    expect(text).not.toContain('Asia/Manila');
    expect(text).not.toContain('not supplied');
  });
});
