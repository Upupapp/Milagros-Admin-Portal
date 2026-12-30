import { ADVISORY_DRAFTS } from '../../core/advisory-drafts';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { AlertBundle, AlertDelivery, AlertSmsNeeds, AlertTask, AlertsApi, emptyAlertContent } from '../../core/alerts-api';
import { CentreProfilesApi } from '../../core/centre-profiles-api';
import { dateTime, manilaDay } from '../../core/dates';
import { LiveAlertsPage, joinDraft } from './alerts-live';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { ComposeStash } from '../../core/audiences';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
import { asTyped } from '../../../testing/typed';
import { until } from '../../../testing/until';
const actor = (actions: string[] = []): Person => ({
  id: 'staff',
  name: 'Synthetic',
  role: 'test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': actions } } },
});
function setup() {
  const current = signal(actor()),
    api = { context: vi.fn(), communities: vi.fn(), get: vi.fn() };
  TestBed.configureTestingModule({
    imports: [LiveAlertsPage],
    providers: [
      { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false } },
      { provide: AlertsApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'review' } }, paramMap: of(convertToParamMap({})) } },
    ],
  }).overrideComponent(LiveAlertsPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LiveAlertsPage);
  fixture.detectChanges();
  return { page: fixture.componentInstance, fixture, current, api };
}
/** A field's name: its first text, or the first text of the span.named that keeps the name and its "i" on one line. */
function fieldName(l: Element) {
  const first = l.childNodes[0];
  return ((first instanceof Element && first.matches('.named') ? first.childNodes[0] : first)?.textContent ?? '').trim();
}
function bundle(): AlertBundle {
  return {
    advisory: {
      id: 'a',
      version: 2,
      state: 'Published',
      content: {
        ...emptyAlertContent(),
        issued_at: new Date(Date.now() - 1000).toISOString(),
        expires_at: new Date(Date.now() + 1000).toISOString(),
      },
    },
    approval_current: true,
    audience: { current: true },
    provider: { state: 'unavailable', delivery_proven: false },
    server_time: new Date().toISOString(),
  } as AlertBundle;
}
describe('S04 connected authority', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(['actual actor', 'permission', 'version', 'audience', 'reason', 'expiry'])(
    'blocks reviewed publication after %s changes during real-client refresh',
    async (change) => {
      const current = signal(actor()),
        signedIn = signal(actor()),
        viewingAs = signal(false);
      TestBed.configureTestingModule({
        imports: [LiveAlertsPage],
        providers: [
          { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
          { provide: AccessService, useValue: { current, signedIn, viewingAs } },
          { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'review' } }, paramMap: of(convertToParamMap({})) } },
        ],
      }).overrideComponent(LiveAlertsPage, { set: { template: '', imports: [] } });
      const fixture = TestBed.createComponent(LiveAlertsPage);
      fixture.detectChanges();
      const page = fixture.componentInstance,
        client = TestBed.inject(ApiClient);
      current.set(actor(['View', 'Publish']));
      page.bundle.set(bundle());
      page.reason.set('Synthetic');
      let release!: (v: boolean) => void,
        calls = 0;
      client.token = () => 'token';
      client.tokenExpiring = () => true;
      client.refreshSession = () => new Promise<boolean>((r) => (release = r));
      vi.stubGlobal('fetch', async () => {
        calls++;
        return new Response(JSON.stringify(bundle()));
      });
      const pending = page.run('publish', 'Publish', { reason: 'Synthetic' }, (key, guard?: () => boolean) =>
        (page.api.decision as any)('a', 'publish', { ...key, reason: 'Synthetic' }, guard),
      );
      if (change === 'actual actor') signedIn.set({ ...actor(), id: 'another-actual-staff' });
      if (change === 'permission') current.set(actor(['View']));
      if (change === 'version') page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, version: 3 } }));
      if (change === 'audience') page.bundle.update((b) => ({ ...b!, audience: { ...b!.audience, fingerprint: 'changed' } }));
      if (change === 'reason') page.reason.set('Changed');
      if (change === 'expiry') page.now.set(Date.parse(page.bundle()!.advisory.content.expires_at));
      release(true);
      await pending;
      expect(calls).toBe(0);
    },
  );
  it('FI-35 (24 Dec 2026): once published, the page stays on the advisory with its next steps', async () => {
    const { page, current } = setup();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(page, 'reload').mockResolvedValue(true);
    current.set(actor(['View', 'Publish', 'Review advisory']));
    page.bundle.set(bundle());
    await page.run('review', 'Review advisory', {}, async () => bundle());
    expect(nav).not.toHaveBeenCalled();
    expect(page.requiresReload()).toBe(false);
    await page.run('publish', 'Publish', {}, async () => bundle());
    expect(nav).not.toHaveBeenCalled();
    expect(page.justPublished()).toBe(true);
  });
  it('suppresses approval when the valid-until boundary is reached while open', () => {
    const { page } = setup();
    const b = bundle();
    page.bundle.set(b);
    page.now.set(Date.parse(b.advisory.content.expires_at) - 1);
    expect(page.approvedNow()).toBe(true);
    page.now.set(Date.parse(b.advisory.content.expires_at));
    expect(page.approvedNow()).toBe(false);
  });
  it('requires explicit fresh checks after content changes and reversions', () => {
    const { page } = setup();
    page.checks.set({ audience: true, action: true, equivalence: true });
    page.setField('title', 'changed');
    expect(Object.values(page.checks()).every(Boolean)).toBe(false);
    page.checks.set({ audience: true, action: true, equivalence: true });
    page.setField('title', '');
    expect(page.checks()).toEqual({ audience: false, action: false, equivalence: false });
  });
  it('clears protected data and input on actor loss, ignoring a late detail response', async () => {
    const { page, fixture, current, api } = setup();
    current.set(actor(['View']));
    api.context.mockResolvedValue({ offices: [], barangays: [], server_time: new Date().toISOString() });
    api.communities.mockResolvedValue({ items: [], next_cursor: null });
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    let resolve!: (value: AlertBundle) => void;
    api.get.mockReturnValue(new Promise<AlertBundle>((r) => (resolve = r)));
    page.bundle.set(bundle());
    page.draft.set({ ...emptyAlertContent(), body: 'Private saved text' });
    const pending = page.refreshAuthority();
    current.set(actor());
    fixture.detectChanges();
    resolve(bundle());
    await pending;
    expect(page.bundle()).toBeNull();
    expect(page.draft().body).toBe('');
    expect(page.latest()).toBeNull();
  });
  it('clears official detail and loaded library when offline', () => {
    const { page } = setup();
    page.bundle.set(bundle());
    page.rows.set([bundle().advisory]);
    window.dispatchEvent(new Event('offline'));
    expect(page.bundle()).toBeNull();
    expect(page.rows()).toEqual([]);
    expect(page.error()).toContain('offline');
  });
  it('does not restore a late refresh after offline and retains only the recovery ID', async () => {
    const { page, fixture, current, api } = setup();
    current.set(actor(['View']));
    api.context.mockResolvedValue({ offices: [], barangays: [], server_time: new Date().toISOString() });
    api.communities.mockResolvedValue({ items: [], next_cursor: null });
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    let resolve!: (value: AlertBundle) => void;
    api.get.mockReturnValue(new Promise<AlertBundle>((r) => (resolve = r)));
    page.currentId.set('a');
    page.bundle.set(bundle());
    const pending = page.refreshAuthority();
    window.dispatchEvent(new Event('offline'));
    resolve(bundle());
    await pending;
    expect(page.bundle()).toBeNull();
    expect(page.currentId()).toBe('a');
    expect(page.busy()).toBe(false);
    expect(page.writing()).toBe(false);
  });
});

describe('AC 1.3 office assignment hint on the advisory library', () => {
  const advisory = { id: 'a1', version: 1, state: 'Draft', content: { ...emptyAlertContent(), title: 'Sample advisory' } };
  async function render(
    offices: number,
    items: unknown[] = [],
    list = vi.fn().mockResolvedValue({ items, next_cursor: null }),
    shows = items.length ? 'Sample advisory' : 'No matching advisories',
  ) {
    const current = signal(actor(['View'])),
      hint = officeHint({ offices, extra: null });
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [],
        barangays: [],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: 'Sample notice.',
      }),
      communities: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list,
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        hint.provider,
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'registry' } }, paramMap: of(convertToParamMap({})) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const text = () => (fixture.nativeElement as HTMLElement).textContent!;
    await until(
      () => api.list.mock.calls.length > 0 && !fixture.componentInstance.busy() && text().includes(shows),
      () => fixture.detectChanges(),
    );
    if (shows === 'No matching advisories') await settleHint(fixture, hint.asked);
    else {
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, hint };
  }
  afterEach(() => vi.restoreAllMocks());
  it('a list that could not be read is never "none", and its message goes with the next good read (30 Dec 2026)', async () => {
    const list = vi.fn().mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    list.mockResolvedValue({ items: [], next_cursor: null });
    const { fixture } = await render(1, [], list, 'The advisories couldn’t be read just now.');
    const el = fixture.nativeElement as HTMLElement,
      page = fixture.componentInstance;
    expect(el.textContent).not.toContain('No matching advisories');
    expect(page.error()).not.toBe('');
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent!.trim() === 'Try again')!
      .click();
    await until(
      () => el.textContent!.includes('No matching advisories'),
      () => fixture.detectChanges(),
    );
    expect(page.error()).toBe('');
    // 30 Dec 2026: what fails beside the list is not the list's: it was read, and it is empty.
    page.error.set('The service is not available right now.');
    fixture.detectChanges();
    expect(el.textContent).toContain('No matching advisories');
    expect(el.textContent).not.toContain('The advisories couldn’t be read');
  });
  it('explains an empty library to staff with Advisories & alerts but no office', async () => {
    const { fixture, hint } = await render(0);
    expect(hint.asked).toEqual(['alert']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('advisory registry (Advisories & alerts) shows only records from the offices assigned to you');
  });
  it('stays hidden once an office is assigned', async () => {
    const { fixture } = await render(1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a library that has advisories', async () => {
    const { fixture } = await render(0, [advisory]);
    expect(hintText(fixture)).toBe('');
  });
  it('K2: the search finds Niño typed as nino, with a space after it', async () => {
    const { fixture } = await render(1, [
      advisory,
      { ...advisory, id: 'a2', content: { ...advisory.content, title: 'Tropical Storm Niño' } },
    ]);
    fixture.componentInstance.search.set('nino ');
    expect(fixture.componentInstance.filteredRows().map((a) => a.id)).toEqual(['a2']);
    fixture.componentInstance.search.set('');
    expect(fixture.componentInstance.filteredRows()).toHaveLength(2);
  });
  it('Final-QA L-4: shows the stored stage In_review as plain words', async () => {
    const { fixture } = await render(1, [{ ...advisory, state: 'In_review' }]);
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('In review');
    expect(text).not.toContain('In_review');
  });
  it('E2E round 9 (11 Dec 2026): a row reads its level, stage and version in plain words; a withdrawn one has no level', async () => {
    const { fixture } = await render(1, [
      { ...advisory, version: 10, state: 'Withdrawn', content: { ...advisory.content, authority: 'Sample authority', level: 'warning' } },
      { ...advisory, id: 'a2', version: 2, content: { ...advisory.content, authority: 'Sample authority', level: 'warning' } },
    ]);
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('article.member p')).map((p) =>
      p.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(rows).toEqual(['Sample authority · Withdrawn · version 10', 'Sample authority · Warning · Draft · version 2']);
    expect(rows.join(' ')).not.toMatch(/stored|· v\d/);
  });
});

describe('Final-QA MDR-3 and L-6: disabled advisory actions say why', () => {
  it('names the missing permission when Approve, Record review or Publish is unavailable', () => {
    const { page, current, fixture } = setup();
    current.set(actor(['View', 'Review advisory']));
    fixture.detectChanges();
    const b = bundle();
    b.advisory.state = 'In_review';
    b.approval_current = false;
    // An up-to-date review: Approve takes only a review of this content revision and this audience.
    b.advisory.review = { content_revision: b.advisory.content_revision, audience_fingerprint: b.audience.fingerprint } as never;
    page.bundle.set(b);
    expect(page.actionReason('review')).toBe('');
    expect(page.actionReason('approve')).toBe(
      'Approving needs the Approve advisory permission, which your current access does not include. Someone who has it must do this step.',
    );
    expect(page.actionReason('publish')).toBe(
      'Publishing needs the Publish permission, which your current access does not include. Someone who has it must do this step.',
    );
    current.set(actor(['View', 'Review advisory', 'Approve advisory', 'Publish']));
    fixture.detectChanges();
    // E2E 10 Dec 2026: with the permission, Approve still waits for a current review (the server refuses without one).
    expect(page.actionReason('approve')).toBe('Record a review first: tick the three checks and press Record review.');
    expect(page.actionReason('publish')).toContain('needs a current approval');
    b.advisory.state = 'Published';
    page.bundle.set({ ...b });
    expect(page.actionReason('publish')).toBe('This advisory is already published.');
  });
  it('says why the push and SMS form is locked', () => {
    const { page, current, fixture } = setup();
    current.set(actor(['View']));
    fixture.detectChanges();
    const b = bundle();
    page.bundle.set(b);
    expect(page.sendLock()).toBe('You can’t send it as a phone alert or a text message yourself.');
    current.set(actor(['View', 'Send advisory']));
    fixture.detectChanges();
    expect(page.sendLock()).toBe('');
    const draft = bundle();
    draft.advisory.state = 'Approved';
    page.bundle.set(draft);
    expect(page.sendLock()).toContain('Publish the advisory in the app first');
    expect(page.stageLabel('In_review')).toBe('In review');
    expect(page.stageLabel('Published')).toBe('Published');
  });
});

describe('QA (1 Dec 2026): after a saved advisory action', () => {
  it('says what comes next and reads the advisory again on its own, so the next step is ready', async () => {
    const { page, current, api, fixture } = setup();
    current.set(actor(['View', 'Review advisory']));
    fixture.detectChanges();
    await until(() => !page.busy());
    const saved = { ...bundle(), advisory: { ...bundle().advisory, state: 'In_review' as const, version: 3 } } as AlertBundle;
    Object.assign(api, {
      review: vi.fn().mockResolvedValue(saved),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null, withheld: false }),
      tasks: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      deliveries: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    });
    api.get.mockResolvedValue(saved);
    page.bundle.set(bundle());
    page.checks.set({ audience: true, action: true, equivalence: true });
    page.review();
    await until(() => api.get.mock.calls.length > 0 && !page.busy());
    expect(page.notice()).toBe('Reviewed. Next, someone else approves it.');
    expect(page.requiresReload()).toBe(false);
    expect(page.bundle()!.advisory.version).toBe(3);
  });

  it('shows a draft’s protective action with a Draft note, and the provider in plain words', () => {
    const { page } = setup();
    expect(page.providerNote('unavailable')).toContain('text messages are not connected yet');
    expect(page.isEnded('Draft')).toBe(false);
    expect(page.isEnded('Withdrawn')).toBe(true);
  });
});

