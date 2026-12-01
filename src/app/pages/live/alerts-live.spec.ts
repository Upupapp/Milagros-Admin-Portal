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
