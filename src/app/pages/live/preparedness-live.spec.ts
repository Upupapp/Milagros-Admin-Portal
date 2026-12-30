import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  PreparednessApi,
  PreparednessBundle,
  PreparednessHistoryItem,
  evidenceProblems,
  historyLine,
  historyWhat,
  historyWho,
  validationGaps,
  validationWho,
} from '../../core/preparedness-api';
import { Toasts } from '../../core/toast';
import { WhoCanApi } from '../../core/who-can';
import { until } from '../../../testing/until';
import { LivePreparednessPage, preparednessTold, reopenedWords } from './preparedness-live';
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
/** A complete, current sample assessment recorded by `recorder` (synthetic values only). */
const recorded = (recorder: string | null | undefined, version = 7): PreparednessBundle => {
  const b = bundle();
  Object.assign(b.assessment, {
    version,
    hazard: 'Synthetic flood',
    risk: 'moderate',
    source: 'Synthetic barangay survey',
    method: 'Sample walk-through',
    assessed_on: '2026-12-01',
    expires_on: '2099-12-01',
    recorded_by_user_id: recorder,
  });
  if (recorder === undefined) delete b.assessment.recorded_by_user_id;
  return { ...b, freshness: 'current', group: 'pending' };
};
const noHistory = () => vi.fn().mockResolvedValue({ items: [], next_cursor: null });
const signedInAs = (id: string | null) => vi.fn().mockResolvedValue({ user: id ? { id } : null });
async function setup(api: object, viewing = false) {
  const current = signal(actor);
  const viewingAs = signal(viewing);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'edit/:id', component: LivePreparednessPage, data: { view: 'edit' } }]),
      { provide: AccessService, useValue: { current, viewingAs } },
      { provide: PreparednessApi, useValue: api },
    ],
  });
  const h = await RouterTestingHarness.create();
  const page = await h.navigateByUrl('/edit/barangay', LivePreparednessPage);
  await h.fixture.whenStable();
  await until(
    () => !!page.bundle() && !page.busy(),
    () => h.detectChanges(),
  );
  h.detectChanges();
  return { h, page, current, viewingAs, text: () => (h.routeNativeElement as HTMLElement).textContent ?? '' };
}
describe('S02 versioned workflow boundaries', () => {
  it('preserves unknown counts and lets the saved version be validated straight after an evidence save', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs('validator-user'),
      save: vi.fn().mockResolvedValue(recorded('recorder-user', 8)),
      publish: vi.fn(),
    };
    const { page } = await setup(api);
    expect(page.draft()!.capacity).toBeNull();
    page.draft()!.hazard = 'Synthetic flood';
    await page.save('evidence');
    expect(api.save).toHaveBeenCalledWith(
      'barangay',
      expect.objectContaining({ expected_version: 7, fields: expect.objectContaining({ expires_on: null, capacity: null }) }),
    );
    page.source = 'Synthetic review';
    await page.save('validation');
    expect(api.save).toHaveBeenLastCalledWith('barangay', {
      expected_version: 8,
      validation: { state: 'pending', source: 'Synthetic review' },
    });
    expect(api.publish).not.toHaveBeenCalled();
  });
  it('Keep what I typed puts this person’s fields and checks on the newer version (I2, 25 Dec 2026)', async () => {
    const theirs = recorded('someone-else', 9);
    theirs.assessment.actions[0] = { ...theirs.assessment.actions[0], owner: 'Their owner' };
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'changed'))
        .mockResolvedValue(recorded('me', 10)),
    };
    const { h, page, text } = await setup(api);
    const el = h.routeNativeElement as HTMLElement;
    const press = (label: string) =>
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent!.trim() === label)!
        .click();
    page.draft.update((d) => ({ ...d!, gaps: 'No boat at the hall' }));
    page.typed.touch();
    await page.save('evidence');
    expect(page.conflict()).toBe(true);
    api.get.mockResolvedValue(theirs);
    h.detectChanges();
    expect(text()).toContain('Someone saved a newer version');
    press('Compare with their version');
    await until(
      () => !!page.latest() && !page.busy(),
      () => h.detectChanges(),
    );
    h.detectChanges();
    expect(text()).toContain('Yours: No boat at the hall');
    press('Keep what I typed');
    h.detectChanges();
    expect(page.conflict()).toBe(false);
    expect(page.bundle()!.assessment.version).toBe(9);
    expect(page.draft()).toMatchObject({ gaps: 'No boat at the hall', hazard: 'Synthetic flood' });
    expect(page.draft()!.actions[0].owner).toBe('Their owner');
    expect(page.dirtyFields()).toBe(true);
    expect(page.dirtyChecks()).toBe(false);
    expect(page.typed.dirty()).toBe(true);
  });
  it('A3 (25 Dec 2026): a save stopped by someone else’s takes the reader to its card, which says nothing was saved', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi.fn().mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed')),
    };
    const { h, page } = await setup(api);
    page.draft.update((d) => ({ ...d!, gaps: 'No boat at the hall' }));
    page.typed.touch();
    await page.save('evidence');
    h.detectChanges();
    expect(page.conflict()).toBe(true);
    const card = document.activeElement!;
    expect(card.querySelector('h2')?.textContent).toBe('Someone saved a newer version');
    expect(card.textContent).toContain('Nothing was saved.');
    expect(page.draft()!.gaps).toBe('No boat at the hall');
  });
  it('does not silently discard the other edited form while saving evidence', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null), save: vi.fn() };
    const { page } = await setup(api);
    page.draft()!.actions[0].owner = 'Unsaved planning owner';
    await page.save('evidence');
    expect(api.save).not.toHaveBeenCalled();
    expect(page.draft()!.actions[0].owner).toBe('Unsaved planning owner');
    expect(page.noteFor('evidence')?.text).toContain('other draft is preserved');
  });
  it('clears protected evidence on forbidden save', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', '')),
    };
    const { page, h } = await setup(api);
    page.draft()!.hazard = 'Synthetic flood';
    await page.save('evidence');
    h.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(h.routeNativeElement!.textContent).not.toContain('Synthetic barangay');
  });
  it('ignores late reads after actor change removes access', async () => {
    let resolve!: (b: PreparednessBundle) => void;
    const pending = new Promise<PreparednessBundle>((r) => (resolve = r));
    const current = signal(actor);
    const api = { get: vi.fn().mockReturnValue(pending), history: vi.fn(), identity: signedInAs(null) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'edit/:id', component: LivePreparednessPage, data: { view: 'edit' } }]),
        { provide: AccessService, useValue: { current, viewingAs: signal(false) } },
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
    page.go(2);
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
    expect(TestBed.inject(Toasts).list()[0].text).toBe('Validated. It can be published to the app now.');
    expect(publish().disabled).toBe(false);
    expect(page.source).toBe('Synthetic desk check');
    expect(h.routeNativeElement!.textContent).toContain('Saved: Validated');
    expect(h.routeNativeElement!.textContent).toContain('Synthetic desk check');
    // Test matrix B7.15: Publish asks first; Not now sends nothing.
    publish().click();
    h.detectChanges();
    expect(root.textContent).toContain('Residents see this validated assessment in the app.');
    expect(api.publish).not.toHaveBeenCalled();
    [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Not now')!.click();
    h.detectChanges();
    expect(page.asking()).toBeNull();
    expect(api.publish).not.toHaveBeenCalled();
  });
  it('a history that could not be read is not "0 events" in the bar of steps (30 Dec 2026)', async () => {
    const history = vi.fn().mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    const { page } = await setup({ get: vi.fn().mockResolvedValue(bundle()), history, identity: signedInAs(null) });
    await until(() => !!page.historyError());
    expect(page.stepVals()[3]).toBe('Field and publication changes');
    history.mockResolvedValue({ items: [], next_cursor: null });
    await page['loadHistory'](page['epoch']);
    expect(page.stepVals()[3]).toBe('0 events');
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
    page.go(3);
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
    const api = { get: vi.fn().mockResolvedValue(b), history: noHistory(), identity: signedInAs(null) };
    const { h, page } = await setup(api);
    h.detectChanges();
    const text = (h.routeNativeElement as HTMLElement).textContent ?? '';
    expect(page.value(b.assessment, 'hazard')).toBe('Not recorded');
    expect(page.value(b.assessment, 'expires_on')).toBe('10 Jun 2027');
    // The category as a word, like on the card above the tiles, not as it is stored (28 Dec 2026).
    expect(page.value({ ...b.assessment, risk: 'high' }, 'risk')).toBe('High');
    expect(text).toContain('Assessed 1 Dec 2026 · review by 10 Jun 2027.');
    expect(text).not.toContain('Asia/Manila');
    expect(text).not.toContain('not supplied');
  });

  it('C8 (25 Dec 2026): a long answer in the recorded evidence is shown whole, never cut after two lines', async () => {
    const b = bundle();
    b.assessment.hazard = 'Storm surge along the shore, river flooding after two days of rain, and landslides above the school road';
    const api = { get: vi.fn().mockResolvedValue(b), history: noHistory(), identity: signedInAs(null) };
    const { h, current } = await setup(api);
    // Someone who only views reads the evidence in the tiles, where there is no form that shows the rest.
    current.set({ ...actor, tabs: { sakuna: { subs: ['barangay-preparedness'], items: { 'Barangay preparedness': ['View'] } } } });
    const answers = () => Array.from((h.routeNativeElement as HTMLElement).querySelectorAll('.tiles dd')).map((d) => d.textContent);
    await until(
      () => answers().length > 0,
      () => h.detectChanges(),
    );
    expect(answers()).toContain(b.assessment.hazard);
    const css = ((LivePreparednessPage as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles ?? []).join('\n');
    const rule = /\.tiles\[[^\]]+\]\s+dd\[[^\]]+\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('overflow-wrap');
    expect(rule).not.toMatch(/line-clamp|overflow:\s*hidden/);
  });
});
describe('E2E 10 Dec 2026 bug 3: a refused validation keeps the page and the step', () => {
  it('shows INDEPENDENT_VALIDATION_REQUIRED in the Validate step; the record, draft and steps stay', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded(null)),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi.fn().mockRejectedValue(new ApiError(403, 'INDEPENDENT_VALIDATION_REQUIRED', 'server words')),
    };
    const { h, page, text } = await setup(api);
    page.validation = 'validated';
    page.source = 'Synthetic council review';
    await page.save('validation');
    h.detectChanges();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(page.bundle()).not.toBeNull();
    expect(page.error()).toBe('');
    expect(page.noteFor('validate')).toEqual(expect.objectContaining({ bad: true, text: expect.stringContaining('Another staff member') }));
    const alert = (h.routeNativeElement as HTMLElement).querySelector('[data-reveal][role=alert]');
    expect(alert?.textContent).toContain('Another staff member');
    expect(alert?.closest('section')?.querySelector('h2')?.textContent).toBe('Validate the saved version');
    expect(text()).toContain('Synthetic barangay');
    expect(text()).not.toContain('Retry loading');
  });
  it('keeps the page on any 403 while viewing as someone, and explains validation before it is tried', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded('someone-else')),
      history: noHistory(),
      identity: signedInAs('super-admin-user'),
      save: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', 'server words')),
    };
    const { h, page, text } = await setup(api, true);
    expect(page.validateBlock()).toContain('your own account');
    page.go(2);
    h.detectChanges();
    const option = (h.routeNativeElement as HTMLElement).querySelector<HTMLInputElement>('input[name=validation][value=validated]');
    expect(option?.disabled).toBe(true);
    expect(text()).toContain('Return to your own account');
    page.validation = 'validated';
    page.source = 'Synthetic review';
    await page.save('validation');
    expect(api.save).not.toHaveBeenCalled();
    expect(page.noteFor('validate')?.text).toContain('your own account');
    page.validation = 'pending';
    await page.save('validation');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(page.bundle()).not.toBeNull();
    expect(page.noteFor('validate')?.bad).toBe(true);
  });
  it('a check that is validated but not published says who can publish it, to whoever can’t (28 Dec 2026)', async () => {
    const b = recorded('someone-else', 8);
    b.assessment.validation = { state: 'validated', source: 'Synthetic review', actor_user_id: 'someone', at: '2026-12-02T00:00:00Z' };
    const staff = { name: 'Super Admin 2', role: 'Super Admin', super_admin: true, barangays: null };
    const rights = vi.fn().mockResolvedValue([{ action: 'Publish', people: [staff], total: 1 }]);
    TestBed.configureTestingModule({ providers: [{ provide: WhoCanApi, useValue: { enabled: true, record: vi.fn(), rights } }] });
    const s = await setup({ get: vi.fn().mockResolvedValue(b), history: noHistory(), identity: signedInAs('synthetic-staff') });
    s.current.set({
      ...actor,
      tabs: { sakuna: { subs: ['barangay-preparedness'], items: { 'Barangay preparedness': ['View', 'Edit'] } } },
    });
    s.page.go(2);
    await until(
      () => s.text().includes('Who can publish it'),
      () => s.h.detectChanges(),
    );
    expect(s.text().replace(/\s+/g, ' ')).toContain(
      'This check is validated. Residents don’t see it in the app until somebody publishes it. Who can publish it: Super Admin 2',
    );
    expect(rights).toHaveBeenLastCalledWith('sakuna', 'Barangay preparedness', ['Publish'], 'Synthetic barangay');
  });
  it('Use their version takes all of it: a validation source being typed goes with the rest', async () => {
    const theirs = recorded('someone-else', 8);
    theirs.assessment.validation.source = 'Their desk check';
    const { page } = await setup({
      get: vi.fn().mockResolvedValue(recorded('someone-else')),
      history: noHistory(),
      identity: signedInAs('validator-user'),
    });
    page.source = 'Mine, half typed';
    page.typed.touch();
    page.latest.set(theirs);
    page.discard();
    expect(page.source).toBe('Their desk check');
    expect(page.typed.dirty()).toBe(false);
  });
  it('tells the person who recorded the evidence that someone else must validate it', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded('recorder-user')),
      history: noHistory(),
      identity: signedInAs('recorder-user'),
      save: vi.fn().mockResolvedValue(recorded('recorder-user', 8)),
    };
    const { h, page, text } = await setup(api);
    await until(
      () => !!page.validateBlock(),
      () => h.detectChanges(),
    );
    expect(page.validateBlock()).toContain('You recorded the current evidence');
    page.go(2);
    h.detectChanges();
    expect(text()).toContain('another staff member must validate it');
    page.validation = 'validated';
    page.source = 'Synthetic review';
    await page.save('validation');
    expect(api.save).not.toHaveBeenCalled();
    page.validation = 'pending';
    await page.save('validation');
    expect(api.save).toHaveBeenCalledTimes(1);
  });
  it('lets another staff member validate, and reads an older recorder from the history', async () => {
    const history: PreparednessHistoryItem[] = [
      { id: 'h1', reason: 'edit:hazard,risk:reopened:assistance', actor_user_id: 'recorder-user', created_at: '2026-12-01T01:00:00Z' },
      { id: 'h2', reason: 'edit::reopened:', actor_user_id: 'other-user', created_at: '2026-12-02T01:00:00Z' },
    ];
    const api = {
      get: vi.fn().mockResolvedValue(recorded(undefined)),
      history: vi.fn().mockResolvedValue({ items: history, next_cursor: null }),
      identity: signedInAs('recorder-user'),
    };
    const { page } = await setup(api);
    expect(page.recorder()).toBe('recorder-user');
    expect(page.validateBlock()).toContain('You recorded');
    page.me.set('validator-user');
    expect(page.validateBlock()).toBe('');
  });
});
describe('E2E 10 Dec 2026 bug 4: a successful save is the new baseline', () => {
  it('shows no unsaved-changes note after evidence and planning checks are saved', async () => {
    const afterChecks = recorded('recorder-user', 9);
    afterChecks.assessment.actions[0] = {
      ...afterChecks.assessment.actions[0],
      owner: 'MSWDO Staff 2',
      evidence: 'Sample list',
      status: 'complete',
    };
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs('validator-user'),
      save: vi.fn().mockResolvedValueOnce(recorded('recorder-user', 8)).mockResolvedValueOnce(afterChecks),
    };
    const { h, page, text } = await setup(api);
    Object.assign(page.draft()!, { hazard: 'Synthetic flood', risk: 'moderate', source: 'Synthetic barangay survey' });
    page.go(2);
    h.detectChanges();
    expect(page.dirty()).toBe(true);
    expect(text()).toContain('have unsaved changes');
    await page.save('evidence');
    h.detectChanges();
    expect(page.dirty()).toBe(false);
    expect(text()).not.toContain('have unsaved changes');
    Object.assign(page.draft()!.actions[0], { owner: 'MSWDO Staff 2', evidence: 'Sample list', status: 'complete' });
    await page.save('checks');
    h.detectChanges();
    expect(api.save).toHaveBeenLastCalledWith('barangay', expect.objectContaining({ expected_version: 8 }));
    expect(page.dirty()).toBe(false);
    expect(text()).not.toContain('have unsaved changes');
    const validate = (h.routeNativeElement as HTMLElement).querySelector('input[name=validation]')?.closest('fieldset');
    expect(validate?.disabled).toBe(false);
  });
});
describe('E2E 10 Dec 2026 bug 5: the audit history in plain words, with who did it', () => {
  const at = '2026-12-10T02:00:00Z';
  const before = recorded('recorder-user').assessment;
  it('words every kind of row the server writes', () => {
    expect(
      historyWhat({ id: '1', reason: 'edit:hazard,risk,source:reopened:assistance,centres', actor_user_id: 'a', created_at: at }),
    ).toBe('Edited recorded hazard, recorded risk category and evidence source; reopened checks: Assistance, Centers');
    const validated = {
      ...before,
      validation: { state: 'validated' as const, source: 'Synthetic council review', actor_user_id: 'v', at },
    };
    expect(historyWhat({ id: '2', reason: 'edit::reopened:', actor_user_id: 'v', created_at: at, before, after: validated })).toBe(
      'Validated (source: Synthetic council review)',
    );
    const checked = structuredClone(before);
    Object.assign(checked.actions[0], { owner: 'MSWDO Staff 2', evidence: 'Sample list', status: 'complete' });
    expect(historyWhat({ id: '3', reason: 'edit::reopened:', actor_user_id: 'a', created_at: at, before, after: checked })).toBe(
      'Updated planning checks: Assistance (complete)',
    );
    expect(
      historyWhat({ id: '4', reason: 'edit:gaps:reopened:', actor_user_id: 'a', created_at: at, before: validated, after: before }),
    ).toBe('Edited gaps; validation cleared');
    expect(historyWhat({ id: '5', reason: 'publish', actor_user_id: 'a', created_at: at })).toBe('Published to residents');
    expect(historyWhat({ id: '6', reason: 'withdraw', actor_user_id: 'a', created_at: at })).toBe('Withdrew the publication');
    expect(historyWhat({ id: '7', reason: 'edit::reopened:', actor_user_id: 'a', created_at: at })).toBe(
      'Saved planning checks or validation',
    );
    expect(historyWho({ actor_user_id: 'me' }, 'me')).toBe('by you');
    expect(historyWho({ actor_user_id: 'other', actor_name: null, actor_role: null }, 'me')).toBe('by a staff member');
    expect(historyWho({ actor_user_id: null }, 'me')).toBe('by the system');
  });
  it('names who acted and their role, and words a validate:<state> row (backend, 10 Dec 2026)', () => {
    const validated = {
      ...before,
      validation: { state: 'validated' as const, source: 'Synthetic council review', actor_user_id: 'v', at },
    };
    const named = { actor_user_id: 'v', actor_name: 'MDRRMO Staff 2', actor_role: 'MDRRMO Staff' };
    expect(historyWho(named, 'me')).toBe('by MDRRMO Staff 2 (MDRRMO Staff)');
    expect(historyWho({ ...named, actor_role: null }, 'me')).toBe('by MDRRMO Staff 2');
    expect(historyWho(named, 'v')).toBe('by MDRRMO Staff 2 (MDRRMO Staff)');
    const row: PreparednessHistoryItem = { id: 'v1', reason: 'validate:validated', created_at: at, before, after: validated, ...named };
    expect(historyWhat(row)).toBe('Validated (source: Synthetic council review)');
    expect(historyLine(row, 'me')).toBe('Validated by MDRRMO Staff 2 (MDRRMO Staff) · source: Synthetic council review');
    const pending = { ...row, reason: 'validate:pending', after: before, actor_name: null, actor_role: null };
    expect(historyLine(pending, 'me')).toBe('Marked validation pending by a staff member');
    expect(historyLine({ id: 'p', reason: 'publish', created_at: at, ...named }, 'me')).toBe(
      'Published to residents by MDRRMO Staff 2 (MDRRMO Staff)',
    );
    expect(historyLine({ id: 'e', reason: 'edit:gaps:reopened:', created_at: at, actor_user_id: 'me' }, 'me')).toBe('Edited gaps · by you');
    expect(validationWho({ actor_user_id: 'v' }, [row], 'me')).toBe('by MDRRMO Staff 2 (MDRRMO Staff)');
    expect(validationWho({ actor_user_id: 'v' }, [], 'me')).toBe('by a staff member');
  });
  it('reads the history again from the newest row when an older cursor is refused (INVALID_CURSOR)', async () => {
    const first: PreparednessHistoryItem = { id: 'h1', reason: 'validate:pending', actor_user_id: 'validator-user', created_at: at };
    let refused = false;
    const history = vi.fn(async (_id: string, cursor?: string) => {
      if (cursor === 'old-cursor') {
        refused = true;
        throw new ApiError(400, 'INVALID_CURSOR', 'The list changed since it was loaded.');
      }
      return { items: [first], next_cursor: refused ? null : 'old-cursor' };
    });
    const api = { get: vi.fn().mockResolvedValue(recorded('recorder-user')), history, identity: signedInAs('validator-user') };
    const { page } = await setup(api);
    await until(() => page.historyCursor() === 'old-cursor');
    await page.olderHistory();
    expect(history).toHaveBeenCalledWith('barangay', 'old-cursor');
    expect(history).toHaveBeenLastCalledWith('barangay');
    expect(page.history()).toEqual([first]);
    expect(page.historyCursor()).toBeNull();
    expect(page.historyError()).toBe('');
  });
  it('finds an older recorder in the newest rows without reading every page', async () => {
    const items: PreparednessHistoryItem[] = [
      { id: 'h3', reason: 'validate:pending', actor_user_id: 'validator-user', created_at: '2026-12-03T01:00:00Z' },
      { id: 'h2', reason: 'edit:hazard:reopened:', actor_user_id: 'recorder-user', created_at: '2026-12-02T01:00:00Z' },
    ];
    const api = {
      get: vi.fn().mockResolvedValue(recorded(undefined)),
      history: vi.fn().mockResolvedValue({ items, next_cursor: 'more' }),
      identity: signedInAs('recorder-user'),
    };
    const { page } = await setup(api);
    await until(() => page.history().length === 2 && page.me() === 'recorder-user');
    expect(page.recorder()).toBe('recorder-user');
    expect(page.validateBlock()).toContain('You recorded');
  });
  it('shows no raw reason on the page, and says a validation and who made it', async () => {
    const validated = {
      ...before,
      validation: { state: 'validated' as const, source: 'Synthetic council review', actor_user_id: 'validator-user', at },
    };
    const items: PreparednessHistoryItem[] = [
      { id: 'h1', reason: 'edit:hazard,risk:reopened:assistance,response', actor_user_id: 'recorder-user', created_at: at },
      { id: 'h2', reason: 'edit::reopened:', actor_user_id: 'validator-user', created_at: at, before, after: validated },
    ];
    const api = {
      get: vi.fn().mockResolvedValue({ ...recorded('recorder-user'), assessment: validated }),
      history: vi.fn().mockResolvedValue({ items, next_cursor: null }),
      identity: signedInAs('validator-user'),
    };
    const { h, page, text } = await setup(api);
    page.go(3);
    await until(
      () => text().includes('By you'),
      () => h.detectChanges(),
    );
    expect(text()).toContain('Validated (source: Synthetic council review)');
    expect(text()).toContain('Evidence edited · 2 fields');
    expect(text()).toContain('Reopened planning checks: Assistance, Response.');
    expect(text()).toContain('By a staff member');
    expect(text()).not.toContain('edit:');
    expect(text()).not.toContain('reopened:');
  });
});
describe('E2E 10 Dec 2026 bug 6: the evidence form is checked before it is saved', () => {
  it('does not save an empty evidence form, and names what to fill in', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null), save: vi.fn() };
    const { h, page, text } = await setup(api);
    await page.save('evidence');
    h.detectChanges();
    expect(api.save).not.toHaveBeenCalled();
    expect(TestBed.inject(Toasts).list()).toEqual([]);
    expect(page.noteFor('evidence')?.bad).toBe(true);
    expect(text()).toContain('Fill in the evidence before you save: Recorded hazard, Recorded risk category, Evidence source');
  });
  it('names each field the form rules refuse, and does not report an unchanged form as saved', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded('recorder-user')),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi.fn(),
    };
    const { page } = await setup(api);
    await page.save('evidence');
    expect(page.noteFor('evidence')?.text).toContain('Nothing to save');
    Object.assign(page.draft()!, { capacity: 40, assessed_on: '2999-01-01', expires_on: '2998-01-01', exposed_households: -2 });
    await page.save('evidence');
    const said = page.noteFor('evidence')!.text;
    expect(said).toContain('Capacity evidence source: fill this in');
    expect(said).toContain("Assessed on: the date can't be in the future");
    expect(said).toContain("Review expiry: the date can't be before the assessed-on date");
    expect(said).toContain('Exposed households: enter a whole number');
    expect(api.save).not.toHaveBeenCalled();
  });
  it('saves a partly filled form and says what validation still needs', async () => {
    const saved = bundle();
    saved.assessment.version = 8;
    saved.assessment.hazard = 'Synthetic flood';
    const api = {
      get: vi.fn().mockResolvedValue(bundle()),
      history: noHistory(),
      identity: signedInAs(null),
      save: vi.fn().mockResolvedValue(saved),
    };
    const { page } = await setup(api);
    page.draft()!.hazard = 'Synthetic flood';
    await page.save('evidence');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(page.noteFor('evidence')).toEqual(
      expect.objectContaining({
        bad: false,
        text: expect.stringContaining('Recorded risk category, Evidence source, Assessed on, Recorded method, Review expiry'),
      }),
    );
    expect(page.noteFor('evidence')!.text).not.toContain('Recorded hazard');
  });
  it('checks the rules on their own', () => {
    const f = { ...recorded('x').assessment };
    expect(evidenceProblems(f, '2026-12-10')).toEqual([]);
    // Edge check (25 Dec 2026): a slip like 5000000 households is stopped; a number saved before the limit may stay.
    expect(evidenceProblems({ ...f, exposed_households: 5000000 }, '2026-12-10')).toContain('Exposed households: enter 100,000 or less.');
    expect(evidenceProblems({ ...f, exposed_households: 5000000 }, '2026-12-10', { ...f, exposed_households: 5000000 })).toEqual([]);
    expect(validationGaps(f, '2026-12-10')).toEqual([]);
    expect(validationGaps({ ...f, expires_on: '2026-12-01' }, '2026-12-10')).toEqual(['Review expiry (today or later)']);
  });
});
describe('Final run (11 Dec 2026): the steps and the reload say what is true', () => {
  const stepMarks = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('nav.steps .stp')).map(
      (a) => (a.classList.contains('done') ? '✓' : '') + a.querySelector('.n')!.textContent,
    );
  it('shows Planning checks done only when every check is complete, and Validate only once published', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h, page } = await setup(api);
    page.go(3);
    h.detectChanges();
    const el = h.routeNativeElement as HTMLElement;
    // 0 of 5 checks complete and not published: steps 2 and 3 keep their numbers though they were passed.
    // Sakuna review (23 Dec 2026): so does Evidence while nothing is recorded (it read "✓" at "0 of 13 recorded").
    expect(stepMarks(el)).toEqual(['1', '2', '3', '4']);
    page.bundle.set(recorded('x'));
    h.detectChanges();
    expect(stepMarks(el)[0]).toBe('✓✓');
    const done = bundle();
    done.assessment.actions = done.assessment.actions.map((a) => ({ ...a, status: 'complete' as const }));
    page.bundle.set(done);
    page.go(0);
    h.detectChanges();
    expect(stepMarks(el)).toEqual(['1', '✓✓', '3', '4']);
  });
  it('offers Reload assessment (discard draft) only when there is an unsaved draft', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h, page, text } = await setup(api);
    page.go(3);
    h.detectChanges();
    expect(page.dirty()).toBe(false);
    expect(text()).not.toContain('Reload assessment (discard draft)');
    page.draft.update((d) => ({ ...d!, hazard: 'Synthetic changed hazard' }));
    h.detectChanges();
    expect(page.dirty()).toBe(true);
    expect(text()).toContain('Reload assessment (discard draft)');
  });
});
describe('Owner, 13 Dec 2026: Record evidence asks before leaving and leads on only when filled', () => {
  const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('button'));
  const button = (el: HTMLElement, label: string) => buttons(el).find((b) => b.textContent!.trim().startsWith(label))!;
  it('keeps Continue off until every field of the part is filled, and says which are missing', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h, page, text } = await setup(api);
    const el = h.routeNativeElement as HTMLElement;
    expect(button(el, 'Continue').disabled).toBe(true);
    expect(text()).toContain('Fill in Hazard, Risk category, Assessed on, Review expiry, Method, Evidence source to continue.');
    // S8 (25 Dec 2026): the line is tied to the fields' group and to the button it keeps greyed.
    expect(el.querySelector('#ev-missing')!.textContent).toContain('Fill in Hazard');
    expect(el.querySelector('fieldset.pbody')!.getAttribute('aria-describedby')).toBe('ev-missing');
    expect(button(el, 'Continue').getAttribute('aria-describedby')).toBe('ev-missing');
    // ngModel edits the draft in place; here the signal is set so the test's change detection sees it.
    page.draft.set({
      ...page.draft()!,
      hazard: 'Synthetic flood',
      risk: 'moderate',
      assessed_on: '2026-12-01',
      expires_on: '2099-12-01',
      method: '   ',
      source: 'Synthetic survey',
    });
    h.detectChanges();
    // A field of spaces is not filled.
    expect(button(el, 'Continue').disabled).toBe(true);
    expect(text()).toContain('Fill in Method to continue.');
    page.draft.set({ ...page.draft()!, method: 'Sample walk-through' });
    h.detectChanges();
    expect(button(el, 'Continue').disabled).toBe(false);
    button(el, 'Continue').click();
    h.detectChanges();
    expect(page.part()).toBe(1);
    // Evidence leads to Planning checks only once all 13 fields are saved.
    expect(button(el, 'Next: Planning checks').disabled).toBe(true);
    expect(text()).toContain('Save all 13 evidence fields to continue (13 left).');
    // One green button at a time: the form's Continue leads on, the page's Next is plain while the form is open (28 Dec 2026).
    expect(button(el, 'Continue').classList.contains('primary')).toBe(true);
    expect(button(el, 'Next: Planning checks').classList.contains('primary')).toBe(false);
  });
  it('shows the steps and the parts as display only, with no links or buttons', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h } = await setup(api);
    const el = h.routeNativeElement as HTMLElement;
    expect(el.querySelectorAll('nav.steps .stp').length).toBe(4);
    expect(el.querySelectorAll('nav.steps a, nav.steps button').length).toBe(0);
    expect(el.querySelectorAll('.pnav .prt').length).toBe(3);
    expect(el.querySelectorAll('.pnav a, .pnav button').length).toBe(0);
  });
  it('asks before Cancel leaves, and on Leave goes back to the barangay page', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h, text } = await setup(api);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const el = h.routeNativeElement as HTMLElement;
    const hazard = el.querySelector<HTMLInputElement>('input[name=hazard]')!;
    hazard.value = 'Synthetic flood';
    hazard.dispatchEvent(new Event('input', { bubbles: true }));
    button(el, 'Cancel').click();
    h.detectChanges();
    expect(text()).toContain('Leave without saving?');
    button(el, 'Keep editing').click();
    h.detectChanges();
    expect(text()).not.toContain('Leave without saving?');
    expect(navigate).not.toHaveBeenCalled();
    button(el, 'Cancel').click();
    h.detectChanges();
    button(el, 'Leave').click();
    h.detectChanges();
    expect(navigate).toHaveBeenCalledWith(['/sakuna/barangay-preparedness', 'risk', 'barangay']);
  });
});
describe('Owner, 13 Dec 2026: a planning area opens with Edit and closes with Cancel or Done', () => {
  const button = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === label)!;
  it('starts closed; Cancel puts the values back and Done keeps them, and both close the area', async () => {
    const api = { get: vi.fn().mockResolvedValue(bundle()), history: noHistory(), identity: signedInAs(null) };
    const { h, page } = await setup(api);
    page.go(1);
    h.detectChanges();
    const el = h.routeNativeElement as HTMLElement;
    expect(el.querySelectorAll('.cedit').length).toBe(0);
    const first = page.draft()!.actions[0];
    page.editCheck(first);
    h.detectChanges();
    expect(el.querySelectorAll('.cedit').length).toBe(1);
    Object.assign(first, { owner: 'MSWDO Staff 2', status: 'open' });
    button(el, 'Cancel').click();
    h.detectChanges();
    expect(el.querySelectorAll('.cedit').length).toBe(0);
    expect(page.draft()!.actions[0]).toEqual(expect.objectContaining({ owner: '', status: 'unknown' }));
    expect(page.dirtyChecks()).toBe(false);
    page.editCheck(page.draft()!.actions[0]);
    h.detectChanges();
    page.draft()!.actions[0].owner = 'MSWDO Staff 2';
    button(el, 'Done').click();
    h.detectChanges();
    expect(el.querySelectorAll('.cedit').length).toBe(0);
    expect(page.draft()!.actions[0].owner).toBe('MSWDO Staff 2');
    expect(page.dirtyChecks()).toBe(true);
  });
});
describe('FI-54 (24 Dec 2026): preparedness reviews flow from one barangay to the next', () => {
  const waiting = (id: string, name: string, recorder: string) => {
    const b = recorded(recorder);
    b.assessment.barangay_id = id;
    b.assessment.barangay = name;
    return b;
  };
  const validated = () => {
    const b = recorded('recorder-user', 8);
    b.assessment.validation = {
      state: 'validated',
      source: 'Synthetic desk check',
      actor_user_id: 'validator-user',
      at: '2026-12-10T07:00:00Z',
    };
    return b;
  };
  it('after a validation, offers the next barangay waiting, never this one or one this person recorded', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded('recorder-user')),
      history: noHistory(),
      identity: signedInAs('validator-user'),
      save: vi.fn().mockResolvedValue(validated()),
      list: vi.fn().mockResolvedValue({
        items: [
          waiting('barangay', 'Synthetic barangay', 'recorder-user'),
          waiting('mine', 'Synthetic own', 'validator-user'),
          waiting('next', 'Synthetic next', 'recorder-user'),
        ],
        total: 3,
        groups: {},
        next_cursor: null,
      }),
    };
    const { page, h } = await setup(api);
    await until(
      () => page.me() === 'validator-user',
      () => h.detectChanges(),
    );
    page.go(2);
    page.validation = 'validated';
    page.source = 'Synthetic desk check';
    await page.save('validation');
    await until(
      () => page.nextUp() !== undefined,
      () => h.detectChanges(),
    );
    expect(api.list).toHaveBeenCalledWith({ group: 'pending', limit: 50 });
    expect(page.nextUp()).toEqual({ id: 'next', name: 'Barangay Synthetic next' });
    h.detectChanges();
    const link = [...h.routeNativeElement!.querySelectorAll('a')].find((a) => a.textContent!.includes('Next barangay to validate'))!;
    expect(link.textContent).toContain('Barangay Synthetic next');
    expect(link.getAttribute('href')).toBe('/sakuna/barangay-preparedness/edit/next?step=3');
  });
  it('says so when no other barangay waits, and asks nothing after a save that is not a validation', async () => {
    const api = {
      get: vi.fn().mockResolvedValue(recorded('recorder-user')),
      history: noHistory(),
      identity: signedInAs('validator-user'),
      save: vi.fn().mockResolvedValue(validated()),
      list: vi
        .fn()
        .mockResolvedValue({ items: [waiting('mine', 'Synthetic own', 'validator-user')], total: 1, groups: {}, next_cursor: null }),
    };
    const { page, h } = await setup(api);
    page.draft()!.actions[0].owner = 'Synthetic owner';
    await page.save('checks');
    expect(api.list).not.toHaveBeenCalled();
    expect(page.nextUp()).toBeUndefined();
    await until(
      () => page.me() === 'validator-user',
      () => h.detectChanges(),
    );
    page.go(2);
    page.validation = 'validated';
    page.source = 'Synthetic desk check';
    await page.save('validation');
    await until(
      () => page.nextUp() === null,
      () => h.detectChanges(),
    );
    h.detectChanges();
    expect(h.routeNativeElement!.textContent).toContain('No other barangay is waiting for your validation.');
  });
});

