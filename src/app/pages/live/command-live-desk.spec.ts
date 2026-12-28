import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { CommandApi, CommandBundle, CommandCase, emptyCommandTriage } from '../../core/command-api';
import { commandPendingKey } from '../../core/command-pending';
import { Toasts } from '../../core/toast';
import { TypedKeep } from '../../core/typed-work';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
import { LiveCommandPage } from './command-live';
import { AUTO_REFRESH } from './live-refresh';

/**
 * What the person at the command desk meets on one report (round 4 of the Sakuna review, 25 Dec 2026), on the page's own
 * template. Every wait is for a condition (src/testing/until.ts).
 */
const files = {
  count: 5,
  per_file_bytes: 10 * 1024 * 1024,
  total_bytes: 50 * 1024 * 1024,
  mimes: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'application/pdf'],
};
const context = {
  person_id: 'staff',
  offices: [{ id: 'o1', name: 'Municipal Disaster Risk Reduction and Management Office' }],
  barangays: [
    { id: 'b1', name: 'Bacolod' },
    { id: 'b2', name: 'Tawad' },
  ],
  event_ids: null,
  server_time: '2026-12-25T00:00:00Z',
  media: {
    citizen: files,
    staff: files,
    video: { per_file_bytes: 25 * 1024 * 1024, max_seconds: 60, max_pixels: 1, codec: 'h264', decoder: 'sample' },
    originals: 'private',
    malware_scan: 'sample',
  },
};
const said = {
  type: 'flood',
  title: 'Sample: water in the houses',
  reported_urgency: 'high',
  description: 'Sample: the water is up to the knees.',
  people: 4,
  households: 1,
  location: { mode: 'manual', description: 'Sample chapel', lat: null, lng: null, accuracy_m: null, observed_at: null },
  relation: { kind: 'household', reported_id: 'MM-HH-2026-0001', source: 'Sample: the caller' },
  evidence_ids: [],
};
const report = (over: object = {}) =>
  ({
    id: 'a',
    version: 1,
    created_at: '2026-12-25T01:00:00Z',
    updated_at: '2026-12-25T01:00:00Z',
    incident_id: 'a',
    ref: 'IR-2026-0010',
    owner_user_id: null,
    office_id: 'o1',
    barangay_id: 'b2',
    barangay: 'Tawad',
    event_id: null,
    intake: said,
    assessment: said,
    reporter: 'Sample caller',
    intake_source: 'hotline',
    phase: 'received',
    legacy_origin: null,
    content_revision: 1,
    verified_revision: null,
    triage: null,
    response_revision: 0,
    receiving_status: 'not_requested',
    evacuees_transported: false,
    closure: null,
    active_assignment_id: null,
    current_handoff_id: null,
    response_evidence_ids: [],
    retained_evidence_ids: [],
    public_updates: [],
    ...over,
  }) as unknown as CommandCase;
/** The monitoring totals with only the counts per step. */
const totals = (phases: Record<string, number>) => ({
  phases,
  scope: { office_ids: null, barangay_ids: [], event_ids: null },
  resources: null,
  centres: null,
  stock: null,
  advisory_coverage: null,
  dependencies: [],
});
const bundleOf = (c: CommandCase, evidence: object[] = []) =>
  ({ incident: c, evidence, evidence_digest: 'd', dependencies: {} }) as unknown as CommandBundle;
