import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { DamageApi, DamageBundle, DamageEvent, DamageHistory, emptyDamageContent } from '../../core/damage-api';
import { ApiError } from '../../core/api-client';
import { LiveDamagePage } from './damage-live';
import { DisastersApi } from '../../core/disasters-api';
/** The disaster register (no states unless a test gives some). */
const disasters = { provide: DisastersApi, useValue: { list: async () => ({ items: [] }) } };
// A report's unsaved typing is kept for the tab (matrix G N26): each test starts with none.
beforeEach(() => sessionStorage.clear());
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
function setup(get: () => Promise<DamageBundle>, view = 'capture', rows: DamageHistory[] = []) {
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
    history: async () => ({ items: rows, next_cursor: null }),
  };
  TestBed.configureTestingModule({
    imports: [LiveDamagePage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: params } },
      { provide: AccessService, useValue: { current: actor, signedIn: () => person, viewingAs: () => false } },
      { provide: DamageApi, useValue: api },
      disasters,
    ],
  });
  const fixture = TestBed.createComponent(LiveDamagePage);
  return { actor, fixture, page: fixture.componentInstance };
}
/**
 * A box in one row of the form, found by the row's name and the box's label. A bound [name] on an ngModel box goes to
 * ngModel, not to the page, so `input[name=estimate-0]` is never in the page.
 */