describe('Round 5 board 40 B: Compose advisory in two panes with a phone preview', () => {
  const community = (id: string, name: string, member_count: number) => ({
    id,
    name,
    active: true,
    member_count,
    // Still good: one whose check ran out is not ticked by "All communities".
    provenance: { expires_at: '2099-12-11T01:20:00Z' },
  });
  async function render(actions = ['View', 'Edit advisory', 'Manage advisory targeting'], id: string | null = null) {
    const current = signal(actor(actions));
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: 'Sample notice.',
      }),
      communities: vi.fn().mockResolvedValue({
        items: [community('c1', 'Sample Tawad community', 1), community('c2', 'Sample Bacolod community', 3)],
        next_cursor: null,
      }),
      get: vi.fn().mockResolvedValue({
        ...bundle(),
        advisory: { ...bundle().advisory, id: 'a', state: 'Draft', published_at: null, publication: null },
        provider: { state: 'unavailable', delivery_proven: false },
        outreach: [],
      }),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null, withheld: false }),
      tasks: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      deliveries: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      create: vi.fn(),
      edit: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view: 'compose' } }, paramMap: of(convertToParamMap(id ? { id } : {})) },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const page = fixture.componentInstance;
    await until(
      () => api.communities.mock.calls.length > 0 && !page.busy() && page.communities().length === 2 && (!id || !!page.bundle()),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { fixture, page, api, el: fixture.nativeElement as HTMLElement };
  }
  const click = (el: Element, text: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent!.trim() === text)!
      .click();

  it('a short connection drop keeps the typed draft and never says someone saved a newer version (I45, 25 Dec 2026)', async () => {
    const { page, api, el, fixture } = await render(undefined, 'a');
    page.setField('title', 'Typed title');
    window.dispatchEvent(new Event('offline'));
    fixture.detectChanges();
    expect(page.bundle()).toBeNull();
    expect(el.textContent).toContain('You are offline. What you typed is kept');
    window.dispatchEvent(new Event('online'));
    await until(
      () => !!page.bundle(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(page.conflict()).toBe(false);
    expect(page.error()).toBe('');
    expect(el.textContent).not.toContain('Someone saved a newer version');
    expect(page.draft().title).toBe('Typed title');
    expect(el.querySelector('.cform')).not.toBeNull();
    expect(api.edit).not.toHaveBeenCalled();
  });
  it('a real change is compared, and Keep what I typed saves on the newer version (I2, 25 Dec 2026)', async () => {
    const { page, api, el, fixture } = await render(undefined, 'a');
    const first = await api.get('a');
    page.setField('title', 'Typed title');
    page.typed.touch();
    const theirs = structuredClone(first);
    theirs.advisory.version = 5;
    theirs.advisory.content.body = 'Their message';
    api.get.mockResolvedValue(theirs);
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    await until(
      () => !!page.latest(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(page.conflict()).toBe(true);
    click(el, 'Keep what I typed');
    await until(
      () => !!page.bundle() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(page.conflict()).toBe(false);
    expect(page.bundle()!.advisory.version).toBe(5);
    expect(page.draft()).toMatchObject({ title: 'Typed title', body: 'Their message' });
    expect(page.typed.dirty()).toBe(true);
    // Published meanwhile: its words can't change, so keeping them isn't offered.
    const live = structuredClone(theirs);
    live.advisory.version = 6;
    live.advisory.state = 'Published';
    live.advisory.published_at = new Date().toISOString();
    api.get.mockResolvedValue(live);
    await page.refreshAuthority();
    fixture.detectChanges();
    expect(page.conflict()).toBe(true);
    expect(Array.from(el.querySelectorAll('button')).map((b) => b.textContent!.trim())).not.toContain('Keep what I typed');
    expect(el.textContent).toContain('its words can’t be changed any more');
    expect(page.draft().title).toBe('Typed title');
  });
  it('a draft first saved on the New advisory page comes back from Audiences as that same draft, never as a new one (25 Dec 2026)', async () => {
    const { page, api, el, fixture } = await render();
    page['apply'](await api.get('a'));
    page.setField('title', 'Typed after the first save');
    fixture.detectChanges();
    const out = Array.from(el.querySelectorAll('a')).find((a) => a.textContent!.trim() === 'Audiences')!;
    expect(decodeURIComponent(out.getAttribute('href')!)).toContain('/audiences?back=compose/a');
    page.keepDraft();
    expect(TestBed.inject(ComposeStash).take('api:a')).toMatchObject({ draft: { title: 'Typed after the first save' } });
  });
  it('a draft saved on the New advisory page is never saved as a second one while its copy can’t be read (I45)', async () => {
    const { page, api } = await render();
    page.setField('title', 'Typed title');
    page.currentId.set('a');
    api.get.mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    await page.save();
    expect(api.create).not.toHaveBeenCalled();
    expect(page.error()).toContain('What you typed is kept');
    expect(page.draft().title).toBe('Typed title');
  });
  it('turns the provider sentence into two chips and the long paragraph into an "i"', async () => {
    const { el } = await render();
    expect(Array.from(el.querySelectorAll('.chead .pchips .pill')).map((p) => p.textContent)).toEqual([
      'Text messages not connected yet',
      'Push goes out at publication, if advisory push is on',
    ]);
    expect(el.textContent).not.toContain('Push and text messages: text messages');
    const why = el.querySelector('.cfhead .why')!;
    expect(why.childNodes[0].textContent).toBe('Saving doesn’t publish or send.');
    expect(why.querySelector('app-info .i')!.getAttribute('aria-label')).toBe('About Saving a draft');
    expect(why.querySelector('app-info .tip p')!.textContent).toContain('invalidate review and approval');
  });
  it('owner, 13 Dec 2026: three sections, without the staff-only sources residents never see', async () => {
    const { el, page, fixture } = await render();
    // Owner's pick (14 Dec 2026): the parts are always open, under plain headings; Audience and time needs none, as its
    // two fields name themselves.
    const secs = Array.from(el.querySelectorAll('.cform .csec'));
    expect(secs.map((s) => s.querySelector('h3')?.textContent ?? '')).toEqual(['Message', '', 'Push and SMS text']);
    expect(el.querySelectorAll('.cform details.csec').length).toBe(0);
    expect(el.querySelector('.cform')!.textContent).not.toContain('Filled from the title and message');
    const fields = Array.from(el.querySelectorAll('.cform label.field')).map(fieldName);
    expect(fields).not.toContain('Authoritative body');
    // Final run (11 Dec 2026): the app now shows the level as a coloured label on the advisory's row and page, so the
    // field says so (and the preview shows it, as the app does).
    const severity = Array.from(el.querySelectorAll('.cform label.field')).find((l) => fieldName(l) === 'Severity')!;
    // E2E (11 Dec 2026): the "i" sits on its name's line (span.named), not on a line of its own above the select.
    expect(severity.querySelector(':scope > .named > app-info')).not.toBeNull();
    expect(severity.querySelector(':scope > app-info')).toBeNull();
    expect(severity.querySelector('app-info .i')!.getAttribute('aria-label')).toBe('About Severity');
    expect(severity.querySelector('app-info .tip p')!.textContent).toContain('Residents see the level as a coloured label');
    expect(severity.querySelector('app-info .tip p')!.textContent).not.toContain('don’t see the severity word');
    for (const f of [
      'Title',
      'Advisory office',
      'Severity',
      'Message text',
      'What to do (Optional)',
      'Available assistance (Optional)',
      'Issued by',
      'Audience',
      'Issue and expiry',
    ])
      expect(fields).toContain(f);
    // UI audit (Kim, 21 Dec 2026): the push and SMS text fold into one line until Edit push and SMS opens them.
    expect(fields).not.toContain('Push text');
    expect(el.querySelector('.cform .cpush')!.textContent).toContain('filled in from the title and message');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.cform .cpush button'))
      .find((b) => b.textContent!.includes('Edit push and SMS'))!
      .click();
    fixture.detectChanges();
    const opened = Array.from(el.querySelectorAll('.cform label.field')).map(fieldName);
    expect(opened).toContain('Push text');
    expect(opened).toContain('SMS text');
    for (const gone of ['Optional HTTPS source reference', 'How you confirmed who issued it', 'Assistance verification source'])
      expect(fields).not.toContain(gone);
    expect(page.draft()).not.toHaveProperty('authority_source');
    expect(page.draft()).not.toHaveProperty('assistance_source');
    // The push and SMS text follow the title and message until staff change them; then they stay as typed.
    page.setField('title', 'Sample flood watch');
    page.setField('body', 'Sample river level rising.');
    expect([page.draft().push_text, page.draft().sms_text]).toEqual([
      'Sample river level rising.',
      'Sample flood watch: Sample river level rising.',
    ]);
    page.setField('sms_text', 'Sample short SMS');
    page.setField('body', 'Sample river level still rising.');
    expect([page.draft().push_text, page.draft().sms_text]).toEqual(['Sample river level still rising.', 'Sample short SMS']);
    fixture.detectChanges();
  });
  it('DR-57: a ready-made draft for each hazard and level fills an empty message, editable; it never replaces typed text', async () => {
    const { el, page, fixture } = await render();
    const pick = el.querySelector<HTMLSelectElement>('.starter select')!;
    expect(pick.closest('label')!.textContent).toContain('Start from a ready-made draft');
    const groups = Array.from(pick.querySelectorAll('optgroup')).map((g) => g.getAttribute('label'));
    expect(groups).toContain('Typhoon');
    expect(groups).toContain('Heavy rain and flooding');
    expect(groups).toContain('Earthquake');
    expect(Array.from(pick.querySelectorAll('option')).some((o) => o.textContent === 'Safe to return')).toBe(true);
    pick.value = 'typhoon-2';
    pick.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const d = page.draft();
    expect(d.level).toBe('warning');
    expect(d.title).toBe('Signal No. 2 over Milagros: prepare to evacuate');
    expect(d.body).toContain('62 to 88 km/h');
    expect(d.protective_action).toContain('go-bag');
    // The push and SMS follow the message, as when it is typed.
    expect(d.sms_text).toBe(d.title + ': ' + d.body);
    expect(el.querySelector('.starter .why')!.textContent).toContain('Started from: Typhoon, Signal no. 2');
    // Every draft is plain and within the boxes' limits.
    for (const x of ADVISORY_DRAFTS) {
      expect(x.title.length).toBeLessThanOrEqual(140);
      expect(x.body.length).toBeLessThanOrEqual(1000);
      expect(x.protective_action.length).toBeLessThanOrEqual(2000);
      expect(x.assistance.length).toBeLessThanOrEqual(1000);
    }
    TestBed.resetTestingModule();
    const typed = await render();
    typed.page.setField('title', 'Sample flood watch');
    typed.fixture.detectChanges();
    expect(typed.el.querySelector<HTMLSelectElement>('.starter select')!.disabled).toBe(true);
    expect(typed.el.querySelector('.starter .why')!.textContent).toContain('Only for an empty title and message');
    typed.page.useStarter('rain-red');
    expect(typed.page.draft().title).toBe('Sample flood watch');
  });
  it('owner, 14 Dec 2026: What to do is optional, so it carries no asterisk; the form lists no save checklist', async () => {
    const { el } = await render();
    const field = Array.from(el.querySelectorAll('.cform label.field')).find((l) => fieldName(l) === 'What to do (Optional)')!;
    expect(field.querySelector('.req-mark')).toBeNull();
    expect(field.querySelector('textarea')!.getAttribute('aria-required')).toBeNull();
    expect(el.querySelector('.pneed')).toBeNull();
  });
  it('owner, 14 Dec 2026: the title beside the severity, then the office and Issued by as equal halves; Issued by follows the office', async () => {
    const { el, page, fixture } = await render();
    const row = el.querySelector('.gmsg')!;
    expect(Array.from(row.children).map(fieldName)).toEqual(['Title', 'Severity', 'Advisory office', 'Issued by']);
    expect(getComputedStyle(row).display).toBe('grid');
    // Issued by is filled from the office until staff change it.
    page.setField('office_id', 'o1');
    fixture.detectChanges();
    expect(page.draft().authority).toBe('Sample office');
    expect(row.querySelector('input.auto')).not.toBeNull();
    page.setField('authority', 'Sample issuer');
    page.setField('office_id', '');
    expect(page.draft().authority).toBe('Sample issuer');
  });
  it('owner, 14 Dec 2026: Audience opens a card with the whole municipality or a checklist, and Audiences moves to the header', async () => {
    const { el, page, fixture } = await render();
    const pick = () => el.querySelector<HTMLButtonElement>('.pick.aud')!;
    expect(pick().textContent!.trim()).toBe('Choose communities');
    expect(pick().getAttribute('aria-required')).toBe('true');
    // No "Add community" or "Manage audiences" in the section; the Audiences page stays one click away in the header.
    const sec = el.querySelectorAll('.cform .csec')[1];
    expect(sec.textContent).not.toContain('Add community');
    expect(sec.textContent).not.toContain('Manage audiences');
    expect(sec.querySelector('select, input[type=datetime-local]')).toBeNull();
    expect(Array.from(el.querySelectorAll('.chead nav a')).map((a) => a.textContent!.trim())).toContain('Audiences');
    expect(el.querySelector('#cf-aud')).toBeNull();
    pick().click();
    fixture.detectChanges();
    expect(pick().getAttribute('aria-expanded')).toBe('true');
    const card = el.querySelector('#cf-aud')!;
    expect(card.getAttribute('role')).toBe('dialog');
    expect(Array.from(card.querySelectorAll('.popopt b')).map((b) => b.textContent)).toEqual([
      'Whole municipality',
      'Selected communities',
    ]);
    const boxes = () => Array.from(el.querySelectorAll<HTMLInputElement>('#cf-communities input[type=checkbox]'));
    expect(boxes().length).toBe(3); // "All communities" and the two communities
    page.chooseCommunity('c2', true);
    fixture.detectChanges();
    expect(pick().textContent!.trim()).toBe('Sample Bacolod community · up to 3 residents');
    // "All communities" ticks every community the page read; unticking it clears them.
    page.chooseAll(true);
    fixture.detectChanges();
    expect(page.draft().community_ids).toEqual(['c2', 'c1']);
    expect(boxes()[0].checked).toBe(true);
    expect(pick().textContent!.trim()).toBe('All 2 communities · up to 4 residents: Sample Bacolod community, Sample Tawad community');
    page.chooseCommunity('c1', false);
    fixture.detectChanges();
    expect(boxes()[0].checked).toBe(false);
    page.chooseAll(false);
    expect(page.draft().community_ids).toEqual([]);
    // The whole municipality hides the checklist and clears the ticks.
    page.chooseCommunity('c1', true);
    page.pickAudience('municipality_public');
    fixture.detectChanges();
    expect(page.draft()).toMatchObject({ audience: 'municipality_public', community_ids: [] });
    expect(el.querySelector('#cf-communities')).toBeNull();
    expect(pick().textContent!.trim()).toBe('Whole municipality, including guests');
    click(el, 'Done');
    fixture.detectChanges();
    expect(el.querySelector('#cf-aud')).toBeNull();
  });
  it('25 Dec 2026: "All communities" leaves out the ones no advisory can be approved with, and a ticked one is said at once', async () => {
    const { el, page, fixture } = await render();
    const off = [
      { ...community('c3', 'Sample old list', 4), active: false },
      { ...community('c4', 'Sample coast', 2), provenance: { expires_at: '2020-01-01T00:00:00Z' } },
    ];
    page.communities.update((list) => [...list, ...(off as unknown as typeof list)]);
    page.toggleAudience();
    page.chooseAll(true);
    fixture.detectChanges();
    expect(page.draft().community_ids).toEqual(['c1', 'c2']);
    const all = el.querySelector('#cf-communities .pall')!;
    expect(all.querySelector('input')!.checked).toBe(true);
    expect(all.textContent).toContain('Leaves out 2 that can’t be used now');
    // Two of four are ticked, so the field doesn't say "All".
    expect(el.querySelector('.pick.aud')!.textContent!.trim()).toMatch(/^2 communities · up to 4 residents/);
    expect(el.querySelector('#cf-off')).toBeNull();
    page.chooseCommunity('c3', true);
    page.chooseCommunity('c4', true);
    fixture.detectChanges();
    expect(el.querySelector('#cf-off')!.textContent).toBe(
      'The advisory can’t be approved with Sample old list (switched off), Sample coast (check ran out). Untick them, or put them right under Audiences first.',
    );
  });
  it('27 Dec 2026: an audience of another office is said while it is ticked, and "All communities" leaves it out', async () => {
    const { el, page, fixture } = await render();
    const office = page.draft().office_id;
    page.context.update((c) => ({ ...c!, offices: [...c!.offices, { id: 'other', name: 'Sample Health Office' } as never] }));
    page.communities.update((list) => [
      ...list,
      { ...community('c5', 'Sample ridge', 3), office_id: 'other' } as unknown as (typeof list)[0],
    ]);
    expect(office).toBeTruthy();
    page.toggleAudience();
    page.chooseAll(true);
    fixture.detectChanges();
    expect(page.draft().community_ids).toEqual(['c1', 'c2']);
    expect(el.querySelector('#cf-off')).toBeNull();
    expect(el.querySelector('#cf-communities')!.textContent).toContain('· of Sample Health Office');
    page.chooseCommunity('c5', true);
    fixture.detectChanges();
    expect(el.querySelector('#cf-off')!.textContent).toBe(
      'Sample ridge belongs to Sample Health Office. An advisory can only go to audiences of its own office: change the Advisory office, or untick it.',
    );
    page.setField('office_id', 'other');
    page.setField('community_ids', ['c5']);
    fixture.detectChanges();
    expect(el.querySelector('#cf-off')).toBeNull();
  });
  it('owner, 14 Dec 2026: the issue and expiry are one field whose card picks the range, its times and a quick length', async () => {
    const { el, page, fixture } = await render();
    page.setField('issued_at', '2026-12-18T02:00:00.000Z'); // 10:00 AM in Manila
    page.setField('expires_at', '2026-12-19T02:00:00.000Z');
    fixture.detectChanges();
    const pick = () => el.querySelector<HTMLButtonElement>('.pick.when')!;
    expect(pick().textContent!.trim()).toMatch(/^18 Dec( 2026)?, 10:00 AM to 19 Dec( 2026)?, 10:00 AM · 1 day$/);
    pick().click();
    fixture.detectChanges();
    expect(el.querySelector('#cf-when .calhead b')!.textContent).toBe('December 2026');
    const day = (n: number) =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('#cf-when .cday')).find((b) => b.textContent!.trim() === String(n))!;
    expect(day(18).classList).toContain('start');
    expect(day(19).classList).toContain('end');
    // The first day picked moves the start and keeps the length; the next is the expiry day.
    day(20).click();
    fixture.detectChanges();
    expect([page.draft().issued_at, page.draft().expires_at]).toEqual(['2026-12-20T02:00:00.000Z', '2026-12-21T02:00:00.000Z']);
    day(23).click();
    fixture.detectChanges();
    expect(page.draft().expires_at).toBe('2026-12-23T02:00:00.000Z');
    expect(day(21).classList).toContain('in');
    page.setRangeTime('end', '18:30');
    expect(page.draft().expires_at).toBe('2026-12-23T10:30:00.000Z');
    click(el, '6 hours');
    fixture.detectChanges();
    expect(page.draft().expires_at).toBe('2026-12-20T08:00:00.000Z');
    expect(el.querySelector('#cf-when .cpbtn.on')!.textContent).toBe('6 hours');
    page.setRangeTime('end', '09:00');
    fixture.detectChanges();
    expect(el.querySelector('#cf-when .note.warn')!.textContent).toBe('The expiry has to be after the issue time.');
    expect(pick().classList).toContain('bad');
    page.shiftMonth(1);
    fixture.detectChanges();
    expect(el.querySelector('#cf-when .calhead b')!.textContent).toBe('January 2027');
  });
  it('owner, 14 Dec 2026: asks for a correction reason only once a review or approval is recorded, the only time save() sends one', async () => {
    const fresh = await render();
    expect(fresh.el.querySelector('.cfoot textarea')).toBeNull();
    expect(fresh.el.querySelector('.cfoot .cfbtns')!.textContent!.trim()).toBe('CancelSave draft');
    TestBed.resetTestingModule();
    const editing = await render(undefined, 'a');
    expect(editing.el.querySelector('.cfoot textarea')).toBeNull();
    editing.api.edit.mockResolvedValue(editing.page.bundle());
    for (const [k, v] of [
      ['title', 'Sample advisory'],
      ['office_id', 'o1'],
      ['body', 'Sample message.'],
    ] as const)
      editing.page.setField(k, v);
    editing.page.reason.set('Sample reason');
    await editing.page.save();
    expect(editing.api.edit.mock.calls[0][1]).not.toHaveProperty('reason');
    editing.page.bundle.update((b) => b && { ...b, advisory: { ...b.advisory, review: { source: null } as never } });
    editing.fixture.detectChanges();
    expect(editing.el.querySelector('.cfoot label')!.textContent).toContain('Correction reason');
  });
  it('test matrix B5.2: Save draft with empty boxes names them as the form does, turns them red and sends nothing', async () => {
    const { page, api, fixture, el } = await render();
    page.setField('office_id', '');
    page.setField('authority', '');
    await page.save();
    expect(api.create).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Title, Advisory office, Issued by, Message text. Nothing was saved.');
    fixture.detectChanges();
    expect(el.querySelectorAll('[aria-invalid=true]')).toHaveLength(4);
    page.setField('office_id', 'o1');
    expect(page.draft().authority).toBe('Sample office');
    expect([...page.draftBad()]).toEqual(['title', 'body']);
  });
  it('25 Dec 2026: Save draft at the end of the form takes the reader up to the line that names the empty box, at every press', async () => {
    const { page, api, fixture, el } = await render();
    page.setField('title', 'Sample title');
    page.setField('body', 'Sample body.');
    page.setField('authority', '');
    fixture.detectChanges();
    const save = Array.from(el.querySelectorAll<HTMLButtonElement>('.cfoot button')).find((b) => b.textContent!.includes('Save draft'))!;
    for (const press of ['first', 'second']) {
      save.focus();
      save.click();
      await until(
        () => document.activeElement === el.querySelector('p[role=alert]'),
        () => fixture.detectChanges(),
      );
      expect(document.activeElement!.textContent, press).toBe('Fill in the boxes in red: Issued by. Nothing was saved.');
    }
    expect(api.create).not.toHaveBeenCalled();
  });
  it('test matrix B5.5: a title filled in from a disaster or barangay page also fills the SMS text', async () => {
    const { page } = await render();
    page.draft.set(emptyAlertContent());
    (page['route'].snapshot as { queryParamMap?: unknown }).queryParamMap = convertToParamMap({ disaster: 'Typhoon Carina' });
    page.prefillFromBarangay(page.context()!);
    page.setField('body', 'Stay indoors.');
    expect(page.draft().title).toBe('Typhoon Carina advisory');
    expect(page.draft().push_text).toBe('Stay indoors.');
    expect(page.draft().sms_text).toBe('Typhoon Carina advisory: Stay indoors.');
  });
  it('previews the draft from its own values only, as the app lays it out, and calls nothing', async () => {
    const { el, page, fixture, api } = await render();
    page.setField('title', 'Sample exercise — example only');
    page.setField('authority', 'Sample authority');
    page.setField('body', 'Sample body.');
    page.setField('protective_action', 'Sample action.');
    page.setField('assistance', 'Sample assistance.');
    page.setField('push_text', 'Sample push.');
    page.setField('sms_text', 'Sample SMS.');
    page.chooseCommunity('c1', true);
    page.chooseCommunity('c2', true);
    fixture.detectChanges();
    const calls = () => Object.values(api).reduce((n, f) => n + f.mock.calls.length, 0);
    const before = calls();
    const phone = () => el.querySelector('.cprev .phone')!.textContent!;
    expect(phone()).toContain('Advisory');
    expect(phone()).toContain('Sample exercise — example only');
    // Owner (14 Dec 2026): the preview matches the app's advisory page: the area without a prefix, the source in a closed
    // "Source and authority" fold under the card, the two tinted panels, Issued and Expires tiles, the feed note, the 911 button.
    // Section 4 (Kim, 19 Dec 2026): a resident sees only the community they are in (be alerts/service.ts publicDto), so
    // the phone shows one, and a note under it says each resident sees their own.
    expect(phone()).toContain('Sample Bacolod community');
    expect(phone()).not.toContain('Sample Tawad community');
    expect(el.querySelector('.cprev .pcap')!.textContent).toBe(
      'Shown for a resident of Sample Bacolod community. Each resident sees only their own community.',
    );
    expect(phone()).not.toContain('Affected area');
    expect(el.querySelector('.cprev .phone .phead .pstate')!.textContent).toBe('Current');
    const fold = el.querySelector<HTMLDetailsElement>('.cprev .phone details.pfold')!;
    expect(fold.open).toBe(false);
    expect(fold.textContent).toContain('Source and authority');
    expect(fold.textContent).toContain('FromSample authority');
    expect(el.querySelector('.cprev .phone .ppanel.act')!.textContent).toContain('What to doSample action.');
    expect(el.querySelector('.cprev .phone .ppanel.help')!.textContent).toContain('Available assistanceSample assistance.');
    expect(phone()).toContain('An unavailable or empty feed does not mean there is no danger.');
    expect(el.querySelector('.cprev .phone .p911')!.textContent).toContain('Emergency · Call 911');
    // Final run (11 Dec 2026): the level as the app's tinted label (Info grey, Warning gold, Danger red).
    const level = () => el.querySelector('.cprev .phone .plv')!;
    expect(level().textContent).toBe('Info');
    expect(level().classList).toContain('tone-slate');
    page.setField('level', 'danger');
    fixture.detectChanges();
    expect(level().textContent).toBe('Danger');
    expect(level().classList).toContain('tone-rose');
    expect(el.querySelector('.cprev .phone a')).toBeNull();
    // Owner (14 Dec 2026): the shared phone's tabs are In the app, Lock screen and SMS.
    click(el, 'Lock screen');
    fixture.detectChanges();
    // Section 4 (Kim, 19 Dec 2026): the phone notification carries the title and the message (be alerts/push.ts
    // advisoryNotice), not the push text.
    expect(phone()).toContain('Sample body.');
    expect(phone()).not.toContain('Sample push.');
    click(el, 'SMS');
    fixture.detectChanges();
    expect(phone()).toContain('Sample SMS.');
    click(el, 'In the app');
    page.setAudience('municipality_public');
    fixture.detectChanges();
    expect(phone()).toContain('Municipality-wide public advisory');
    // Before the issue time the app reads "Not yet in effect" and swaps the two panels for a note.
    page.setField('issued_at', new Date(Date.now() + 86_400_000).toISOString());
    fixture.detectChanges();
    expect(el.querySelector('.cprev .phone .phead')!.classList).toContain('later');
    expect(el.querySelector('.cprev .phone .pstate')!.textContent).toBe('Not yet in effect');
    expect(el.querySelector('.cprev .phone .ppanel')).toBeNull();
    expect(phone()).toContain('Protective actions from this message are not presented as current.');
    expect(calls()).toBe(before);
  });
  it('final run (11 Dec 2026): says how many of a chosen audience need a new check, never "checked" then', async () => {
    const { el, page, fixture, api } = await render();
    const members = vi.fn().mockResolvedValue({ items: [{ user_id: 'u1', current: false }], next_cursor: null, total: 1 });
    Object.assign(api, { members });
    page.chooseCommunity('c1', true);
    await until(() => page.staleMembers()['c1'] === 1);
    fixture.detectChanges();
    expect(members).toHaveBeenCalledWith('c1', undefined, expect.anything());
    expect(el.querySelector('#cf-stale')!.textContent).toBe(
      "1 resident in Sample Tawad community needs a new check under Audiences; the advisory doesn't reach that resident until then.",
    );
    const valid = (id: string) => ({ ...page.communities().find((c) => c.id === id)!, provenance: { expires_at: '2999-01-01T00:00:00Z' } });
    expect(page.communityCheck(valid('c1') as never)).toBe('1 needs a new check');
    // Not read (and no advisory audience to count from): the list's own check, not a claim about its members.
    expect(page.communityCheck(valid('c2') as never)).toBe('list checked');
    members.mockResolvedValue({ items: [{ user_id: 'u2', current: true }], next_cursor: null, total: 1 });
    page.chooseCommunity('c2', true);
    await until(() => page.staleMembers()['c2'] === 0);
    expect(page.communityCheck(valid('c2') as never)).toBe('checked');
  });
  it('locks the fields without Edit advisory, as before', async () => {
    const { el } = await render(['View']);
    expect(el.querySelector<HTMLFieldSetElement>('.cform fieldset.csecs')!.disabled).toBe(true);
  });
});

describe('Owner’s pick (14 Dec 2026): an advisory on one screen', () => {
  const HOUR = 3_600_000;
  const review = (at: number) => ({
    content_revision: 1,
    audience_fingerprint: 'f',
    checks: { audience: true, action: true, equivalence: true },
    source: 'Sample desk review',
    actor_user_id: 'u',
    acting_person_id: 'p',
    recorded_at: new Date(at).toISOString(),
  });
  async function render(
    extra: Record<string, unknown> = {},
    actions = ['View', 'Review advisory', 'Approve advisory', 'Publish', 'Send advisory'],
    audience: Record<string, unknown> = {},
    entry: Record<string, unknown> = {},
    view = 'review',
    more: Record<string, unknown> = {},
  ) {
    const current = signal(actor(actions));
    const now = Date.now();
    const advisory = {
      ...bundle().advisory,
      id: 'a',
      office_id: 'o1',
      state: 'Draft',
      content_revision: 1,
      review: null,
      approval: null,
      published_at: null,
      publication: null,
      withdrawal_reason: null,
      superseded_by: null,
      content: {
        ...emptyAlertContent(),
        title: 'Sample flood watch',
        authority: 'Sample authority',
        body: 'Sample body.',
        protective_action: 'Sample action.',
        assistance: 'Sample assistance.',
        authority_source: 'Sample call log',
        assistance_source: 'Sample desk',
        issued_at: new Date(now - HOUR).toISOString(),
        expires_at: new Date(now + HOUR).toISOString(),
      },
      ...extra,
    };
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [],
        provider: 'unavailable',
        server_time: new Date(now).toISOString(),
        notice: '',
      }),
      communities: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      get: vi.fn().mockResolvedValue({
        ...bundle(),
        approval_current: false,
        advisory,
        audience: { ...bundle().audience, fingerprint: 'f', ...audience },
        provider: { state: 'unavailable', delivery_proven: false },
        outreach: [],
        server_time: new Date(now).toISOString(),
        ...more,
      }),
      history: vi.fn().mockResolvedValue({
        items: [
          {
            id: 'h1',
            action: 'published',
            reason: 'Sample reason',
            recorded_at: new Date(now).toISOString(),
            snapshot: advisory,
            ...entry,
          },
        ],
        next_cursor: null,
        withheld_scopes: false,
      }),
      tasks: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      deliveries: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({ id: 'a' })) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () =>
        !fixture.componentInstance.busy() &&
        fixture.componentInstance.history().length === 1 &&
        (view === 'review' ? !!el.querySelector('.rvside') : !!el.querySelector('app-page-parts')),
      () => fixture.detectChanges(),
    );
    return { fixture, el, page: fixture.componentInstance, api };
  }
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  /** 28 Dec 2026: the page names who can. Without the server’s names, in roles. */
  const WHO = 'Who can approve it: the MDRRMO head, or a Super Admin who didn’t write it.';
  const fold = (el: HTMLElement, id: string) => {
    const d = el.querySelector<HTMLDetailsElement>('#' + id)!;
    d.open = true;
    return d;
  };

  it('owner’s pick (14 Dec 2026): one screen; the title with its stage and facts, the message and its cards, the next step beside it', async () => {
    const { el, fixture, page } = await render();
    expect(el.querySelector('app-page-parts')).toBeNull();
    expect(el.querySelector('header.hero')).toBeNull();
    expect(text(el.querySelector('header.rvhead h1'))).toBe('Sample flood watch');
    expect(text(el.querySelector('.rvtitle .pill'))).toBe('Draft · not published');
    const chips = Array.from(el.querySelectorAll('.rvhead .pchips .pill')).map((c) => text(c));
    expect(chips).toContain('Sample office');
    expect(chips).toContain(page.audienceChip(page.bundle()!.advisory.content));
    expect(page.audienceChip({ ...page.bundle()!.advisory.content, audience: 'municipality_public' })).toBe('Whole municipality');
    expect(Array.from(el.querySelectorAll('.rvhead nav a')).map((a) => text(a))).toContain('Coverage & outreach');
    expect(Array.from(el.querySelectorAll('.rvmsg .acard h3')).map((h) => text(h))).toEqual(['What to do', 'Available assistance']);
    // What to do is optional; an advisory without one shows no empty card.
    page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, content: { ...b!.advisory.content, protective_action: null } } }));
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.rvmsg .acard h3')).map((h) => text(h))).toEqual(['Available assistance']);
    expect(Array.from(el.querySelectorAll('.rvstat li span')).map((x) => text(x))).toEqual(['Audience lists', 'Push', 'Texts']);
    // The delivery log and the history fold to one line each.
    const folds = Array.from(el.querySelectorAll<HTMLDetailsElement>('.rvfold'));
    expect(folds.map((d) => text(d.querySelector('summary b')))).toEqual(['Delivery log', 'Advisory history', 'Withdraw or replace']);
    // Owner (14 Dec 2026): the history is open, so the page beside the phone has no empty space; the others stay folded.
    expect(folds.map((d) => d.open)).toEqual([false, true, false]);
    expect(text(folds[0].querySelector('summary span'))).toBe('No sends yet');
    expect(text(folds[1].querySelector('summary span'))).toBe('1 entry');
    // No evidence source or publication reason to type.
    expect(el.querySelectorAll('.rvside textarea, .rvside input:not([type=checkbox])').length).toBe(0);
    // Owner (14 Dec 2026): what residents get on a phone beside the page (a draft is not yet in effect), and whether it got
    // through, moved here from the board.
    expect(text(el.querySelector('#rvp-h'))).toBe('What residents get');
    expect(text(el.querySelector('.rvphone .pstate'))).toBe('Not yet in effect');
    expect(Array.from(el.querySelectorAll('.rvphone .pvtabs button')).map((b) => text(b))).toEqual(['In the app', 'Lock screen', 'SMS']);
    expect(el.querySelector('.rvphone a')).toBeNull();
    expect(text(el.querySelector('#rvr-h'))).toBe('Did it get through?');
    // Its back link falls back to the Advisories & alerts list (Advisory operations is folded into it).
    expect(text(el.querySelector('a.rvback'))).toBe('‹ Advisories & alerts');
    expect(el.querySelector('a.rvback')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts');
  });

  it('one confirmation for review and approval: Approve waits for the tick, then reviews and approves', async () => {
    const { el, fixture, page } = await render();
    expect(Array.from(el.querySelectorAll('.rvstep')).map((x) => x.className.replace('rvstep', '').trim())).toEqual(['now', '']);
    const btn = () => el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!;
    expect(text(btn())).toBe('Approve');
    expect(btn().disabled).toBe(true);
    expect(text(el.querySelector('.rvtick'))).toBe('I checked the audience, the wording, and when it starts and ends');
    page.confirm(true);
    fixture.detectChanges();
    expect(btn().disabled).toBe(false);
    expect(page.checks()).toEqual({ audience: true, action: true, equivalence: true });
    const calls: boolean[] = [];
    vi.spyOn(page, 'review').mockImplementation(async (approve = false) => {
      calls.push(approve);
      if (!approve)
        page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, state: 'In_review', review: review(Date.now()) as never } }));
    });
    await page.signOff();
    expect(calls).toEqual([false, true]);
    // Withdraw and Replace stay one click away.
    expect(el.querySelector<HTMLDetailsElement>('#rv-more')!.open).toBe(false);
    page.more.set(true);
    fixture.detectChanges();
    expect(el.querySelector<HTMLDetailsElement>('#rv-more')!.open).toBe(true);
    expect(Array.from(el.querySelectorAll('#rv-more button')).map((b) => text(b))).toEqual([
      'Withdraw advisory',
      'Replace with the chosen advisory',
    ]);
  });

  it('without Approve advisory, the button reads Mark reviewed, and once reviewed it says who approves', async () => {
    const fresh = await render({}, ['View', 'Review advisory', 'Publish']);
    expect(text(fresh.el.querySelector('.rvside .rvbtn'))).toBe('Mark reviewed');
    TestBed.resetTestingModule();
    const reviewed = await render({ state: 'In_review', review: review(Date.now()) }, ['View', 'Review advisory', 'Publish']);
    expect(reviewed.el.querySelector('.rvtick')).toBeNull();
    expect(text(reviewed.el.querySelector('#signoff-reason'))).toBe('Reviewed. Someone else approves it next. ' + WHO);
  });

  it('live test 24 Dec 2026 (B5.12): the writer is not offered Approve; Mark reviewed says before the press that someone else approves', async () => {
    const mine = await render({}, undefined, {}, {}, 'review', { written_by_me: true });
    expect(mine.page.canApprove()).toBe(false);
    expect(text(mine.el.querySelector('.rvside .rvbtn'))).toBe('Mark reviewed');
    expect(text(mine.el.querySelector('#signoff-mine'))).toBe(
      'Someone else approves what you wrote. You can still check it first: press Mark reviewed. ' + WHO,
    );
    expect(mine.el.querySelector('.rvside .rvbtn')!.getAttribute('aria-describedby')).toBe('signoff-mine');
    mine.page.confirm(true);
    mine.fixture.detectChanges();
    expect(mine.el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!.disabled).toBe(false);
    const calls: boolean[] = [];
    vi.spyOn(mine.page, 'review').mockImplementation(async (approve = false) => {
      calls.push(approve);
    });
    await mine.page.signOff();
    // Only the review is sent: never an approval the server would refuse.
    expect(calls).toEqual([false]);
    TestBed.resetTestingModule();
    const reviewed = await render({ state: 'In_review', review: review(Date.now()) }, undefined, {}, {}, 'review', { written_by_me: true });
    expect(reviewed.el.querySelector('.rvtick')).toBeNull();
    expect(text(reviewed.el.querySelector('#signoff-reason'))).toBe('Reviewed. Someone else approves what you wrote. ' + WHO);
    TestBed.resetTestingModule();
    // An older server sends no written_by_me: with nobody named as the writer, Approve shows as before.
    const old = await render();
    expect(text(old.el.querySelector('.rvside .rvbtn'))).toBe('Approve');
    expect(old.el.querySelector('#signoff-mine')).toBeNull();
  });

  describe('a server that does not say who wrote it (25 Dec 2026): the history does, so nobody approves their own advisory', () => {
    const button = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!;
    /** One history entry: what was done, by whom, and which wording it left. */
    const entry = (action: string, by: string, content_revision = 1) => ({
      id: action + '-' + by + '-' + content_revision,
      action,
      reason: '',
      acting_person_id: by,
      recorded_at: new Date().toISOString(),
      snapshot: { content_revision, content: emptyAlertContent() },
    });

    it('whoever wrote it can review it and never approve it, also once it is reviewed', async () => {
      const { el, page, fixture } = await render({}, undefined, {}, { action: 'create', acting_person_id: 'staff' });
      expect(text(button(el))).toBe('Mark reviewed');
      expect(text(el.querySelector('#signoff-mine'))).toContain('Someone else approves what you wrote.');
      page.confirm(true);
      fixture.detectChanges();
      expect(button(el).disabled).toBe(false);
      const calls: boolean[] = [];
      vi.spyOn(page, 'review').mockImplementation(async (approve = false) => {
        calls.push(approve);
        page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, state: 'In_review', review: review(Date.now()) as never } }));
      });
      await page.signOff();
      fixture.detectChanges();
      expect(calls).toEqual([false]);
      expect(button(el)).toBeNull();
      expect(text(el.querySelector('#signoff-reason'))).toContain('Someone else approves what you wrote');
    });

    it('the edit that made the current wording counts, also on a later page; an edit of an earlier wording doesn’t', async () => {
      const { el, page, fixture, api } = await render({ content_revision: 2 });
      expect(text(button(el))).toBe('Approve');
      api.history.mockImplementation(async (_id: string, cursor?: string) =>
        cursor
          ? { items: [entry('edit', 'staff', 2)], next_cursor: null, withheld_scopes: false }
          : { items: [entry('create', 'other')], next_cursor: 'later', withheld_scopes: false },
      );
      await page.supporting();
      fixture.detectChanges();
      expect(page.history()).toHaveLength(2);
      expect(text(button(el))).toBe('Mark reviewed');
      api.history.mockResolvedValue({
        items: [entry('create', 'other'), entry('edit', 'staff', 1), entry('edit', 'other', 2)],
        next_cursor: null,
        withheld_scopes: false,
      });
      await page.supporting();
      fixture.detectChanges();
      expect(text(button(el))).toBe('Approve');
      expect(page.signOffReason()).toBe('');
    });

    it('an approver who only changed it last reads why someone else approves it, and when they can again (WA3, 25 Dec 2026)', async () => {
      const last =
        'You changed this advisory last, so someone else approves it. You can approve it again after its writer saves another change.';
      const { el, page, fixture, api } = await render({ content_revision: 2 });
      const read = async (items: unknown[], state = 'Draft') => {
        const seen = state === 'In_review' ? { ...review(Date.now()), content_revision: 2 } : null;
        api.history.mockResolvedValue({ items, next_cursor: null, withheld_scopes: false });
        page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, state, review: seen } as never }));
        await page.supporting();
        fixture.detectChanges();
      };
      await read([entry('create', 'other'), entry('edit', 'staff', 2)]);
      expect(text(button(el))).toBe('Mark reviewed');
      expect(text(el.querySelector('#signoff-mine'))).toBe(last + ' You can still review it now: Mark reviewed. ' + WHO);
      await read([entry('create', 'other'), entry('edit', 'staff', 2)], 'In_review');
      expect(text(el.querySelector('#signoff-reason'))).toBe('Reviewed. ' + last + ' ' + WHO);
      // Who created it never approves it, so nothing is promised.
      await read([entry('create', 'staff'), entry('edit', 'staff', 2)]);
      expect(text(el.querySelector('#signoff-mine'))).toContain('Someone else approves what you wrote.');
      // The writer saved another change: this person can approve it again.
      page.bundle.update((b) => ({ ...b!, advisory: { ...b!.advisory, content_revision: 3 } }));
      await read([entry('create', 'other'), entry('edit', 'staff', 2), entry('edit', 'other', 3)]);
      expect(text(button(el))).toBe('Approve');
    });

    it('back after a dropped connection, Approve waits for the history; one the server can’t give never leaves the advisory stuck', async () => {
      const { el, page, fixture, api } = await render();
      page.confirm(true);
      let answer!: (r: unknown) => void, refuse!: (e: unknown) => void;
      const drop = async () => {
        api.history.mockImplementation(() => new Promise((yes, no) => ((answer = yes), (refuse = no))));
        const asked = api.history.mock.calls.length;
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
        await until(
          () => !!page.bundle() && api.history.mock.calls.length > asked,
          () => fixture.detectChanges(),
        );
        fixture.detectChanges();
      };
      await drop();
      expect(text(el.querySelector('#signoff-reason'))).toBe('Checking who wrote this advisory…');
      expect(button(el).disabled).toBe(true);
      const sent = vi.spyOn(page, 'review');
      await page.signOff();
      expect(sent).not.toHaveBeenCalled();
      answer({ items: [entry('create', 'staff')], next_cursor: null, withheld_scopes: false });
      await until(
        () => !page.signOffReason(),
        () => fixture.detectChanges(),
      );
      expect(text(button(el))).toBe('Mark reviewed');
      // Round 3 check of D5 (25 Dec 2026): this server takes the writer's own approval, so one dropped request keeps
      // Approve closed, and Try again beside the reason reads the history once more.
      await drop();
      for (const e of [new ApiError(0, 'NETWORK', 'offline'), new ApiError(503, 'HTTP_503', ''), new TypeError('network error')]) {
        refuse(e);
        await until(
          () => page.writerUnread(),
          () => fixture.detectChanges(),
        );
        fixture.detectChanges();
        expect(text(el.querySelector('#signoff-reason'))).toBe(
          'Who wrote this advisory could not be checked just now, and nobody approves their own. Try again',
        );
        expect(button(el).disabled).toBe(true);
        await page.signOff();
        expect(sent).not.toHaveBeenCalled();
        el.querySelector<HTMLButtonElement>('#signoff-reason button')!.click();
        fixture.detectChanges();
        expect(text(el.querySelector('#signoff-reason'))).toBe('Checking who wrote this advisory…');
      }
      // The server answered that it can't give the history: the advisory is never stuck.
      refuse(new ApiError(500, 'INTERNAL', 'x'));
      await until(
        () => !page.signOffReason(),
        () => fixture.detectChanges(),
      );
      expect(text(button(el))).toBe('Approve');
      expect(button(el).disabled).toBe(false);
    });

    it('an earlier reading that ends late never opens Approve while the newest one is still being read', async () => {
      const { el, page, fixture, api } = await render();
      page.confirm(true);
      const asked: { answer: (r: unknown) => void; refuse: (e: unknown) => void }[] = [];
      api.history.mockImplementation(() => new Promise((answer, refuse) => asked.push({ answer, refuse })));
      const first = page.supporting(),
        newest = page.supporting();
      expect(asked).toHaveLength(2);
      asked[0].refuse(new ApiError(0, 'NETWORK', 'offline'));
      await first;
      fixture.detectChanges();
      expect(page.signOffReason()).toBe('Checking who wrote this advisory…');
      expect(button(el).disabled).toBe(true);
      asked[1].answer({ items: [entry('create', 'staff')], next_cursor: null, withheld_scopes: false });
      await newest;
      fixture.detectChanges();
      expect(text(button(el))).toBe('Mark reviewed');
    });
  });

  it('once approved, Publish is one button with no reason to type, and asks first', async () => {
    const { el, page } = await render(
      { state: 'Approved', review: review(Date.now()), approval: review(Date.now()) },
      undefined,
      {},
      {},
      'review',
      {
        approval_current: true,
      },
    );
    expect(Array.from(el.querySelectorAll('.rvstep')).map((x) => x.className.replace('rvstep', '').trim())).toEqual(['done', 'now']);
    expect(text(el.querySelector('.rvside .rvbtn'))).toBe('Publish');
    expect(el.querySelector('.rvgrid')!.classList.contains('over')).toBe(false);
    expect(el.querySelector('.rvtick')).toBeNull();
    page.askDecision('publish');
    expect(page.error()).toBe('');
    expect(page.ask()).toBe('publish');
  });

  it('flow 04: says a follow-up is needed where residents cannot be reached, before approval too', async () => {
    const reach = {
      community_id: 'c1',
      current: true,
      known_registered_eligible: 1,
      unresolved_registered: 0,
      missing_phone: 2,
      missing_device: 0,
    };
    const { el } = await render({}, undefined, { unresolved_registered: 0, communities: [reach] });
    const note = el.querySelector('.rvside #followup-needed')!;
    expect(text(note)).toContain('Before publishing, add a follow-up for residents this advisory can');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/coverage/a?step=Follow-up');
  });

  it('a withdrawn advisory says when, by whom and why, and offers nothing that no longer applies', async () => {
    const at = Date.now(),
      published = new Date(at - 20_000).toISOString(),
      withdrawn = new Date(at).toISOString();
    const { el, page, fixture } = await render(
      {
        state: 'Withdrawn',
        review: review(at - 60_000),
        approval: review(at - 30_000),
        published_at: published,
        withdrawal_reason: 'Sample reason',
      },
      undefined,
      {},
      { action: 'withdraw', acting_person_id: 'staff', recorded_at: withdrawn },
    );
    expect(text(el.querySelector('.rvtitle .pill'))).toBe('Withdrawn');
    expect(text(el.querySelector('.rvside .ended b'))).toBe(`Withdrawn ${dateTime(withdrawn)} by you`);
    expect(text(el.querySelector('.rvside .ended'))).toContain('Reason: Sample reason');
    // Live check (26 Dec 2026): its log and history go under the message and the phone, so nothing under the phone is empty.
    expect(el.querySelector('.rvgrid')!.classList.contains('over')).toBe(true);
    expect(Array.from(el.querySelectorAll('.rvstep')).map((x) => x.className.replace('rvstep', '').trim())).toEqual(['done', 'done']);
    expect(el.querySelectorAll('.rvside button, .rvside input').length).toBe(0);
    expect(el.querySelector('.rvstat')).toBeNull();
    expect(Array.from(el.querySelectorAll('.rvhead nav a')).map((a) => text(a))).not.toContain('Edit draft');
    expect(page.sendLock()).toContain('This advisory was withdrawn');
    page.staleMembers.set({ c1: 1 });
    fixture.detectChanges();
    expect(page.staleWords(['c1'])).toBe('');
    // Asked anyway (an old tab), nothing is sent.
    const run = vi.spyOn(page, 'run');
    page.checks.set({ audience: true, action: true, equivalence: true });
    page.review(true);
    expect(run).not.toHaveBeenCalled();
    expect(page.error()).toContain('This advisory was withdrawn');
  });

  it('the bar beside "Sent at publication" is empty when it was sent to nobody, not full (30 Dec 2026)', async () => {
    const { el, page, fixture } = await render({ state: 'Withdrawn', withdrawal_reason: 'Sample reason' }, undefined, {}, {});
    const bar = () => el.querySelector<HTMLElement>('.meter .mbar i')!;
    const sentTo = (recipient_count: number) => {
      const b = page.bundle()!;
      page.bundle.set({ ...b, advisory: { ...b.advisory, publication: { recipient_count } } } as AlertBundle);
      fixture.detectChanges();
      return [text(el.querySelector('.meter .mrow')), bar().style.width];
    };
    expect(sentTo(0)).toEqual(['Sent at publication0', '0%']);
    expect(sentTo(3)).toEqual(['Sent at publication3', '100%']);
  });

  it('e2e (11 Dec 2026): the Owner "i" sits on its label’s line, as every field’s does', async () => {
    const { el } = await render({}, ['View', 'Manage advisory followup'], {}, {}, 'coverage');
    const owner = el.querySelector('select[name="followup-owner"]')!.closest('label')!;
    expect(fieldName(owner)).toBe('Owner');
    expect(owner.querySelector(':scope > .named > app-info .i')!.getAttribute('aria-label')).toBe('About Owner');
    expect(owner.querySelector(':scope > app-info')).toBeNull();
  });

  it('the delivery log opens to the channels as switches, says text messages are not connected, and lists attempts', async () => {
    const { el, fixture } = await render();
    fold(el, 'rv-log');
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.chans .chan b')).map((b) => text(b))).toEqual([
      'In-app inbox',
      'Push to phones',
      'Text messages',
    ]);
    expect(el.querySelectorAll('.chans input.switch').length).toBe(1);
    expect(text(el.querySelectorAll('.chans .chan')[2])).toContain('Not connected');
    expect(el.querySelector('.chans')!.hasAttribute('disabled')).toBe(true);
    // Sending follows publication: nothing to press before then.
    expect(el.querySelector('#rv-log .csend')).toBeNull();
  });

  it('the history opens to the locked timeline', async () => {
    const { el, fixture } = await render();
    fold(el, 'rv-history');
    fixture.detectChanges();
    expect(text(el.querySelector('#rv-history .hlist summary .hn'))).toBe('PublishedSample reason');
  });

  it('look check (25 Dec 2026): the history says in plain words what was done, the latest on top, and one press shows the rest', async () => {
    const { el, fixture, page } = await render();
    const done = [
      ['create', 'Advisory draft saved'],
      ['followup', 'Some households have no app.'],
      ['review', 'review'],
      ['approve', 'approve'],
      ['publish', 'publish'],
      ['withdraw', 'The rain has eased.'],
      ['complete_followup', 'Sourced task completion is not provider delivery: The kagawad went house to house.'],
    ];
    page.history.update(([h]) => done.map(([action, reason], i) => ({ ...h, id: 'e' + i, action, reason })));
    fixture.detectChanges();
    const lines = () => Array.from(el.querySelectorAll('#rv-history .hlist summary .hn')).map((x) => text(x));
    const newest = ['Follow-up doneThe kagawad went house to house.', 'WithdrawnThe rain has eased.', 'Published'];
    expect(lines()).toEqual(newest);
    const all = Array.from(el.querySelectorAll<HTMLButtonElement>('#rv-history button')).find((b) => text(b) === 'Show all 7 entries')!;
    all.click();
    fixture.detectChanges();
    expect(lines()).toEqual([...newest, 'Approved', 'Reviewed', 'Follow-up addedSome households have no app.', 'Draft written']);
    expect(text(el.querySelector('#rv-history'))).not.toContain('Show all');
  });
});

