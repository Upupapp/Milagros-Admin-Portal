import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { AlertBundle, AlertsApi, emptyAlertContent } from '../../core/alerts-api';
import { LiveAlertsPage } from './alerts-live';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { hintText, officeHint, settleHint } from '../../../testing/office-hint';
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
  async function render(offices: number, items: unknown[] = []) {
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
      list: vi.fn().mockResolvedValue({ items, next_cursor: null }),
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
      () =>
        api.list.mock.calls.length > 0 &&
        !fixture.componentInstance.busy() &&
        text().includes(items.length ? 'Sample advisory' : 'No matching advisories'),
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
  it('explains an empty library to staff with Advisories & alerts but no office', async () => {
    const { fixture, hint } = await render(0);
    expect(hint.asked).toEqual(['alert']);
    expect(hintText(fixture)).toContain('Why is this queue empty?');
    expect(hintText(fixture)).toContain('Advisories & alerts advisory registry shows only records from the offices assigned to you');
  });
  it('stays hidden once an office is assigned', async () => {
    const { fixture } = await render(1);
    expect(hintText(fixture)).toBe('');
  });
  it('is not on a library that has advisories', async () => {
    const { fixture } = await render(0, [advisory]);
    expect(hintText(fixture)).toBe('');
  });
  it('Final-QA L-4: shows the stored stage In_review as plain words', async () => {
    const { fixture } = await render(1, [{ ...advisory, state: 'In_review' }]);
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('stored In review');
    expect(text).not.toContain('In_review');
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
    expect(page.actionReason('approve')).toBe('');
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
    expect(page.sendLock()).toBe('Sending needs the Send advisory permission, which your current access does not include.');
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
    expect(page.notice()).toBe('Review recorded. Next, someone who can approve advisories approves it.');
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
    provenance: { expires_at: '2026-12-11T01:20:00Z' },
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
  it('keeps every field in four short sections, Sources folded to one line', async () => {
    const { el, page, fixture } = await render();
    const secs = Array.from(el.querySelectorAll<HTMLDetailsElement>('.cform details.csec'));
    expect(secs.map((s) => s.querySelector('h3')!.textContent)).toEqual(['Message', 'Sources', 'Audience and time', 'Channels']);
    expect(secs.map((s) => s.open)).toEqual([true, false, true, true]);
    const fields = Array.from(el.querySelectorAll('.cform label.field')).map((l) => (l.childNodes[0].textContent ?? '').trim());
    for (const f of [
      'Title',
      'Advisory office',
      'Severity',
      'Authoritative body',
      'Protective action',
      'Assistance path',
      'Authority',
      'Optional HTTPS source reference',
      'Authority verification source',
      'Assistance verification source',
      'Audience',
      'Issue time',
      'Expiry time',
      'Equivalent push text',
      'Equivalent SMS text',
    ])
      expect(fields).toContain(f);
    page.setField('authority', 'Sample authority');
    page.setField('authority_source', 'Sample memo');
    fixture.detectChanges();
    expect(secs[1].querySelector('.csum')!.textContent).toBe('Authority Sample authority · authority source given · no HTTPS link');
  });
  it('shows chosen communities as chips; Add community opens the checklist and Manage audiences stays', async () => {
    const { el, page, fixture } = await render();
    expect(el.querySelector('#cf-communities')).toBeNull();
    click(el, 'Add community');
    fixture.detectChanges();
    const boxes = el.querySelectorAll<HTMLInputElement>('#cf-communities input[type=checkbox]');
    expect(boxes.length).toBe(2);
    page.chooseCommunity('c2', true);
    page.chooseCommunity('c1', true);
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.comrow .cchip')).map((c) => c.textContent!.trim())).toEqual([
      'Sample Bacolod community · 3 residents',
      'Sample Tawad community · 1 resident',
    ]);
    expect(Array.from(el.querySelectorAll('.comrow a')).map((a) => a.textContent!.trim())).toEqual(['Manage audiences']);
    el.querySelector<HTMLButtonElement>('.cchip button[aria-label="Remove Sample Bacolod community"]')!.click();
    fixture.detectChanges();
    expect(page.draft().community_ids).toEqual(['c1']);
  });
  it('asks for a correction reason only when editing a saved advisory, the only time save() sends one', async () => {
    const fresh = await render();
    expect(fresh.el.querySelector('.cfoot textarea')).toBeNull();
    expect(fresh.el.querySelector('.cfoot')!.textContent).toContain('Correction reason shows here when you edit a saved draft.');
    TestBed.resetTestingModule();
    const editing = await render(undefined, 'a');
    expect(editing.el.querySelector('.cfoot label')!.textContent).toContain('Correction reason (required when editing)');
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
    expect(phone()).toContain('Affected area: Sample Bacolod community, Sample Tawad community');
    expect(phone()).toContain('Source: Sample authority');
    expect(phone()).toContain('What to doSample action.');
    expect(phone()).toContain('Available assistanceSample assistance.');
    expect(phone()).toContain('Emergency · Call 911');
    expect(el.querySelector('.cprev .phone a')).toBeNull();
    click(el, 'Push');
    fixture.detectChanges();
    expect(phone()).toContain('Sample push.');
    click(el, 'SMS');
    fixture.detectChanges();
    expect(phone()).toContain('Sample SMS.');
    click(el, 'In the app');
    page.setAudience('municipality_public');
    fixture.detectChanges();
    expect(phone()).toContain('Affected area: Municipality-wide public advisory');
    expect(calls()).toBe(before);
  });
  it('locks the fields without Edit advisory, as before', async () => {
    const { el } = await render(['View']);
    expect(el.querySelector<HTMLFieldSetElement>('.cform fieldset.csecs')!.disabled).toBe(true);
  });
});