function boxIn(el: HTMLElement, row: string, label: string) {
  const field = [...el.querySelectorAll(`[role=group][aria-label="${row}"] label.field`)].find(
    (l) => l.firstElementChild?.textContent?.trim() === label,
  );
  return field?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select') ?? null;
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
    expect(head.querySelector('h2')!.textContent).toBe('Bacolod · Synthetic event');
    expect((fixture.nativeElement as HTMLElement).querySelector('.pagename')).toBeNull();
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

// Owner (18 Dec 2026): the Review page as cards and charts, a list of files and a decision card, instead of a table.
describe('Review an assessment, as cards', () => {
  const file = (id: string, mime = 'image/png') => ({
    id,
    mime,
    size: 9,
    sha256: 'sha-' + id,
    original_name: id + (mime === 'application/pdf' ? '.pdf' : '.png'),
    available: true,
  });
  const entry = (b: DamageBundle, version: number, action: string, source = ''): DamageHistory => ({
    id: 'h' + version,
    assessment_id: 'assessment-id',
    action,
    actor_user_id: 'u',
    acting_person_id: 'someone',
    occurred_at: '2020-01-01T00:00:00Z',
    recorded_at: '2020-01-01T00:00:00Z',
    source,
    snapshot: { ...structuredClone(b.assessment), version },
  });
  async function open(change: (b: DamageBundle) => void = () => undefined, rows: (b: DamageBundle) => DamageHistory[] = () => []) {
    const b = bundle();
    b.assessment.status = 'submitted';
    change(b);
    const { actor, fixture, page } = setup(async () => b, 'review', rows(b)),
      el = fixture.nativeElement as HTMLElement;
    const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    await settle(() => !!page.bundle() && !page.busy() && !!el.querySelector('.review'));
    fixture.detectChanges();
    const card = (title: string) =>
      Array.from(el.querySelectorAll('.review section')).find((s) => s.querySelector('h2')?.textContent?.trim() === title)!;
    const button = (words: string) => Array.from(el.querySelectorAll('button')).find((x) => x.textContent!.trim() === words)!;
    const text = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim();
    return { actor, fixture, page, el, settle, card, button, text };
  }
  it('shows the counts, the houses, the cost and the needs as figures, with no table', async () => {
    const { el, card, text } = await open((b) => {
      Object.assign(b.assessment.data, { families: 24, people: 96, houses_total: 2, houses_partial: 6, method: 'Site visit' });
      b.assessment.data.categories[0] = { ...b.assessment.data.categories[0], estimate_php: '150000', description: 'Two roofs' };
      b.assessment.data.needs = [
        { description: 'Food packs', quantity: '24', unit: 'packs', owner_person_id: 'x', proposed_resource_ref: null },
      ];
    });
    expect(el.querySelector('table')).toBeNull();
    const top = text(card('Bacolod'));
    expect(top).toContain('Synthetic event');
    expect(top).toContain('Submitted');
    expect(top).toContain('24families');
    expect(top).toContain('96people');
    expect(top).toContain('Site visit');
    expect(top).not.toContain('selected');
    expect(text(card('Houses damaged'))).toContain('8 houses');
    expect(text(card('Damage cost'))).toContain('₱150,000.00');
    expect(text(card('Damage cost'))).toContain('Two roofs');
    expect(text(card('Needs'))).toContain('24packs');
  });
  it('keeps every card when nothing was recorded, and never reads a blank as 0', async () => {
    const { card, text } = await open();
    expect(text(card('Bacolod'))).toContain('Unknownfamilies');
    expect(text(card('Houses damaged'))).toContain('Not recorded');
    expect(text(card('Houses damaged'))).toContain('No report');
    expect(text(card('Damage cost'))).toContain('Not recorded');
    expect(text(card('Needs'))).toContain('No needs reported');
    expect(text(card('Files'))).toContain('No files attached');
    expect(text(card('Your decision'))).toContain('No file attached, so return it');
  });
  it('FI-34: shows the barangay’s other records beside the report, only the parts the reviewer can open', async () => {
    const { card, text, settle } = await open();
    const title = 'Other records for Barangay Bacolod';
    await settle(() => !!card(title) && text(card(title)).includes('No report from this barangay in the disasters before this one.'));
    const others = text(card(title));
    expect(others).toContain('Its reports in earlier disasters');
    // This reviewer has only Damage & needs: no incident, evacuee or relief part, as those lists don't open for them.
    expect(others).not.toContain('Incidents in this disaster');
    expect(others).not.toContain('In evacuation centers now');
    expect(others).not.toContain('Relief in this disaster');
  });
  it('says how many registered families and people were selected', async () => {
    const { card, text } = await open((b) => Object.assign(b.assessment.data, { family_ids: ['f1', 'f2'], person_ids: ['p1'] }));
    expect(text(card('Bacolod'))).toContain('2 registered families, 1 person selected');
  });
  it('lists the files and unlocks Validate only once each is opened, the boxes ticked and the note written', async () => {
    const { page, el, card, button, text, settle } = await open((b) => (b.evidence = [file('one'), file('two', 'application/pdf')]));
    expect(card('Files').querySelectorAll('li')).toHaveLength(2);
    expect(text(card('Files'))).toContain('0 of 2 opened');
    const first = () => el.querySelector<HTMLInputElement>('.tick input')!;
    expect(first().disabled).toBe(true);
    expect(text(card('Your decision'))).toContain('Open the files first');
    page.originalInspected({ id: 'one', sha256: 'sha-one' });
    await settle(() => text(card('Files')).includes('1 of 2 opened'));
    expect(first().disabled).toBe(true);
    page.originalInspected({ id: 'two', sha256: 'sha-two' });
    await settle(() => !first().disabled);
    expect(card('Files').querySelectorAll('.ok')).toHaveLength(2);
    expect(button('Validate the assessment').disabled).toBe(true);
    [0, 1, 2].forEach((i) => page.check(i, true));
    await settle(() => el.querySelectorAll('.tick.on').length === 3);
    expect(button('Validate the assessment').disabled).toBe(true);
    page.setCommandSource('SYNTHETIC review');
    await settle(() => !button('Validate the assessment').disabled);
  });
  it('scrolls the list when there are more than four files', async () => {
    const many = await open((b) => (b.evidence = ['a', 'b', 'c', 'd', 'e'].map((id) => file(id))));
    expect(many.card('Files').querySelector('ul')!.classList.contains('many')).toBe(true);
    TestBed.resetTestingModule();
    const four = await open((b) => (b.evidence = ['a', 'b', 'c', 'd'].map((id) => file(id))));
    expect(four.card('Files').querySelector('ul')!.classList.contains('many')).toBe(false);
  });
  it('asks what needs to be corrected only under Return, without every file opened', async () => {
    const { page, el, button, settle } = await open((b) => (b.evidence = [file('one')]));
    expect(el.querySelector('textarea[name="reason"]')).toBeNull();
    button('Return').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(el.querySelector('.tick')).toBeNull();
    page.setCommandSource('Called the barangay');
    await settle(() => !!button('Return for correction'));
    expect(button('Return for correction').disabled).toBe(true);
    page.setReason('Count again');
    await settle(() => !button('Return for correction').disabled);
  });
  it('live run L1.7 (25 Dec 2026): what was typed for a decision asks before the report is left', async () => {
    const { page, el, button, settle } = await open((b) => (b.evidence = [file('one')]));
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    button('Return').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(page.typed.leave()).toBe(true);
    const box = el.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')!;
    box.value = 'Count the houses again';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.reason()).toContain('Count the houses again');
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('Your decision on this damage report isn’t saved. Leave this page and discard what you typed?');
    ask.mockRestore();
  });
  it('shows a message beside the button, not at the top of the page', async () => {
    const { page, el, card, settle } = await open();
    page.error.set('Synthetic refusal');
    await settle(() => card('Your decision').textContent!.includes('Synthetic refusal'));
    expect(Array.from(el.querySelectorAll('[role="alert"]'))).toHaveLength(1);
  });
  it('25 Dec 2026: when the first read fails, it says why once, and never that the person has no access', async () => {
    const { fixture, page } = setup(async () => bundle(), 'review'),
      el = fixture.nativeElement as HTMLElement;
    page.api.context = async () => {
      throw new ApiError(0, 'NETWORK', 'Network error');
    };
    await until(
      () => !page.busy() && el.textContent!.includes('This page could not be loaded'),
      () => fixture.detectChanges(),
    );
    expect(el.textContent!.split("The server can't be reached.")).toHaveLength(2);
    expect(el.textContent).not.toContain('access unavailable');
  });
  it('says who validated it and the note, and offers Return for correction', async () => {
    const { el, card, button, text, settle } = await open(
      (b) => {
        b.assessment.status = 'validated';
        b.validation_current = true;
        b.evidence = [file('one')];
      },
      (b) => [entry(b, 2, 'validate', 'Counts checked'), entry(b, 1, 'submit')],
    );
    await settle(() => text(card('Decision')).includes('Counts checked'));
    expect(text(card('Decision'))).toContain('Validated');
    expect(text(card('Files'))).toContain('1 file');
    expect(text(card('Files'))).not.toContain('opened');
    expect(el.querySelector('textarea')).toBeNull();
    expect(el.querySelector('.steps2 .next')).toBeNull();
    button('Return for correction').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    button('Keep it validated').click();
    await settle(() => !el.querySelector('textarea'));
  });
  it('says when a validated report is no longer counted', async () => {
    const { card, text } = await open((b) => (b.assessment.status = 'validated'));
    expect(text(card('Decision'))).toContain('No longer counted');
  });
  it('shows what comes next, and no boxes to someone who cannot decide', async () => {
    const { actor, page, el, card, text, settle } = await open(undefined, (b) => [entry(b, 1, 'submit')]);
    await settle(() => el.querySelectorAll('.steps2 li').length === 2);
    expect(text(el.querySelector('.steps2 .next')!)).toBe('Waiting for your decision');
    // Live run H1.16: the needs take the row's width and the history sits under the decision, so neither card is stretched.
    // L2.4 (25 Dec 2026): the barangay's other records too, outside the column of the files and the decision.
    expect(el.querySelector('section.c.wide h2')!.textContent).toBe('Needs');
    expect(el.querySelector('.review > .side + app-damage-barangay-records + .past')).not.toBeNull();
    expect(el.querySelector('.side app-damage-barangay-records')).toBeNull();
    const staff = structuredClone(person);
    staff.tabs['sakuna']!.items['Damage & needs'] = ['View'];
    actor.set(staff);
    await settle(() => !!page.bundle() && !page.busy() && !!el.querySelector('.review') && !page.deciding());
    expect(text(card('Decision'))).toContain('This report waits for the municipal review.');
    // 28 Dec 2026: it says who that is. Without the server's names, in roles.
    expect(text(card('Decision'))).toContain('Who can check it: the municipal damage reviewer or the MDRRMO head.');
    expect(el.querySelector('textarea')).toBeNull();
    expect(text(el.querySelector('.steps2 .next')!)).toBe('Waiting for the decision');
  });
  it('live run L2.4: a first report’s history is folded and says when it was sent; what helps to decide is open', async () => {
    const { el, text, settle } = await open(undefined, (b) => [entry(b, 1, 'create'), entry(b, 2, 'submit')]);
    const history = el.querySelector<HTMLDetailsElement>('.past details')!,
      others = el.querySelector<HTMLDetailsElement>('app-damage-barangay-records details')!;
    await settle(() => text(history.querySelector('summary')!).includes('Sent for review'));
    expect(text(history.querySelector('summary')!)).toMatch(/^History\s*Sent for review 1 Jan 2020/);
    expect(history.open).toBe(false);
    expect(others.open).toBe(true);
  });
  it('live run L2.4: a report returned before opens its history; a decided one folds the other records', async () => {
    const again = await open(undefined, (b) => [entry(b, 1, 'submit'), entry(b, 2, 'correction', 'Count again'), entry(b, 3, 'submit')]);
    await again.settle(() => again.el.querySelectorAll('.steps2 li').length === 4);
    expect(again.el.querySelector<HTMLDetailsElement>('.past details')!.open).toBe(true);
    // Each step is one row: what happened, when, and the note under them.
    const back = again.el.querySelector('.steps2 .returned')!;
    expect(again.text(back.querySelector('b')!)).toBe('Returned');
    expect(back.querySelector('.when')).not.toBeNull();
    expect(again.text(back.querySelector('q')!)).toBe('Count again');
    TestBed.resetTestingModule();
    const done = await open(
      (b) => (b.assessment.status = 'validated'),
      (b) => [entry(b, 1, 'submit'), entry(b, 2, 'validate', 'Checked')],
    );
    await done.settle(() => done.el.querySelectorAll('.steps2 li').length === 2);
    expect(done.el.querySelector<HTMLDetailsElement>('.past details')!.open).toBe(true);
    expect(done.el.querySelector<HTMLDetailsElement>('app-damage-barangay-records details')!.open).toBe(false);
  });
  it('has nothing to decide on a draft', async () => {
    const { el, card, text } = await open((b) => (b.assessment.status = 'draft'));
    expect(text(card('Decision'))).toContain('Still a draft');
    expect(text(el.querySelector('.steps2 .next')!)).toBe('Not sent yet');
  });
  it('matrix G C1.7.r: the person who sent it sees that another person validates it, with no decision to make', async () => {
    const { el, card, text, settle } = await open(undefined, (b) => [{ ...entry(b, 1, 'submit'), acting_person_id: person.id }]);
    await settle(() => text(card('Decision')).includes('You sent this report'));
    expect(text(card('Decision'))).toContain('You sent this report, so someone else checks it.');
    // It stands first, across the page: beside the report the box was mostly empty.
    expect(el.querySelector('.review')!.classList).toContain('calm');
    expect(text(card('Decision'))).toContain('Who can check it: the municipal damage reviewer or the MDRRMO head.');
    expect(el.querySelector('textarea')).toBeNull();
    expect(Array.from(el.querySelectorAll('button')).some((x) => x.textContent!.trim() === 'Validate')).toBe(false);
    expect(text(el.querySelector('.steps2 .next')!)).toBe('Waiting for another person to validate it');
  });
  it('matrix G G-DATA-5: Return needs only what is to be corrected, filled in from the counts that do not fit', async () => {
    const { page, el, card, button, text, settle } = await open((b) => Object.assign(b.assessment.data, { families: 10, people: 5 }));
    expect(text(card('Your decision'))).toContain('People affected (5) is fewer than families affected (10).');
    button('Return').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(page.reason()).toContain('People affected (5) is fewer than families affected (10).');
    expect(text(card('Your decision'))).toContain('Review note (Optional)');
    await settle(() => !!button('Return for correction') && !button('Return for correction').disabled);
  });
  it('DMG-2 (25 Dec 2026): a validated report no longer counted says why in plain words, and what to do', async () => {
    const { page, el, card, button, text, settle } = await open((b) => {
      b.assessment.status = 'validated';
      b.currentness_reasons = ['evidence_unavailable', 'identity_source_changed'];
    });
    const said = text(card('Decision'));
    expect(said).toContain('No longer counted');
    expect(said).toContain('One of its files can’t be opened. The record of a family chosen in it changed after it was validated');
    expect(said).toContain('Return it for correction, so it can be checked and sent again.');
    expect(said).not.toContain('Identity source changed');
    button('Return for correction').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(page.reason()).toBe(
      'The record of a family chosen in this report changed after it was sent. Check the chosen families and people.',
    );
  });
  it('DMG-2: when a chosen family changed since the report was sent, its tick stays locked and says to return it', async () => {
    const { page, el, button, settle } = await open((b) => {
      b.evidence = [file('one')];
      b.currentness_reasons = ['current_revision_not_validated', 'identity_source_changed'];
    });
    const ticks = () => Array.from(el.querySelectorAll<HTMLInputElement>('.tick input'));
    page.originalInspected({ id: 'one', sha256: 'sha-one' });
    await settle(() => ticks().length === 3 && !ticks()[0].disabled && !ticks()[2].disabled);
    expect(ticks()[1].disabled).toBe(true);
    expect(el.querySelectorAll('.tick')[1].textContent).toContain('The record of a chosen family changed, so return it');
    button('Return').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(page.reason()).toContain('Check the chosen families and people.');
  });
  it('DMG-4 (25 Dec 2026): returning a validated report says which totals lose it, on the form and once it is returned', async () => {
    const { page, card, button, text, settle } = await open((b) => {
      b.assessment.status = 'validated';
      b.validation_current = true;
      b.assessment.data.families = 85;
    });
    const gap =
      'Until it is sent and validated again, Barangay Bacolod’s report (85 families) is left out of the Summary, ' +
      'the disaster’s figures and the next SitRep.';
    expect(text(card('Decision'))).not.toContain('left out');
    button('Return for correction').click();
    await settle(() => text(card('Decision')).includes(gap));
    page.setReason('Count the families again');
    page.api.command = vi.fn(async () => bundle());
    await page.command('correction');
    expect(page.notice()).toContain('Returned for correction.');
    expect(page.notice()).toContain(gap);
  });
  it('DMG-4: a report that was only sent is in no total yet, so returning it says nothing about them', async () => {
    const { page, el, card, button, text, settle } = await open((b) => Object.assign(b.assessment.data, { families: 85 }));
    button('Return').click();
    await settle(() => !!el.querySelector('textarea[name="reason"]'));
    expect(text(card('Your decision'))).not.toContain('left out');
    expect(page.leavesTotals()).toBe('');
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
      history: vi.fn(async (_id: string, _cursor?: string) => ({ items: [] as DamageHistory[], next_cursor: null as string | null })),
      list: vi.fn(async (_event: string) => ({ items: [] as DamageBundle['assessment'][], next_cursor: null })),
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
        disasters,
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
    expect(el.querySelector('.viewrow .pagename')!.textContent).toBe('Bacolod · Synthetic event');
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
  it('edge matrix I31 (24 Dec 2026): an ended disaster says so and what to do, without the "newer version" panel', async () => {
    const { api, page, el, settle, step, next } = fresh();
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
    api.create.mockRejectedValueOnce(new ApiError(409, 'EVENT_ENDED', 'This event has ended'));
    next();
    await settle(() => !page.writing() && !!page.error());
    expect(page.conflict()).toBe(false);
    expect(page.error()).toContain('This disaster has ended, so its damage reports can no longer be added or changed.');
    expect(page.error()).toContain('Choose a disaster that is still going on');
    expect(el.textContent).not.toContain('Someone saved a newer version');
    expect(step()).toBe('Where and counts');
    api.create.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale'));
    next();
    await settle(() => !page.writing() && page.conflict());
    expect(el.textContent).toContain('Someone saved a newer version');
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
    await settle(() => el.querySelectorAll('.need select').length === 3);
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
  it('a saved person whose name could not be read is not "no longer available", and the names can be read again (30 Dec 2026)', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 2);
    page.addNeed();
    page.need(0, 'owner_person_id', 'other');
    api.ownerList.mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    // Told to wait (429) says nothing about the person either.
    api.owner.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Wait.'));
    page.owners.set({});
    await page.loadReferences();
    const names = () => Array.from(el.querySelectorAll('.need .who select option')).map((o) => o.textContent);
    await settle(() => names().includes('The name couldn’t be read just now'));
    expect(names()).not.toContain('No longer available here');
    const said = () =>
      Array.from(el.querySelectorAll('p[role="status"]')).find((p) => p.textContent!.includes('Not every name to choose from'));
    said()!.querySelector('button')!.click();
    await settle(() => names().includes('Another Staff'));
    expect(said()).toBeUndefined();
    expect(names()).not.toContain('The name couldn’t be read just now');
  });
  it('30 Dec 2026: when the families can’t be read, the names of those who follow up still are', async () => {
    const { api, page, settle } = fresh({ id: true });
    let names!: (v: { items: { person_id: string; name: string }[] }) => void;
    api.ownerList.mockReturnValueOnce(new Promise((done) => (names = done)));
    api.families = async () => {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.');
    };
    await settle(() => !!page.bundle() && !!page.referenceError());
    // Until they are read, nobody is said to be "not in your list".
    expect(page.owner('other')).toBe('a staff member whose name isn’t read yet');
    names({
      items: [
        { person_id: 'other', name: 'Another Staff' },
        { person_id: person.id, name: 'Synthetic staff' },
      ],
    });
    await settle(() => page.owner('other') === 'Another Staff' && !page.referenceBusy());
    expect(page.owner('nobody')).toBe('');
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
    expect(page.notice()).toContain('Sent. Someone else checks it next, and it can’t be changed until then.');
    await settle(() => !!el.querySelector('.did-note:not(.info)'));
    page.notice.set('The file is back. Reload the assessment before you validate it.');
    await settle(() => !!el.querySelector('.did-note.info'));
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
  it('picks a need from the list, asks for it under Others, and shows an older typed need there', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 2);
    page.addNeed();
    const pick = () => el.querySelector<HTMLSelectElement>('.need select')!;
    const typed = () => el.querySelector<HTMLInputElement>('.need input[aria-label="Other need"]');
    const choose = (value: string) => {
      pick().value = value;
      pick().dispatchEvent(new Event('change'));
    };
    const type = (value: string) => {
      typed()!.value = value;
      typed()!.dispatchEvent(new Event('input'));
    };
    await settle(() => !!pick());
    const names = Array.from(pick().options).map((o) => o.textContent);
    expect(names).toHaveLength(12);
    expect([names[0], names[1], names[11]]).toEqual(['Choose a need', 'Food packs', 'Others']);
    expect(typed()).toBeNull();
    choose('Food packs');
    expect(page.draft()?.needs[0].description).toBe('Food packs');
    choose('Others');
    await settle(() => !!typed());
    expect(page.draft()?.needs[0].description).toBe('');
    expect(await page.save()).toBe(false);
    await settle(() => typed()!.getAttribute('aria-invalid') === 'true');
    expect(pick().getAttribute('aria-invalid')).toBe('false');
    type('Water containers');
    type('');
    await settle(() => !!typed());
    type('Water containers');
    expect(await page.save()).toBe(true);
    await settle(() => typed()?.value === 'Water containers' && pick().value === 'Others');
    choose('Blankets');
    await settle(() => !typed());
    expect(page.draft()?.needs[0].description).toBe('Blankets');
  });
  it('keeps the Damage & needs banner: the figures of the event, read again after a save, hidden when they cannot be read', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    const report = (status: 'validated' | 'submitted' | 'draft', families: number | null, houses: number) => {
      const a = structuredClone(bundle().assessment);
      return { ...a, status, data: { ...a.data, families, houses_total: houses } };
    };
    // Matrix G Q6: validated reports are the figures; a sent one waits apart; a draft or a returned one is in neither.
    api.list.mockResolvedValue({
      items: [report('validated', 42, 3), report('submitted', 7, 5), report('draft', 30, 9)],
      next_cursor: null,
    });
    const figures = () => Array.from(el.querySelectorAll('.bfig dd')).map((d) => d.textContent);
    await settle(() => !!page.bundle() && !page.busy() && figures()[0] === '42');
    expect(figures()).toEqual(['42', '7', '3']);
    expect(Array.from(el.querySelectorAll('.bfig dt')).map((d) => d.textContent)).toEqual([
      'families, validated',
      'families, waiting for review',
      'houses totally damaged, validated',
    ]);
    expect(api.list.mock.calls[0][0]).toBe('event-id');
    expect(el.querySelector('.banner h1')!.textContent).toBe('Damage & needs');
    expect(el.querySelector('.banner .add a')!.textContent!.trim()).toBe('Assessment');
    expect(el.querySelector('.viewrow .pagename')!.textContent).toBe('Bacolod · Synthetic event');
    api.list.mockResolvedValue({ items: [report('validated', 42, 4), report('submitted', 9, 1)], next_cursor: null });
    page.set('families', 9);
    expect(await page.save()).toBe(true);
    await settle(() => figures().join() === '42,9,4');
    api.list.mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'Synthetic outage'));
    page.set('families', 10);
    expect(await page.save()).toBe(true);
    await settle(() => !figures().length);
    expect(page.error()).toBe('');
  });
  it('has no history on a draft, and does not ask the server for it', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    expect(await page.save()).toBe(true);
    expect(api.history).not.toHaveBeenCalled();
    expect(el.querySelector('.past')).toBeNull();
    expect(el.textContent).not.toContain('Reload the assessment');
  });
  it('shows who started, sent, returned and validated it, with the notes and the numbers sent before', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    const row = (version: number, action: string, who: string, source: string, families: number, reason = ''): DamageHistory => {
      const snapshot = structuredClone(bundle().assessment);
      snapshot.version = version;
      snapshot.correction_reason = reason;
      snapshot.data.families = families;
      const at = `2020-01-0${version}T00:00:00Z`;
      return {
        id: 'h' + version,
        assessment_id: 'assessment-id',
        action,
        actor_user_id: 'u',
        acting_person_id: who,
        occurred_at: at,
        recorded_at: at,
        source,
        snapshot,
      };
    };
    // Newest first and in pages, as the server sends it.
    const pages: Record<string, { items: DamageHistory[]; next_cursor: string | null }> = {
      first: {
        items: [
          row(6, 'validate', 'other', 'Counts checked', 12),
          row(5, 'submit', person.id, 'form source', 12),
          row(4, 'correction', 'other', 'Called the barangay', 10, 'Count the families again'),
        ],
        next_cursor: 'older',
      },
      older: {
        items: [
          row(3, 'submit', person.id, 'form source', 10),
          row(2, 'save', person.id, 'form source', 10),
          row(1, 'create', 'gone', 'form source', 0),
        ],
        next_cursor: null,
      },
    };
    api.history.mockImplementation(async (_id: string, cursor?: string) => pages[cursor ?? 'first']);
    const sent = bundle();
    sent.assessment.status = 'validated';
    api.get.mockResolvedValue(sent);
    await settle(() => !!page.bundle() && !page.busy() && page.history().length === 6 && page.ownerChoices().length === 2);
    await settle(() => el.querySelectorAll('.moments li').length === 5);
    const items = Array.from(el.querySelectorAll('.moments li'));
    const names = items.map((li) => li.querySelector('b')!.textContent);
    expect(names).toEqual(['Started', 'Sent for review', 'Returned', 'Sent for review', 'Validated']);
    expect(items[0].querySelector('span')!.textContent).not.toContain('·');
    expect(items[1].querySelector('span')!.textContent).toContain('Synthetic staff ·');
    const notes = (li: Element) => Array.from(li.querySelectorAll('q')).map((q) => q.textContent);
    expect(items.map(notes)).toEqual([[], [], ['Count the families again', 'Called the barangay'], [], ['Counts checked']]);
    // Only a version sent before the current one has something more to open.
    expect(items.map((li) => !!li.querySelector('button'))).toEqual([false, true, false, false, false]);
    items[1].querySelector('button')!.click();
    await settle(() => !!el.querySelector('.past .facts'));
    expect(el.querySelector('.past .facts td')!.textContent).toBeTruthy();
    expect(page.sentThen()?.snapshot.data.families).toBe(10);
    expect(el.querySelector('.past .note')!.textContent).toContain('No longer counted.');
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
  it('a new disaster typed in its card asks before the page or the card is left, also once the report is saved (25 Dec 2026)', async () => {
    const { page, el, settle } = fresh({ id: true }),
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await settle(() => !!page.bundle() && !page.busy());
    page.toggleNewDisaster();
    await settle(() => !!el.querySelector('#ev-name'));
    expect(page.typed.leave()).toBe(true);
    const name = el.querySelector<HTMLInputElement>('#ev-name')!;
    name.value = 'Sample flood';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenLastCalledWith('The new disaster isn’t started yet. Leave this page and discard what you typed?');
    page['apply'](page.bundle()!);
    expect(page.typed.leave()).toBe(false);
    page.toggleNewDisaster();
    expect(ask).toHaveBeenLastCalledWith('The new disaster isn’t started yet. Close this and discard what you typed?');
    expect(page.addingEvent()).toBe(true);
    ask.mockReturnValue(true);
    page.toggleNewDisaster();
    await settle(() => !el.querySelector('#ev-name'));
    ask.mockClear();
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    ask.mockRestore();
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
  it('matrix G J22/J24: a wrong count, amount or date names its box and keeps the step, without asking the server', async () => {
    const { api, page, el, settle, step } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && el.querySelectorAll('.steps a').length === 4);
    const note = () => el.querySelector('.pager .redtext')?.textContent;
    page.set('families', 3.5);
    await settle(() => el.querySelector('input[name=families]')?.getAttribute('aria-invalid') === 'true');
    expect(note()).toBe('Families affected: enter a whole number up to 10,000,000.');
    page.set('families', 99_999_999);
    expect(await page.save()).toBe(false);
    page.set('families', 8);
    page.set('observed_at', '2999-01-01T00:00:00.000Z');
    await settle(() => note() === 'Date and time can’t be later than now.');
    expect(el.querySelector('input[name=observed]')!.getAttribute('aria-invalid')).toBe('true');
    // Matrix S S7.5 (25 Dec 2026): before the disaster's first day names that day, without asking the server.
    page.set('observed_at', '2019-12-31T00:00:00.000Z');
    await settle(() => note() === 'Date and time is before Synthetic event started (1 Jan 2020). Choose a time on or after that day.');
    expect(await page.save()).toBe(false);
    expect(el.querySelector('input[name=observed]')!.getAttribute('min')).toBe('2020-01-01T00:00');
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    page.addDamage('housing');
    page.category(0, 'description', 'Two roofs');
    page.category(0, 'source', 'Barangay captain');
    for (const typed of ['₱500', '-1', '0.005', '1,500.50', ' ']) {
      page.category(0, 'estimate_php', typed);
      if (typed.trim()) expect(await page.save()).toBe(false);
    }
    expect(page.draft()!.categories[0].estimate_php).toBeNull();
    page.category(0, 'estimate_php', '1,500.50');
    expect(await page.save()).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
    await settle(() => step() === 'Damage and needs' && !!note());
    expect(note()).toBe('Housing estimate: pesos only, like 1500 or 1500.50, no ₱ or commas.');
    expect(boxIn(el, 'Housing damage', 'Estimate (₱)')!.getAttribute('aria-invalid')).toBe('true');
    expect(el.textContent).not.toContain('/^');
    page.category(0, 'estimate_php', '1500.50');
    expect(await page.save()).toBe(true);
    expect(api.save.mock.calls[0][1].data.categories[0].estimate_php).toBe('1500.50');
  });
  it('matrix G J24: a value the server refuses names its box, never its pattern', async () => {
    const { api, page, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    page.set('families', 4);
    api.save.mockRejectedValueOnce(
      new ApiError(422, 'VALIDATION_FAILED', 'Invalid', [
        { path: '/data/categories/0/estimate_php', message: 'Invalid string: must match pattern /^(0|[1-9]\\d{0,11})(\\.\\d{1,2})?$/' },
        { path: '/data/families', message: 'Too big: expected number to be <=10000000' },
      ]),
    );
    expect(await page.save()).toBe(false);
    expect(page.error()).toContain('Housing estimate: check how it is written.');
    expect(page.error()).toContain('Families affected: enter 10000000 or less.');
    expect(page.error()).not.toContain('/^');
    expect(page.error()).not.toContain('Data families');
  });
  it('marks Date and time when the server refuses it (the start date was corrected meanwhile), until it is changed', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && !!el.querySelector('input[name=observed]'));
    const box = () => el.querySelector('input[name=observed]')!.getAttribute('aria-invalid');
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    await settle(() => box() !== 'true');
    api.save.mockRejectedValueOnce(
      new ApiError(400, 'INVALID_DAMAGE_CONTENT', 'x', {
        field: 'observed_at',
        reason: 'BEFORE_DISASTER_STARTED',
        started_on: '2020-01-05',
      }),
    );
    expect(await page.save()).toBe(false);
    expect(page.error()).toContain('Date and time can’t be before the disaster started (5 Jan 2020).');
    await settle(() => box() === 'true');
    expect(page.draft()!.observed_at).toBe('2020-01-02T00:00:00.000Z');
    page.set('observed_at', '2020-01-06T00:00:00.000Z');
    await settle(() => box() !== 'true');
  });
  it('matrix G J23: counts that cannot both be right warn before sending, and never block', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    page.set('families', 10);
    page.set('people', 5);
    page.set('houses_total', 50);
    await settle(() => el.querySelectorAll('.counts .warns li').length === 2);
    const said = Array.from(el.querySelectorAll('.counts .warns li')).map((li) => li.textContent);
    expect(said[0]).toContain('People affected (5) is fewer than families affected (10).');
    expect(said[1]).toContain('Houses damaged (50) is more than families affected (10).');
    expect(await page.save()).toBe(true);
    page.showStep('Check and send');
    await settle(() => !!el.querySelector('.note.warn .warns'));
    expect(el.querySelector('.note.warn b')!.textContent).toBe('Check these counts before you send');
  });
  it('live run L1.7 and L3.4 (25 Dec 2026): a new report asks until its first save, which keeps the page’s place in the browser’s history', async () => {
    const x = fresh();
    await x.settle(() => !!x.page.draft() && !x.page.busy());
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    x.el.dispatchEvent(new Event('click'));
    expect(x.page.typed.leave()).toBe(true);
    // An opened kind of damage with nothing in it is nothing to lose.
    asTyped(x.el, () => x.page.addDamage('housing'));
    expect(x.page.typed.leave()).toBe(true);
    asTyped(x.el, () => x.page.category(0, 'description', 'Roof of the day care center'));
    expect(x.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This damage report isn’t saved yet. Leave this page and discard what you entered?');
    const place = { navigationId: 7, ɵrouterPageId: 3 },
      location = TestBed.inject(Location);
    location.replaceState('/sakuna/damage-and-needs/capture', '', place);
    expect(await x.page.save()).toBe(true);
    expect(location.path()).toBe('/sakuna/damage-and-needs/capture/assessment-id');
    expect(location.getState()).toEqual(place);
    // The router doesn't know that address: the page tells its leave question that nothing is left there.
    expect(x.page.here('/sakuna/damage-and-needs/capture/assessment-id')).toBe(true);
    expect(x.page.here('/sakuna/damage-and-needs/capture/other-id')).toBe(false);
    // Saved: it is kept, and opens again as it was.
    expect(x.page.typed.leave()).toBe(true);
    ask.mockRestore();
  });
  it('matrix G N26: what was typed on a saved report comes back after a reload, until it is saved', async () => {
    const kept = () => Object.keys(sessionStorage).some((k) => k.includes('damage-draft'));
    const first = fresh({ id: true });
    await first.settle(() => !!first.page.bundle() && !first.page.busy());
    first.page.addDamage('housing');
    first.page.category(0, 'description', 'Roof of the day care centre');
    await first.settle(() => kept());
    TestBed.resetTestingModule();
    const again = fresh({ id: true });
    await again.settle(() => !!again.page.bundle() && !again.page.busy());
    expect(again.page.draft()?.categories[0].description).toBe('Roof of the day care centre');
    expect(again.page.savedLine()).toBe('Not saved yet');
    expect(again.page.notice()).toContain('What you typed before the page reloaded is back.');
    again.page.category(0, 'description', 'Roof of the day care centre, north side');
    again.page.category(0, 'source', 'Barangay captain');
    expect(await again.page.save()).toBe(true);
    await again.settle(() => !kept());
  });
  it('FI-27: a new report starts at now, with the person filing it as Reported by', async () => {
    const { page, settle } = fresh();
    await settle(() => !!page.draft() && !page.busy());
    expect(page.draft()!.source).toBe('Synthetic staff');
    expect(Math.abs(Date.parse(page.draft()!.observed_at!) - Date.now())).toBeLessThan(120_000);
  });
  it('FI-27: once sent, it offers the next barangay to file for the same disaster, and the way back', async () => {
    const { page, el, settle } = fresh({ id: true, barangays: 3 });
    await settle(() => !!page.bundle() && !page.busy());
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    page.set('method', 'Site visit');
    page.set('evidence_ids', ['synthetic-file']);
    await page.command('submit');
    await settle(() => el.querySelectorAll('.nexts a').length === 2);
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.nexts a'));
    expect(links.map((a) => a.textContent!.trim())).toEqual(['File Barangay Sample 1 next', 'Back to Damage & needs']);
    expect(links[0].getAttribute('href')).toBe('/sakuna/damage-and-needs/capture?event=event-id&barangay=barangay-1');
    expect(links[1].getAttribute('href')).toBe('/sakuna/damage-and-needs?event=event-id');
  });
  it('25 Dec 2026: after a report made on this page is sent, "File … next" opens an empty form on that barangay', async () => {
    const { api, page, el, settle } = fresh({ barangays: 3 });
    await settle(() => !!page.draft() && !page.busy());
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await page.changeIdentityContext('barangay', 'barangay-id');
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    page.set('method', 'Site visit');
    page.set('families', 4);
    page.set('evidence_ids', ['synthetic-file']);
    expect(await page.save()).toBe(true);
    await page.command('submit');
    const next = () => Array.from(el.querySelectorAll<HTMLAnchorElement>('.nexts a')).find((a) => a.textContent!.includes('Sample 1'));
    await settle(() => !!next());
    expect(page.locked()).toBe(true);
    next()!.click();
    // The report just sent goes at once, and the address follows, in its place: one press of the phone's Back leaves the page.
    expect(page.bundle()).toBeNull();
    expect(go).toHaveBeenCalledOnce();
    expect(go.mock.calls[0][1]).toMatchObject({ replaceUrl: true });
    await settle(() => !!page.draft() && !page.busy());
    // Nothing is typed on the empty form yet, so leaving it asks nothing.
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    ask.mockRestore();
    expect(page.barangayId()).toBe('barangay-1');
    expect(page.eventId()).toBe('event-id');
    expect(page.draft()!.families).toBe(emptyDamageContent().families);
    expect(page.locked()).toBe(false);
    expect(await page.save()).toBe(true);
    const filed = api.create.mock.calls.map(([b]) => (b as unknown as { barangay_id: string }).barangay_id);
    expect(filed).toEqual(['barangay-id', 'barangay-1']);
  });
  it('25 Dec 2026: + Assessment on the new-report form adds no step to the phone’s Back; from an opened report it does', async () => {
    const replaces = async (x: ReturnType<typeof fresh>) => {
      const link = () => x.fixture.debugElement.query(By.css('.add a'));
      await x.settle(() => !!x.page.draft() && !x.page.busy() && !!link());
      return link().injector.get(RouterLink).replaceUrl;
    };
    expect(await replaces(fresh())).toBe(true);
    TestBed.resetTestingModule();
    expect(await replaces(fresh({ id: true }))).toBe(false);
  });
  it('matrix G I45: a failed upload says why in plain words and offers Try again for that file', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy());
    const file = new File(['synthetic-bytes'], 'synthetic-sketch.png', { type: 'image/png' });
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const upload = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'))
      .mockResolvedValueOnce({ id: 'synthetic-file', mime: 'image/png', size: 15, sha256: sha, original_name: 'synthetic-sketch.png' });
    Object.assign(api, { upload });
    await page.dropFiles({ preventDefault: () => undefined, dataTransfer: { files: [file] } } as unknown as DragEvent);
    await settle(() => el.textContent!.includes('synthetic-sketch.png · Couldn’t upload: no connection.'));
    expect(el.textContent).not.toContain('Network error');
    el.querySelector<HTMLButtonElement>('button[aria-label="Try synthetic-sketch.png again"]')!.click();
    await settle(() => !!page.bundle()?.assessment.data.evidence_ids.includes('synthetic-file') && !page.writing());
    expect(upload).toHaveBeenCalledTimes(2);
  });
  it('25 Dec 2026: on a weak signal the page says it could not be loaded, not that access is missing, and Try again opens it', async () => {
    const { api, page, el, settle } = fresh(),
      context = api.context;
    Object.assign(api, {
      context: async () => {
        throw new ApiError(0, 'NETWORK', 'Network error');
      },
    });
    await settle(() => !page.busy() && el.textContent!.includes('This page could not be loaded'));
    expect(el.textContent).toContain("The server can't be reached. Check your connection and try again.");
    expect(el.textContent).not.toContain('access unavailable');
    Object.assign(api, { context });
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Try again')!
      .click();
    await settle(() => !!page.draft() && !page.busy());
    expect(el.textContent).not.toContain('This page could not be loaded');
  });
  it('matrix G G-DATA-3: a listed need takes its one unit and names the office that hands it out', async () => {
    const { page, el, settle } = fresh({ id: true });
    await settle(() => !!page.bundle() && !page.busy() && page.ownerChoices().length === 2);
    page.addNeed();
    page.pickNeed(0, 'Food packs');
    expect(page.draft()!.needs[0].unit).toBe('packs');
    const unit = () => boxIn(el, 'Need 1', 'Unit');
    await settle(() => el.querySelector('.hand')?.textContent === 'Handed out by the MSWDO' && !!unit()?.disabled);
    page.pickNeed(0, 'Others');
    await settle(() => !!unit() && !unit()!.disabled && !el.querySelector('.hand'));
  });

  it('DMG-5 (25 Dec 2026): a report by phone or radio, or one of no damage, says what to attach when there is no photo', async () => {
    const { fixture, page, el, settle } = fresh({ id: true });
    const said = () => el.textContent!.includes('No photo? Take a picture of the radio log or of your call notes.');
    await settle(() => !!page.bundle() && !page.busy());
    expect(said()).toBe(false);
    page.setWay('Phone or radio call', true);
    await settle(said);
    page.set('evidence_ids', ['synthetic-file']);
    await settle(() => !said());
    page.set('evidence_ids', []);
    page.setWay('Phone or radio call', false);
    // All four counts at 0 is a report of no damage; a blank one is unknown.
    for (const key of ['families', 'people', 'houses_total'] as const) page.set(key, 0);
    fixture.detectChanges();
    expect(said()).toBe(false);
    page.set('houses_partial', 0);
    await settle(said);
  });

  it('S14 (26 Dec 2026): a report by phone or radio goes without a photo, until a visit is ticked; an older server still asks for one', async () => {
    const { api, page, el, settle } = fresh({ id: true });
    const older = api.context;
    Object.assign(api, { context: async () => ({ ...(await older()), photo_optional_by_phone: true }) });
    const photos = () => [...el.querySelectorAll('section.box')].find((b) => b.querySelector('h3')?.textContent?.startsWith('Photos'))!,
      said = () => photos()?.textContent?.includes('it can be sent without a photo. It reads “Not seen on site yet”') ?? false;
    await settle(() => !!page.bundle() && !page.busy());
    expect(page.missing()).toContain('Files attached');
    page.setWay('Phone or radio call', true);
    await settle(said);
    expect(page.missing()).not.toContain('Files attached');
    expect(photos().querySelector('h3')!.textContent).toBe('Photos and files (Optional)');
    expect(photos().querySelector('input[type=file]')!.getAttribute('aria-required')).toBe('false');
    expect(photos().textContent).not.toContain('No photo? Take');
    page.setWay('Site visit', true);
    await settle(() => !said());
    expect(page.missing()).toContain('Files attached');
    // An older server says nothing about it, and still refuses the report without a file.
    page.setWay('Site visit', false);
    page.context.set(await older());
    await settle(() => page.missing().includes('Files attached') && photos().textContent!.includes('No photo? Take'));
  });
  it('S14: the reviewer of a phoned-in report confirms it with a call, where there is no file to open', async () => {
    const b = bundle();
    b.assessment.status = 'submitted';
    b.assessment.submitted_revision = 1;
    b.assessment.data.method = 'Phone or radio call';
    const { fixture, page } = setup(async () => b, 'review'),
      el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
    await settle(() => !!page.bundle() && !page.busy());
    expect(page.allInspected()).toBe(false);
    page.context.update((c) => ({ ...c!, photo_optional_by_phone: true }));
    await settle(() => el.textContent!.includes('I called the barangay back and it confirmed this'));
    expect(el.querySelector('app-damage-report')!.textContent).toContain('Not seen on site yet');
    expect(el.querySelector('.files .empty')!.textContent).toBe('No photo: it was given by phone or radio');
    expect(page.decisionReady()).toBe(false);
    page.setCommandSource('Called the barangay secretary');
    for (const i of [0, 1, 2]) page.check(i, true);
    await settle(() => page.decisionReady());
  });

  it('DMG-6 (25 Dec 2026): Next fixes the disaster and the barangay: said before, and after it what to do when one is wrong', async () => {
    const { api, fixture, page, el, settle, step, next } = fresh();
    const note = () => el.querySelector('select[name=barangay] ~ .endnote'),
      said = () => note()?.textContent?.replace(/\s+/g, ' ').trim();
    await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
    expect(said()).toBe('Check the disaster and the barangay: Next saves the report, and then they can’t be changed.');
    next();
    await settle(() => step() === 'Damage and needs' && !page.writing());
    expect(said()).toBe('These can’t be changed now. Wrong one? Empty the counts, press Save draft, then start a new report.');
    expect(note()!.querySelector('a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs/capture?event=event-id');
    // The new form takes this one's place, so the phone's Back leaves the page in one press.
    expect(fixture.debugElement.query(By.css('.endnote a')).injector.get(RouterLink).replaceUrl).toBe(true);
    // A report that was sent can't be changed at all, and says so at its top.
    page.set('observed_at', '2020-01-02T00:00:00.000Z');
    page.set('method', 'Site visit');
    page.set('evidence_ids', ['synthetic-file']);
    await page.command('submit');
    expect(api.command).toHaveBeenCalledOnce();
    await settle(() => page.locked() && !note());
  });

  describe('DMG-3 (25 Dec 2026): a chosen family that moved to another barangay', () => {
    const family = (id: string, name: string, people: Record<string, string> = {}) => ({
      id,
      name,
      version: 1,
      people: Object.entries(people).map(([person, full]) => ({ id: person, name: full, canonical_key: 'member:' + person })),
    });
    /** A report returned for correction, with these answers. */
    const returned = (data: Partial<DamageBundle['assessment']['data']>) => {
      const b = bundle();
      b.assessment.status = 'correction';
      Object.assign(b.assessment.data, data);
      return b;
    };
    const line = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('form .note.warn')).find((p) => p.textContent!.includes('registered in Barangay Bacolod any more'));

    it('is said outside the steps, and nothing goes to the server until it is removed with its people', async () => {
      const { api, page, el, settle } = fresh({ id: true });
      api.get.mockResolvedValueOnce(returned({ families: 4, people: 9, family_ids: ['stays', 'moved'], person_ids: ['ana', 'ben'] }));
      Object.assign(api, { families: async () => ({ items: [family('stays', 'Santos', { ana: 'Ana Santos' })], next_cursor: null }) });
      await settle(() => !!line(el) && !page.referenceBusy());
      expect(line(el)!.textContent).toContain('A family chosen in this report isn’t registered in Barangay Bacolod any more');
      expect(line(el)!.textContent).toContain('can’t be saved or sent until you remove it. The counts you typed stay as they are.');
      // In no step, so it shows on all of them.
      expect(line(el)!.closest('.step')).toBeNull();
      expect(el.querySelector('.left')).toBeNull();
      page.set('families', 5);
      expect(await page.save()).toBe(false);
      await page.command('submit');
      expect(api.save).not.toHaveBeenCalled();
      expect(api.command).not.toHaveBeenCalled();
      await settle(() => el.querySelector('.pager .redtext')?.textContent === 'First press “Remove it from the report”');
      line(el)!.querySelector('button')!.click();
      expect(page.draft()).toMatchObject({ families: 5, people: 9, family_ids: ['stays'], person_ids: ['ana'] });
      await settle(() => !line(el));
      expect(await page.save()).toBe(true);
      expect(api.save.mock.calls[0][1].data.family_ids).toEqual(['stays']);
    });
    it('is no alarm when the family is only further on in the list, which is read on by itself', async () => {
      const { api, page, el, settle } = fresh({ id: true });
      api.get.mockResolvedValueOnce(returned({ families: 4, people: 9, family_ids: ['late'], person_ids: ['ben'] }));
      const families = vi.fn(async (_barangay: string, _office: string, cursor?: string) =>
        cursor
          ? { items: [family('late', 'Reyes', { ben: 'Ben Reyes' })], next_cursor: null }
          : { items: [family('first', 'Santos')], next_cursor: 'more' },
      );
      Object.assign(api, { families });
      await settle(() => page.families().length === 2 && !page.referenceBusy());
      expect(families).toHaveBeenCalledTimes(2);
      expect(line(el)).toBeUndefined();
      expect(el.querySelector('.left')).toBeNull();
    });
    it('is no alarm when the list could not be read', async () => {
      const { api, page, el, settle } = fresh({ id: true });
      api.get.mockResolvedValueOnce(returned({ family_ids: ['somewhere'], person_ids: ['ben'] }));
      Object.assign(api, {
        families: async () => {
          throw new ApiError(503, 'UNAVAILABLE', 'Synthetic outage');
        },
      });
      await settle(() => !!page.referenceError() && !page.busy());
      expect(line(el)).toBeUndefined();
      expect(el.querySelector('.left')).toBeNull();
    });
    it('that moves while the report is open: its line takes the place of the refusal, which stays for anything else', async () => {
      const { api, page, el, settle } = fresh({ id: true });
      let listed = [family('moved', 'Reyes')];
      api.get.mockResolvedValueOnce(returned({ families: 4, people: 9, family_ids: ['moved'] }));
      Object.assign(api, { families: async () => ({ items: listed, next_cursor: null }) });
      await settle(() => !!page.bundle() && !page.busy() && !page.referenceBusy());
      const refused = () => new ApiError(400, 'INVALID_DAMAGE_CONTENT', 'x');
      page.set('people', 8);
      api.save.mockRejectedValueOnce(refused());
      expect(await page.save()).toBe(false);
      expect(page.error()).toContain('Some details of this damage report need fixing.');
      expect(line(el)).toBeUndefined();
      listed = [];
      api.save.mockRejectedValueOnce(refused());
      expect(await page.save()).toBe(false);
      expect(page.error()).toBe('');
      await settle(() => !!line(el));
    });
  });

  describe('RG4g (25 Dec 2026): the signal drops while a report is filled in', () => {
    const gone = () => new ApiError(0, 'NETWORK', 'Network error');
    type Sent = Saved & { client_uuid: string };
    const kept = 'What you typed is kept on this page as long as it stays open.';

    it('Next says the report isn’t saved yet and that the typing is kept, and the note by Next goes on saying it', async () => {
      const { api, page, el, settle, step, next } = fresh();
      await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
      page.set('families', 12);
      api.create.mockRejectedValueOnce(gone());
      next();
      await settle(() => !page.writing() && !!page.error());
      expect(page.error()).toBe(
        'The server can’t be reached, so this report isn’t saved yet. ' + kept + ' Check your connection, then try again.',
      );
      expect(el.querySelector('form')!.textContent).toContain('this report isn’t saved yet');
      expect(step()).toBe('Where and counts');
      page.set('families', 14);
      expect(page.error()).toBe('');
      await settle(() => el.querySelector('form')!.textContent!.includes('Not saved yet'));
      expect(page.draft()!.families).toBe(14);
    });
    it('sends a lost first save again as it was, then what was typed since: no second report, and nothing typed is lost', async () => {
      const { api, page, settle, step, next } = fresh();
      await settle(() => !!page.draft() && !page.busy() && step() === 'Where and counts');
      page.set('families', 12);
      api.create.mockRejectedValueOnce(gone());
      next();
      await settle(() => !page.writing() && !!page.error());
      page.set('families', 14);
      next();
      await settle(() => step() === 'Damage and needs' && !page.writing());
      const sent = api.create.mock.calls.map(([b]) => b as Sent);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
      expect(sent[0].data.families).toBe(12);
      expect(api.save).toHaveBeenCalledOnce();
      expect(api.save.mock.calls[0][1]).toMatchObject({ expected_version: 1, data: { families: 14 } });
      expect(page.bundle()!.assessment.data.families).toBe(14);
      expect(page.savedLine()).toMatch(/^Saved /);
    });
    it('does the same with a later save, so the person’s own save is never taken for someone else’s newer version', async () => {
      const { api, page, settle } = fresh({ id: true });
      await settle(() => !!page.bundle() && !page.busy());
      page.set('families', 3);
      api.save.mockRejectedValueOnce(new ApiError(503, 'HTTP_503', ''));
      // Also on the way back, where a box that isn't ready yet says nothing.
      expect(await page.leaveStep(false)).toBe(false);
      expect(page.error()).toBe('Something went wrong, so this report isn’t saved yet. ' + kept + ' Wait a moment, then try again.');
      page.set('families', 4);
      expect(await page.save()).toBe(true);
      const sent = api.save.mock.calls.map(([, b]) => b as Sent);
      expect(sent.map((b) => b.data.families)).toEqual([3, 3, 4]);
      expect(sent[1]).toEqual(sent[0]);
      expect(sent[2].expected_version).toBe(2);
      expect(sent[2].client_uuid).not.toBe(sent[0].client_uuid);
      expect(page.conflict()).toBe(false);
    });
    it('goes on with what is typed now when the lost save turns out to be refused', async () => {
      const { api, page, settle } = fresh();
      await settle(() => !!page.draft() && !page.busy());
      page.set('families', 12);
      api.create.mockRejectedValueOnce(gone()).mockRejectedValueOnce(new ApiError(400, 'INVALID_DAMAGE_CONTENT', 'x'));
      expect(await page.save()).toBe(false);
      page.set('families', 14);
      expect(await page.save()).toBe(true);
      const sent = api.create.mock.calls.map(([b]) => b as Sent);
      expect(sent.map((b) => b.data.families)).toEqual([12, 12, 14]);
      expect(sent[2].client_uuid).not.toBe(sent[0].client_uuid);
    });
    it('never writes over what a colleague changed in that new draft meanwhile', async () => {
      const { api, page, settle } = fresh();
      await settle(() => !!page.draft() && !page.busy());
      page.set('families', 12);
      api.create.mockRejectedValueOnce(gone());
      expect(await page.save()).toBe(false);
      page.set('families', 14);
      const theirs = bundle();
      Object.assign(theirs.assessment, { version: 3, data: { ...theirs.assessment.data, families: 20 } });
      api.create.mockResolvedValueOnce(theirs);
      expect(await page.save()).toBe(false);
      expect(api.save).not.toHaveBeenCalled();
      expect(page.conflict()).toBe(true);
      expect(page.draft()!.families).toBe(14);
    });
    it('Send and Return say it isn’t clear whether it was done, and the same button sends the very same thing again', async () => {
      const { api, page, settle } = fresh({ id: true });
      await settle(() => !!page.bundle() && !page.busy());
      page.reason.set('Count the families again');
      for (const [kind, line] of [
        [
          'correction',
          'it isn’t clear whether the report was returned. ' +
            kept +
            ' Check your connection, then press Return for correction again: it is recorded only once.',
        ],
        [
          'submit',
          'it isn’t clear whether the report was sent. The report itself is saved. ' +
            'Check your connection, then press Send for municipal review again: it is never sent twice.',
        ],
      ] as const) {
        api.command.mockClear();
        api.command.mockRejectedValueOnce(gone()).mockRejectedValueOnce(gone());
        await page.command(kind);
        expect(page.error()).toBe('The server can’t be reached, so ' + line);
        await page.command(kind);
        const [first, second] = api.command.mock.calls.map((c) => c.slice(0, 3));
        expect(second).toEqual(first);
      }
    });
  });
});
describe('Sakuna review (23 Dec 2026): the Barangay box', () => {
  it('lists the barangays A to Z, whatever order the server sends', () => {
    const { page } = setup(async () => bundle());
    page.context.set({
      person_id: person.id,
      office_ids: ['office-id'],
      offices: [{ id: 'office-id', name: 'Synthetic office' }],
      barangays: [
        { id: 'c', name: 'Calasuche' },
        { id: 'b', name: 'Bonbon' },
        { id: 'a', name: 'Bacolod' },
      ],
    } as never);
    expect(page.barangayOptions().map((b) => b.name)).toEqual(['Bacolod', 'Bonbon', 'Calasuche']);
  });
});
describe('Test matrix C1.2 (23 Dec 2026): + Assessment starts on the disaster chosen on Damage & needs', () => {
  it('takes ?event when it is one of the disasters; a disaster that is not there is said, and none is picked for the person', async () => {
    const open = async (event: string) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [LiveDamagePage],
        providers: [
          provideRouter([]),
          {
            provide: ActivatedRoute,
            useValue: {
              snapshot: { data: { view: 'capture' }, queryParamMap: convertToParamMap({ event, barangay: 'barangay-id' }) },
              paramMap: new BehaviorSubject(convertToParamMap({})),
            },
          },
          {
            provide: AccessService,
            useValue: { current: signal(structuredClone(person)), signedIn: () => person, viewingAs: () => false },
          },
          disasters,
          {
            provide: DamageApi,
            useValue: {
              context: async () => ({
                person_id: person.id,
                office_ids: ['office-id'],
                offices: [{ id: 'office-id', name: 'Synthetic office' }],
                barangays: [{ id: 'barangay-id', name: 'Bacolod' }],
              }),
              events: async () => ({
                items: [
                  { id: 'ada', name: 'Synthetic Ada', started_on: '2026-12-21' },
                  { id: 'carina', name: 'Synthetic Carina', started_on: '2026-12-23' },
                ],
                next_cursor: null,
              }),
              families: async () => ({ items: [], next_cursor: null }),
              history: async () => ({ items: [], next_cursor: null }),
            },
          },
        ],
      });
      const fixture = TestBed.createComponent(LiveDamagePage);
      await until(
        () => !!fixture.componentInstance.draft() && !fixture.componentInstance.busy(),
        () => fixture.detectChanges(),
      );
      fixture.detectChanges();
      return { page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    };
    const chosen = await open('carina');
    expect(chosen.page.eventId()).toBe('carina');
    expect(chosen.page.barangayId()).toBe('barangay-id');
    // Matrix G N20: never another disaster in its place.
    const gone = await open('gone');
    expect(gone.page.eventId()).toBe('');
    expect(gone.el.querySelector('.endnote')!.textContent).toBe('The disaster in the link isn’t in the list. Choose one here.');
  });
});