describe('Review & publication, flow 04 (10 Dec 2026)', () => {
  const coverage = (missing: number) =>
    ({
      community_id: 'c1',
      current: true,
      reason: null,
      known_registered_eligible: 0,
      unresolved_registered: 0,
      missing_phone: missing,
      missing_device: 0,
      muted_push: 0,
      paused_push: 0,
      provider_delivered: null,
      outreach_confirmed: false,
    }) as AlertBundle['audience']['communities'][number];
  const withAudience = (missing: number, revision = 1): AlertBundle => {
    const b = bundle();
    return {
      ...b,
      advisory: { ...b.advisory, state: 'In_review', content_revision: revision },
      audience: {
        ...b.audience,
        fingerprint: 'f1',
        known_registered_eligible: 0,
        unresolved_registered: 0,
        communities: [coverage(missing)],
      },
    } as AlertBundle;
  };
  it('keeps the three checks ticked after Record review, and clears them when the content changes', () => {
    const { page } = setup();
    const apply = (b: AlertBundle) => (page as unknown as { apply(b: AlertBundle): void }).apply(b);
    apply(withAudience(0));
    page.checks.set({ audience: true, action: true, equivalence: true });
    apply(withAudience(0));
    expect(page.checks()).toEqual({ audience: true, action: true, equivalence: true });
    apply(withAudience(0, 2));
    expect(page.checks()).toEqual({ audience: false, action: false, equivalence: false });
  });
  it('says a follow-up is needed before publishing where residents cannot be reached, and not that it can publish now', () => {
    const { page } = setup();
    const b = withAudience(2);
    page.bundle.set(b);
    expect(page.followupMissing()).toHaveLength(1);
    expect(page.nextStep('approve', b)).toContain('Before publishing, add a follow-up');
    expect(page.nextStep('approve', b)).not.toContain('You can publish it now');
    page.tasks.set([
      { community_id: 'c1', content_revision: 1, state: 'open', due_on: '2999-01-01' } as unknown as ReturnType<typeof page.tasks>[number],
    ]);
    expect(page.followupMissing()).toEqual([]);
    expect(page.nextStep('approve', b)).toBe('Approved. You can publish it now.');
  });
  it('final run (11 Dec 2026): names a follow-up set before an edit for the earlier wording, says why a new one is needed, and fills one in from it', async () => {
    const { page, api } = setup();
    const b = withAudience(2, 2);
    b.advisory.content = { ...b.advisory.content, community_ids: ['c1'] };
    page.bundle.set(b);
    page.communities.set([{ id: 'c1', name: 'Sample creekside' } as never]);
    const old = {
      id: 't1',
      community_id: 'c1',
      content_revision: 1,
      state: 'open',
      due_on: '2999-01-01',
      owner_person_id: 'staff-2',
      finding: 'Sample finding',
      action: 'Sample action',
    } as unknown as AlertTask;
    page.tasks.set([old]);
    // The server counts only a follow-up of the current content revision (alerts/service.ts publish gate).
    expect(page.followupMissing()).toEqual(['Sample creekside']);
    expect(page.taskWording(old)).toBe('Set for the earlier wording (before the latest edit); it no longer counts for publishing');
    expect(page.taskWording({ ...old, content_revision: 2 })).toBe('Set for the current wording');
    expect(page.followupNeedWords()).toBe(
      "Before publishing, add a follow-up for residents this advisory can't reach in Sample creekside. The follow-up for Sample creekside was set for the earlier wording, before the latest edit. A follow-up counts only for the wording it was set for, so the current wording needs its own.",
    );
    Object.assign(api, { owners: vi.fn().mockResolvedValue({ items: [{ person_id: 'staff-2', display_name: 'MDRRMO Staff 2' }] }) });
    page.addFollowupFor('c1');
    await until(() => page.ownersFor() === 'c1');
    expect(page.followupDraft()).toEqual({
      community_id: 'c1',
      owner_person_id: 'staff-2',
      finding: 'Sample finding',
      action: 'Sample action',
      due_on: '2999-01-01',
    });
    // Once published, nothing more is asked.
    page.bundle.set({ ...b, advisory: { ...b.advisory, published_at: new Date().toISOString() } } as AlertBundle);
    expect(page.followupNeedWords()).toBe('');
  });
  it('edge check R10 (25 Dec 2026): an open follow-up is late from the day after its due day, never a completed one', () => {
    const { page } = setup();
    page.now.set(Date.parse('2026-12-24T16:10:00Z')); // 25 Dec, 12:10 AM in Milagros
    expect(page.taskLate({ state: 'open', due_on: '2026-12-24' })).toBe(true);
    expect(page.taskLate({ state: 'open', due_on: '2026-12-25' })).toBe(false);
    expect(page.taskLate({ state: 'completed', due_on: '2026-12-01' })).toBe(false);
  });
  it('says plainly when a published advisory reached no one', () => {
    const { page } = setup();
    const b = withAudience(0);
    expect(page.nextStep('publish', b)).toBe('Published. No residents in this audience can receive it yet. See Coverage & outreach.');
    const reached = { ...b, advisory: { ...b.advisory, publication: { recipient_count: 3 } } } as AlertBundle;
    expect(page.nextStep('publish', reached)).toBe('Published in the app. Residents in its audience have it in their inbox.');
  });
  it('picks the signed-in person as the follow-up owner when listed, and sends whoever is chosen', async () => {
    const { page, api } = setup();
    Object.assign(api, {
      owners: vi.fn().mockResolvedValue({
        items: [
          { person_id: 'other', display_name: 'MDRRMO Staff 2' },
          { person_id: 'staff', display_name: 'Synthetic' },
        ],
      }),
    });
    page.bundle.set(withAudience(1));
    const run = vi.spyOn(page, 'run').mockResolvedValue(undefined);
    page.followupDraft.set({ community_id: '', owner_person_id: '', finding: 'f', action: 'a', due_on: '2999-01-01' });
    page.chooseFollowupCommunity('c1');
    await until(() => page.ownersFor() === 'c1');
    expect(page.followupDraft().owner_person_id).toBe('staff');
    page.followup();
    expect((run.mock.calls[0][2] as { owner_person_id: string }).owner_person_id).toBe('staff');
    page.setFollowupOwner('other');
    page.followup();
    expect((run.mock.calls[1][2] as { owner_person_id: string }).owner_person_id).toBe('other');
  });
});