describe('What the corner says after a save (30 Dec 2026)', () => {
  const state = (validation: string, published: boolean) => ({
    validation: { state: validation },
    publication: published ? { at: '2026-12-30T00:00:00Z' } : null,
  });
  it('a change that takes a published profile off the app says so', () => {
    const live = state('validated', true),
      off = 'Residents can’t read it in the app until it is validated and published again.';
    expect(preparednessTold('evidence', live, state('pending', false), false)).toBe(
      'Evidence saved. Someone other than the person who recorded it validates it next. ' + off,
    );
    expect(preparednessTold('validation', live, state('correction', false), false)).toBe('Validation saved. ' + off);
    // Never published: nothing went away.
    expect(preparednessTold('evidence', state('pending', false), state('pending', false), true)).toBe(
      'Evidence saved. More has to be recorded before it can be validated.',
    );
    expect(preparednessTold('checks', live, live, false)).toBe('Planning checks saved.');
  });
  it('validated again while residents can read it: nothing is left to publish', () => {
    const live = state('validated', true);
    expect(preparednessTold('validation', live, live, false)).toBe('Validated. Residents can still read it in the app.');
    expect(preparednessTold('validation', state('pending', false), state('validated', false), false)).toBe(
      'Validated. It can be published to the app now.',
    );
  });
});