/** MDRRMO staff: every Command & response action and, as their role is today, nothing under Residents. */
const desk = (residents = false): Person => ({
  id: 'staff',
  name: 'MDRRMO Staff 2',
  role: 'MDRRMO staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: {
      subs: ['incident-reports', 'command-and-response'],
      items: { 'Command & response': ['View', 'Edit', 'Verify', 'Dispatch', 'Respond', 'Close'] },
    },
    ...(residents ? { residents: { subs: ['households'], items: { Households: ['View'] } } } : {}),
  },
});
interface Options {
  /** The report in the address; '' for a page without one (the intake, the queue). */
  id?: string;
  start?: CommandCase;
  residents?: boolean;
  /** Without the page's template, where only its reads matter. */
  bare?: boolean;
  api?: Record<string, unknown>;
  before?: () => void;
}
async function render(view: string, o: Options = {}) {
  const current = signal<Person>(desk(o.residents)),
    id = o.id ?? 'a';
  const api = {
    context: vi.fn().mockResolvedValue(context),
    events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    overview: vi.fn().mockResolvedValue(totals({ received: 1 })),
    list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    legacy: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    get: vi.fn().mockResolvedValue(bundleOf(o.start ?? report())),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    assignments: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    getHandoff: vi.fn().mockResolvedValue({ handoff: null, current: false }),
    responders: vi.fn().mockResolvedValue({ items: [] }),
    person: vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x')),
    relation: vi.fn().mockResolvedValue({ state: 'resolved', canonical_id: 'h1', verification: 'not_established' }),
    commandResult: vi.fn().mockResolvedValue({ found: false }),
    create: vi.fn(),
    verify: vi.fn(),
  };
  Object.assign(api, o.api ?? {});
  TestBed.configureTestingModule({
    imports: [LiveCommandPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
      { provide: CommandApi, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { data: { view }, queryParamMap: convertToParamMap({}) },
          paramMap: of(convertToParamMap(id ? { id } : {})),
        },
      },
    ],
  });
  if (o.bare) TestBed.overrideComponent(LiveCommandPage, { set: { template: '', imports: [] } });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  o.before?.();
  const fixture = TestBed.createComponent(LiveCommandPage),
    page = fixture.componentInstance,
    el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  await until(() => !!page.context() && !page.busy() && !page.supportingLoading() && (!id || !!page.bundle()), tick);
  tick();
  return { fixture, page, el, api, navigate, tick, current };
}
const button = (root: Element, words: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === words);
/** Lets promises that are already answered run to their end. */
const run = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('R1: new reports are looked for while the officer has another tab in front', () => {
  const behind = (hidden: boolean) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true }));
  it('the queue sounds once for a new report and counts it in the tab title; it stays marked, and coming back reads at once', async () => {
    const list = vi.fn().mockResolvedValue({ items: [report()], next_cursor: null });
    const { page, tick } = await render('queue', { id: '', api: { list } });
    const chime = vi.fn(),
      title = TestBed.inject(Title);
    page.chime = chime;
    title.setTitle('Command queue');
    behind(true);
    list.mockResolvedValue({ items: [report(), report({ id: 'b', incident_id: 'b', ref: 'IR-2026-0011' })], next_cursor: null });
    await vi.advanceTimersByTimeAsync(AUTO_REFRESH.hiddenIntervalMs);
    await until(() => chime.mock.calls.length > 0, tick);
    expect(title.getTitle()).toBe('(1) Command queue');
    expect([...page.arrivalIds()]).toEqual(['b']);
    // The next look behind the tab brings nothing new: no second sound.
    let reads = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(AUTO_REFRESH.hiddenIntervalMs);
    await until(() => list.mock.calls.length > reads, tick);
    expect(chime).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * AUTO_REFRESH.minGapMs);
    reads = list.mock.calls.length;
    behind(false);
    await until(() => list.mock.calls.length > reads, tick);
    expect([...page.arrivalIds()]).toEqual(['b']);
    expect(title.getTitle()).toBe('(1) Command queue');
    expect(chime).toHaveBeenCalledTimes(1);
  });
  it('so does the command overview; an incident’s own page waits until the person is back', async () => {
    const overview = vi.fn().mockResolvedValue(totals({ received: 1 }));
    const o = await render('command', { id: '', bare: true, api: { overview } });
    const chime = vi.fn();
    o.page.chime = chime;
    behind(true);
    overview.mockResolvedValue(totals({ received: 2 }));
    await vi.advanceTimersByTimeAsync(AUTO_REFRESH.hiddenIntervalMs);
    await until(() => chime.mock.calls.length > 0, o.tick);
    expect(o.page.freshText()).toBe('1 new incident since you looked');
    TestBed.resetTestingModule();
    behind(false);
    const one = await render('incident', { bare: true });
    behind(true);
    const reads = one.api.get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3 * AUTO_REFRESH.hiddenIntervalMs);
    expect(one.api.get.mock.calls.length).toBe(reads);
    behind(false);
    await until(() => one.api.get.mock.calls.length > reads, one.tick);
  });
});