describe('Boards AdvSum-A, AdvRev-B, Push-B and AHist-A: an advisory in four steps', () => {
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
        audience: { ...bundle().audience, ...audience },
        provider: { state: 'unavailable', delivery_proven: false },
        outreach: [],
        server_time: new Date(now).toISOString(),
      }),
      history: vi.fn().mockResolvedValue({
        items: [{ id: 'h1', action: 'published', reason: 'Sample reason', recorded_at: new Date(now).toISOString(), snapshot: advisory }],
        next_cursor: null,
        withheld_scopes: false,
      }),
      tasks: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
      deliveries: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    };
    TestBed.configureTestingModule({
      imports: [LiveAlertsPage],
      providers: [
        provideRouter([]),
        { provide: AccessService, useValue: { current, signedIn: current, viewingAs: () => false, mode: 'api' } },
        { provide: AlertsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'review' } }, paramMap: of(convertToParamMap({ id: 'a' })) } },
      ],
    });
    const fixture = TestBed.createComponent(LiveAlertsPage);
    const el = fixture.nativeElement as HTMLElement;
    await until(
      () =>
        !fixture.componentInstance.busy() &&
        fixture.componentInstance.history().length === 1 &&
        el.querySelectorAll('app-page-parts .steps a').length === 4,
      () => fixture.detectChanges(),
    );
    return { fixture, el, page: fixture.componentInstance };
  }
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const badges = (el: HTMLElement) => Array.from(el.querySelectorAll('.tsteps .thead .pill')).map((p) => text(p));

  it('names the four steps; step 1 shows the times as tiles and where it stands in a rail', async () => {
    const { el } = await render();
    expect(Array.from(el.querySelectorAll('app-page-parts .steps a')).map((a) => text(a))).toEqual([
      '1Sample flood watch',
      '2Review, approve, publish',
      '3Push and text messages',
      '4Advisory history',
    ]);
    expect(text(el.querySelector('header.chead h1'))).toBe('Review & publication');
    expect(text(el.querySelector('.asum .bhead .pill'))).toBe('Draft · not published');
    expect(Array.from(el.querySelectorAll('.asum .fact small')).map((s) => text(s))).toEqual(['Checked', 'Issued', 'Expires', 'From']);
    expect(text(el.querySelector('.asum .facts'))).toContain('Sample office');
    expect(Array.from(el.querySelectorAll('.asum .acard h3')).map((h) => text(h))).toEqual(['Protective action', 'Assistance']);
    expect(text(el.querySelector('.rail'))).toContain('ApprovalNot approved yet');
    expect(text(el.querySelector('.rail'))).toContain('Text messagesText messages not connected yet');
    expect(text(el.querySelector('.rail'))).toContain('Draft: residents don’t see this until it is published.');
    // On Review & publication, its own link is left out; Coverage stays.
    const links = Array.from(el.querySelectorAll('.amain nav a')).map((a) => text(a));
    expect(links).toContain('Coverage & outreach');
    expect(links).not.toContain('Review & publication');
  });

  it('step 2 is one track: Done, Your turn or Locked per step, and the checks move to Approve once a review is recorded', async () => {
    const fresh = await render();
    expect(badges(fresh.el)).toEqual(['Your turn', 'Your turn', 'Locked']);
    expect(fresh.el.querySelectorAll('input[name="review-check-audience"]').length).toBe(1);
    TestBed.resetTestingModule();
    const reviewed = await render({ state: 'In_review', review: review(Date.now()) });
    expect(badges(reviewed.el)).toEqual(['Done', 'Your turn', 'Locked']);
    const steps = reviewed.el.querySelectorAll('.tsteps > li');
    expect(text(steps[0])).toContain('✓ Audience');
    expect(text(steps[0])).toContain('Evidence: Sample desk review');
    expect(steps[1].querySelectorAll('input[name="review-check-audience"]').length).toBe(1);
    expect(reviewed.el.querySelector('#rv-more')).toBeNull();
    Array.from(reviewed.el.querySelectorAll<HTMLButtonElement>('.arev .bhead button'))[0].click();
    reviewed.fixture.detectChanges();
    expect(Array.from(reviewed.el.querySelectorAll('#rv-more button')).map((b) => text(b))).toEqual([
      'Withdraw advisory',
      'Supersede with replacement',
    ]);
  });

  it('flow 04: the Publish step says a follow-up is needed where residents cannot be reached', async () => {
    const reach = {
      community_id: 'c1',
      current: true,
      known_registered_eligible: 1,
      unresolved_registered: 0,
      missing_phone: 2,
      missing_device: 0,
    };
    const { el } = await render({}, undefined, { unresolved_registered: 0, communities: [reach] });
    const note = el.querySelector('.tsteps > li:last-child #followup-needed')!;
    expect(text(note)).toContain('Before publishing, add a follow-up for residents this advisory can');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/sakuna/advisories-and-alerts/coverage/a');
  });

  it('a withdrawn advisory says so at the head of the track, with its reason', async () => {
    const { el } = await render({ state: 'Withdrawn', withdrawal_reason: 'Sample reason', published_at: new Date().toISOString() });
    expect(text(el.querySelector('.arev .ended'))).toBe('WithdrawnResidents no longer see it as current. Reason: Sample reason');
    expect(badges(el)[2]).toBe('Done');
    expect(text(el.querySelector('.asum .bhead .pill'))).toBe('Withdrawn');
  });

  it('step 3 shows the channels as switches, says text messages are not connected, and an empty log with its icon', async () => {
    const { el } = await render();
    expect(Array.from(el.querySelectorAll('.chans .chan b')).map((b) => text(b))).toEqual([
      'In-app inbox',
      'Push to phones',
      'Text messages',
    ]);
    expect(el.querySelectorAll('.chans input.switch').length).toBe(1);
    expect(text(el.querySelectorAll('.chans .chan')[2])).toContain('Not connected');
    expect(text(el.querySelector('.plog .dempty b'))).toBe('No delivery attempts yet');
    expect(el.querySelector('.chans fieldset, .chans')!.hasAttribute('disabled')).toBe(true);
  });

  it('step 4 is a locked timeline, and its last step leads back to the advisories', async () => {
    const { el, fixture } = await render();
    expect(text(el.querySelector('.ahist .lockchip'))).toBe('Can’t be changed');
    expect(text(el.querySelector('.hlist summary .hn'))).toBe('PublishedSample reason');
    el.querySelectorAll<HTMLAnchorElement>('app-page-parts .steps a')[3].click();
    fixture.detectChanges();
    const done = Array.from(el.querySelectorAll<HTMLAnchorElement>('app-page-parts .pager a')).find((a) => text(a).startsWith('Done'))!;
    expect(text(done)).toBe('Done: back to advisories');
    expect(done.getAttribute('href')).toBe('/sakuna/advisories-and-alerts');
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
  it('says plainly when a published advisory reached no one', () => {
    const { page } = setup();
    const b = withAudience(0);
    expect(page.nextStep('publish', b)).toBe('Published. No residents in this audience can receive it yet. See Coverage & outreach.');
    const reached = { ...b, advisory: { ...b.advisory, publication: { recipient_count: 3 } } } as AlertBundle;
    expect(page.nextStep('publish', reached)).toBe('Published in the app. Residents in its audience have it in their inbox.');
  });
  it('makes the signed-in person the follow-up owner unless someone else is chosen', () => {
    const { page } = setup();
    page.bundle.set(withAudience(1));
    const run = vi.spyOn(page, 'run').mockResolvedValue(undefined);
    page.followupDraft.set({ community_id: 'c1', owner_person_id: '', finding: 'f', action: 'a', due_on: '2999-01-01' });
    page.followup();
    expect((run.mock.calls[0][2] as { owner_person_id: string }).owner_person_id).toBe('staff');
    page.ownerOther.set(true);
    page.followupDraft.update((d) => ({ ...d, owner_person_id: 'someone-else' }));
    page.followup();
    expect((run.mock.calls[1][2] as { owner_person_id: string }).owner_person_id).toBe('someone-else');
  });
});