describe('End-to-end test fixes (10 Dec 2026)', () => {
  const coverage = (over: Partial<AlertBundle['audience']['communities'][number]> = {}) =>
    ({
      community_id: 'c1',
      current: true,
      reason: null,
      known_registered_eligible: 2,
      unresolved_registered: null,
      missing_phone: 0,
      missing_device: 0,
      muted_push: 0,
      paused_push: 0,
      provider_delivered: null,
      outreach_confirmed: false,
      ...over,
    }) as AlertBundle['audience']['communities'][number];
  const reviewed = (review: { content_revision: number; audience_fingerprint: string } | null, fingerprint = 'f2'): AlertBundle => {
    const b = bundle();
    return {
      ...b,
      advisory: {
        ...b.advisory,
        state: 'In_review',
        content_revision: 3,
        office_id: 'o1',
        published_at: null,
        review: review as never,
        content: { ...b.advisory.content, title: 'Sample advisory', community_ids: ['c1'] },
      },
      audience: { ...b.audience, fingerprint, known_registered_eligible: 2, unresolved_registered: 4, communities: [coverage()] },
    } as AlertBundle;
  };

  it('bug 1: lists the follow-up owners of the chosen community, and never asks without one', async () => {
    const { page, api } = setup();
    const owners = vi.fn().mockResolvedValue({ items: [{ person_id: 'staff-2', display_name: 'MDRRMO Staff 2' }] });
    Object.assign(api, { owners });
    page.bundle.set(reviewed(null));
    page.followupDraft.set({ community_id: '', owner_person_id: '', finding: '', action: '', due_on: '' });
    page.chooseFollowupCommunity('');
    expect(owners).not.toHaveBeenCalled();
    expect(page.ownerNote()).toContain('Choose the follow-up community first');
    const run = vi.spyOn(page, 'run').mockResolvedValue(undefined);
    page.followup();
    expect(run).not.toHaveBeenCalled();
    // Final run (11 Dec 2026): the form is checked as a whole, by its labels, before anything is sent.
    expect(page.followupError()).toContain('Follow-up community: choose one.');
    page.chooseFollowupCommunity('c1');
    expect(owners).toHaveBeenCalledWith('c1', expect.anything());
    await until(() => page.ownersFor() === 'c1');
    expect(page.owners()).toEqual([{ person_id: 'staff-2', display_name: 'MDRRMO Staff 2' }]);
    // The signed-in person ('staff') isn't listed, so nobody is picked for them.
    expect(page.followupDraft().owner_person_id).toBe('');
    page.followup();
    expect(run).not.toHaveBeenCalled();
    expect(page.followupError()).toContain('Owner: choose who follows it up.');
    expect(page.followupError()).not.toContain('Follow-up community');
    page.setFollowupOwner('staff-2');
    expect(page.ownerError()).toBe('');
    page.followupDraft.update((d) => ({ ...d, finding: 'Sample finding', action: 'Sample action', due_on: '2999-01-01' }));
    page.followup();
    expect(page.followupError()).toBe('');
    expect((run.mock.calls[0][2] as { owner_person_id: string }).owner_person_id).toBe('staff-2');
  });

  it('bug 1: says when nobody can own a follow-up there, and keeps the page when the list fails', async () => {
    const { page, api } = setup();
    const owners = vi.fn().mockResolvedValue({ items: [] });
    Object.assign(api, { owners });
    page.bundle.set(reviewed(null));
    page.chooseFollowupCommunity('c1');
    await until(() => page.ownersFor() === 'c1');
    expect(page.ownerNote()).toContain('Nobody can take this follow-up yet. Ask the Super Admin');
    owners.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'Out of scope'));
    page.chooseFollowupCommunity('c1');
    await until(() => !page.ownersLoading());
    expect(page.ownerError()).toBe(describeError(new ApiError(403, 'OUT_OF_SCOPE', 'Out of scope')));
    expect(page.error()).toBe('');
    expect(page.bundle()).not.toBeNull();
  });

  it('per-community figures: each community by its own residents not reached, as the publish gate does', () => {
    const { page } = setup();
    page.context.set({
      offices: [],
      barangays: [
        { id: 'b1', name: 'Tawad' },
        { id: 'b2', name: 'Bacolod' },
      ],
      provider: 'unavailable',
      server_time: '',
      notice: '',
    });
    page.communities.set([
      { id: 'c1', name: 'Sample creekside', barangay_id: 'b1' } as never,
      { id: 'c2', name: 'Sample hillside', barangay_id: 'b2' } as never,
    ]);
    const b = reviewed(null);
    b.advisory.content.community_ids = ['c1', 'c2'];
    b.audience.communities = [
      coverage({ community_id: 'c1', unresolved_registered: 3 }),
      coverage({ community_id: 'c2', unresolved_registered: 0, known_registered_eligible: 1 }),
    ];
    page.bundle.set(b);
    expect(page.followupMissing()).toEqual(['Sample creekside']);
    expect(page.coverageWords(b.audience.communities[0])).toBe(
      '2 residents with the app in this audience · 3 residents with the app in Barangay Tawad not reached',
    );
    expect(page.coverageWords(b.audience.communities[1])).toBe(
      '1 resident with the app in this audience · every resident with the app in Barangay Bacolod is reached',
    );
    // An older server sends null per community: its gate used the advisory's total.
    page.bundle.set({ ...b, audience: { ...b.audience, communities: [coverage({ community_id: 'c2', unresolved_registered: null })] } });
    expect(page.followupMissing()).toEqual(['Sample hillside']);
  });

  it('bug 2: says the review is out of date, and why, before Approve is pressed', () => {
    const { page, current, fixture } = setup();
    current.set(actor(['View', 'Review advisory', 'Approve advisory']));
    fixture.detectChanges();
    page.bundle.set(reviewed(null));
    expect(page.reviewState()).toBe('none');
    expect(page.actionReason('approve')).toContain('Record a review first');
    page.bundle.set(reviewed({ content_revision: 3, audience_fingerprint: 'f1' }, 'f2'));
    expect(page.reviewState()).toBe('audience');
    expect(page.reviewWords()).toContain('the audience changed after it was recorded');
    expect(page.actionReason('approve')).toContain('press Record review again');
    page.bundle.set(reviewed({ content_revision: 2, audience_fingerprint: 'f2' }, 'f2'));
    expect(page.reviewState()).toBe('content');
    expect(page.reviewWords()).toContain('the content changed');
    page.bundle.set(reviewed({ content_revision: 3, audience_fingerprint: 'f2' }, 'f2'));
    expect(page.reviewState()).toBe('current');
    expect(page.actionReason('approve')).toBe('');
    expect(
      describeError(new ApiError(409, 'CURRENT_ADVISORY_REVIEW_REQUIRED', 'Review current content and target dependency first')),
    ).toContain('The review is out of date');
  });

  it('bug 7: names each reach figure for what it counts, so they add up to the residents with the app there', () => {
    const { page } = setup();
    page.context.set({ offices: [], barangays: [{ id: 'b1', name: 'Tawad' }], provider: 'unavailable', server_time: '', notice: '' });
    page.communities.set([{ id: 'c1', name: 'Sample creekside', barangay_id: 'b1' } as never]);
    const b = reviewed(null);
    expect(page.reachWords(b)).toBe(
      '2 residents with the app are in the audience. 4 residents with the app in Barangay Tawad are not reached: not in the audience, or a membership that needs a new check under Audiences.',
    );
    const all = { ...b, audience: { ...b.audience, unresolved_registered: 0 } } as AlertBundle;
    expect(page.reachWords(all)).toBe(
      '2 residents with the app are in the audience. Every resident with the app in Barangay Tawad is in it.',
    );
    const one = { ...b, audience: { ...b.audience, known_registered_eligible: 1, unresolved_registered: 1 } } as AlertBundle;
    expect(page.reachWords(one)).toContain(
      '1 resident with the app is in the audience. 1 resident with the app in Barangay Tawad is not reached',
    );
  });

  it('bug 8: opens the step a link names', () => {
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        { provide: AccessService, useValue: { current: signal(actor()), signedIn: signal(actor()), viewingAs: () => false } },
        { provide: AlertsApi, useValue: { context: vi.fn(), communities: vi.fn(), get: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view: 'coverage' }, queryParamMap: convertToParamMap({ step: 'Follow-up' }) },
            paramMap: of(convertToParamMap({})),
          },
        },
      ],
    }).overrideComponent(LiveAlertsPage, { set: { template: '', imports: [] } });
    const page = TestBed.createComponent(LiveAlertsPage).componentInstance;
    expect(page.step).toBe('Follow-up');
  });

  it('bug 10: Publish, Withdraw and Replace ask first, and say what is missing before asking', () => {
    const { page, current, fixture } = setup();
    current.set(actor(['View', 'Publish']));
    fixture.detectChanges();
    page.bundle.set(bundle());
    const run = vi.spyOn(page, 'run').mockResolvedValue(undefined);
    page.askDecision('withdraw');
    expect(page.ask()).toBeNull();
    expect(page.error()).toBe('Write the reason for withdrawing or replacing first.');
    page.reason.set('Sample reason');
    page.askDecision('withdraw');
    expect(page.ask()).toBe('withdraw');
    expect(run).not.toHaveBeenCalled();
    page.confirmDecision();
    expect(page.ask()).toBeNull();
    expect(run.mock.calls[0][0]).toBe('withdraw');
    page.askDecision('supersede');
    expect(page.ask()).toBeNull();
    expect(page.error()).toBe('Choose the advisory that replaces this one first.');
  });

  it('live run L1.7 (25 Dec 2026): a typed reason for withdrawing asks before the page is left, and the question names the advisory', () => {
    const { page, fixture } = setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    el.dispatchEvent(new Event('click'));
    expect(page.typed.leave()).toBe(true);
    asTyped(el, () => page.reason.set('Sample reason'));
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you typed about this advisory isn’t saved. Leave this page and discard it?');
    page.reason.set('');
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it('saving one form keeps the question for another half-written one, also after the page reads the advisory again (25 Dec 2026)', async () => {
    const { page, fixture, current, api } = setup(),
      el = fixture.nativeElement as HTMLElement,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      none = vi.fn(async () => ({ items: [], next_cursor: null }));
    Object.assign(api, { history: none, tasks: none, deliveries: none });
    api.get.mockImplementation(async () => bundle());
    current.set(actor(['View', 'Record outreach', 'Manage advisory followup']));
    fixture.detectChanges();
    await until(() => !page.busy());
    page.bundle.set(bundle());
    asTyped(el, () => page.followupDraft.update((d) => ({ ...d, finding: 'Sample finding' })));
    asTyped(el, () => page.outreachDraft.set({ community_id: 'c1', source: 'Sample caller', occurred_at: '' }));
    await page.run('outreach', 'Record outreach', {}, async () => bundle());
    expect(page.error()).toBe('');
    expect(api.get).toHaveBeenCalled();
    // The follow-up is still being written; the outreach was sent.
    expect(page.followupDraft().finding).toBe('Sample finding');
    expect(page.typed.leave()).toBe(false);
    page.followupDraft.update((d) => ({ ...d, finding: '' }));
    expect(page.typed.leave()).toBe(true);
    // Pressing Reload is not a save either.
    asTyped(el, () => page.followupDraft.update((d) => ({ ...d, finding: 'Sample finding' })));
    expect(await page.reload()).toBe(true);
    expect(page.typed.leave()).toBe(false);
    await page.run('followup', 'Manage advisory followup', {}, async () => bundle());
    expect(page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it('bug 10: offers the advisories that can replace this one instead of a typed ID', async () => {
    const { page, current, fixture, api } = setup();
    current.set(actor(['View', 'Publish']));
    fixture.detectChanges();
    const now = Date.now(),
      row = (id: string, from: number, to: number, published = from) => ({
        id,
        published_at: new Date(now + published).toISOString(),
        content: { title: 'Sample ' + id, issued_at: new Date(now + from).toISOString(), expires_at: new Date(now + to).toISOString() },
      });
    const list = vi.fn().mockResolvedValue({
      items: [
        row('a', -1000, 60_000),
        // WA2 (25 Dec 2026): the older one was offered too, and choosing it ended the new advisory.
        row('older', -90_000, 60_000),
        row('in-effect', -1000, 60_000),
        row('ended', -60_000, -1000),
        row('later', 60_000, 120_000),
      ],
      next_cursor: null,
    });
    Object.assign(api, { list });
    const published_at = new Date(now - 30_000).toISOString();
    page.bundle.set({ ...bundle(), advisory: { ...bundle().advisory, office_id: 'o1', published_at } } as AlertBundle);
    page.now.set(now);
    await page.loadReplacements();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ state: 'Published', office_id: 'o1' }), expect.anything());
    expect(page.replacements().map((r) => r.id)).toEqual(['in-effect']);
    page.replacement.set('in-effect');
    expect(page.replacementTitle()).toBe('Sample in-effect');
  });
});

describe('Final run (11 Dec 2026): audience checks and the follow-up form', () => {
  it('says when audience members need a new check, and never calls the lists up to date then', () => {
    const { page } = setup();
    page.communities.set([{ id: 'c1', name: 'Sample creekside', barangay_id: 'b1', active: true, member_count: 3 } as never]);
    const covered = (known: number, current = true) =>
      ({ community_id: 'c1', current, known_registered_eligible: known }) as AlertBundle['audience']['communities'][number];
    const b = bundle();
    b.advisory.content = { ...b.advisory.content, community_ids: ['c1'] };
    b.audience = { ...b.audience, current: true, communities: [covered(2)] };
    page.bundle.set(b);
    // Three active members, two reached now: one membership needs a new check (Audiences shows it so).
    expect(page.needsCheck('c1')).toBe(1);
    expect(page.audienceListWords(b)).toBe(
      "1 resident in Sample creekside needs a new check under Audiences; the advisory doesn't reach that resident until then.",
    );
    expect(page.listWords(covered(2))).toBe('Source list current; 1 resident needs a new check under Audiences');
    const all = { ...b, audience: { ...b.audience, communities: [covered(3)] } } as AlertBundle;
    page.bundle.set(all);
    expect(page.audienceListWords(all)).toBe('Up to date');
    expect(page.listWords(covered(3))).toBe('Source list up to date');
    // An expired source list says so; its members are not counted one by one.
    const expired = { ...b, audience: { ...b.audience, current: false, communities: [covered(0, false)] } } as AlertBundle;
    page.bundle.set(expired);
    expect(page.needsCheck('c1')).toBeNull();
    expect(page.audienceListWords(expired)).toBe('A source list has expired; update it under Audiences');
  });

  it('checks the follow-up form before sending, and names a refusal by the form’s labels, never a field key', () => {
    const { page } = setup();
    page.bundle.set(bundle());
    const run = vi.spyOn(page, 'run').mockResolvedValue(undefined);
    page.followupDraft.set({ community_id: '', owner_person_id: '', finding: '', action: '', due_on: '' });
    page.followup();
    expect(run).not.toHaveBeenCalled();
    expect(page.followupError()).toBe(
      'Some details need fixing. Follow-up community: choose one. Owner: choose who follows it up. Finding: fill this in. Action: fill this in. Due date: fill this in.',
    );
    page.followupDraft.set({ community_id: 'c1', owner_person_id: 'staff-2', finding: ' ', action: 'Sample action', due_on: '2000-01-01' });
    page.followup();
    expect(run).not.toHaveBeenCalled();
    expect(page.followupError()).toBe('Some details need fixing. Finding: fill this in. Due date: choose today or a later day.');
    page.followupDraft.update((d) => ({ ...d, finding: 'Sample finding', due_on: '2999-01-01' }));
    page.followup();
    expect(page.followupError()).toBe('');
    expect(run).toHaveBeenCalledTimes(1);
    const labels = run.mock.calls[0][5]!;
    expect(labels).toEqual(expect.objectContaining({ '/due_on': 'Due date', '/finding': 'Finding', '/owner_person_id': 'Owner' }));
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
      { path: '/due_on', message: 'Give the due date (due_on) as YYYY-MM-DD' },
      { path: '/finding', message: 'Finding is required' },
    ]);
    expect(describeError(refused, labels)).toBe('Some details need fixing. Due date: choose a date. Finding: finding is required.');
    expect(describeError(refused)).not.toContain('due_on');
  });
});