describe('28 Dec 2026: a report that waits for this person opens on its step', () => {
  it('goes straight on, and Back does not return to the page in between', async () => {
    const { navigate } = await render('incident');
    expect(navigate).toHaveBeenCalledWith(['/sakuna/command-and-response', 'validate', 'a'], { replaceUrl: true });
  });
});

describe('Browser test RG9b: a look-up the server refuses never empties the report', () => {
  const CHECK = 'Check the household on record';
  it('the household check is offered only to someone who may open Households', async () => {
    const mdrrmo = await render('incident');
    expect(mdrrmo.el.querySelector('.reporter')!.textContent).toContain('Sample caller');
    expect(button(mdrrmo.el, CHECK)).toBeUndefined();
    await mdrrmo.page.resolveRelation();
    expect(mdrrmo.api.relation).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const office = await render('incident', { residents: true });
    button(office.el, CHECK)!.click();
    await until(() => !!office.page.relation(), office.tick);
    expect(office.el.querySelector('.report')!.textContent).toContain('The household or family is on record.');
  });
  it('refused: the reason stands under the button, and the report stays as it was', async () => {
    const relation = vi.fn().mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'x'));
    const { page, el, api, tick } = await render('incident', { residents: true, api: { relation } });
    button(el, CHECK)!.click();
    await until(() => relation.mock.calls.length > 0 && !page.busy(), tick);
    tick();
    expect(page.bundle()?.incident.ref).toBe('IR-2026-0010');
    expect(el.querySelector('.report')!.textContent).toContain('The household or family on record is outside the barangays you can see.');
    expect(page.error()).toBe('');
    // Access taken away while the page was open: said in the same place.
    relation.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'x'));
    button(el, CHECK)!.click();
    await until(() => relation.mock.calls.length > 1 && !page.busy(), tick);
    expect(page.reporterNote()).toBe('Your access doesn’t include Households under Residents, so it can’t be checked here.');
    // The report itself no longer opens for this person either: then the page clears, as before.
    api.get.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'x'));
    button(el, CHECK)!.click();
    await until(() => relation.mock.calls.length > 2 && !page.busy(), tick);
    expect(page.bundle()).toBeNull();
    expect(page.error()).not.toBe('');
    expect(page.reporterNote()).toBe('');
  });
  it('without a signal it says so beside the button, and can be pressed again', async () => {
    const relation = vi.fn().mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    relation.mockResolvedValue({ state: 'none', canonical_id: null, verification: 'not_established' });
    const { page, el, tick } = await render('incident', { residents: true, api: { relation } });
    button(el, CHECK)!.click();
    await until(() => !!page.reporterNote() && !page.busy(), tick);
    expect(page.reporterNote()).toBe("The household wasn’t checked. The server can't be reached. Check your connection and try again.");
    expect(page.error()).toBe('');
    button(el, CHECK)!.click();
    await until(() => !!page.relation(), tick);
    expect(page.reporterNote()).toBe('');
  });
  it('one photo that is refused leaves the review open, with the reason', async () => {
    const { page, api, tick } = await render('closure-review', { start: report({ phase: 'closure_review' }) });
    page.reviewReason.set('Sample: the photo shows the empty house.');
    page.originalFailed(new ApiError(403, 'EVIDENCE_OUT_OF_SCOPE', 'x'), 'f1');
    await until(() => !!page.error(), tick);
    expect(page.bundle()?.incident.ref).toBe('IR-2026-0010');
    expect(page.reviewReason()).toBe('Sample: the photo shows the empty house.');
    expect(page.originalFailures()).toEqual(['f1']);
    // Refused because the whole report is no longer theirs.
    api.get.mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'x'));
    page.originalFailed(new ApiError(403, 'NO_ACCESS', 'x'), 'f1');
    await until(() => !page.bundle(), tick);
    expect(page.reviewReason()).toBe('');
  });
  it('a check-in that is refused leaves the closure being written, and a name leaves the page', async () => {
    const { page, api } = await render('closure', { start: report({ phase: 'responding' }) });
    page.setClosure('summary', 'Sample: the family was moved to the chapel.');
    page.admissionDenied(new ApiError(403, 'OUT_OF_SCOPE', 'x'));
    await run();
    expect(page.bundle()?.incident.ref).toBe('IR-2026-0010');
    expect(page.closure().summary).toBe('Sample: the family was moved to the chapel.');
    api.person.mockRejectedValue(new ApiError(403, 'COMMAND_OFFICE_OUT_OF_SCOPE', 'x'));
    await page.resolvePerson('p9', 'o2');
    expect(page.bundle()).not.toBeNull();
    expect(page.personLookup('p9', 'o2').state).toBe('missing');
    expect(page.personLookup('p9', 'o2').text).toMatch(/^Not found in this office: /);
  });
});