describe('Matrix G M7 (24 Dec 2026): a report outside the person’s barangays', () => {
  it('is "not here", says who can file and open it, and leads back to Damage & needs', async () => {
    const { fixture, page } = setup(async () => {
      throw new ApiError(403, 'FORBIDDEN', 'This record belongs to a barangay outside your access.');
    });
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => page.notHere() === 'outside' && !page.busy() && !!el.querySelector('app-not-here h1'),
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('app-not-here h1')!.textContent).toBe('That damage report is not here');
    expect(el.textContent).toContain('The MDRRMO, or staff assigned to that barangay, can file and open its report.');
    expect(el.querySelector('app-not-here a')!.getAttribute('href')).toBe('/sakuna/damage-and-needs');
    expect(el.textContent).not.toContain('Damage & needs access unavailable');
  });
});
describe('Matrix G (24 Dec 2026): the disaster box on a new report', () => {
  it('lists the disasters still going on first, marks the ended ones, and starts on an open one', async () => {
    TestBed.configureTestingModule({
      imports: [LiveDamagePage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view: 'capture' }, queryParamMap: convertToParamMap({}) },
            paramMap: new BehaviorSubject(convertToParamMap({})),
          },
        },
        { provide: AccessService, useValue: { current: signal(structuredClone(person)), signedIn: () => person, viewingAs: () => false } },
        {
          provide: DisastersApi,
          useValue: {
            list: async () => ({
              items: [{ disaster: { id: 'carina', state: 'completed' } }, { disaster: { id: 'ben', state: 'active' } }],
            }),
          },
        },
        {
          provide: DamageApi,
          useValue: {
            context: async () => ({
              person_id: person.id,
              office_ids: ['office-id'],
              offices: [{ id: 'office-id', name: 'Synthetic office' }],
              barangays: [{ id: 'barangay-id', name: 'Bacolod' }],
            }),
            events: async () => ({
              items: [
                { id: 'carina', name: 'Synthetic Carina', started_on: '2026-12-23' },
                { id: 'ben', name: 'Synthetic Ben', started_on: '2026-12-22' },
              ],
              next_cursor: null,
            }),
            families: async () => ({ items: [], next_cursor: null }),
            history: async () => ({ items: [], next_cursor: null }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveDamagePage),
      el = fixture.nativeElement as HTMLElement;
    const options = () => Array.from(el.querySelectorAll('#da-event option')).map((o) => o.textContent!.split(' · ')[0]);
    await until(
      () => !!fixture.componentInstance.eventId() && options().length === 3,
      () => fixture.detectChanges(),
    );
    expect(fixture.componentInstance.eventId()).toBe('ben');
    expect(options()).toEqual(['Choose event', 'Synthetic Ben', 'Synthetic Carina (ended)']);
    fixture.componentInstance.selectEvent('carina');
    await until(
      () => el.querySelector('.endnote')?.textContent === 'This disaster has ended. File new reports under one that is still going on.',
      () => fixture.detectChanges(),
    );
  });
});