describe('section 4 (Kim, 19 Dec 2026): the advisory page phone follows what the server sends a resident', () => {
  function page() {
    const current = signal(actor(['View']));
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.test/api/v1' } },
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: signal(false) } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'review' } }, paramMap: of(convertToParamMap({})) } },
      ],
    }).overrideComponent(LiveAlertsPage, { set: { template: '', imports: [] } });
    return TestBed.createComponent(LiveAlertsPage).componentInstance;
  }
  const ended = (state: string, over: Record<string, unknown> = {}) => {
    const b = bundle();
    return { ...b, ...over, advisory: { ...b.advisory, state, published_at: b.server_time } } as AlertBundle;
  };
  it('marks withdrawn, superseded and expired advisories for the app’s words', () => {
    const p = page();
    expect(p.phoneOf(ended('Withdrawn')).ended).toBe('withdrawn');
    expect(p.phoneOf(ended('Superseded')).ended).toBe('superseded');
    const old = ended('Published');
    old.advisory.content = { ...old.advisory.content, expires_at: new Date(Date.now() - 60_000).toISOString() };
    expect(p.phoneOf(old)).toMatchObject({ phase: 'ended', ended: 'expired' });
  });
  it('says there is no lock-screen notice while advisory push is paused, except for Danger', () => {
    const p = page(),
      paused = ended('Published', { audience: { current: true, template_paused: true } });
    expect(p.phoneOf(paused).noLockNotice).toBe(true);
    paused.advisory.content = { ...paused.advisory.content, level: 'danger' };
    expect(p.phoneOf(paused).noLockNotice).toBe(false);
    expect(p.phoneOf(ended('Published')).noLockNotice).toBe(false);
  });
});
describe('Sakuna review (23 Dec 2026): Draft advisory from a barangay', () => {
  const compose = async (params: Record<string, string>) => (await openCompose(params)).page;
  /** `scope`: the barangays the person covers; the server lists only their audiences to them. */
  async function openCompose(params: Record<string, string>, scope: Person['scope'] = 'lgu') {
    const current = signal<Person>({ ...actor(['View', 'Edit advisory']), scope });
    const mine = <T extends { name: string }>(rows: T[], barangay: (x: T) => string) =>
        rows.filter((x) => scope === 'lgu' || scope.includes(barangay(x))),
      provenance = { expires_at: '2099-12-11T01:20:00Z' };
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'MDRRMO' }],
        barangays: mine(
          [
            { id: 'b1', name: 'Bacolod' },
            { id: 'b2', name: 'Tawad' },
          ],
          (x) => x.name,
        ),
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: '',
      }),
      communities: vi.fn().mockResolvedValue({
        items: mine(
          [
            { id: 'c1', version: 1, office_id: 'o1', barangay_id: 'b1', name: 'Bacolod residents', active: true, provenance },
            { id: 'c2', version: 1, office_id: 'o1', barangay_id: 'b2', name: 'Tawad residents', active: true, provenance },
            { id: 'c3', version: 1, office_id: 'o1', barangay_id: 'b1', name: 'Old list', active: false, provenance },
          ],
          (x) => (x.barangay_id === 'b1' ? 'Bacolod' : 'Tawad'),
        ),
        next_cursor: null,
      }),
      members: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view: 'compose' }, queryParamMap: convertToParamMap(params) },
            paramMap: of(convertToParamMap({})),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const page = fixture.componentInstance;
    await until(
      () => api.communities.mock.calls.length > 0 && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { page, fixture, el: fixture.nativeElement as HTMLElement };
  }
  it('opens Compose with the hazard and barangay in the title and that barangay’s audience ticked', async () => {
    const page = await compose({ barangay: 'b1', hazard: 'Flooding' });
    expect(page.draft().title).toBe('Flooding advisory for Barangay Bacolod');
    expect(page.draft().audience).toBe('communities');
    expect(page.draft().community_ids).toEqual(['c1']);
  });
  it('edge matrix K7 (24 Dec 2026): a long hazard in the link still gives a title that fits its 140-character box', async () => {
    const page = await compose({ barangay: 'b1', hazard: 'Flooding '.repeat(40) });
    expect(page.draft().title.length).toBeLessThanOrEqual(140);
    expect(page.draft().title.endsWith(' advisory for Barangay Bacolod')).toBe(true);
  });
  it("Connected modules (23 Dec 2026): Publish an advisory on a disaster's page names the disaster in the title", async () => {
    const page = await compose({ disaster: 'Typhoon Ben' });
    expect(page.draft().title).toBe('Typhoon Ben advisory');
  });

  it('30 Dec 2026: lists that came late are ticked as at the start: the link’s barangay, or the person’s own', async () => {
    for (const [params, scope] of [
      [{ barangay: 'b1' }, 'lgu'],
      [{}, ['Bacolod']],
    ] as [Record<string, string>, Person['scope']][]) {
      const { page } = await openCompose(params, scope);
      expect(page.draft().community_ids).toEqual(['c1']);
      const good = page.api.communities;
      // As it stands when the lists could not be read at the start.
      page.communities.set([]);
      page.draft.update((d) => ({ ...d, community_ids: [] }));
      page.api.communities = vi.fn().mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.')) as never;
      await page.readListsAgain();
      expect(page.listsLost()).toBe(true);
      expect(page.draft().community_ids).toEqual([]);
      page.api.communities = good;
      await page.readListsAgain();
      expect(page.listsLost()).toBe(false);
      expect(page.draft().community_ids).toEqual(['c1']);
      TestBed.resetTestingModule();
    }
  });
  describe('browser run (25 Dec 2026): the audiences offered are the ones the server lets this person write to', () => {
    const openAudience = (el: HTMLElement, fixture: { detectChanges(): void }) => {
      el.querySelector<HTMLButtonElement>('.pick.aud')!.click();
      fixture.detectChanges();
      return el.querySelector('#cf-aud')!;
    };
    it('staff of one barangay are not offered the whole municipality, and start on their own barangay', async () => {
      const { page, el, fixture } = await openCompose({}, ['Bacolod']);
      // The list switched off is not ticked.
      expect(page.draft()).toMatchObject({ audience: 'communities', community_ids: ['c1'] });
      const card = openAudience(el, fixture);
      expect(card.querySelector('[role=radiogroup]')).toBeNull();
      expect(Array.from(card.querySelectorAll('b')).map((b) => b.textContent)).not.toContain('Whole municipality');
      expect(card.textContent).toContain('Your advisories go to Barangay Bacolod only. For one to the whole municipality, ask the MDRRMO.');
      // One kept from before for the whole municipality comes back to their own barangay: the server would refuse it.
      page.setAudience('municipality_public');
      await page.load();
      expect(page.draft()).toMatchObject({ audience: 'communities', community_ids: ['c1'] });
    });
    it('staff of more than one barangay choose which; the whole municipality is not offered to them either', async () => {
      const { page, el, fixture } = await openCompose({}, ['Bacolod', 'Tawad']);
      expect(page.draft().community_ids).toEqual([]);
      expect(openAudience(el, fixture).textContent).toContain('Your advisories go to Barangays Bacolod and Tawad only.');
    });
    it('staff who cover the whole municipality are offered both, with nothing ticked for them', async () => {
      const { page, el, fixture } = await openCompose({});
      expect(page.draft().community_ids).toEqual([]);
      const card = openAudience(el, fixture);
      expect(Array.from(card.querySelectorAll('.popopt b')).map((b) => b.textContent)).toEqual([
        'Whole municipality',
        'Selected communities',
      ]);
      expect(card.textContent).not.toContain('Your advisories go to');
    });
  });
});

describe('Edge matrix N17-N18 (24 Dec 2026): an advisory link that does not open', () => {
  async function open(view: 'compose' | 'review', error: ApiError) {
    const current = signal(actor(['View', 'Edit advisory']));
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: 'Sample notice.',
      }),
      communities: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      get: vi.fn().mockRejectedValue(error),
      create: vi.fn(),
      edit: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view } }, paramMap: of(convertToParamMap({ id: '00000000-0000-0000-0000-000000000000' })) },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const page = fixture.componentInstance;
    await until(
      () => api.get.mock.calls.length > 0 && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { page, api, el: fixture.nativeElement as HTMLElement };
  }
  it('Compose on a removed advisory says it is not here, shows no "New advisory" form, and Save draft creates nothing', async () => {
    const { page, api, el } = await open('compose', new ApiError(404, 'NOT_FOUND', 'Not found'));
    expect(el.querySelector('app-not-here')!.textContent).toContain('That advisory is not here');
    expect(el.querySelector('app-not-here')!.textContent).toContain('It may have been removed, or the link may be wrong.');
    expect(el.querySelector('app-not-here a')!.textContent!.trim()).toBe('Back to Advisories & alerts');
    expect(el.querySelector('.cform')).toBeNull();
    expect(Array.from(el.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('New advisory');
    page.draft.update((d) => ({ ...d, title: 'Typed', body: 'Typed', authority: 'Sample office', office_id: 'o1' }));
    await page.save();
    expect(api.create).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    expect(page.error()).toBe('This advisory couldn’t be loaded, so nothing was saved. Go back to Advisories & alerts and open it again.');
  });
  it('30 Dec 2026: an advisory that couldn’t be loaded is said once, with the reason and one Try again', async () => {
    const { el, page } = await open('review', new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    const say = el.textContent!.replace(/\s+/g, ' ');
    expect(say.split('This advisory couldn’t be loaded.').length).toBe(2);
    expect(say).toContain(page.error());
    expect(Array.from(el.querySelectorAll('button')).filter((b) => b.textContent!.trim() === 'Try again').length).toBe(1);
  });
  it('N18: an id the server can’t read is the same panel, not "enter a valid ID" with a Retry', async () => {
    const { page, el } = await open(
      'review',
      new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [{ path: '/id', message: 'Invalid uuid' }]),
    );
    expect(el.querySelector('app-not-here')!.textContent).toContain('It may have been removed, or the link may be wrong.');
    expect(page.error()).toBe('');
    expect(el.textContent).not.toContain('Retry');
  });
  it('Review on an advisory outside the person’s access names the reason in the not-here panel', async () => {
    const { el, page } = await open('review', new ApiError(403, 'OUT_OF_SCOPE', 'Out of scope'));
    expect(page.missing()).toBe(describeError(new ApiError(403, 'OUT_OF_SCOPE', 'Out of scope')));
    expect(el.querySelector('app-not-here')!.textContent).toContain(page.missing());
    expect(el.querySelector('[role=alert]')).toBeNull();
  });
});