describe('Review of the joined work: a long incident’s log is read to its newest entry', () => {
  const triage = { ...emptyCommandTriage(), decision: 'validate', severity: 'high' };
  const entry = (n: number, action: string, source = action, snapshot: object = {}, by = 'p-lead') => {
    const at = new Date(Date.UTC(2026, 11, 25, 1, n)).toISOString();
    return {
      id: 'h' + n,
      action,
      source,
      acting_person_id: by,
      occurred_at: at,
      recorded_at: at,
      snapshot: { ...report({ phase: 'responding', triage }), ...snapshot },
    };
  };
  const closing = (people: number, over: object = {}) => ({
    outcome: 'resolved',
    summary: `Sample: ${people} people were brought to the chapel.`,
    people,
    evidence_ids: [],
    exception: 'Sample: no signal for photos.',
    handoff_required: false,
    no_handoff_reason: 'Sample: no other office is needed.',
    followup_owner_person_id: null,
    followup: '',
    ...over,
  });
  const proposed = (n: number, people: number, by?: string) =>
    entry(n, 'closure', 'closure', { phase: 'closure_review', closure: closing(people) }, by);
  /** The server's answers: the oldest 25 entries first, then the rest. */
  const pages = (older: object[], newer: object[]) =>
    vi.fn(async (_id: string, cursor?: string) =>
      cursor
        ? { items: newer, next_cursor: null }
        : { items: [...older, ...Array.from({ length: 25 - older.length }, (_, i) => entry(5 + i, 'response:update'))], next_cursor: 'p2' },
    );
  it('sent back twice: the closing form has the last reason and the last answers, not the first ones', async () => {
    const history = pages(
      [proposed(1, 4), entry(2, 'review', 'Sample: say where the family will stay.')],
      [proposed(40, 9), entry(41, 'review', 'Sample: the photo shows more people.')],
    );
    const { page, el } = await render('closure', { start: report({ phase: 'responding', triage }), api: { history } });
    expect(history).toHaveBeenCalledTimes(2);
    expect(page.stepLine('closure')).toContain('Sample: the photo shows more people.');
    expect(page.closure()).toMatchObject({ people: 9, summary: 'Sample: 9 people were brought to the chapel.' });
    expect(el.textContent).not.toContain('Sample: say where the family will stay.');
    expect(page.historyCursor()).toBeNull();
  });
  it('the review knows who proposed the closure that waits, not who proposed the first one', async () => {
    const waits = report({
      phase: 'closure_review',
      triage,
      closure: closing(9, { response_revision: 0, proposed_by_user_id: 'u-lead', proposed_at: '2026-12-25T01:40:00Z' }),
    });
    const history = pages([proposed(1, 4, 'staff'), entry(2, 'review', 'Sample: say where the family will stay.')], [proposed(40, 9)]);
    const { page } = await render('closure-review', { start: waits, api: { history } });
    expect(page.closureByMe()).toBe(false);
  });
  it('without a signal halfway nothing half-read is used, and it can be loaded again', async () => {
    const history = pages([proposed(1, 4), entry(2, 'review', 'Sample: say where the family will stay.')], []);
    history.mockResolvedValueOnce({ items: [proposed(1, 4)], next_cursor: 'p2' });
    history.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    const { page } = await render('closure', { start: report({ phase: 'responding', triage }), api: { history } });
    expect(page.supportingError()).not.toBe('');
    expect(page.closure().people).toBeNull();
    await page.loadHistory();
    expect(page.closure().people).toBe(4);
  });
});

