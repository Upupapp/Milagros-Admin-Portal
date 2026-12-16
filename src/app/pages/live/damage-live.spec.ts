import { TestBed } from '@angular/core/testing';
import { until } from '../../../testing/until';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { DamageApi, DamageAggregate, DamageAssessment, DamageBundle, emptyDamageContent } from '../../core/damage-api';
import { ApiError } from '../../core/api-client';
import { LiveDamagePage } from './damage-live';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
const person: Person = {
  id: 'synthetic-staff',
  name: 'Synthetic staff',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['damage-and-needs'],
      items: { 'Damage & needs': ['View', 'Edit assessment', 'Submit assessment', 'Validate assessment', 'Consolidate assessments'] },
    },
  },
};
const bundle = (): DamageBundle => ({
  assessment: {
    id: 'assessment-id',
    version: 1,
    event_id: 'event-id',
    barangay_id: 'barangay-id',
    barangay: 'Bacolod',
    office_id: 'office-id',
    content_revision: 1,
    status: 'draft',
    data: { ...emptyDamageContent(), source: 'SYNTHETIC-PROTECTED-SOURCE' },
    submitted_revision: null,
    validated_revision: null,
    identity_fingerprint: null,
    canonical_person_keys: [],
    review_source: '',
    correction_reason: '',
    created_at: '2020-01-01T00:00:00Z',
    updated_at: '2020-01-01T00:00:00Z',
  },
  evidence: [],
  evidence_digest: 'digest',
  validation_current: false,
  currentness_reasons: ['current_revision_not_validated'],
  resource_handoff: { state: 'pending', verified: false },
});
function setup(get: () => Promise<DamageBundle>) {
  const actor = signal(structuredClone(person)),
    params = new BehaviorSubject(convertToParamMap({ id: 'assessment-id' }));
  const api = {
    context: async () => ({
      person_id: person.id,
      office_ids: ['office-id'],
      offices: [{ id: 'office-id', name: 'Synthetic office' }],
      barangays: [{ id: 'barangay-id', name: 'Bacolod' }],
    }),
    events: async () => ({ items: [{ id: 'event-id', name: 'Synthetic event', started_on: '2020-01-01' }], next_cursor: null }),
    get,
    families: async () => ({ items: [], next_cursor: null }),
    history: async () => ({ items: [], next_cursor: null }),
  };
  TestBed.configureTestingModule({
    imports: [LiveDamagePage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'capture' } }, paramMap: params } },
      { provide: AccessService, useValue: { current: actor, signedIn: () => person, viewingAs: () => false } },
      { provide: DamageApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(LiveDamagePage);
  return { actor, fixture, page: fixture.componentInstance };
}
describe('connected damage actor boundary', () => {
  it('shows a short visible lock line on a submitted assessment, with the longer reason in the "i"', async () => {
    const b = bundle();
    b.assessment.status = 'submitted';
    const { fixture, page } = setup(async () => b);
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    const head = (fixture.nativeElement as HTMLElement).querySelector('form .named')!;
    expect(head.querySelector('.lockline')!.textContent!.trim()).toBe('Locked · Submitted');
    expect(head.querySelector('app-info .i')!.getAttribute('aria-label')).toBe('About Assessment details');
    expect(head.querySelector('app-info .tip')!.textContent).toContain('A municipal reviewer must request correction');
  });
  it('shows no lock line on a draft', async () => {
    const { fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.lockline')).toBeNull();
  });
  it('rechecks validation actor and evidence attestations immediately before dispatch', async () => {
    const b = bundle();
    b.assessment.status = 'submitted';
    b.assessment.submitted_revision = 1;
    b.assessment.data.evidence_ids = ['synthetic-original'];
    b.evidence = [
      { id: 'synthetic-original', mime: 'image/png', size: 9, sha256: 'synthetic-sha', original_name: 'synthetic.png', available: true },
    ];
    const { actor, fixture, page } = setup(async () => b);
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.originalInspected({ id: 'synthetic-original', sha256: 'synthetic-sha' });
    page.checks.set([true, true, true]);
    page.setCommandSource('SYNTHETIC validation review');
    let finish!: (b: DamageBundle) => void;
    const command = vi.fn(
      (_id: string, _kind: string, _body: unknown, _guard?: () => boolean) => new Promise<DamageBundle>((resolve) => (finish = resolve)),
    );
    page.api.command = command;
    const request = page.command('validate');
    expect(command).toHaveBeenCalledOnce();
    const guard = command.mock.calls[0][3]!;
    expect(guard()).toBe(true);
    page.check(0, false);
    expect(guard()).toBe(false);
    page.check(0, true);
    expect(guard()).toBe(true);
    page.digestRefreshRequired.set(true);
    expect(guard()).toBe(false);
    page.digestRefreshRequired.set(false);
    actor.set({ ...person, id: 'other-reviewer' });
    expect(guard()).toBe(false);
    finish(b);
    await request;
  });
  it('binds submission to the reviewed actual actor until dispatch', async () => {
    const { actor, fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    page.setCommandSource('SYNTHETIC submission review');
    let finish!: (b: DamageBundle) => void;
    const command = vi.fn(
      (_id: string, _kind: string, _body: unknown, _guard?: () => boolean) => new Promise<DamageBundle>((resolve) => (finish = resolve)),
    );
    page.api.command = command;
    const request = page.command('submit');
    expect(command).toHaveBeenCalledOnce();
    const guard = command.mock.calls[0][3]!;
    expect(guard()).toBe(true);
    actor.set({ ...person, id: 'other-staff' });
    expect(guard()).toBe(false);
    finish(bundle());
    await request;
  });
  it('does not upload selected original bytes after actor changes during file hashing', async () => {
    const { actor, fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    let finish!: (b: ArrayBuffer) => void;
    const bytes = new Promise<ArrayBuffer>((resolve) => (finish = resolve)),
      upload = vi.fn().mockResolvedValue({});
    page.api.upload = upload;
    page.uploads.set([{ id: 'synthetic-job', file: { size: 9, arrayBuffer: () => bytes } as File, state: 'pending', message: '' }]);
    const request = page.uploadPending();
    actor.set({ ...person, id: 'other-staff' });
    finish(new TextEncoder().encode('SYNTHETIC').buffer);
    await request;
    expect(upload).not.toHaveBeenCalled();
    expect(page.draft()?.evidence_ids).toEqual([]);
  });
  it('binds draft saves to the reviewed actual actor and context until dispatch', async () => {
    const { actor, fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    let finish!: (b: DamageBundle) => void;
    const save = vi.fn((_id: string, _body: unknown, _guard?: () => boolean) => new Promise<DamageBundle>((resolve) => (finish = resolve)));
    page.api.save = save;
    const request = page.save();
    expect(save).toHaveBeenCalledOnce();
    const guard = save.mock.calls[0][2]!;
    expect(guard()).toBe(true);
    actor.set({ ...person, id: 'other-staff' });
    expect(guard()).toBe(false);
    finish(bundle());
    await request;
  });

  it('clears protected record/content/reference caches after permissions are removed', async () => {
    const { actor, fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    expect(page.bundle()?.assessment.id).toBe('assessment-id');
    expect((fixture.nativeElement.querySelector('textarea[name=source]') as HTMLTextAreaElement).value).toBe('SYNTHETIC-PROTECTED-SOURCE');
    actor.set({ ...person, tabs: {} });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(page.draft()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(page.families()).toEqual([]);
    expect(page.metadataCache()).toEqual({});
    expect(fixture.nativeElement.querySelector('textarea[name=source]')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC-PROTECTED-SOURCE');
  });
  it('ignores a late privileged response after the actor loses access', async () => {
    let resolve!: (b: DamageBundle) => void, started!: () => void;
    const pending = new Promise<DamageBundle>((done) => (resolve = done)),
      requested = new Promise<void>((done) => (started = done));
    const { actor, fixture, page } = setup(() => {
      started();
      return pending;
    });
    fixture.detectChanges();
    await requested;
    actor.set({ ...person, tabs: {} });
    fixture.detectChanges();
    resolve(bundle());
    await pending;
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(page.draft()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('SYNTHETIC-PROTECTED-SOURCE');
  });
});

describe('current consolidation refresh', () => {
  const summary = (): DamageAggregate => ({
    event_id: 'event-id',
    cutoff: '2026-10-23T00:00:00Z',
    sources: [],
    excluded_count: 1,
    families: { known_sum: null, unknown_record_count: 0 },
    people: { known_sum: null, unknown_record_count: 0 },
    houses_total: { known_sum: null, unknown_record_count: 0 },
    houses_partial: { known_sum: null, unknown_record_count: 0 },
    unique_identified_families: 0,
    unique_identified_people: 0,
    deduplicated_totals_complete: false,
    category_estimates: [],
    economic_loss_total: null,
    needs: [],
  });
  it('removes previous current totals while reloading and after a failed read, then adopts a fresh response', async () => {
    const { fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    let resolve!: (value: DamageAggregate) => void;
    const api = TestBed.inject(DamageApi);
    api.aggregate = () => new Promise((done) => (resolve = done));
    page.aggregate.set(summary());
    const pending = page.loadAggregate();
    expect(page.aggregate()).toBeNull();
    expect(page.busy()).toBe(true);
    resolve({ ...summary(), unique_identified_people: 3 });
    await pending;
    expect(page.aggregate()?.unique_identified_people).toBe(3);
    api.aggregate = async () => {
      throw new ApiError(503, 'UNAVAILABLE', 'Synthetic current read unavailable');
    };
    await page.loadAggregate();
    expect(page.aggregate()).toBeNull();
    expect(page.busy()).toBe(false);
    expect(page.error()).toContain('Synthetic current read unavailable');
    expect(page.error()).not.toContain('UNAVAILABLE)');
    api.aggregate = async () => ({ ...summary(), unique_identified_people: 1 });
    await page.loadAggregate();
    expect(page.aggregate()?.unique_identified_people).toBe(1);
    expect(page.error()).toBe('');
  });
  it('does not restore an old event summary or its failure after context changes', async () => {
    const { fixture, page } = setup(async () => bundle());
    fixture.detectChanges();
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    let reject!: (error: unknown) => void;
    TestBed.inject(DamageApi).aggregate = () => new Promise((_done, fail) => (reject = fail));
    const pending = page.loadAggregate();
    page.eventId.set('different-event');
    const current = { ...summary(), event_id: 'different-event', unique_identified_people: 2 };
    page.aggregate.set(current);
    page.error.set('');
    reject(new ApiError(503, 'UNAVAILABLE', 'Old event failure'));
    await pending;
    expect(page.aggregate()).toEqual(current);
    expect(page.error()).toBe('');
  });
});

describe('AC 1.3 office assignment hint on the assessment registry', () => {
  async function render(offices: number, items: DamageAssessment[] = []) {
    const actor = signal(structuredClone(person)),
      hint = officeHint({ offices, extra: null });
    const api = {
      context: async () => ({ person_id: person.id, office_ids: [], offices: [], barangays: [] }),
      events: async () => ({ items: [{ id: 'event-id', name: 'Synthetic event', started_on: '2020-01-01' }], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items, next_cursor: null }),
    };
    TestBed.configureTestingModule({
      imports: [LiveDamagePage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view: 'registry' } }, paramMap: new BehaviorSubject(convertToParamMap({})) },
        },
        { provide: AccessService, useValue: { current: actor, signedIn: () => person, viewingAs: () => false, mode: 'api' } },
        { provide: DamageApi, useValue: api },
        hint.provider,
      ],
    });
    const fixture = TestBed.createComponent(LiveDamagePage);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () =>
        api.list.mock.calls.length > 0 &&
        !fixture.componentInstance.busy() &&
        (items.length ? fixture.componentInstance.rows().length > 0 : text().includes('No assessments for this disaster yet')),
      () => fixture.detectChanges(),
    );
    if (!items.length) await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => vi.restoreAllMocks());
  it('explains an empty registry to staff with Damage & needs but no office', async () => {
    const { fixture, hint } = await render(0);
    expect(hint.asked).toEqual(['damage']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('Damage & needs assessment registry shows only records from the offices assigned to you');
  });
  it('stays hidden once an office is assigned', async () => {
    const { fixture } = await render(1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a registry that has assessments', async () => {
    const { fixture } = await render(0, [bundle().assessment]);
    expect(hintText(fixture)).toBe('');
  });
});

// E2E review (16 Dec 2026), section 08: one set of steps, saved on Next, names instead of IDs, no reload by hand.
describe('Damage assessment: one set of steps that saves as you go', () => {
  type Saved = { data: DamageBundle['assessment']['data']; expected_version?: number };
  function fresh(opts: { id?: boolean; barangays?: number; list?: boolean } = {}) {
    let server = bundle();
    const api = {
      context: async () => ({
        person_id: person.id,
        office_ids: ['office-id'],
        offices: [{ id: 'office-id', name: 'Synthetic office' }],
        barangays: Array.from({ length: opts.barangays ?? 1 }, (_, i) => ({
          id: i ? 'barangay-' + i : 'barangay-id',
          name: 'Sample ' + i,
        })),
      }),
      events: async () => ({ items: [{ id: 'event-id', name: 'Synthetic event', started_on: '2020-01-01' }], next_cursor: null }),
      get: vi.fn(async () => structuredClone(server)),
      families: async () => ({ items: [], next_cursor: null }),
      history: async () => ({ items: [], next_cursor: null }),
      ownerList: vi.fn(async () => {
        if (opts.list === false) throw new ApiError(404, 'NOT_FOUND', 'older server');
        return {
          items: [
            { person_id: 'other', name: 'Another Staff' },
            { person_id: person.id, name: 'Synthetic staff' },
          ],
        };
      }),
      owner: vi.fn(async (id: string) => ({ person_id: id, name: 'Synthetic staff' })),
      create: vi.fn(async (b: Saved) => {
        server = { ...server, assessment: { ...server.assessment, data: structuredClone(b.data) } };
        return structuredClone(server);
      }),
      save: vi.fn(async (_id: string, b: Saved) => {
        server = {
          ...server,
          assessment: { ...server.assessment, version: server.assessment.version + 1, data: structuredClone(b.data) },
        };
        return structuredClone(server);
      }),
      command: vi.fn(async (_id: string, _kind: string, _body: { source: string }) => {
        server = { ...server, assessment: { ...server.assessment, status: 'submitted' } };
        return structuredClone(server);
      }),
    };
    const actor = signal(structuredClone(person));
    TestBed.configureTestingModule({
      imports: [LiveDamagePage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view: 'capture' } },
            paramMap: new BehaviorSubject(convertToParamMap(opts.id ? { id: 'assessment-id' } : {})),
          },
        },
        { provide: AccessService, useValue: { current: actor, signedIn: () => person, viewingAs: () => false } },
        { provide: DamageApi, useValue: api },
      ],
    });
    const fixture = TestBed.createComponent(LiveDamagePage),
      el = fixture.nativeElement as HTMLElement;
    const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    const step = () => el.querySelector('.steps .on')?.textContent?.replace(/^\d+/, '').trim();
    const next = () => (el.querySelector('.pager .primary') as HTMLElement).click();
    return { api, fixture, page: fixture.componentInstance, el, settle, step, next };
  }
  it('has one row of steps ending in Check and send, and no Reload to press', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && el.querySelectorAll('.steps a').length === 7);
    expect(el.querySelectorAll('nav.steps')).toHaveLength(1);
    expect(Array.from(el.querySelectorAll('.steps a')).map((a) => a.textContent!.replace(/^\d+/, '').trim())).toEqual([
      'Where and when',
      'Counts and source',
      'Families',
      'Damage',
      'Needs',
      'Files',
      'Check and send',
    ]);
    expect(el.querySelectorAll('form .btn.primary:not([role=button])')).toHaveLength(1);
  });
  it('saves a new draft on Next and reads it back, so it can go on at once', async () => {
    const { api, page, settle, step, next } = fresh();
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and when');
    next();
    await settle(() => step() === 'Counts and source' && !page.writing());
    expect(api.create).toHaveBeenCalledOnce();
    expect(api.get).toHaveBeenCalledOnce();
    expect(page.requiresReload()).toBe(false);
    expect(page.savedLine()).toContain('Draft saved');
    next();
    await settle(() => step() === 'Families');
    expect(api.save).not.toHaveBeenCalled();
    page.set('families', 4);
    next();
    await settle(() => step() === 'Damage' && !page.writing());
    expect(api.save).toHaveBeenCalledOnce();
    expect(page.bundle()?.assessment.data.families).toBe(4);
  });
  it('does not pick a barangay for the person, and stays on the step until one is chosen', async () => {
    const { api, page, el, settle, step, next } = fresh({ barangays: 3 });
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and when');
    expect(page.barangayId()).toBe('');
    next();
    await settle(() => !!page.error());
    expect(step()).toBe('Where and when');
    expect(api.create).not.toHaveBeenCalled();
    expect(el.querySelector('form [role=alert]')?.textContent).toContain('Choose the disaster event, office and barangay first.');
  });
  it('starts Damage by category empty and adds only the kinds picked', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    expect(el.querySelectorAll('fieldset.cat')).toHaveLength(0);
    page.addDamage('housing');
    page.category(0, 'estimate_php', '1500');
    await settle(() => el.querySelectorAll('fieldset.cat').length === 1);
    expect(await page.save()).toBe(false);
    expect(page.error()).toContain('Housing damage: say how the amount was estimated');
    page.removeDamage(0);
    await settle(() => el.querySelectorAll('fieldset.cat').length === 0);
    expect(page.draft()?.categories[0].estimate_php).toBeNull();
    expect(page.draft()?.categories).toHaveLength(4);
  });
  it('puts the person filling in the form as the one who follows up, by name, and lets them pick another', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 2);
    page.addNeed();
    await settle(() => el.querySelectorAll('.need select').length === 2);
    expect(page.draft()?.needs[0].owner_person_id).toBe(person.id);
    expect(Array.from(el.querySelectorAll('.need .wide select option')).map((o) => o.textContent)).toEqual([
      'Choose a person',
      'Another Staff',
      'Synthetic staff (you)',
    ]);
    expect(await page.save()).toBe(false);
    expect(page.error()).toBe('Say what need 1 is, or remove it.');
    page.need(0, 'description', 'Food packs');
    expect(await page.save()).toBe(true);
  });
  it('still offers the signed-in person when the server has no list yet', async () => {
    const { page, settle } = fresh({ id: true, list: false });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 1);
    expect(page.ownerChoices()).toEqual([{ person_id: person.id, name: 'Synthetic staff' }]);
  });
  it('says what is missing before it can be sent, then sends the saved draft with its own source', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    const send = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.includes('Send for municipal review'))!;
    await settle(() => !!send());
    expect(send().disabled).toBe(true);
    expect(el.textContent).toContain('Still needed: Date and time, How it was checked, At least one photo or file.');
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    page.set('method', 'Synthetic visit');
    page.set('evidence_ids', ['synthetic-file']);
    await settle(() => !send().disabled);
    await page.command('submit');
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.command.mock.calls[0][2].source).toBe('SYNTHETIC-PROTECTED-SOURCE');
    expect(page.bundle()?.assessment.status).toBe('submitted');
    expect(page.requiresReload()).toBe(false);
    expect(page.notice()).toContain('Sent for municipal review');
  });
  it('keeps the Reload button only when the saved record could not be read back', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    page.set('families', 2);
    api.get.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'Synthetic outage'));
    expect(await page.save()).toBe(false);
    expect(page.requiresReload()).toBe(true);
    await settle(() => el.textContent!.includes('Saved, but the page could not refresh'));
    await page.reload();
    expect(page.requiresReload()).toBe(false);
  });
});