describe('Test matrix F (24 Dec 2026): advisories on a real day', () => {
  const HOUR = 3_600_000;
  function live(state: string, extra: Record<string, unknown> = {}): AlertBundle {
    const b = bundle();
    return {
      ...b,
      advisory: {
        ...b.advisory,
        id: 'a',
        state,
        office_id: 'o1',
        content_revision: 1,
        published_at: state === 'Published' ? new Date().toISOString() : null,
        content: {
          ...b.advisory.content,
          title: 'Sample creek warning',
          audience: 'communities',
          community_ids: ['c1'],
          issued_at: new Date(Date.now() - HOUR).toISOString(),
          expires_at: new Date(Date.now() + HOUR).toISOString(),
        },
      },
      approval_current: state === 'Approved' || state === 'Published',
      audience: { ...b.audience, fingerprint: 'f', communities: [], known_registered_eligible: 1, unresolved_registered: 0 },
      provider: { state: 'unavailable', delivery_proven: false },
      outreach: [],
      ...extra,
    } as AlertBundle;
  }
  async function open(
    view: string,
    first: AlertBundle,
    actions = ['View', 'Edit advisory', 'Review advisory', 'Approve advisory', 'Publish', 'Record outreach', 'Manage advisory followup'],
    query: Record<string, string> = {},
    more: Record<string, unknown> = {},
  ) {
    const current = signal(actor(actions));
    const task = {
      id: 't1',
      version: 1,
      community_id: 'c1',
      content_revision: 1,
      state: 'open',
      due_on: '2999-01-01',
      finding: 'Sample finding',
      action: 'Sample action',
    } as AlertTask;
    const api = {
      context: vi.fn().mockResolvedValue({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [{ id: 'b1', name: 'Tawad' }],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: '',
      }),
      communities: vi
        .fn()
        .mockResolvedValue({ items: [{ id: 'c1', name: 'Sample creekside', barangay_id: 'b1', active: true }], next_cursor: null }),
      get: vi.fn().mockResolvedValue(first),
      history: vi.fn().mockResolvedValue({ items: [], next_cursor: null, withheld_scopes: false }),
      tasks: vi.fn().mockResolvedValue({ items: [task], next_cursor: null }),
      deliveries: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      list: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      owners: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      members: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      complete: vi.fn(),
      outreach: vi.fn(),
      review: vi.fn(),
      approve: vi.fn(),
      ...more,
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { view }, queryParamMap: convertToParamMap(query) },
            paramMap: of(convertToParamMap(view === 'compose' && !query['id'] ? {} : { id: 'a' })),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const page = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () => !page.busy() && (view === 'compose' ? api.context.mock.calls.length > 0 : page.tasks().length > 0),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    return { page, api, el, fixture, task };
  }
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  describe('30 Dec 2026: "none" is said only once it was read', () => {
    const down = () => new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.');
    it('the history of an advisory', async () => {
      const history = vi.fn().mockRejectedValue(down());
      const { el, fixture, page } = await open('review', live('Published'), undefined, {}, { history });
      const fold = () => text(el.querySelector('#rv-history summary'));
      await until(
        () => fold().includes('It couldn’t be read just now.'),
        () => fixture.detectChanges(),
      );
      expect(text(el)).not.toContain('Nothing recorded yet');
      history.mockResolvedValue({ items: [], next_cursor: null, withheld_scopes: false });
      await page.supporting();
      fixture.detectChanges();
      expect(fold()).toContain('Nothing recorded yet.');
      // A failed read of something beside it is not the history's.
      page.supportingError.set('The service is not available right now.');
      fixture.detectChanges();
      expect(fold()).toContain('Nothing recorded yet.');
    });
    it('the lists of residents an advisory can go to', async () => {
      const communities = vi.fn().mockRejectedValue(down());
      const { el, fixture, page } = await open('compose', live('Draft'), undefined, {}, { communities });
      page.draft.update((d) => ({ ...d, audience: 'communities' }));
      page.audOpen.set(true);
      fixture.detectChanges();
      const pop = () => text(el.querySelector('#cf-aud'));
      expect(pop()).toContain('The lists of residents couldn’t be read just now.');
      expect(pop()).not.toContain('No communities to show yet');
      expect(pop()).not.toContain('none is set up for your area yet');
      // Its own line says it; nothing at the top of the page repeats it without a name.
      expect(page.error()).toBe('');
      page.audOpen.set(false);
      fixture.detectChanges();
      const again = () => Array.from(el.querySelectorAll('button')).filter((b) => text(b) === 'Try again').length;
      expect(text(el)).toContain('The lists of residents couldn’t be read just now.');
      expect(again()).toBe(1);
      page.audOpen.set(true);
      fixture.detectChanges();
      expect(again()).toBe(1);
      let answer!: (r: unknown) => void;
      communities.mockReturnValue(new Promise((r) => (answer = r)));
      const read = page.loadCommunities();
      fixture.detectChanges();
      // While it reads there is nothing to press, and no word of a failure.
      expect(pop()).toContain('Reading the lists of residents…');
      answer({ items: [], next_cursor: null });
      await read;
      fixture.detectChanges();
      expect(pop()).toContain('No communities to show yet.');
      expect(page.error()).toBe('');
    });
    it('the names of an advisory’s lists on its own page, with Try again', async () => {
      const communities = vi.fn().mockRejectedValue(down());
      const { el, fixture, page } = await open('review', live('Published'), undefined, {}, { communities });
      expect(text(el)).toContain('The names of its lists of residents couldn’t be read just now.');
      expect(page.communityName('c1')).toBe('A list of residents (its name couldn’t be read just now)');
      expect(page.error()).toBe('');
      communities.mockResolvedValue({
        items: [{ id: 'c1', name: 'Sample creekside', barangay_id: 'b1', active: true }],
        next_cursor: null,
      });
      Array.from(el.querySelectorAll('button'))
        .find((b) => text(b) === 'Try again')!
        .click();
      await until(
        () => page.communityName('c1') === 'Sample creekside',
        () => fixture.detectChanges(),
      );
      fixture.detectChanges();
      expect(text(el)).not.toContain('couldn’t be read just now');
    });
    it('the offices and lists a new advisory needs: one box, no form that can’t be saved, and Try again brings it', async () => {
      const context = vi.fn().mockRejectedValue(down());
      const { el, fixture, page } = await open('compose', live('Draft'), undefined, {}, { context });
      expect(text(el.querySelector('p.note.bad'))).toContain('This form isn’t ready yet: its offices and lists couldn’t be read.');
      expect(el.querySelector('.cform')).toBeNull();
      const again = () => Array.from(el.querySelectorAll('button')).filter((b) => text(b) === 'Try again');
      expect(again().length).toBe(1);
      context.mockResolvedValue({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [{ id: 'b1', name: 'Tawad' }],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: '',
      });
      again()[0].click();
      await until(
        () => !!el.querySelector('.cform') && !page.busy(),
        () => fixture.detectChanges(),
      );
      expect(page.error()).toBe('');
      expect(el.querySelector('p.note.bad')).toBeNull();
      expect(page.draft().office_id).toBe('o1');
    });
    it('30 Dec 2026: an advisory opened by its link reads its offices and lists too on Try again, not only its own words', async () => {
      const context = vi.fn().mockRejectedValueOnce(down()),
        good = {
          offices: [{ id: 'o1', name: 'Sample office' }],
          barangays: [{ id: 'b1', name: 'Tawad' }],
          provider: 'unavailable',
          server_time: new Date().toISOString(),
          notice: '',
        };
      context.mockResolvedValue(good);
      const { el, fixture, page } = await open('compose', live('Draft'), undefined, { id: 'a' }, { context });
      expect(text(el.querySelector('p.note.bad'))).toContain('This advisory couldn’t be loaded.');
      Array.from(el.querySelectorAll('button'))
        .find((b) => text(b) === 'Try again')!
        .click();
      await until(
        () => !!el.querySelector('.cform') && !page.busy(),
        () => fixture.detectChanges(),
      );
      expect(page.context()?.offices.length).toBe(1);
      expect(page.communitiesRead()).toBe(true);
      expect(page.error()).toBe('');
    });
    it('30 Dec 2026: a new advisory cut off while it was starting starts again once the connection is back', async () => {
      let answer!: (r: unknown) => void;
      const communities = vi.fn().mockReturnValueOnce(new Promise((r) => (answer = r)));
      communities.mockResolvedValue({
        items: [
          { id: 'c1', name: 'Sample creekside', barangay_id: 'b1', active: true, provenance: { expires_at: '2099-12-11T01:20:00Z' } },
        ],
        next_cursor: null,
      });
      const opening = open('compose', live('Draft'), undefined, {}, { communities });
      await until(() => communities.mock.calls.length > 0);
      window.dispatchEvent(new Event('offline'));
      const { page, el, fixture } = await opening;
      page.audOpen.set(true);
      fixture.detectChanges();
      // Never "Reading…" for good.
      expect(text(el.querySelector('#cf-aud'))).toContain('The lists of residents couldn’t be read just now.');
      page.setField('title', 'Typed meanwhile');
      window.dispatchEvent(new Event('online'));
      await until(
        () => !page.busy() && page.communitiesRead(),
        () => fixture.detectChanges(),
      );
      answer({ items: [], next_cursor: null });
      fixture.detectChanges();
      expect(page.communities().map((c) => c.id)).toEqual(['c1']);
      expect(page.draft().expires_at).not.toBe('');
      expect(page.draft().title).toBe('Typed meanwhile');
      expect(page.error()).toBe('');
      expect(text(el.querySelector('#cf-aud'))).not.toContain('couldn’t be read');
    });
    it('30 Dec 2026: a refused action on an open advisory says why in one line, with a button that opens it again', async () => {
      const { el, fixture, page } = await open('review', live('Published'));
      page['handle'](new ApiError(403, 'FORBIDDEN', 'Refused'));
      fixture.detectChanges();
      expect(page.bundle()).toBeNull();
      expect(page.startWords()).toBe('');
      const box = el.querySelector('p.note.bad')!;
      expect(text(box)).not.toContain('couldn’t be loaded');
      const again = Array.from(box.querySelectorAll('button')).find((b) => text(b) === 'Open it again')!;
      expect(again).toBeDefined();
      again.click();
      await until(
        () => !!page.bundle() && !page.busy(),
        () => fixture.detectChanges(),
      );
      expect(page.error()).toBe('');
      expect(page.context()).not.toBeNull();
    });
    it('30 Dec 2026: Load more communities that fails says so beside its button', async () => {
      const provenance = { expires_at: '2099-12-11T01:20:00Z' },
        row = (id: string) => ({ id, name: 'List ' + id, barangay_id: 'b1', active: true, provenance });
      let broken = true;
      const communities = vi.fn(async (cursor?: string) => {
        if (cursor && broken) throw down();
        return cursor ? { items: [row('c2')], next_cursor: null } : { items: [row('c1')], next_cursor: 'p2' };
      });
      const { page, el, fixture } = await open('compose', live('Draft'), undefined, {}, { communities });
      page.audOpen.set(true);
      fixture.detectChanges();
      const more = () => Array.from(el.querySelectorAll('button')).find((b) => text(b) === 'Load more communities');
      more()!.click();
      await until(
        () => text(el.querySelector('#cf-aud')).includes('The next lists couldn’t be read just now.'),
        () => fixture.detectChanges(),
      );
      broken = false;
      more()!.click();
      await until(
        () => page.communities().length === 2,
        () => fixture.detectChanges(),
      );
      fixture.detectChanges();
      expect(text(el.querySelector('#cf-aud'))).not.toContain('couldn’t be read');
      expect(more()).toBeUndefined();
    });
    it('30 Dec 2026: the line above the history names what couldn’t be read, and Follow-up says it where it matters', async () => {
      const tasks = vi.fn().mockRejectedValue(down());
      const { el, fixture, page } = await open('coverage', live('Published'));
      page.api.tasks = tasks as never;
      await page.supporting();
      fixture.detectChanges();
      expect(page.supportingLost()).toBe('');
      expect(text(el)).toContain('The follow-ups already made couldn’t be read just now.');
      page.api.history = vi.fn().mockRejectedValue(down()) as never;
      await page.supporting();
      fixture.detectChanges();
      expect(page.supportingLost()).toBe('The history couldn’t be read.');
      tasks.mockResolvedValue({ items: [], next_cursor: null });
      page.api.history = vi.fn().mockResolvedValue({ items: [], next_cursor: null, withheld_scopes: false }) as never;
      await page.supporting();
      fixture.detectChanges();
      expect(page.supportingLost()).toBe('');
      expect(text(el)).not.toContain('couldn’t be read');
    });
    it('a page of the directory that is read twice at the same time shows each list once', async () => {
      const row = (id: string) => ({ id, name: 'List ' + id, barangay_id: 'b1', active: true });
      const communities = vi.fn(async (cursor?: string) =>
        cursor ? { items: [row('c2')], next_cursor: null } : { items: [row('c1')], next_cursor: 'p2' },
      );
      const { page } = await open('compose', live('Draft'), undefined, {}, { communities });
      await until(() => page.communities().length > 0);
      page.communities.set([row('c1')] as never);
      page.communityCursor.set('p2');
      await Promise.all([page.loadCommunities(true), page.loadCommunities(true)]);
      expect(page.communities().map((c) => c.id)).toEqual(['c1', 'c2']);
    });
    it('a list of residents on a later page of the directory is read on, so it has its name, never a number', async () => {
      const row = (id: string, name: string) => ({ id, name, barangay_id: 'b1', active: true });
      const communities = vi.fn(async (cursor?: string) =>
        cursor
          ? { items: [row('c1', 'Sample creekside')], next_cursor: null }
          : { items: [row('c0', 'Sample hillside')], next_cursor: 'p2' },
      );
      const { page, fixture } = await open('review', live('Published'), undefined, {}, { communities });
      await until(
        () => page.communities().length === 2,
        () => fixture.detectChanges(),
      );
      expect(page.communityName('c1')).toBe('Sample creekside');
      expect(page.communityName('unknown')).toBe('A list of residents (its name isn’t read yet)');
    });
    it('a newer advisory that could replace this one', async () => {
      const { el, fixture, page, api } = await open('review', live('Published'));
      let answer!: (r: unknown) => void;
      api.list.mockImplementation(() => new Promise((r) => (answer = r)));
      const reading = page.loadReplacements();
      fixture.detectChanges();
      expect(text(el)).toContain('Looking for a newer advisory…');
      expect(text(el)).not.toContain('No newer advisory from this office is in effect');
      answer({ items: [], next_cursor: null });
      await reading;
      fixture.detectChanges();
      expect(text(el)).toContain('No newer advisory from this office is in effect');
    });
  });

  describe('WA3 (25 Dec 2026): who may approve, said before an approver writes', () => {
    const note = (el: Element) => text(el.querySelector('#approver-note'));
    const others = { action: 'create', acting_person_id: 'other', snapshot: { content_revision: 1 } };

    it('editing someone else’s draft warns an approver; a new one says who approves it; other staff read neither', async () => {
      const said = 'If you change this, someone else must approve it. To approve it yourself, ask the writer to make the change.';
      const theirs = await open('compose', live('Draft', { written_by_me: false }), undefined, { id: 'a' });
      expect(note(theirs.el)).toBe(said);
      expect(theirs.el.querySelector('#approver-note')!.classList.contains('warn')).toBe(true);
      TestBed.resetTestingModule();
      const own = await open('compose', live('Draft', { written_by_me: true }), undefined, { id: 'a' });
      expect(own.el.querySelector('.cform')).not.toBeNull();
      expect(own.el.querySelector('#approver-note')).toBeNull();
      TestBed.resetTestingModule();
      const fresh = await open('compose', live('Draft'));
      expect(note(fresh.el)).toBe(
        'Someone else approves what you write. If you are the only one here who can approve, let another person write it.',
      );
      TestBed.resetTestingModule();
      const staff = ['View', 'Edit advisory', 'Review advisory'];
      const writer = await open('compose', live('Draft', { written_by_me: false }), staff, { id: 'a' });
      expect(writer.el.querySelector('.cform')).not.toBeNull();
      expect(writer.el.querySelector('#approver-note')).toBeNull();
    });

    it('on an older server the history says who wrote it, and a dropped reading still warns', async () => {
      const said = 'If you change this, someone else must approve it.';
      const history = vi.fn().mockResolvedValue({ items: [others], next_cursor: null, withheld_scopes: false });
      const theirs = await open('compose', live('Draft'), undefined, { id: 'a' }, { history });
      await until(
        () => note(theirs.el).startsWith(said),
        () => theirs.fixture.detectChanges(),
      );
      TestBed.resetTestingModule();
      const edit = { ...others, action: 'edit', acting_person_id: 'staff' };
      const mine = vi.fn().mockResolvedValue({ items: [others, edit], next_cursor: null, withheld_scopes: false });
      const changed = await open('compose', live('Draft'), undefined, { id: 'a' }, { history: mine });
      await until(
        () => note(changed.el).startsWith('You changed this advisory last, so someone else approves it.'),
        () => changed.fixture.detectChanges(),
      );
      TestBed.resetTestingModule();
      const dropped = vi.fn().mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
      const unread = await open('compose', live('Draft'), undefined, { id: 'a' }, { history: dropped });
      await until(
        () => note(unread.el).startsWith(said),
        () => unread.fixture.detectChanges(),
      );
    });

    it('an expired draft tells an approver to ask its writer for new times, and its writer to edit it', async () => {
      const late = (written_by_me: boolean) => {
        const b = live('Draft', { written_by_me });
        b.advisory.content.expires_at = new Date(Date.now() - HOUR / 2).toISOString();
        return b;
      };
      const words = (el: Element) => text(el.querySelector('.rvact .note.warn'));
      const approver = await open('review', late(false));
      expect(words(approver.el)).toBe(
        "This advisory has expired, so it can't be approved. Ask its writer to give it new times. If you change them yourself, someone else must approve it.",
      );
      TestBed.resetTestingModule();
      const writer = await open('review', late(true));
      expect(words(writer.el)).toBe("This advisory has expired, so it can't be approved. Edit the draft to give it new times.");
      TestBed.resetTestingModule();
      const reviewer = await open('review', late(false), ['View', 'Review advisory', 'Approve advisory']);
      expect(words(reviewer.el)).toBe(
        "This advisory has expired, so it can't be approved. Someone who can edit it gives it new times first.",
      );
    });
  });

  describe('texting against the day’s limit (25 Dec 2026)', () => {
    // 25 Dec 2026, 10:00 AM in Milagros, by the server's clock.
    const NOW = '2026-12-25T02:00:00Z';
    /** Published and in effect until `ends`, with a text service connected. */
    const published = (ends = '2026-12-27T02:00:00Z') => {
      const b = live('Published', { provider: { state: 'semaphore', delivery_proven: false }, server_time: NOW });
      b.advisory.content = { ...b.advisory.content, issued_at: '2026-12-25T01:00:00Z', expires_at: ends };
      return b;
    };
    const attempt = (id: string, state: AlertDelivery['state'], error: string | null, retry_eligible = false) =>
      ({
        id,
        channel: 'sms',
        state,
        error,
        retry_eligible,
        attempt_number: 1,
        attempt_started_at: NOW,
        provider_ref: null,
      }) as unknown as AlertDelivery;
    /** `sms` null: an older server, whose audience answer has no text counts. */
    async function texting(sms: Partial<AlertSmsNeeds> | null, rows: AlertDelivery[] = [], ends?: string) {
      const audience = vi
          .fn()
          .mockResolvedValue(sms ? { sms: { texts_needed: 0, texts_left_today: null, daily_limit: null, parts_per_text: 1, ...sms } } : {}),
        send = vi.fn();
      const s = await open(
        'review',
        published(ends),
        ['View', 'Publish', 'Send advisory'],
        {},
        {
          audience,
          send,
          deliveries: vi.fn().mockResolvedValue({ items: rows, next_cursor: null }),
        },
      );
      const button = (label: string) =>
        Array.from(s.el.querySelectorAll<HTMLButtonElement>('#rv-log .csend button')).find((b) => text(b) === label);
      return { ...s, audience, send, button, line: () => s.el.querySelector('#sms-needs') };
    }

    it('says the texts needed and those left today before the Send button', async () => {
      const { audience, line, button } = await texting({ texts_needed: 120, texts_left_today: 880, daily_limit: 1000 });
      expect(audience).toHaveBeenCalledWith('a', expect.anything());
      expect(text(line())).toBe('This needs 120 texts. 880 are left today (the limit is 1,000 a day).');
      expect(line()!.classList.contains('warn')).toBe(false);
      const send = button('Send')!;
      expect(send.getAttribute('aria-describedby')).toBe('sms-needs');
      expect(line()!.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    it('says so when there is no daily limit, or nothing new to send', async () => {
      const free = await texting({ texts_needed: 1 });
      expect(text(free.line())).toBe('This needs 1 text. There is no daily limit.');
      TestBed.resetTestingModule();
      const none = await texting({ texts_needed: 0, texts_left_today: 5, daily_limit: 1000 });
      expect(text(none.line())).toBe('There are no new texts to send now.');
    });
    it('warns with the numbers when there aren’t enough, points to Send again tomorrow, and still sends', async () => {
      const { page, line, button, send } = await texting({ texts_needed: 1234, texts_left_today: 880, daily_limit: 1000 });
      expect(line()!.classList.contains('warn')).toBe(true);
      expect(text(line())).toBe(
        'Not enough texts are left today. This needs 1,234 texts and 880 are left (the limit is 1,000 a day), so about 354 won’t go out today. ' +
          'Send again tomorrow to text the rest. Nobody is texted twice.',
      );
      expect(button('Send')!.matches(':disabled')).toBe(false);
      send.mockResolvedValue({
        advisory_version: 3,
        queued_count: 1234,
        over_daily_limit_count: 354,
        deliveries: Array.from({ length: 200 }, (_, i) => attempt('d' + i, 'queued', null)),
        skipped: {},
      });
      page.chooseChannel('sms', true);
      await page.send();
      expect(page.notice()).toBe(
        'Sending was requested for 1,234. About 354 won’t go out today: the daily text limit is reached. ' +
          'Send again tomorrow to text the rest. Nobody is texted twice. Each attempt is in the Delivery log.',
      );
    });
    it('says none are left today, that a big send takes days, and that an advisory ending first can’t wait for tomorrow', async () => {
      const none = await texting({ texts_needed: 40, texts_left_today: 0, daily_limit: 1000 });
      expect(text(none.line())).toBe(
        'No texts are left today (the limit is 1,000 a day). This needs 40 texts. Send again tomorrow to text them. Nobody is texted twice.',
      );
      TestBed.resetTestingModule();
      const town = await texting({ texts_needed: 9000, texts_left_today: 1000, daily_limit: 1000 });
      expect(text(town.line())).toContain('Send again each day until everyone is texted.');
      TestBed.resetTestingModule();
      // It ends at 6:00 PM today, before the limit starts over at midnight in Milagros.
      const ending = await texting({ texts_needed: 40, texts_left_today: 10, daily_limit: 1000 }, [], '2026-12-25T10:00:00Z');
      expect(text(ending.line())).toContain('This advisory ends 25 Dec 2026, 6:00 PM, before the limit starts over at midnight.');
      expect(text(ending.line())).not.toContain('Send again');
    });
    it('Send again takes up what the limit stopped or a lost access cancelled, so only other failures are ticked', async () => {
      const { el, page, button } = await texting({ texts_needed: 2, texts_left_today: 880, daily_limit: 1000 }, [
        attempt('capped', 'failed', 'SMS_DAILY_CAP_REACHED', true),
        attempt('cancelled', 'cancelled', 'ADVISORY_SENDER_REVOKED'),
        attempt('busy', 'failed', 'SEMAPHORE_RATE_LIMITED', true),
      ]);
      expect(button('Send again')).toBeDefined();
      expect(button('Send')).toBeUndefined();
      const rows = Array.from(el.querySelectorAll('#rv-log .drow'));
      expect(rows.map((r) => !!r.querySelector('input[type="checkbox"]'))).toEqual([false, false, true]);
      expect(text(rows[0])).toContain('Send again takes it up once the limit starts over at midnight.');
      expect(text(rows[1])).toContain('Not sent: the sender lost access before it went. Send again takes it up.');
      expect(text(el.querySelector('#taken-up'))).toContain('Send again takes them all up, and nobody is texted twice.');
      expect(page.retryable()).toBe(true);
    });
    it('a double press sends once, and after a lost answer the very same request goes again, also once the page was read again', async () => {
      const { page, button, send, fixture } = await texting({ texts_needed: 2, texts_left_today: 880, daily_limit: 1000 }, [
        attempt('first', 'provider_accepted', null),
      ]);
      page.chooseChannel('sms', true);
      fixture.detectChanges();
      let lose!: (e: unknown) => void;
      send.mockImplementationOnce(() => new Promise((_, no) => (lose = no)));
      const again = button('Send again')!;
      again.click();
      again.click();
      await page.send();
      expect(send).toHaveBeenCalledOnce();
      lose(new ApiError(0, 'NETWORK_ERROR', 'No reply'));
      await until(
        () => !page.writing(),
        () => fixture.detectChanges(),
      );
      // Back on the page, the advisory is read again; the press after it repeats the request the server may already have.
      await page.refreshAuthority();
      send.mockResolvedValue({ advisory_version: 3, queued_count: 2, deliveries: [], skipped: {} });
      await page.send();
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
      expect(page.notice()).toContain('Sending was requested for 2.');
    });
    it('Retry takes 100 ticked ones at most, and says how many to untick', async () => {
      const { el, page, button, fixture, send } = await texting({ texts_needed: 0 }, [
        attempt('busy', 'failed', 'SEMAPHORE_RATE_LIMITED', true),
      ]);
      const retry = button('Send the ticked ones again')!;
      page.selectedDeliveries.set(Array.from({ length: 100 }, (_, i) => 'd' + i));
      fixture.detectChanges();
      expect(retry.disabled).toBe(false);
      expect(el.querySelector('#retry-many')).toBeNull();
      page.selectedDeliveries.update((all) => [...all, 'd100']);
      fixture.detectChanges();
      expect(retry.disabled).toBe(true);
      expect(text(el.querySelector('#retry-many'))).toBe('Retry takes 100 at a time and 101 are ticked. Untick 1.');
      await page.send(true);
      expect(send).not.toHaveBeenCalled();
      expect(page.error()).toContain('Untick 1.');
      // The button is in the delivery log, the line at the top of the page: the reader is taken to it.
      await until(
        () => document.activeElement === el.querySelector('p[role=alert]'),
        () => fixture.detectChanges(),
      );
    });
    it('an older server: no text counts, its list is the count, and a text the limit stopped is retried by its tick', async () => {
      const { el, page, line, button, send } = await texting(null, [
        attempt('capped', 'failed', 'SMS_DAILY_CAP_REACHED', true),
        attempt('cancelled', 'cancelled', 'ADVISORY_SENDER_REVOKED'),
      ]);
      expect(line()).toBeNull();
      expect(el.querySelector('#taken-up')).toBeNull();
      expect(button('Send again')!.getAttribute('aria-describedby')).toBeNull();
      const rows = Array.from(el.querySelectorAll('#rv-log .drow'));
      expect(rows.map((r) => !!r.querySelector('input[type="checkbox"]'))).toEqual([true, false]);
      expect(text(rows[0])).toContain('It can be retried tomorrow');
      expect(text(rows[1])).not.toContain('Send again');
      send.mockResolvedValue({
        advisory_version: 3,
        deliveries: [attempt('x', 'queued', null), attempt('y', 'queued', null), attempt('z', 'queued', null)],
        skipped: { missing_phone: 1 },
      });
      page.chooseChannel('sms', true);
      await page.send();
      expect(page.notice()).toBe('Sending was requested for 3. Not sent: no mobile number (1). Each attempt is in the Delivery log.');
    });
    describe('an SMS text that takes more than three texts, which the server never sends', () => {
      const connected = () => ({
        context: vi.fn().mockResolvedValue({
          offices: [{ id: 'o1', name: 'Sample office' }],
          barangays: [{ id: 'b1', name: 'Tawad' }],
          provider: 'semaphore',
          server_time: new Date().toISOString(),
          notice: '',
        }),
      });
      const long = (state: string) => {
        const b = live(state, { provider: { state: 'semaphore', delivery_proven: false } });
        b.advisory.content = { ...b.advisory.content, sms_text: 'a'.repeat(700) };
        return b;
      };

      it('is said while the message is written, also while the SMS text is folded away', async () => {
        const { page, el, fixture } = await open('compose', live('Draft'), undefined, {}, connected());
        const said = (body: string) => {
          page.setField('body', body);
          fixture.detectChanges();
          return text(el.querySelector('#cf-sms-long'));
        };
        // The SMS text is "Sample notice: " and the message.
        page.setField('title', 'Sample notice');
        expect(said('a'.repeat(444))).toBe('');
        expect(said('a'.repeat(445))).toBe('The SMS text takes 4 texts, and one that takes more than 3 is not sent. Shorten it.');
        expect(el.querySelector('.cpush')).not.toBeNull();
        expect(said('Don’t cross. ' + 'a'.repeat(300))).toContain(
          'Shorten it, or take out ’: with such a character each text holds less than half.',
        );
        TestBed.resetTestingModule();
        const none = await open('compose', live('Draft'));
        none.page.setField('body', 'a'.repeat(900));
        none.fixture.detectChanges();
        expect(none.el.querySelector('#cf-sms-long')).toBeNull();
      });
      it('is said beside Publish, while its words can still be changed', async () => {
        const { el } = await open('review', long('Approved'));
        const note = el.querySelector('#sms-long')!;
        expect(text(note)).toContain('The SMS text takes 5 texts, and one that takes more than 3 is not sent.');
        expect(text(note)).toContain('Residents would get this in the app but not as a text message');
        expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose/a');
        // The app inbox still gets it, so publishing stays possible.
        expect(el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!.disabled).toBe(false);
        TestBed.resetTestingModule();
        const reader = await open('review', long('Approved'), ['View', 'Publish']);
        expect(reader.el.querySelector('#sms-long')).not.toBeNull();
        expect(reader.el.querySelector('#sms-long a')).toBeNull();
      });
      it('once published, sending it by text isn’t offered as the next step, and the way on is a replacement', async () => {
        const audience = vi.fn().mockResolvedValue({});
        const { page, el } = await open('review', long('Published'), ['View', 'Publish', 'Send advisory'], {}, { audience });
        page.justPublished.set(true);
        expect(page.canSendNow()).toBe(false);
        expect(text(el.querySelector('#sms-needs'))).toBe(
          'The SMS text takes 5 texts, and one that takes more than 3 is not sent. To text residents, write its replacement with a shorter one.',
        );
        expect(el.querySelector('#sms-long')).toBeNull();
      });
    });
    it('is not asked for someone who can’t send, or with no text service connected', async () => {
      const audience = vi.fn();
      await open('review', published(), ['View', 'Publish'], {}, { audience });
      TestBed.resetTestingModule();
      await open('review', live('Published'), ['View', 'Publish', 'Send advisory'], {}, { audience });
      expect(audience).not.toHaveBeenCalled();
    });
  });

  it('F1.4-F1.8: Complete with no evidence names the box and sends nothing; a good one clears the old error, says it in plain words and reads the list again', async () => {
    const { page, api, el, fixture, task } = await open('coverage', live('Withdrawn'));
    await page.complete(task);
    fixture.detectChanges();
    expect(api.complete).not.toHaveBeenCalled();
    expect(page.error()).toBe('Fill in the boxes in red: Completion evidence. Nothing was saved.');
    expect(el.querySelector('textarea[name="completion-evidence"]')!.getAttribute('aria-invalid')).toBe('true');
    let release!: () => void;
    api.complete.mockReturnValue(new Promise<void>((r) => (release = r)));
    api.tasks.mockResolvedValue({ items: [{ ...task, state: 'completed', completion_source: 'Sample evidence' }], next_cursor: null });
    page.completionSource.set('Sample evidence');
    const first = page.complete(task);
    // F1.8: a second press while the first is on its way is ignored, never a clash.
    await page.complete(task);
    expect(page.error()).toBe('');
    release();
    await first;
    await until(() => page.tasks()[0]?.state === 'completed' && !page.writing());
    fixture.detectChanges();
    expect(api.complete).toHaveBeenCalledTimes(1);
    expect(page.error()).toBe('');
    expect(page.notice()).toBe('Follow-up marked done: Sample finding');
    expect(page.notice()).not.toMatch(/Reload|provider outcome|advisory\/tasks/);
    expect(page.requiresReload()).toBe(false);
    expect(text(el)).not.toContain('Reload it to continue');
    expect(el.querySelector('textarea[name="completion-evidence"]')!.getAttribute('aria-invalid')).toBeNull();
  });

  it('F2.14: Record focal confirmation with empty boxes turns them red and names them as the form does', async () => {
    const { page, api, el, fixture } = await open('coverage', live('Published'));
    page.outreach();
    fixture.detectChanges();
    expect(api.outreach).not.toHaveBeenCalled();
    expect(page.error()).toBe(
      'Fill in the boxes in red: Target community, Actual confirmation time, Confirmation source. Nothing was saved.',
    );
    expect(page.error()).not.toMatch(/id|UTC/);
    for (const n of ['outreach-community', 'outreach-time', 'outreach-source'])
      expect(el.querySelector(`[name="${n}"]`)!.getAttribute('aria-invalid')).toBe('true');
    page.setOutreach('community_id', 'c1');
    page.setOutreach('source', 'Sample radio check');
    page.setOutreach('occurred_at', new Date(Date.now() + 3 * HOUR).toISOString());
    page.outreach();
    fixture.detectChanges();
    expect(api.outreach).not.toHaveBeenCalled();
    expect(page.error()).toBe('Actual confirmation time: it can’t be later than now. Nothing was saved.');
    expect(el.querySelector('[name="outreach-community"]')!.getAttribute('aria-invalid')).toBeNull();
    expect(el.querySelector('[name="outreach-time"]')!.getAttribute('aria-invalid')).toBe('true');
  });

  it('F2.11: the Owner list says to choose the community first', async () => {
    const { el } = await open('coverage', live('Approved'));
    expect(text(el.querySelector('select[name="followup-owner"] option'))).toBe('Choose the community first');
  });

  it('F2.5: the words after Approve follow the state the advisory is really in, read again', async () => {
    const { page, api, fixture } = await open('review', live('Draft'));
    // The server answered the review with In review, but reading it again shows it was approved.
    api.review.mockResolvedValue(live('In_review'));
    api.get.mockResolvedValue(live('Approved'));
    page.confirm(true);
    fixture.detectChanges();
    await page.signOff();
    expect(page.bundle()!.advisory.state).toBe('Approved');
    expect(page.notice()).toBe('Approved. You can publish it now.');
    expect(page.notice()).not.toContain('In review');
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('F2.9: with a follow-up missing, Publish is greyed and says why, and never opens the confirmation', async () => {
    const reach = {
      community_id: 'c1',
      current: true,
      known_registered_eligible: 1,
      unresolved_registered: 0,
      missing_phone: 2,
      missing_device: 0,
    };
    const b = live('Approved');
    b.audience = { ...b.audience, communities: [reach as never] };
    const { page, el, api, fixture } = await open('review', b);
    api.tasks.mockResolvedValue({ items: [], next_cursor: null });
    page.tasks.set([]);
    fixture.detectChanges();
    const publish = el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!;
    expect(text(publish)).toBe('Publish');
    expect(publish.disabled).toBe(true);
    expect(text(el.querySelector('#publish-reason'))).toBe('Add the follow-up above first; then you can publish.');
    page.askDecision('publish');
    expect(page.ask()).toBeNull();
    expect(page.error()).toContain('Before publishing, add a follow-up');
  });

  describe('Owner (28 Dec 2026): publish first, follow up after', () => {
    const todo = [{ community_id: 'c1', residents: 14 }];
    const listed = () => ({ owners: vi.fn().mockResolvedValue({ items: [{ person_id: 'staff', display_name: 'MDRRMO Staff 1' }] }) });

    it('a server that names the follow-ups still to do lets Publish through, and the confirmation says what comes after', async () => {
      const { page, el, fixture } = await open('review', live('Approved', { followup_needed: todo }));
      expect(el.querySelector('#followup-needed')).toBeNull();
      expect(el.querySelector('#publish-reason')).toBeNull();
      const publish = el.querySelector<HTMLButtonElement>('.rvside .rvbtn')!;
      expect([text(publish), publish.disabled]).toEqual(['Publish', false]);
      expect(page.nextStep('approve', page.bundle()!)).toBe('Approved. You can publish it now.');
      publish.click();
      fixture.detectChanges();
      expect(page.ask()).toBe('publish');
      expect(text(el.querySelector('app-confirm-dialog'))).toContain(
        'After publishing, a follow-up is still to do for the residents it can’t reach in Sample creekside.',
      );
    });

    it('once published, the page says whom to tell, with one button to the follow-up of that community', async () => {
      const { el } = await open('review', live('Published', { followup_needed: todo }));
      const box = el.querySelector('#followup-todo')!;
      expect(text(box)).toContain('Still to do');
      expect(text(box)).toContain('Tell the 14 residents this advisory can’t reach in Sample creekside.');
      expect(box.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/coverage/a?step=Follow-up&for=c1');
      expect(text(box.querySelector('a'))).toContain('Create the follow-up');
    });

    it('someone who can’t create one reads who does, with no button that leads nowhere', async () => {
      const { el } = await open('review', live('Published', { followup_needed: todo }), ['View']);
      const box = el.querySelector('#followup-todo')!;
      expect(box.querySelector('a, button')).toBeNull();
      expect(text(box)).toContain('You can’t create a follow-up yourself. Who can create it: the MDRRMO.');
    });

    it('nothing is left to do: no box; an older server, which sends no list, shows none either', async () => {
      const none = await open('review', live('Published', { followup_needed: [] }));
      expect(none.el.querySelector('#followup-todo')).toBeNull();
      TestBed.resetTestingModule();
      const older = await open('review', live('Published'));
      expect(older.el.querySelector('#followup-todo')).toBeNull();
    });

    it('the link opens the follow-up filled in: community, owner, finding, action and today; creating it takes the box away', async () => {
      const followup = vi.fn().mockResolvedValue(live('Published', { followup_needed: [] }));
      const { page, el, api, fixture } = await open(
        'coverage',
        live('Published', { followup_needed: todo }),
        undefined,
        { step: 'Follow-up', for: 'c1' },
        { ...listed(), followup },
      );
      await until(
        () => page.followupDraft().owner_person_id === 'staff',
        () => fixture.detectChanges(),
      );
      const today = manilaDay(page.now());
      expect(page.followupDraft()).toEqual({
        community_id: 'c1',
        owner_person_id: 'staff',
        finding: 'The advisory can’t reach 14 residents in Sample creekside.',
        action: 'Tell them in person, through the barangay.',
        due_on: today,
      });
      expect(page.followupProblems()).toEqual([]);
      expect(text(el.querySelector('#followup-todo'))).toContain('Filled in under Follow-up');
      // Filled in by the page, not typed: leaving it asks nothing.
      expect(page.typed.dirty()).toBe(false);
      api.get.mockResolvedValue(live('Published', { followup_needed: [] }));
      Array.from(el.querySelectorAll('button'))
        .find((b) => text(b) === 'Create the follow-up')!
        .click();
      await until(
        () => !page.writing() && !page.busy() && !el.querySelector('#followup-todo'),
        () => fixture.detectChanges(),
      );
      expect(followup.mock.calls[0][1]).toMatchObject({ community_id: 'c1', owner_person_id: 'staff', due_on: today });
      expect(page.notice()).toBe('Follow-up created.');
      // The form is empty again, so a second press can't create it twice.
      expect(page.followupDraft().community_id).toBe('');
    });

    it('opened from anywhere else, Coverage names what is still to do above its steps and fills the form in on a press', async () => {
      const { page, el, fixture } = await open('coverage', live('Published', { followup_needed: todo }), undefined, {}, listed());
      expect(page.followupDraft().community_id).toBe('');
      const box = el.querySelector('#followup-todo')!;
      box.querySelector('button')!.click();
      await until(
        () => page.ownersFor() === 'c1',
        () => fixture.detectChanges(),
      );
      expect(page.followupDraft()).toMatchObject({ community_id: 'c1', owner_person_id: 'staff' });
      expect(el.querySelector('app-page-parts .steps .on')!.textContent).toContain('Follow-up');
    });

    it('28 Dec 2026: leaving after that press asks nothing, until something on the page was typed', async () => {
      const { page, el, fixture } = await open('coverage', live('Published', { followup_needed: todo }), undefined, {}, listed());
      const press = () => el.querySelector<HTMLButtonElement>('#followup-todo button')!.click();
      press();
      await until(
        () => page.followupDraft().owner_person_id === 'staff',
        () => fixture.detectChanges(),
      );
      expect(page.typed.dirty()).toBe(false);
      // One word changed in the filled-in form is the person's own.
      const filled = () =>
        [...el.querySelectorAll<HTMLTextAreaElement>('textarea')].find((b) => b.value === 'Tell them in person, through the barangay.');
      await until(
        () => !!filled(),
        () => fixture.detectChanges(),
      );
      const action = filled()!;
      action.value = 'Tell them in person, with the barangay captain.';
      action.dispatchEvent(new Event('input', { bubbles: true }));
      expect(page.followupDraft().action).toBe('Tell them in person, with the barangay captain.');
      expect(page.typed.dirty()).toBe(true);
    });

    it('28 Dec 2026: outreach typed before that press is still asked about', async () => {
      const { page, el, fixture } = await open('coverage', live('Published', { followup_needed: todo }), undefined, {}, listed());
      page.outreachDraft.update((d) => ({ ...d, source: 'SYNTHETIC barangay hall log' }));
      page.typed.touch();
      el.querySelector<HTMLButtonElement>('#followup-todo button')!.click();
      await until(
        () => page.followupDraft().owner_person_id === 'staff',
        () => fixture.detectChanges(),
      );
      expect(page.typed.dirty()).toBe(true);
    });

    it('a follow-up somebody created meanwhile is not offered again: the page says it is in the list', async () => {
      const { page } = await open('coverage', live('Published', { followup_needed: [] }), undefined, { step: 'Follow-up', for: 'c1' });
      expect(page.followupDraft().community_id).toBe('');
      expect(page.notice()).toBe('The follow-up for Sample creekside was created already. It is in the list below.');
    });
  });

  it('F2.19: a published advisory offers Withdraw or replace beside it, opening the section at its reason', async () => {
    const { page, el, fixture } = await open('review', live('Published'));
    const btn = Array.from(el.querySelectorAll<HTMLButtonElement>('.rvside button')).find((b) => text(b) === 'Withdraw or replace')!;
    expect(btn).toBeTruthy();
    btn.click();
    fixture.detectChanges();
    expect(page.more()).toBe(true);
    expect(el.querySelector<HTMLDetailsElement>('#rv-more')!.open).toBe(true);
  });

  it('F2.2 and FI-35: Compose from a disaster goes back to it, and Review keeps it for "Back to …" after publishing', async () => {
    const { page, el } = await open('compose', live('Draft'), undefined, { disaster: 'Sample typhoon', event: 'd1' });
    expect(page.fromDisaster).toEqual({ id: 'd1', name: 'Sample typhoon', link: ['/sakuna/disasters', 'd1'] });
    const back = el.querySelector('header.chead nav a')!;
    expect(back.getAttribute('href')).toBe('/sakuna/disasters/d1');
    expect(text(back)).toBe('‹ Sample typhoon');
    expect(page.disasterQuery()).toEqual({ event: 'd1', disaster: 'Sample typhoon' });
    TestBed.resetTestingModule();
    const review = await open('review', live('Published'), undefined, { disaster: 'Sample typhoon', event: 'd1' });
    const to = Array.from(review.el.querySelectorAll('.rvside a')).find((a) => text(a) === 'Back to Sample typhoon')!;
    expect(to.getAttribute('href')).toBe('/sakuna/disasters/d1');
  });

  it('FI-35: open centers in the audience’s barangays add "Go to …" to What to do, once', async () => {
    const { page, el, fixture } = await open('compose', live('Draft'));
    page.draft.update((d) => ({ ...d, audience: 'communities', community_ids: ['c1'] }));
    page.centres.set([
      { id: 'e1', name: 'Sample covered court', barangay: 'Tawad', status: 'Open', left: 40 },
      { id: 'e2', name: 'Sample school', barangay: 'Tawad', status: 'Standby', left: 80 },
      { id: 'e3', name: 'Sample full hall', barangay: 'Tawad', status: 'Open', left: 0 },
      { id: 'e4', name: 'Sample closed hall', barangay: 'Tawad', status: 'Closed', left: 50 },
      { id: 'e5', name: 'Sample far hall', barangay: 'Bacolod', status: 'Open', left: 50 },
    ]);
    // 28 Dec 2026: one on standby can't be picked (residents would stand before a closed door); it is named apart.
    expect(page.openCentres().map((c) => c.id)).toEqual(['e1']);
    fixture.detectChanges();
    const picker = () => el.querySelector('.ocpick')!;
    expect(Array.from(picker().querySelectorAll('button')).map(text)).toEqual(['Sample covered court, Tawad · 40 places left']);
    expect(text(picker())).toContain('Point residents to an open center:');
    expect(text(picker().querySelector('.oclater'))).toBe('Not open yet: Sample school, Tawad');
    page.addCentre(page.openCentres()[0]);
    expect(page.centreNote()).toBe('');
    page.addCentre(page.openCentres()[0]);
    expect(page.draft().protective_action).toBe('Go to Sample covered court, Tawad.');
    // 26 Dec 2026: a press that adds nothing says why, until What to do is changed; a full box is not cut off in silence.
    expect(page.centreNote()).toBe('Sample covered court is already in What to do.');
    page.setField('protective_action', 'x'.repeat(1990));
    expect(page.centreNote()).toBe('');
    page.addCentre(page.openCentres()[0]);
    expect(page.draft().protective_action).toBe('x'.repeat(1990));
    fixture.detectChanges();
    expect(text(el.querySelector('.ocpick [role=status]')!)).toBe('What to do has no room left. Shorten it, then press the center again.');
    page.centres.update((all) => all.filter((c) => c.status !== 'Open'));
    fixture.detectChanges();
    expect(picker().querySelector('button')).toBeNull();
    expect(text(picker())).toContain('No center is open here yet.');
    expect(text(picker())).toContain('Not open yet: Sample school, Tawad');
  });

  it('28 Dec 2026: a center made with Add center is offered once its check-in takes people, and named as not open yet before', async () => {
    const { page } = await open('compose', live('Draft'));
    page.draft.update((d) => ({ ...d, audience: 'municipality_public', community_ids: [] }));
    const made = (id: string, name: string, reported_status: string) => ({
      id,
      state: { profile: { name, barangay_id: 'b1', reported_status } },
    });
    const said = (approved: boolean) => ({
      declaration: { state: approved ? 'approved' : 'draft', material: { centre_limit: 60, rooms: [] } },
      basis: { counts: { present: 10, reserved: 5, rooms: [] } },
      counter: null,
      applicability: approved ? { available: true, reasons: [] } : { available: false, reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
    });
    const profiles = {
      list: vi.fn(async (cursor?: string) =>
        cursor
          ? { items: [made('m3', 'Sample hall', 'Open'), made('m4', 'Sample annex', 'Closed')], next_cursor: null }
          : { items: [made('m1', 'Sample gym', 'Open'), made('m2', 'Sample chapel', 'Standby')], next_cursor: 'p2' },
      ),
      barangays: vi.fn().mockResolvedValue({ items: [{ id: 'b1', name: 'Tawad' }] }),
    };
    const readiness = { get: vi.fn(async (id: string) => said(id !== 'm3')) };
    vi.spyOn(page['injector'], 'get').mockImplementation(((t: unknown) => (t === CentreProfilesApi ? profiles : readiness)) as never);
    await page['loadManagedCentres'](page['epoch']);
    expect(page.openCentres()).toEqual([{ id: 'm1', name: 'Sample gym', barangay: 'Tawad', status: 'Open', left: 45 }]);
    expect(page.standbyCentres()).toBe('Sample chapel, Tawad · Sample hall, Tawad');
    // Only the open ones are looked up, and one whose readiness can't be read isn't offered.
    expect(readiness.get.mock.calls.map(([id]) => id)).toEqual(['m1', 'm3']);
    page.centres.set([]);
    readiness.get.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'x'));
    await page['loadManagedCentres'](page['epoch']);
    expect(page.openCentres()).toEqual([]);
    expect(page.centresLost()).toBe(false);
  });
  it('30 Dec 2026: "No center is open here yet" is said only once the centers were read', async () => {
    const { el, fixture, page } = await open('compose', live('Draft'));
    page.draft.update((d) => ({ ...d, audience: 'municipality_public', community_ids: [] }));
    const profiles = {
      list: vi.fn().mockResolvedValue({
        items: [{ id: 'm1', state: { profile: { name: 'Sample gym', barangay_id: 'b1', reported_status: 'Open' } } }],
        next_cursor: null,
      }),
      barangays: vi.fn().mockResolvedValue({ items: [{ id: 'b1', name: 'Tawad' }] }),
    };
    let answer!: (r: unknown) => void, fail!: (e: unknown) => void;
    const readiness = { get: vi.fn(() => new Promise((ok, no) => ((answer = ok), (fail = no)))) };
    vi.spyOn(page['injector'], 'get').mockImplementation(((t: unknown) => (t === CentreProfilesApi ? profiles : readiness)) as never);
    vi.spyOn(page, 'loadCentres').mockImplementation(async () => {
      page.centresReading.set(true);
      page.centresLost.set(false);
      await page['loadManagedCentres'](page['epoch']);
      page.centresReading.set(false);
    });
    const picker = () => text(el.querySelector('.ocpick'));
    const first = page.loadCentres();
    await until(
      () => picker().includes('Reading which centers are open…'),
      () => fixture.detectChanges(),
    );
    expect(picker()).not.toContain('No center is open here yet');
    expect(picker()).not.toContain('Not open yet');
    fail(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    await first;
    fixture.detectChanges();
    expect(picker()).not.toContain('No center is open here yet');
    expect(picker()).toContain('Not known to be open: Sample gym, Tawad');
    expect(picker()).toContain('Not every center could be read just now, so an open one may be missing.');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.ocpick button'))
      .find((b) => text(b) === 'Try again')!
      .click();
    await until(() => readiness.get.mock.calls.length === 2);
    answer({
      declaration: { state: 'approved', material: { centre_limit: 60, rooms: [] } },
      basis: { counts: { present: 10, reserved: 5, rooms: [] } },
      counter: null,
      applicability: { available: true, reasons: [] },
    });
    await until(
      () => picker().includes('Point residents to an open center:'),
      () => fixture.detectChanges(),
    );
    expect(text(el.querySelector('.ocpick .cpbtn'))).toBe('Sample gym, Tawad · 45 places left');
    expect(picker()).not.toContain('could be read');
  });

  it('matrix S S2.75: a published advisory offers Write its replacement, also where nothing can replace it yet', async () => {
    const { el, fixture, page } = await open('review', live('Published'));
    const write = Array.from(el.querySelectorAll<HTMLAnchorElement>('.rvside a')).find((a) => text(a) === 'Write its replacement')!;
    expect(write.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose?replaces=a');
    page.openWithdraw();
    fixture.detectChanges();
    const empty = el.querySelector<HTMLAnchorElement>('#rv-more .note a')!;
    expect(text(empty)).toBe('Write its replacement');
    expect(empty.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose?replaces=a');
    TestBed.resetTestingModule();
    // Someone who can't write advisories sees no link to a page they can't open.
    const reader = await open('review', live('Published'), ['View', 'Publish']);
    expect(Array.from(reader.el.querySelectorAll('a')).some((a) => text(a) === 'Write its replacement')).toBe(false);
  });

  it('matrix S S2.75: Compose with ?replaces= starts as a copy of the old advisory with new times, says what it replaces, and carries the link to review', async () => {
    const old = live('Published');
    old.advisory.content = {
      ...old.advisory.content,
      title: 'Signal no. 2: Sample creek warning',
      body: 'Sample body',
      authority_source: 'Sample source',
    } as typeof old.advisory.content;
    const before = Date.now();
    const { page, el, api } = await open('compose', old, undefined, { replaces: 'old1' });
    expect(api.get.mock.calls.some((c) => c[0] === 'old1')).toBe(true);
    const d = page.draft();
    expect(d.title).toBe('Signal no. 2: Sample creek warning');
    expect(d.body).toBe('Sample body');
    expect(d.community_ids).toEqual(['c1']);
    expect(d.authority_source).toBeUndefined();
    expect(Date.parse(d.issued_at)).toBeGreaterThanOrEqual(before - 60_000);
    expect(Date.parse(d.expires_at)).toBeGreaterThan(Date.parse(old.advisory.content.expires_at));
    const note = el.querySelector('#replacing-note')!;
    expect(text(note)).toContain('This replaces “Signal no. 2: Sample creek warning” and starts as a copy of it.');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/review/old1');
    expect(page.reviewQuery()).toEqual({ replaces: 'old1' });
  });

  it('matrix S S2.75: Compose says so plainly when the advisory being replaced cannot be read', async () => {
    const { page, api, el, fixture } = await open('compose', live('Draft'), undefined, { replaces: 'gone' });
    // open() answers the first read; read again, a refused read leaves the form empty with a plain note.
    api.get.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'missing'));
    page.draft.set(emptyAlertContent());
    await page.load();
    fixture.detectChanges();
    expect(page.replacing()).toBeNull();
    expect(page.replacingError()).toBe('The advisory being replaced couldn’t be read, so this one starts empty. Write it in full.');
    expect(page.draft().title).toBe('');
    expect(text(el)).toContain('so this one starts empty');
    expect(page.replacingDropped()).toBe(false);
  });

  it('30 Dec 2026: a delivery log that couldn’t be read says so in the log, with its own Try again', async () => {
    const actions = ['View', 'Edit advisory', 'Review advisory', 'Approve advisory', 'Publish', 'Send advisory'];
    const deliveries = vi.fn().mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    const { page, el, fixture } = await open('review', live('Published'), actions, {}, { deliveries });
    const log = () => text(el.querySelector('#rv-log'));
    await until(
      () => log().includes('The delivery log couldn’t be read just now.'),
      () => fixture.detectChanges(),
    );
    expect(text(el.querySelector('#rv-history'))).not.toContain('couldn’t be read');
    deliveries.mockResolvedValue({ items: [], next_cursor: null });
    Array.from(el.querySelectorAll('#rv-log button'))
      .find((b) => text(b) === 'Try again')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await until(
      () => log().includes('No sends yet'),
      () => fixture.detectChanges(),
    );
    expect(page.deliveriesLost()).toBe(false);
    expect(log()).not.toContain('couldn’t be read');
  });
  it('30 Dec 2026: on a weak signal the copy is read again on a press, into the boxes left alone', async () => {
    const old = live('Published');
    old.advisory.content = { ...old.advisory.content, title: 'Signal no. 2', body: 'Sample body', community_ids: ['c1'] };
    const { page, api, el, fixture } = await open('compose', old, undefined, { replaces: 'old1' });
    api.get.mockRejectedValueOnce(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Down.'));
    page.draft.set(emptyAlertContent());
    await page.load();
    fixture.detectChanges();
    expect(text(el)).toContain('couldn’t be read just now, so this one is still empty.');
    page.setField('title', 'Signal no. 3');
    page.typed.touch();
    Array.from(el.querySelectorAll('button'))
      .find((b) => text(b) === 'Try again')!
      .click();
    await until(
      () => !!page.replacing() && !page.busy(),
      () => fixture.detectChanges(),
    );
    fixture.detectChanges();
    expect(page.draft()).toMatchObject({ title: 'Signal no. 3', body: 'Sample body', community_ids: ['c1'] });
    expect(page.replacingError()).toBe('');
    // The typed title is the person's own: a ready-made draft doesn't take its place.
    expect(page.starterBlocked()).toBe(true);
  });

  it('matrix S S2.75: the new advisory, once published, sends a publisher to the old one with it chosen and the reason written', async () => {
    const fresh = live('Published');
    fresh.advisory.content = { ...fresh.advisory.content, title: 'Signal no. 3: Sample creek warning' };
    const old = live('Published');
    old.advisory = {
      ...old.advisory,
      id: 'old1',
      published_at: new Date(Date.now() - HOUR).toISOString(),
      content: { ...old.advisory.content, title: 'Signal no. 2: Sample creek warning' },
    };
    const { el, api, page, fixture } = await open('review', fresh, undefined, { replaces: 'old1' });
    // The old advisory is read for its title.
    api.get.mockImplementation(async (id: string) => (id === 'old1' ? old : fresh));
    await page.load();
    fixture.detectChanges();
    expect(page.replacing()).toEqual({ id: 'old1', title: 'Signal no. 2: Sample creek warning', ended: false });
    expect(text(el.querySelector('#replace-old'))).toContain(
      'This replaces “Signal no. 2: Sample creek warning”, which is still in effect: residents see both until it ends.',
    );
    const go = el.querySelector<HTMLAnchorElement>('#replace-old a')!;
    expect(text(go)).toBe('Go to the old advisory to replace it');
    expect(go.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/review/old1?replacement=a');
    TestBed.resetTestingModule();
    // On the old advisory, the new one is chosen, Withdraw or replace is open and the reason is written.
    const second = await open('review', old, undefined, { replacement: 'n1' });
    second.api.list.mockResolvedValue({
      items: [{ ...fresh.advisory, id: 'n1', content: { ...fresh.advisory.content } }],
      next_cursor: null,
    });
    await second.page.loadReplacements();
    expect(second.page.replacement()).toBe('n1');
    expect(second.page.more()).toBe(true);
    expect(second.page.reason()).toBe('Replaced by “Signal no. 3: Sample creek warning”.');
  });

  it('matrix S S2.75: before it is published, the new advisory says what it will replace; a writer without Publish is told who ends the old one', async () => {
    const draft = await open('review', live('Approved'), undefined, { replaces: 'old1' });
    expect(text(draft.el.querySelector('#replace-old'))).toContain('Once this one is published, this page offers to end the old one.');
    TestBed.resetTestingModule();
    const writer = await open('review', live('Published'), ['View', 'Edit advisory'], { replaces: 'old1' });
    const note = writer.el.querySelector('#replace-old')!;
    expect(text(note)).toContain('Somebody who can publish takes it down. Its page says who.');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/review/old1');
  });

  describe('WA2 (25 Dec 2026): the older advisories still in effect beside a published one', () => {
    /** This advisory names Signal No. 3, published just now, opened from the board: no link says what it replaces. */
    const signal3 = () => {
      const b = live('Published');
      b.advisory.content = { ...b.advisory.content, title: 'Typhoon Ben, Signal No. 3 over Milagros: evacuate now' };
      return b;
    };
    const older = (id: string, title: string, hoursAgo: number, over: object = {}) => {
      const a = live('Published').advisory;
      return { ...a, id, published_at: new Date(Date.now() - hoursAgo * HOUR).toISOString(), content: { ...a.content, title, ...over } };
    };
    /** The office's published advisories, as the server lists them. */
    const published = (...items: object[]) => ({
      list: vi.fn().mockResolvedValue({ items: [signal3().advisory, ...items], next_cursor: null }),
    });
    const rows = (el: HTMLElement) => Array.from(el.querySelectorAll('#still-up li > span')).map((s) => text(s.firstChild as Element));

    it('are listed for whoever can end them, another signal first, each with the link that ends it', async () => {
      const all = published(
        older('old2', 'Typhoon Ben, Signal No. 2 over Milagros: prepare to evacuate', 9),
        older('water', 'Boil water before drinking', 3),
        older('over', 'Sample road closed', 5, { expires_at: new Date(Date.now() - 1000).toISOString() }),
      );
      const { el, page } = await open('review', signal3(), undefined, {}, all);
      expect(rows(el)).toEqual(['“Typhoon Ben, Signal No. 2 over Milagros: prepare to evacuate”', '“Boil water before drinking”']);
      const box = el.querySelector('#still-up')!;
      expect(box.classList.contains('warn')).toBe(true);
      expect(text(box)).toContain('2 older advisories are still in effect beside this one. End each one this takes the place of.');
      expect(text(box.querySelector('li')!)).toContain('names another signal');
      const end = box.querySelector<HTMLAnchorElement>('li a')!;
      expect(end.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/review/old2?replacement=a');
      // Neither may replace this one: they are older.
      expect(page.replacements()).toEqual([]);
      // What publishing says, once the advisory is out.
      expect(page.nextStep('publish', page.bundle()!)).toBe(
        'Published in the app. Residents in its audience have it in their inbox. 2 older advisories are still in effect beside it: end below each one this takes the place of.',
      );
    });

    it('are not shown to someone who can’t end one, nor beside an advisory that has not started', async () => {
      const both = published(older('old2', 'Typhoon Ben, Signal No. 2 over Milagros: prepare to evacuate', 9));
      const writer = await open('review', signal3(), ['View', 'Edit advisory'], {}, both);
      expect(writer.el.querySelector('#still-up')).toBeNull();
      expect(writer.page.nextStep('publish', writer.page.bundle()!)).not.toContain('older');
      TestBed.resetTestingModule();
      const later = signal3();
      later.advisory.content = { ...later.advisory.content, issued_at: new Date(Date.now() + HOUR / 2).toISOString() };
      const waiting = await open('review', later, undefined, {}, both);
      // The server takes no advisory that has not started as a replacement: the old one stays until then.
      expect(waiting.el.querySelector('#still-up')).toBeNull();
    });

    it('a long list shows three and the rest on request, and the one it was written to replace is said once', async () => {
      const many = ['b1', 'b2', 'b3', 'b4'].map((id, i) => older(id, 'Sample notice ' + id, i + 2));
      const listed = published(...many, older('old1', 'Sample creek warning', 8));
      const { el, fixture } = await open('review', signal3(), undefined, { replaces: 'old1' }, listed);
      expect(rows(el)).toEqual(['“Sample notice b1”', '“Sample notice b2”', '“Sample notice b3”']);
      expect(el.querySelector('#still-up')!.classList.contains('warn')).toBe(false);
      const all = Array.from(el.querySelectorAll<HTMLButtonElement>('#still-up button')).find((b) => text(b) === 'Show all 4')!;
      all.click();
      fixture.detectChanges();
      expect(rows(el).length).toBe(4);
      expect(el.querySelector('#replace-old')).not.toBeNull();
    });
  });

  describe('the questions before publishing and withdrawing say what is true for this advisory (25 Dec 2026)', () => {
    const asked = async (b: AlertBundle, kind: 'publish' | 'withdraw', more: Record<string, unknown> = {}) => {
      const o = await open('review', b, undefined, {}, more);
      o.page.reason.set('Sample reason');
      o.page.askDecision(kind);
      o.fixture.detectChanges();
      return { ...o, words: text(o.el.querySelector('app-confirm-dialog')) };
    };
    const to = (content: object, residents: number) => {
      const b = live('Approved');
      b.advisory.content = { ...b.advisory.content, ...content };
      b.audience = { ...b.audience, known_registered_eligible: residents };
      return b;
    };
    const community = (id: string, barangay_id = 'b1') => ({ id, name: 'Sample ' + id, barangay_id, active: true });

    it('R5: Publish says in words who it goes to, before the number, for every kind of audience', async () => {
      const whole = await asked(to({ audience: 'municipality_public', community_ids: [] }, 1234), 'publish');
      expect(whole.words).toContain('This goes to the whole municipality.');
      expect(whole.words).toContain(
        '“Sample creek warning” goes to the app inbox of 1,234 residents now, and anyone can read it in the app without an account.',
      );
      TestBed.resetTestingModule();
      const one = await asked(to({}, 1), 'publish');
      expect(one.words).toContain('This goes to Sample creekside, in Barangay Tawad.');
      expect(one.words).toContain('goes to the app inbox of 1 resident now. Once it is published, its words can’t be changed');
      TestBed.resetTestingModule();
      const rows = [community('c1'), community('c2', 'b2'), community('c3'), community('c4')];
      const more = {
        context: vi.fn().mockResolvedValue({
          offices: [{ id: 'o1', name: 'Sample office' }],
          barangays: [
            { id: 'b1', name: 'Tawad' },
            { id: 'b2', name: 'Bacolod' },
          ],
          provider: 'unavailable',
          server_time: new Date().toISOString(),
          notice: '',
        }),
        communities: vi.fn().mockResolvedValue({ items: rows, next_cursor: null }),
      };
      const { page } = await asked(to({ community_ids: ['c1', 'c2'] }, 0), 'publish', more);
      expect(page.publishTo(page.bundle()!)).toBe('Sample c1 and Sample c2, in Barangays Tawad and Bacolod');
      expect(page.publishReach(page.bundle()!)).toBe('reaches no resident’s app inbox yet');
      expect(page.publishTo(to({ community_ids: ['c1', 'c2', 'c3', 'c4'] }, 9))).toBe('4 communities, in Barangays Tawad and Bacolod');
      // One the page hasn't read: only their number is certain, and no id is shown.
      expect(page.publishTo(to({ community_ids: ['c1', 'not-read'] }, 9))).toBe('2 communities');
    });

    it('N4: Withdraw says what changes for residents: a published one is marked, one never published reached nobody', async () => {
      const out = await asked(live('Published'), 'withdraw');
      expect(out.words).toContain('The app marks “Sample creek warning” as withdrawn at once and stops showing its message.');
      expect(text(out.el.querySelector('#rv-more summary'))).toContain('Ends it early');
      TestBed.resetTestingModule();
      const approved = await asked(live('Approved'), 'withdraw');
      expect(approved.words).toContain(
        '“Sample creek warning” was approved but never published, so no resident has seen it and nothing changes in the app.',
      );
      TestBed.resetTestingModule();
      const draft = await asked(live('Draft'), 'withdraw');
      expect(draft.words).toContain('“Sample creek warning” was never published, so no resident has seen it');
      expect(draft.words).not.toMatch(/Residents stop|marks/);
      expect(text(draft.el.querySelector('#rv-more summary'))).toContain('So it never goes out');
      const gone = live('Withdrawn');
      expect(draft.page.nextStep('withdraw', gone)).toBe('Withdrawn. It was never published, so no resident saw it.');
      gone.advisory.published_at = new Date().toISOString();
      expect(draft.page.nextStep('withdraw', gone)).toBe('Withdrawn. Residents no longer see it as current.');
    });

    it('a withdrawn advisory offers Write a corrected one, which starts as a copy and says why the old one was withdrawn', async () => {
      const gone = live('Withdrawn');
      gone.advisory = { ...gone.advisory, published_at: new Date().toISOString(), withdrawal_reason: 'Wrong barangay.' };
      const { el } = await open('review', gone, undefined, { event: 'd1', disaster: 'Sample typhoon' });
      const again = el.querySelector<HTMLAnchorElement>('.rvside .ended a')!;
      expect(text(again)).toBe('Write a corrected one');
      expect(again.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/compose?event=d1&disaster=Sample%20typhoon&replaces=a');
      TestBed.resetTestingModule();
      const reader = await open('review', gone, ['View', 'Publish']);
      expect(reader.el.querySelector('.rvside .ended a')).toBeNull();
      expect(text(reader.el.querySelector('.rvside .ended'))).toContain(
        'Residents no longer see it as current. If it is still needed, someone who writes advisories can write a corrected one.',
      );
      TestBed.resetTestingModule();
      const form = await open('compose', gone, undefined, { replaces: 'old1' });
      expect(text(form.el.querySelector('#replacing-note'))).toBe(
        '“Sample creek warning” was withdrawn (Wrong barangay). This one starts as a copy of it: put right what was wrong, then save it and send it for review.',
      );
      expect(form.page.draft().title).toBe('Sample creek warning');
      expect(form.page.replacing()?.ended).toBe(true);
    });
  });

  it('WA2 and S2.7 (25 Dec 2026): from a disaster’s page the ready-made drafts are open and their title starts with its name', async () => {
    const { el, page, fixture } = await open('compose', live('Draft'), undefined, { disaster: 'Typhoon Ben', event: 'ev1' });
    expect(page.draft().title).toBe('Typhoon Ben advisory');
    const pick = el.querySelector<HTMLSelectElement>('.starter select')!;
    expect(pick.disabled).toBe(false);
    const choose = (key: string) => {
      pick.value = key;
      pick.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    choose('typhoon-2');
    expect(page.draft().title).toBe('Typhoon Ben, Signal No. 2 over Milagros: prepare to evacuate');
    expect(page.draft().sms_text).toBe(page.draft().title + ': ' + page.draft().body);
    // The wrong level at 2 AM: another is one choice away while nothing was typed.
    choose('typhoon-3');
    expect(page.draft().title).toBe('Typhoon Ben, Signal No. 3 over Milagros: evacuate now if you are told to');
    expect(page.draft().level).toBe('danger');
    choose('surge');
    expect(page.draft().title).toBe('Typhoon Ben, storm surge warning: move away from the shore');
    // Something typed stays: the drafts close.
    page.setField('body', page.draft().body + ' Sample line.');
    fixture.detectChanges();
    expect(pick.disabled).toBe(true);
    page.useStarter('typhoon-3');
    expect(page.draft().title).toBe('Typhoon Ben, storm surge warning: move away from the shore');
  });

  it('WA2: a replacement for a new signal starts from the ready-made draft, with the typhoon’s name and its audience kept', async () => {
    const old = live('Published');
    old.advisory.content = {
      ...old.advisory.content,
      title: 'Typhoon Ben, Signal No. 2 over Milagros: prepare to evacuate',
      body: 'Sample body for Signal No. 2.',
      push_text: 'Sample push for Signal No. 2.',
      sms_text: 'Sample text for Signal No. 2.',
    };
    const { page } = await open('compose', old, undefined, { replaces: 'old1' });
    expect(page.starterBlocked()).toBe(false);
    page.useStarter('typhoon-3');
    const d = page.draft();
    expect(d.title).toBe('Typhoon Ben, Signal No. 3 over Milagros: evacuate now if you are told to');
    expect(d.community_ids).toEqual(['c1']);
    // The push and the text of the copy named the old signal.
    expect([d.push_text, d.sms_text].join(' ')).not.toContain('Signal No. 2');
    expect(d.push_text).toBe(d.body);
  });
});

describe('Edge cases N27 and N29 (25 Dec 2026): a typed advisory is not lost without a question', () => {
  afterEach(() => vi.restoreAllMocks());
  const saved = (): AlertBundle => {
    const b = bundle();
    return {
      ...b,
      advisory: {
        ...b.advisory,
        id: 'a1',
        state: 'Draft',
        content: {
          ...b.advisory.content,
          title: 'Saved title',
          body: 'Saved message',
          push_text: 'Saved message',
          sms_text: 'Saved title: Saved message',
          authority: 'Sample office',
          office_id: 'o1',
        },
      },
    } as AlertBundle;
  };
  async function open(id: string | null) {
    const current = signal(actor(['View', 'Edit advisory']));
    const signedIn = signal<Person | null>(current());
    const page = { items: [], next_cursor: null };
    const api = {
      context: vi.fn().mockImplementation(async () => ({
        offices: [{ id: 'o1', name: 'Sample office' }],
        barangays: [],
        provider: 'unavailable',
        server_time: new Date().toISOString(),
        notice: 'Sample notice.',
      })),
      communities: vi.fn().mockResolvedValue(page),
      history: vi.fn().mockResolvedValue(page),
      tasks: vi.fn().mockResolvedValue(page),
      deliveries: vi.fn().mockResolvedValue(page),
      get: vi.fn().mockImplementation(async () => saved()),
      create: vi.fn(),
      edit: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { view: 'compose' } }, paramMap: of(convertToParamMap(id ? { id } : {})) },
        },
      ],
    });
    const make = async () => {
      const fixture = TestBed.createComponent(LiveAlertsPage);
      const page = fixture.componentInstance;
      await until(
        () => !page.busy() && !!page.context(),
        () => fixture.detectChanges(),
      );
      const el = fixture.nativeElement as HTMLElement;
      /** Types into the title box, as a person does. */
      const type = (value: string) => {
        const box = Array.from(el.querySelectorAll('label'))
          .find((l) => fieldName(l) === 'Title')!
          .querySelector<HTMLInputElement>('input')!;
        box.value = value;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();
      };
      return { fixture, page, el, type };
    };
    return { ...(await make()), make, api, current, signedIn };
  }
  it('asks only once something was typed: never for the times and office the page filled in', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { page, el, type } = await open(null);
    expect(page.draft().issued_at).not.toBe('');
    el.querySelector<HTMLElement>('h1')!.click();
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    type('Boil water');
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('This advisory isn’t saved. Leave this page and discard what you typed?');
  });
  it('stepping out to Audiences keeps the draft and does not ask; back on Compose, leaving asks again', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { page, fixture, type, make } = await open(null);
    type('Boil water');
    page.keepDraft();
    expect(page.typed.leave()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    fixture.destroy();
    const back = await make();
    expect(back.page.draft().title).toBe('Boil water');
    expect(back.page.typed.leave()).toBe(false);
  });
  it('back from Audiences after someone else saved the advisory: their words stay, and only what was typed here goes on top (25 Dec 2026)', async () => {
    const { page, api, fixture, type, make } = await open('a1');
    type('New title');
    page.keepDraft();
    fixture.destroy();
    const theirs = saved();
    theirs.advisory.version = 3;
    Object.assign(theirs.advisory.content, {
      body: 'Their message',
      push_text: 'Their message',
      sms_text: 'Saved title: Their message',
    });
    api.get.mockResolvedValue(theirs);
    const back = await make();
    expect(back.page.draft()).toMatchObject({
      title: 'New title',
      body: 'Their message',
      push_text: 'Their message',
      sms_text: 'New title: Their message',
    });
    expect(back.page.notice()).toBe(
      'Someone else saved this advisory while you were away. What you typed is kept on the newer version. Check it, then save it.',
    );
    expect(back.page.typed.dirty()).toBe(true);
    expect(api.edit).not.toHaveBeenCalled();
  });
  it('back from Audiences after the advisory was published or ended: its closed boxes show what residents read (25 Dec 2026)', async () => {
    for (const [state, says] of [
      ['Published', 'Someone else published this advisory while you were away, so its words can’t be changed any more.'],
      ['Withdrawn', 'This advisory ended while you were away, so its words can’t be changed any more.'],
    ] as const) {
      TestBed.resetTestingModule();
      const { page, api, fixture, type, make } = await open('a1');
      type('New title');
      page.keepDraft();
      fixture.destroy();
      const out = saved();
      out.advisory.version = 3;
      out.advisory.state = state;
      out.advisory.published_at = '2026-12-25T04:00:00.000Z';
      api.get.mockResolvedValue(out);
      const back = await make();
      expect(back.page.draft().title).toBe('Saved title');
      expect(back.page.notice()).toContain(says);
      expect(back.page.notice()).toContain('What you typed wasn’t saved.');
      expect(back.page.typed.dirty()).toBe(false);
    }
  });
  it('a text message someone else wrote by hand stays when only the title was typed here (25 Dec 2026)', () => {
    const was = saved().advisory.content,
      typed = { ...was, title: 'New title', sms_text: 'New title: Saved message' };
    expect(joinDraft(was, typed, { ...was, sms_text: 'Written by hand' })).toMatchObject({
      title: 'New title',
      sms_text: 'Written by hand',
    });
    // And the one written by hand here stays too.
    expect(joinDraft(was, { ...typed, sms_text: 'Mine' }, { ...was, body: 'Their message' }).sms_text).toBe('Mine');
  });
  it.each([
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
  ])('a save refused with %i says why and keeps what was typed, over the advisory read again', async (status, code) => {
    const { page, api, type } = await open('a1');
    type('New title');
    api.edit.mockRejectedValue(new ApiError(status, code, 'Refused'));
    api.get.mockClear();
    await page.save();
    await until(() => !page.busy() && !!page.bundle());
    expect(api.get).toHaveBeenCalled();
    expect(page.missing()).toBe('');
    expect(page.draft().title).toBe('New title');
    expect(page.draft().body).toBe('Saved message');
    expect(page.error()).toContain('What you typed is still here.');
    expect(page.typed.dirty()).toBe(true);
  });
  it('a draft first saved on this page is read again after a refused save, so the next Save can’t make a second advisory', async () => {
    const { page, api, fixture, type } = await open(null);
    page['apply'](saved());
    fixture.detectChanges();
    type('New title');
    api.edit.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'Refused'));
    await page.save();
    await until(() => !page.busy() && !!page.bundle());
    expect(page.bundle()!.advisory.id).toBe('a1');
    expect(page.draft().title).toBe('New title');
    expect(page.typed.dirty()).toBe(true);
    api.edit.mockResolvedValue(saved());
    await page.save();
    expect(api.edit).toHaveBeenCalledTimes(2);
    expect(api.create).not.toHaveBeenCalled();
  });
  it('when the advisory can no longer be read, nothing of it stays on the page', async () => {
    const { page, api, type } = await open('a1');
    type('New title');
    api.edit.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'Refused'));
    api.get.mockRejectedValue(new ApiError(403, 'OUT_OF_SCOPE', 'Refused'));
    await page.save();
    await until(() => !page.busy() && !!page.missing());
    expect(page.bundle()).toBeNull();
    expect(page.draft()).toEqual(emptyAlertContent());
  });
  it('the session ending clears the page, and the same person finds the typed text again; another person does not', async () => {
    const { page, fixture, type, make, signedIn, current } = await open('a1');
    const me = current();
    type('New title');
    signedIn.set(null);
    current.set({ ...actor(), id: '' });
    fixture.detectChanges();
    expect(page.draft().title).toBe('');
    fixture.destroy();
    current.set(me);
    signedIn.set(me);
    const again = await make();
    expect(again.page.draft().title).toBe('New title');
    expect(again.page.notice()).toBe('What you typed before is back. Check it, then save it.');
    signedIn.set(null);
    current.set({ ...actor(), id: '' });
    again.fixture.detectChanges();
    again.fixture.destroy();
    current.set({ ...me, id: 'other' });
    signedIn.set(current());
    const other = await make();
    expect(other.page.draft().title).toBe('Saved title');
  });
});
