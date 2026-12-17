import { TestBed } from '@angular/core/testing';
import { until } from '../../../testing/until';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { DamageApi, DamageBundle, DamageEvent, emptyDamageContent } from '../../core/damage-api';
import { ApiError } from '../../core/api-client';
import { LiveDamagePage } from './damage-live';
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
    expect((fixture.nativeElement.querySelector('input[name=source]') as HTMLInputElement).value).toBe('SYNTHETIC-PROTECTED-SOURCE');
    actor.set({ ...person, tabs: {} });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(page.draft()).toBeNull();
    expect(page.history()).toEqual([]);
    expect(page.families()).toEqual([]);
    expect(page.metadataCache()).toEqual({});
    expect(fixture.nativeElement.querySelector('input[name=source]')).toBeNull();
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

// E2E review (16 Dec 2026), section 08: one set of steps, saved on Next, names instead of IDs, no reload by hand.
describe('Damage assessment: one set of steps that saves as you go', () => {
  type Saved = { data: DamageBundle['assessment']['data']; expected_version?: number };
  function fresh(opts: { id?: boolean; barangays?: number; list?: boolean; offices?: { id: string; name: string }[] } = {}) {
    let server = bundle();
    const api = {
      context: async () => ({
        person_id: person.id,
        office_ids: (opts.offices ?? [{ id: 'office-id' }]).map((o) => o.id),
        offices: opts.offices ?? [{ id: 'office-id', name: 'Synthetic office' }],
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
    const step = () => el.querySelector('.steps .on')?.textContent?.trim().replace(/^\d+/, '').trim();
    const next = () => (el.querySelector('.pager .primary') as HTMLElement).click();
    return { api, fixture, page: fixture.componentInstance, el, settle, step, next };
  }
  it('has one row of four steps ending in Check and send, and no Reload to press', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && el.querySelectorAll('.steps a').length === 4);
    expect(el.querySelectorAll('nav.steps')).toHaveLength(1);
    expect(Array.from(el.querySelectorAll('.steps a')).map((a) => a.textContent!.trim().replace(/^\d+/, '').trim())).toEqual([
      'Where and counts',
      'Damage and needs',
      'Families and files',
      'Check and send',
    ]);
    // Save draft on the first step, Back, the note and Next: one main button at a time.
    expect(el.querySelectorAll('.pager .primary')).toHaveLength(1);
    expect(el.querySelector('.banner h1')!.textContent).toBe('Bacolod · Synthetic event');
  });
  it('saves a new draft on Next and reads it back, so it can go on at once', async () => {
    const { api, page, settle, step, next } = fresh();
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
    next();
    await settle(() => step() === 'Damage and needs' && !page.writing());
    expect(api.create).toHaveBeenCalledOnce();
    expect(api.get).toHaveBeenCalledOnce();
    expect(page.requiresReload()).toBe(false);
    expect(page.savedLine()).toMatch(/^Saved /);
    next();
    await settle(() => step() === 'Families and files');
    expect(api.save).not.toHaveBeenCalled();
    page.set('families', 4);
    expect(page.savedLine()).toBe('Not saved yet');
    next();
    await settle(() => step() === 'Check and send' && !page.writing());
    expect(api.save).toHaveBeenCalledOnce();
    expect(page.bundle()?.assessment.data.families).toBe(4);
  });
  it('does not pick a barangay for the person, and stays on the step until one is chosen', async () => {
    const { api, page, el, settle, step, next } = fresh({ barangays: 3 });
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
    expect(page.barangayId()).toBe('');
    next();
    await settle(() => page.red());
    expect(step()).toBe('Where and counts');
    expect(api.create).not.toHaveBeenCalled();
    expect(el.querySelector('form [role=alert]')?.textContent).toBe('Fill in the red boxes');
    const red = () => Array.from(el.querySelectorAll('[aria-invalid=true]')).map((x) => x.getAttribute('name'));
    expect(red()).toEqual(['barangay']);
    void page.changeIdentityContext('barangay', 'barangay-1');
    await settle(() => !red().length && !el.querySelector('form [role=alert]'));
  });
  it('fills in the MDRRMO as the office without asking, and saves the report under it', async () => {
    const { api, page, el, settle, step, next } = fresh({
      offices: [
        { id: 'agri', name: 'Municipal Agriculture Office' },
        { id: 'drrm', name: 'Municipal Disaster Risk Reduction Management Office' },
      ],
    });
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
    expect(page.officeId()).toBe('drrm');
    expect(el.querySelector('select[name=office]')).toBeNull();
    next();
    await settle(() => step() === 'Damage and needs' && !page.writing());
    expect(api.create.mock.calls[0][0]).toMatchObject({ office_id: 'drrm' });
  });
  it('asks for the office only when the person has several and none is the MDRRMO', async () => {
    const { api, page, el, settle, step, next } = fresh({
      offices: [
        { id: 'agri', name: 'Municipal Agriculture Office' },
        { id: 'eng', name: 'Municipal Engineering Office' },
      ],
    });
    await settle(() => !!page.draft() && !page.busy() && !!el.querySelector('select[name=office]'));
    next();
    await settle(() => page.red());
    expect(step()).toBe('Where and counts');
    expect(api.create).not.toHaveBeenCalled();
    expect(el.querySelector('select[name=office]')!.getAttribute('aria-invalid')).toBe('true');
  });
  it('fills in the only office a person has', async () => {
    const { page, el, settle } = fresh();
    await settle(() => !!page.draft() && !page.busy());
    expect(page.officeId()).toBe('office-id');
    expect(el.querySelector('select[name=office]')).toBeNull();
  });
  it('starts Damage empty, adds only the kinds picked, and asks what the amount is for', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    expect(el.querySelectorAll('div.cat')).toHaveLength(0);
    page.addDamage('housing');
    page.category(0, 'estimate_php', '1500');
    await settle(() => el.querySelectorAll('div.cat').length === 1);
    expect(await page.save()).toBe(false);
    expect(page.error()).toBe('');
    await settle(() => el.querySelectorAll('.cat [aria-invalid=true]').length === 2);
    page.removeDamage(0);
    await settle(() => el.querySelectorAll('div.cat').length === 0);
    expect(page.draft()?.categories[0].estimate_php).toBeNull();
    expect(page.draft()?.categories).toHaveLength(4);
  });
  it('puts the person filling in the form as the one who follows up, by name, and lets them pick another', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 2);
    page.addNeed();
    await settle(() => el.querySelectorAll('.need select').length === 2);
    expect(page.draft()?.needs[0].owner_person_id).toBe(person.id);
    expect(Array.from(el.querySelectorAll('.need .who select option')).map((o) => o.textContent)).toEqual([
      'Choose a person',
      'Another Staff',
      'Synthetic staff (you)',
    ]);
    expect(await page.save()).toBe(false);
    await settle(() => el.querySelectorAll('.need [aria-invalid=true]').length === 1);
    page.need(0, 'description', 'Food packs');
    expect(await page.save()).toBe(true);
  });
  it('still offers the signed-in person when the server has no list yet', async () => {
    const { page, settle } = fresh({ id: true, list: false });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 1);
    expect(page.ownerChoices()).toEqual([{ person_id: person.id, name: 'Synthetic staff' }]);
  });
  it('marks what is missing in red on the last step, then sends the saved draft with its own source', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && el.querySelectorAll('.steps a').length === 4);
    expect(el.querySelector('[aria-invalid=true]')).toBeNull();
    page.showStep('Check and send');
    const send = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.includes('Send for municipal review'))!;
    await settle(() => !!send());
    expect(send().disabled).toBe(true);
    expect(el.querySelectorAll('.need-it')).toHaveLength(3);
    expect(page.missing()).toEqual(['Date and time', 'How checked', 'Files attached']);
    expect(el.querySelector('input[name=observed]')!.getAttribute('aria-invalid')).toBe('true');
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
  it('saves How checked from the ticks, and reads a typed answer back under Others', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    page.setWay('Photos or video', true);
    page.setWay('Site visit', true);
    page.setOther(true);
    expect(page.draft()?.method).toBe('Site visit; Photos or video');
    expect(page.howChecked()).toBe(false);
    page.setWayText('Synthetic drone; second pass');
    expect(page.draft()?.method).toBe('Site visit; Photos or video; Synthetic drone; second pass');
    expect(await page.save()).toBe(true);
    expect(page.ways()).toEqual(['Site visit', 'Photos or video']);
    expect(page.wayText()).toBe('Synthetic drone; second pass');
    page.setOther(false);
    expect(page.draft()?.method).toBe('Site visit; Photos or video');
    await settle(() => !el.querySelector('input[name=way-text]'));
  });
  it('refuses a dropped file of another kind at once, with nothing to try again', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    const drop = { preventDefault: () => undefined, dataTransfer: { files: [new File(['x'], 'synthetic.txt', { type: 'text/plain' })] } };
    await page.dropFiles(drop as unknown as DragEvent);
    await settle(() => el.textContent!.includes('synthetic.txt · Use a photo (JPEG, PNG, WebP) or a PDF.'));
    expect(page.failedUploads()).toBe(false);
    expect(page.draft()?.evidence_ids).toEqual([]);
  });
  it('chooses a disaster event that was just added', async () => {
    const { page, settle } = fresh();
    await settle(() => !!page.draft() && !page.busy());
    page.addingEvent.set(true);
    page.eventAdded({ id: 'new-event', name: 'Synthetic flood', started_on: '2020-02-01' } as DamageEvent);
    expect(page.eventId()).toBe('new-event');
    expect(page.events()).toHaveLength(2);
    expect(page.addingEvent()).toBe(false);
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