describe('R2 and RG4h: a new report whose answer got lost', () => {
  const lost = () => new ApiError(0, 'NETWORK', 'offline'),
    offline = "The server can't be reached. Check your connection and try again.";
  const made = (over: object = {}) => bundleOf(report({ id: 'n1', incident_id: 'n1', ref: 'IR-2026-0031', ...over }));
  const found = { found: true, result_kind: 'case', result_id: 'n1', incident_id: 'n1', created_at: '2026-12-25T02:00:00Z' };
  const answers = (over: Record<string, unknown> = {}) => ({
    create: vi.fn().mockRejectedValue(lost()),
    commandResult: vi.fn().mockResolvedValue(found),
    get: vi.fn().mockResolvedValue(made()),
    ...over,
  });
  const to = (...path: string[]) => ['/sakuna/command-and-response', ...path];
  const locked = (el: HTMLElement) => el.querySelector<HTMLFieldSetElement>('fieldset.intakeform')!.disabled;
  /** An action an earlier visit left without an answer, sent this many minutes ago. */
  const left = (minutes: number, over: object = {}) => {
    const p = { action: 'create', target: null as string | null, client_uuid: 'left', ...over };
    localStorage.setItem(
      commandPendingKey(TestBed.inject(API_CONFIG).baseUrl ?? 'local', 'staff', 'staff') + '|' + (p.target ?? ''),
      JSON.stringify({ ...p, started_at: new Date(Date.now() - minutes * 60_000).toISOString() }),
    );
  };
  /** The report written and sent from the intake; no answer comes. */
  async function sent(over: Record<string, unknown> = {}, confirmed = false) {
    const r = await render('intake', { id: '', api: answers(over) }),
      { page, el, tick } = r;
    page.barangayId.set('b2');
    page.reporter.set('Sample caller');
    page.setFields({
      ...page.fields(),
      type: 'flood',
      title: said.title,
      description: said.description,
      location: { ...page.fields().location, description: 'Sample chapel' },
    });
    page.callConfirmed.set(confirmed);
    tick();
    button(el, confirmed ? 'Add and validate' : 'Add the report')!.click();
    await until(() => !!page.pending() && !page.writing() && !page.firstSend(), tick);
    tick();
    return { ...r, toasts: TestBed.inject(Toasts) };
  }
  const writeMore = (el: HTMLElement) => {
    const box = el.querySelector<HTMLTextAreaElement>('section.recovery textarea')!;
    box.value = 'Sample: the grandmother can’t walk.';
    box.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const both = said.description + '\nSample: the grandmother can’t walk.';

  it('the check opens it with its number, as a normal save does; there is nothing to press a second time', async () => {
    const { el, page, tick, navigate, toasts } = await sent();
    button(el, 'Check whether it was saved')!.click();
    await until(() => navigate.mock.calls.length > 0, tick);
    expect(navigate).toHaveBeenLastCalledWith(to('validate', 'n1'));
    expect(toasts.list().at(-1)!.text).toBe('Incident report IR-2026-0031 saved. Validate it next; nothing is dispatched yet.');
    expect(page.pending()).toBeNull();
    tick();
    expect(locked(el)).toBe(true);
  });
  it.each([
    ['a check', 'Check whether it was saved'],
    ['sending it again', 'Send the report again'],
  ])('“I confirmed it on the call”: after %s it is still validated, and Dispatch opens', async (_how, press) => {
    const create = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(made()),
      verify = vi
        .fn()
        .mockResolvedValue(
          made({ version: 2, phase: 'validated', verified_revision: 1, triage: { ...emptyCommandTriage(), decision: 'validate' } }),
        );
    const { el, tick, navigate } = await sent({ create, verify }, true);
    button(el, press)!.click();
    await until(() => navigate.mock.calls.length > 0, tick);
    expect(navigate).toHaveBeenLastCalledWith(to('dispatch', 'n1'));
    expect(verify).toHaveBeenCalledTimes(1);
  });
  it('saved, but not to be read yet: the card stays, nothing new can be sent, and it says so', async () => {
    const get = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(made());
    const { el, page, tick, navigate } = await sent({ get });
    button(el, 'Check whether it was saved')!.click();
    await until(() => !page.checking() && !!page.error(), tick);
    tick();
    expect(page.error()).toBe('Your new report was saved, so don’t add it again. It can’t be opened yet. ' + offline);
    expect(page.pending()).not.toBeNull();
    expect(locked(el)).toBe(true);
    button(el, 'Check whether it was saved')!.click();
    await until(() => navigate.mock.calls.length > 0, tick);
    expect(navigate).toHaveBeenLastCalledWith(to('validate', 'n1'));
  });
  it('after a reload the check opens it too; one left for longer is named when a page opens, with a way to it', async () => {
    const a = await render('intake', { id: '', api: answers(), before: () => left(5) });
    button(a.el, 'Check whether it was saved')!.click();
    await until(() => a.navigate.mock.calls.length > 0, a.tick);
    expect(a.navigate).toHaveBeenLastCalledWith(to('validate', 'n1'));
    TestBed.resetTestingModule();
    const b = await render('queue', { id: '', api: answers(), before: () => left(60) });
    await until(() => !b.page.pendingAll().length, b.tick);
    const toast = TestBed.inject(Toasts).list().at(-1)!;
    expect(toast.text).toMatch(/^Report IR-2026-0031, sent .+, was saved\.$/);
    // The toast goes away; the page keeps the words.
    expect(b.page.notice()).toBe(toast.text);
    toast.action!.run();
    expect(b.navigate).toHaveBeenLastCalledWith(to('incident', 'n1'));
  });
  it('a check for another incident leaves what is being typed on this one', async () => {
    const { el, page, api, tick } = await render('response', {
      start: report({ phase: 'dispatched' }),
      api: { commandResult: vi.fn().mockResolvedValue({ found: true }) },
      before: () => left(1, { action: 'review', target: 'other', ref: 'IR-2026-0004' }),
    });
    asTyped(el, () => page.setResponse('notes', 'Sample: the boat is at the chapel.'));
    const reads = api.get.mock.calls.length;
    button(el, 'Check whether it was saved')!.click();
    await until(() => !page.pending() && !page.busy(), tick);
    expect(page.response().notes).toBe('Sample: the boat is at the chapel.');
    expect(api.get.mock.calls.length).toBe(reads);
  });
  it('the card speaks of the report, and with no signal it sends nobody away with a code', async () => {
    const { el, page, tick } = await sent({ commandResult: vi.fn().mockRejectedValue(lost()) });
    const card = el.querySelector('section.recovery')!;
    expect(card.querySelector('h2')!.textContent).toBe('We don’t know yet if your report was saved');
    expect(card.textContent).toContain('Your new report, sent ');
    expect(card.textContent).toContain('You can’t add another report until you check.');
    button(el, 'Check whether it was saved')!.click();
    await until(() => !page.checking() && !!page.error(), tick);
    expect(page.error()).toBe("Couldn't check whether it was saved. " + offline);
  });
  it('what else the caller says is written in the card, and opens in the saved report’s own form', async () => {
    const { el, tick, navigate, toasts } = await sent();
    writeMore(el);
    button(el, 'Check whether it was saved')!.click();
    await until(() => navigate.mock.calls.length > 0, tick);
    expect(navigate).toHaveBeenLastCalledWith(to('incident', 'n1'));
    expect(toasts.list().at(-1)!.text).toContain('IR-2026-0031 saved.');
    const kept = TestBed.inject(TypedKeep).take('staff', 'command:incident:n1')!;
    TestBed.resetTestingModule();
    const next = await render('incident', {
      id: 'n1',
      start: made().incident,
      before: () => TestBed.inject(TypedKeep).put('staff', 'command:incident:n1', kept),
    });
    expect(next.page.correcting()).toBe(true);
    expect(next.page.fields().description).toBe(both);
    expect(next.page.typed.dirty()).toBe(true);
    expect(button(next.el, 'Save corrections')).toBeTruthy();
  });
  it('when it was not saved, Discard opens the boxes again with all of it in them', async () => {
    const { el, page, tick } = await sent({ commandResult: vi.fn().mockResolvedValue({ found: false }) });
    writeMore(el);
    button(el, 'Check whether it was saved')!.click();
    await until(() => page.notSavedYet(), tick);
    tick();
    button(el, 'Discard')!.click();
    tick();
    expect(locked(el)).toBe(false);
    expect(page.fields()).toMatchObject({ title: said.title, description: both });
  });
});

describe('Browser test RG10b: a photo that is not on the report is seen where the person stands', () => {
  const photo = (name: string, type = 'image/jpeg') => new File(['SAMPLE'], name, { type });
  const choose = (page: LiveCommandPage, ...list: File[]) =>
    page.chooseFiles({ target: { files: list } } as unknown as Event, 'assessment');
  it.each(['intake', 'response', 'closure'])('%s: one of the wrong kind brings its words, and what to do, into view', async (view) => {
    const { el, page, tick } = await render(view, view === 'intake' ? { id: '' } : { start: report({ phase: 'responding' }) });
    await choose(page, photo('IMG_2041.HEIC', 'image/heic'));
    await until(() => !!page.error() && document.activeElement === el.querySelector('[data-reveal]'), tick);
    expect(document.activeElement!.textContent).toBe(
      'Not added: IMG_2041.HEIC. Proof can be a JPEG, PNG, WebP, MP4 or PDF file of up to 10 MB, and a video up to 25 MB. ' +
        'For an iPhone photo (HEIC), add a screenshot of it instead.',
    );
  });
  it('one that could not be uploaded: its card comes into view under the form, not as a second step behind Next', async () => {
    const upload = vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    const { el, page, tick } = await render('intake', { id: '', api: { upload } });
    const card = () => el.querySelector<HTMLElement>('#files-left');
    await choose(page, photo('roof.jpg'));
    await until(() => !!card() && document.activeElement === card(), tick);
    expect(card()!.textContent).toContain('Files not uploaded');
    expect(card()!.textContent).toContain("roof.jpg · Report · The server can't be reached.");
    expect(card()!.style.display).toBe('');
    expect(el.querySelector('app-page-parts .steps')).toBeNull();
    expect(button(card()!, 'Retry the uploads')).toBeTruthy();
  });
  it('the same photo picked twice is said; a sixth one is told that five is the most', async () => {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('SAMPLE'))))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const upload = vi.fn().mockResolvedValue({
      id: 'up1',
      mime: 'image/jpeg',
      size: 6,
      sha256: hash,
      original_name: 'roof.jpg',
      scan_status: 'clean',
      attached: false,
    });
    const { page } = await render('intake', { id: '', api: { upload } });
    await choose(page, photo('roof.jpg'));
    expect(page.fields().evidence_ids).toEqual(['up1']);
    await choose(page, photo('roof.jpg'));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(page.uploadsLeft()).toEqual([]);
    expect(TestBed.inject(Toasts).list().at(-1)!.text).toBe('roof.jpg is already added here, so it was not added a second time.');
    page.setFields({ ...page.fields(), evidence_ids: ['1', '2', '3', '4', '5'] });
    await choose(page, photo('sixth.jpg'));
    expect(page.uploadLine(page.uploadsLeft()[0])).toBe(
      'sixth.jpg · Report · Only 5 files can be added here. Remove one, then press Retry the uploads.',
    );
  });
});