describe('Test matrix F3.8 (24 Dec 2026): an evidence fix says what it undid', () => {
  const check = (id: string, domain: string, status: string) => ({
    id,
    domain,
    owner: 'Sample owner',
    evidence: 'Sample',
    status,
    confirmed: null,
  });
  const assessment = (state: string, statuses: string[]) =>
    ({
      validation: { state, source: '', actor_user_id: null, at: null },
      actions: ['communication', 'relief', 'centres'].map((d, i) => check('k' + i, d, statuses[i])),
    }) as never;
  it('names the cleared validation and each reopened check by its area', () => {
    const text = reopenedWords(assessment('validated', ['complete', 'complete', 'open']), assessment('pending', ['open', 'open', 'open']));
    expect(text).toBe(
      'Your change to the evidence undid earlier work. The validation was cleared, so someone else validates it again; these checks are open again: Communication, Relief; their owners and evidence are kept, so each needs Complete once more.',
    );
  });
  it('says nothing when the change undid nothing', () => {
    expect(reopenedWords(assessment('pending', ['open', 'open', 'open']), assessment('pending', ['open', 'open', 'open']))).toBe('');
  });
});

describe('Edge cases N19, N24, N25 and N29 (25 Dec 2026): typed evidence is not lost', () => {
  const sample = (over: object = {}) => ({
    get: vi.fn().mockResolvedValue(bundle()),
    history: noHistory(),
    identity: signedInAs(null),
    save: vi.fn(),
    ...over,
  });
  const typeHazard = (el: HTMLElement, text: string) => {
    const box = el.querySelector<HTMLInputElement>('input[name=hazard]')!;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  };
  afterEach(() => vi.restoreAllMocks());
  it('leaving asks only once something was typed; Cancel on an untouched form just goes back', async () => {
    const { h, page, text } = await setup(sample());
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const el = h.routeNativeElement as HTMLElement;
    expect(page.typed.leave()).toBe(true);
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click();
    h.detectChanges();
    expect(text()).not.toContain('Leave without saving?');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
    typeHazard(el, 'Synthetic flood');
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    // Cancel has its own question, so its Leave is not asked twice.
    page.leave();
    expect(page.typed.leave()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('after the evidence is saved, leaving asks nothing', async () => {
    const { h, page } = await setup(sample({ save: vi.fn().mockResolvedValue(recorded('recorder-user', 8)) }));
    typeHazard(h.routeNativeElement as HTMLElement, 'Synthetic flood');
    await page.save('evidence');
    expect(page.typed.dirty()).toBe(false);
  });
  it('a refused save keeps what was typed for when the profile opens again; a history that can’t be read takes nothing', async () => {
    const api = sample({ save: vi.fn().mockRejectedValue(new ApiError(403, 'MISSING_ACTION', '')) });
    const { h, page } = await setup(api);
    typeHazard(h.routeNativeElement as HTMLElement, 'Synthetic flood');
    page.historyCursor.set('c2');
    api.history.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', ''));
    await page.olderHistory();
    expect(page.draft()!.hazard).toBe('Synthetic flood');
    expect(page.historyError()).not.toBe('');
    await page.save('evidence');
    expect(page.bundle()).toBeNull();
    expect(page.draft()).toBeNull();
    await page.load();
    expect(page.draft()!.hazard).toBe('Synthetic flood');
    expect(page.notice()).toBe('What you typed before is back. Check it, then save it.');
    expect(page.typed.dirty()).toBe(true);
  });
  it('a step in the address that is not a whole number opens the first one', async () => {
    const current = signal(actor);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'edit/:id', component: LivePreparednessPage, data: { view: 'edit' } }]),
        { provide: AccessService, useValue: { current, viewingAs: signal(false) } },
        { provide: PreparednessApi, useValue: sample() },
      ],
    });
    const h = await RouterTestingHarness.create();
    const page = await h.navigateByUrl('/edit/barangay?step=2.5', LivePreparednessPage);
    expect(page.step()).toBe(0);
  });
});