describe('R3: what went wrong is said in everyday words', () => {
  it('the timeline that could not be read is named, and Try again reads it', async () => {
    const history = vi.fn().mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    history.mockResolvedValue({ items: [], next_cursor: null });
    const { el, page, tick } = await render('incident', { api: { history } });
    page.timeline.set(true);
    tick();
    expect(page.supportingError()).toContain("The timeline could not be read. The server can't be reached.");
    button(el, 'Try again')!.click();
    await until(() => !page.supportingError() && !page.supportingLoading(), tick);
    expect(history).toHaveBeenCalledTimes(2);
  });
});

describe('Review of the joined work: a hand-over that comes back, and the shift check', () => {
  it('after signing in again the chosen office’s staff are there with their names, not "no staff"', async () => {
    const responders = vi.fn().mockResolvedValue({ items: [{ person_id: 'p-7', name: 'MSWDO Staff 2', role: 'MSWDO staff' }] });
    const { page } = await render('response', { start: report({ phase: 'responding' }), api: { responders } });
    page.setHandoff('destination_office_id', 'o2');
    await until(() => page.receiverChoices().length === 1);
    page.setHandoff('receiver_person_id', 'p-7');
    page.typed.touch();
    // The session ends, which empties the page; the same person signs in again.
    page['clear']();
    expect(page.receiverChoices()).toEqual([]);
    await page.load();
    expect(page.notice()).toBe('What you typed before is back. Check it, then save it.');
    expect(page.handoffDraft()).toMatchObject({ destination_office_id: 'o2', receiver_person_id: 'p-7' });
    await until(() => page.receiverChoices().length === 1);
    expect(page.receiverName('p-7')).toBe('MSWDO Staff 2');
  });
  it('practice run RG14 (26 Dec 2026): the box never says "blank if unknown" where a blank is refused', async () => {
    const { page, el, tick } = await render('response', { start: report({ phase: 'responding' }) });
    const label = () => el.querySelector('label[for="cl-people"]')?.textContent ?? '';
    page.respTab.set('post');
    page.setResponse('action', 'evacuees_transported' as never);
    tick();
    expect(label()).toContain('(how many were transported)');
    page.setResponse('action', 'update' as never);
    tick();
    expect(label()).toContain('(blank if unknown)');
  });
  it('names that could not be read are not "no staff": it says so, and Try again reads them', async () => {
    const responders = vi.fn().mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    responders.mockResolvedValue({ items: [{ person_id: 'p-7', name: 'MSWDO Staff 2', role: 'MSWDO staff' }] });
    const { page, el, tick } = await render('response', { start: report({ phase: 'responding' }), api: { responders } });
    page.respTab.set('handover');
    page.setHandoff('destination_office_id', 'o2');
    await until(() => !!page.receiversUnread(), tick);
    tick();
    const form = () => el.querySelector('#ho-who')!.closest('.field')!;
    expect(form().textContent).toContain("The names of this office’s staff could not be read. The server can't be reached.");
    expect(form().textContent).not.toContain('No staff of this office');
    button(form(), 'Try again')!.click();
    await until(() => page.receiverChoices().length === 1, tick);
    expect(page.receiversUnread()).toBe('');
    // An office that really has nobody set up still says that.
    responders.mockResolvedValue({ items: [] });
    page.setHandoff('destination_office_id', 'o3');
    await until(() => !page.receiversLoading(), tick);
    tick();
    expect(form().textContent).toContain('No staff of this office are set up for Command & response yet.');
  });
  it('the barangay can’t be changed over a shift check that isn’t saved; Close frees it', async () => {
    const team = (id: string) => ({
      id,
      version: 1,
      updated_at: '2026-12-24T00:00:00Z',
      name: 'Sample rescue team',
      kind: 'team',
      office_id: 'o1',
      barangay_ids: ['b1'],
      lead_person_id: 'p1',
      member_person_ids: ['p1'],
      quantity: 1,
      reserved_quantity: 0,
      capabilities: [],
      notes: '',
      readiness: null,
    });
    const listed = (id: string) => ({
      items: [{ resource: team(id), readiness_current: false, reason: 'readiness_missing_or_expired', available_quantity: 1 }],
      next_cursor: null,
    });
    const resources = vi.fn().mockResolvedValue(listed('t1'));
    const { el, page, tick } = await render('resources', { id: '', api: { resources } });
    const served = () => el.querySelector<HTMLSelectElement>('[aria-label="Barangay the teams serve"]')!;
    await until(() => !!served() && !served().disabled, tick);
    // 28 Dec 2026: the list starts on every barangay, the first choice.
    expect(Array.from(served().options).map((o) => o.textContent!.trim())).toEqual(['All barangays', 'Bacolod', 'Tawad']);
    expect(served().selectedIndex).toBe(0);
    expect(el.querySelector('.blist tbody')!.textContent).toContain('Serves Bacolod');
    button(el, 'Check teams for this shift')!.click();
    await until(() => page.shiftOpen() && served().disabled, tick);
    expect(el.querySelector('.shift')!.textContent).toContain('Save or close this check to choose another barangay.');
    button(el.querySelector('.shift')!, 'Close')!.click();
    await until(() => !page.shiftOpen() && !served().disabled, tick);
    // Kept while signed out, and its team is no longer on the list that comes back: it stays closed.
    page.openShift();
    page.setShift('t1', 'roster_checked', true);
    page.typed.touch();
    page['clear']();
    resources.mockResolvedValue(listed('t2'));
    await page.load();
    expect(page.resources().map((r) => r.resource.id)).toEqual(['t2']);
    expect(page.shiftOpen()).toBe(false);
  });
});
