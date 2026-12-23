import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, afterEach } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, Person } from './access';
import { API_CONFIG } from './api-config';
import { tabByKey } from './nav';
import { SAKUNA_GROUPS, groupOfUrl, sakunaEntries, tabOfUrl, visibleTabs, visibleTools } from './sakuna-groups';
import { fakeBackend } from '../../testing/fake-api';

/**
 * Sakuna v2 §1 (AUDIT-NAV.md rev 2): the Sakuna sidebar is grouped for display only. Old routes still resolve, each
 * role sees the entries the audit lists and lands where it says, and nothing the person cannot open is shown.
 */
const person = (subs: string[], superAdmin = false): Person => ({
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin,
  scope: 'lgu',
  tabs: { sakuna: { subs, items: {} } },
});
/** The 18 API-mode Sakuna subs: the 10 in core/nav.ts plus the 8 the backend appends. */
const API_SUBS = [
  ...tabByKey('sakuna')!.subs,
  ...[
    'centre-readiness',
    'synthetic-checkout',
    'synthetic-arrival',
    'evacuation-planning',
    'centre-administrative-review',
    'centre-configuration',
    'centre-profiles',
    'coordination-directory',
  ].map((slug) => ({ slug, label: slug })),
];
const labels = (p: Person, mode: 'api' | 'local' = 'api', subs = API_SUBS) => sakunaEntries(p, mode, subs).map((e) => e.label);
const landing = (p: Person, label: string, mode: 'api' | 'local' = 'api') =>
  sakunaEntries(p, mode, API_SUBS).find((e) => e.label === label)?.path;

// The test-only grants of setup-product-testing.mjs (pending Q-01), as the live check used them.
const ROLES: Record<string, Person> = {
  sa: person([], true),
  desk: person([
    'incident-reports',
    'hotlines',
    'evacuation-centres',
    'advisories-and-alerts',
    'barangay-preparedness',
    'command-and-response',
    'evacuee-monitoring',
    'centre-profiles',
  ]),
  head: person(['incident-reports', 'hotlines', 'evacuation-centres', 'advisories-and-alerts', 'command-and-response']),
  viewer: person(['incident-reports', 'hotlines', 'evacuation-centres', 'advisories-and-alerts']),
  tawad1: person(['incident-reports']),
  mswdo: person(['evacuee-monitoring', 'relief-and-logistics']),
  centreManager: person(['evacuee-monitoring', 'centre-readiness']),
};

describe('Sakuna v2 §1: the grouped Sakuna sidebar', () => {
  it('shows each role the entries the audit lists, 18 items becoming 9 for the Super Admin, Disasters first (Sakuna step 2)', () => {
    expect(labels(ROLES['sa'])).toEqual([
      'Disasters',
      'Incident reports',
      'Hotlines',
      'Evacuation centers',
      'Advisories & alerts',
      'Barangay preparedness',
      'Relief & logistics',
      'Damage & needs',
      'Reports',
    ]);
    expect(labels(ROLES['desk'])).toEqual([
      'Disasters',
      'Incident reports',
      'Hotlines',
      'Evacuation centers',
      'Advisories & alerts',
      'Barangay preparedness',
    ]);
    // QA-04 H4: the older Evacuation centres grant opens nothing in API builds, so it shows no entry.
    expect(labels(ROLES['head'])).toEqual(['Disasters', 'Incident reports', 'Hotlines', 'Advisories & alerts']);
    expect(labels(ROLES['viewer'])).toEqual(['Disasters', 'Incident reports', 'Hotlines', 'Advisories & alerts']);
    expect(labels(ROLES['viewer'], 'local', tabByKey('sakuna')!.subs)).toEqual([
      'Incident reports',
      'Hotlines',
      'Evacuation centers',
      'Advisories & alerts',
    ]);
    expect(labels(ROLES['tawad1'])).toEqual(['Disasters', 'Incident reports']);
    expect(labels(ROLES['mswdo'])).toEqual(['Evacuation centers', 'Relief & logistics']);
    expect(labels(ROLES['centreManager'])).toEqual(['Evacuation centers']);
  });

  it('lands each role on its first tab: the Center Manager on Readiness, MSWDO on Evacuees', () => {
    expect(landing(ROLES['centreManager'], 'Evacuation centers')).toBe('/sakuna/centre-readiness');
    expect(landing(ROLES['mswdo'], 'Evacuation centers')).toBe('/sakuna/evacuee-monitoring');
    expect(landing(ROLES['desk'], 'Evacuation centers')).toBe('/sakuna/evacuation-centres');
    expect(landing(ROLES['head'], 'Evacuation centers')).toBeUndefined(); // QA-04 H4: no link to the explanation page
    expect(landing(ROLES['head'], 'Incident reports')).toBe('/sakuna/incident-reports');
    // A Command & response holder without Incident reports still lands on the merged list.
    expect(landing(person(['command-and-response']), 'Incident reports')).toBe('/sakuna/incident-reports');
  });

  it('shows a tab only when the person can open the sub its route checks', () => {
    const ec = SAKUNA_GROUPS.find((g) => g.key === 'evacuation-centres')!;
    // Centers design (owner, 15 Dec 2026): Readiness and Configuration are not tabs; the Center Manager still lands on Readiness.
    expect(visibleTabs(ec, ROLES['centreManager'], 'api').map((t) => t.label)).toEqual(['Evacuees', 'Receiving', 'Family profiling']);
    expect(visibleTabs(ec, ROLES['desk'], 'api').map((t) => t.label)).toEqual(['Centers', 'Evacuees', 'Receiving', 'Family profiling']);
    expect(visibleTabs(ec, ROLES['head'], 'api').map((t) => t.label)).toEqual([]);
    expect(visibleTabs(ec, ROLES['head'], 'local').map((t) => t.label)).toEqual(['Centers', 'Map', 'Configuration']);
    expect(visibleTools(ec, ROLES['desk'], 'api')).toEqual([]);
    // Centre reviews are decided only by an ordinary named person (backend REVIEW_AUTHORITY), so the Super Admin gets no link.
    // Owner, 15 Dec 2026: the practice pages are not linked, and the review is a tab.
    expect(visibleTools(ec, ROLES['sa'], 'api')).toEqual([]);
    expect(visibleTabs(ec, person(['centre-administrative-review']), 'api').map((t) => t.label)).toContain('Administrative review');
    const ir = SAKUNA_GROUPS.find((g) => g.key === 'incident-reports')!;
    expect(visibleTabs(ir, ROLES['tawad1'], 'api').map((t) => t.label)).toEqual(['Reports']);
    expect(visibleTabs(ir, ROLES['head'], 'api').map((t) => t.label)).toEqual([
      'Reports',
      'Incident queue',
      'Command overview',
      'Teams & assets',
    ]);
    // Test matrix C5.2: "Add a report" opens the intake, which needs Edit on Command & response; without it the tab is hidden.
    const head = ROLES['head'];
    const writer = { ...head, tabs: { sakuna: { ...head.tabs['sakuna'], items: { 'Command & response': ['View', 'Edit'] } } } };
    expect(visibleTabs(ir, writer, 'api').map((t) => t.label)).toContain('Add a report');
  });

  it('keeps every sub somewhere: a sub no group knows gets its own entry', () => {
    const extra = [...API_SUBS, { slug: 'future-sub', label: 'Future sub' }];
    expect(sakunaEntries(person(['future-sub']), 'api', extra)).toEqual([
      { key: 'future-sub', label: 'Future sub', path: '/sakuna/future-sub' },
    ]);
  });

  it('puts every Sakuna address in its group and tab, record pages under the list they came from', () => {
    const at = (url: string) => {
      const g = groupOfUrl(url);
      return g ? g.key + ' › ' + (tabOfUrl(g, url)?.label ?? '') : null;
    };
    expect(at('/sakuna/incident-reports')).toBe('incident-reports › Reports');
    expect(at('/sakuna/incident-reports/IR-2026-0001')).toBe('incident-reports › Reports');
    expect(at('/sakuna/command-and-response/incident/abc')).toBe('incident-reports › Reports');
    expect(at('/sakuna/command-and-response/validate/abc')).toBe('incident-reports › Reports');
    expect(at('/sakuna/command-and-response')).toBe('incident-reports › Command overview');
    expect(at('/sakuna/command-and-response/command')).toBe('incident-reports › Command overview');
    expect(at('/sakuna/command-and-response/queue')).toBe('incident-reports › Incident queue');
    expect(at('/sakuna/command-and-response/resource-edit/x')).toBe('incident-reports › Teams & assets');
    expect(at('/sakuna/hotlines')).toBe('hotlines › Hotlines');
    expect(at('/sakuna/hotlines/coordination')).toBe('hotlines › Coordination directory');
    expect(at('/sakuna/coordination-directory')).toBe('hotlines › Coordination directory');
    expect(at('/sakuna/centre-profiles/profile/x')).toBe('evacuation-centres › Centers');
    expect(at('/sakuna/evacuation-centres/not-available')).toBe('evacuation-centres › Centers');
    expect(at('/sakuna/evacuation-centres/map')).toBe('evacuation-centres › Map');
    expect(at('/sakuna/centre-originals/originals')).toBe('evacuation-centres › Configuration');
    expect(at('/sakuna/evacuee-monitoring/x/arrival')).toBe('evacuation-centres › Centers');
    expect(at('/sakuna/evacuee-monitoring/checkin')).toBe('evacuation-centres › Centers');
    expect(at('/sakuna/evacuee-monitoring/receiving')).toBe('evacuation-centres › Receiving');
    expect(at('/sakuna/evacuation-centres/family-profiling')).toBe('evacuation-centres › Family profiling');
    expect(at('/sakuna/synthetic-checkout/checkout')).toBe('evacuation-centres › Sample checkout');
    expect(at('/sakuna/centre-administrative-review/overview')).toBe('evacuation-centres › Administrative review');
    expect(at('/sakuna/relief-and-logistics/needs/x')).toBe('relief-and-logistics › Relief & logistics');
  });

  it('local mode (sample-data build) groups its 10 subs the same way and offers only pages that exist there', () => {
    const local = tabByKey('sakuna')!.subs;
    expect(labels(ROLES['sa'], 'local', local)).toEqual([
      'Incident reports',
      'Hotlines',
      'Evacuation centers',
      'Advisories & alerts',
      'Barangay preparedness',
      'Relief & logistics',
      'Damage & needs',
      'Reports',
    ]);
    const ec = SAKUNA_GROUPS.find((g) => g.key === 'evacuation-centres')!;
    expect(visibleTabs(ec, ROLES['sa'], 'local').map((t) => t.path)).toEqual([
      '/sakuna/evacuation-centres',
      '/sakuna/evacuation-centres/map',
      '/sakuna/centre-configuration/overview',
      '/sakuna/evacuee-monitoring',
    ]);
    expect(visibleTools(ec, ROLES['sa'], 'local')).toEqual([]);
    const hl = SAKUNA_GROUPS.find((g) => g.key === 'hotlines')!;
    expect(visibleTabs(hl, ROLES['sa'], 'local').map((t) => t.path)).toEqual(['/sakuna/hotlines', '/sakuna/hotlines/coordination']);
  });
});

describe('Sakuna v2 §1: old routes and the shell (API mode)', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  async function start(who: string) {
    sessionStorage.clear();
    api = fakeBackend();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    const body = document.body;
    return { harness, router, body };
  }

  const old: [string, string?][] = [
    ['/sakuna/incident-reports'],
    ['/sakuna/hotlines'],
    ['/sakuna/evacuation-centres'],
    ['/sakuna/advisories-and-alerts'],
    // Owner (13 Dec 2026): one list of barangays; the old Registry and Planning addresses lead there.
    ['/sakuna/barangay-preparedness', '/sakuna/barangay-preparedness/risk'],
    ['/sakuna/barangay-preparedness/registry', '/sakuna/barangay-preparedness/risk'],
    ['/sakuna/barangay-preparedness/planning', '/sakuna/barangay-preparedness/risk'],
    ['/sakuna/command-and-response'],
    ['/sakuna/command-and-response/queue'],
    ['/sakuna/command-and-response/intake'],
    ['/sakuna/command-and-response/resources'],
    ['/sakuna/evacuee-monitoring'],
    ['/sakuna/relief-and-logistics'],
    ['/sakuna/damage-and-needs'],
    ['/sakuna/reports-and-executive'],
    ['/sakuna/centre-readiness'],
    ['/sakuna/synthetic-checkout', '/sakuna/synthetic-checkout/checkout'],
    ['/sakuna/synthetic-arrival', '/sakuna/synthetic-arrival/arrival'],
    ['/sakuna/evacuation-planning', '/sakuna/evacuation-planning/access'],
    ['/sakuna/centre-administrative-review', '/sakuna/centre-administrative-review/overview'],
    ['/sakuna/centre-configuration', '/sakuna/centre-configuration/overview'],
    ['/sakuna/centre-profiles'],
    ['/sakuna/coordination-directory'],
    ['/sakuna/hotlines/coordination'],
    ['/sakuna/evacuation-centres/map'],
    ['/sakuna/evacuee-monitoring/receiving'],
    ['/sakuna/evacuation-centres/family-profiling'],
  ];
  // One address per test (19 Dec 2026): each page gets its own time limit, so a busy pre-push run can't push a
  // group of heavy pages past it.
  for (const [url, to] of old) {
    it(`every old Sakuna address still opens its own page (no not-found, no no-access) for the Super Admin: ${url}`, async () => {
      const { harness, router } = await start('sa');
      await harness.navigateByUrl(url);
      expect(router.url, url).toBe(to ?? url);
    });
  }

  it('highlights the group in the sidebar and shows one row of its tabs, and no practice tools line', async () => {
    const { harness, body } = await start('sa');
    await harness.navigateByUrl('/sakuna/command-and-response/queue');
    harness.detectChanges();
    const side = () => Array.from(body.querySelectorAll('nav.side ul a')).map((a) => a.textContent!.trim());
    // Q-55: "Overview" first, then the same groups (display only); FE-17: the staff FAQ last.
    expect(side()).toEqual([
      'Overview',
      'Disasters',
      'Incident reports',
      'Hotlines',
      'Evacuation centers',
      'Advisories & alerts',
      'Barangay preparedness',
      'Relief & logistics',
      'Damage & needs',
      'Reports',
      'Staff guide',
    ]);
    expect(body.querySelector('nav.side ul a.active')?.textContent?.trim()).toBe('Incident reports');
    // FE-06: the Command queue is a board, so the group's tabs are its own chips under the banner and the shell's row is hidden.
    const chips = () => Array.from(body.querySelectorAll('main app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim());
    expect(chips()).toEqual(['Reports', 'Incident queue', 'Command overview', 'Teams & assets', 'Add a report']);
    expect(body.querySelector('main app-board-tabs a.on')?.childNodes[0].textContent?.trim()).toBe('Incident queue');
    expect(body.querySelector('main nav.grouptabs')).toBeNull();
    // No second row: the page's own screen pills are gone.
    expect(body.querySelector('nav[aria-label="Command screens"]')).toBeNull();
    await harness.navigateByUrl('/sakuna/centre-profiles');
    harness.detectChanges();
    expect(body.querySelector('nav.side ul a.active')?.textContent?.trim()).toBe('Evacuation centers');
    expect(body.querySelector('main nav.grouptabs a.active')?.textContent?.trim()).toBe('Centers');
    // Owner, 15 Dec 2026: no Training and drills strip under the page.
    expect(body.querySelector('main p.tools')).toBeNull();
    expect(body.querySelector('main nav.drills')).toBeNull();
    // A page that already had the row of all Sakuna sub-pills no longer repeats it.
    await harness.navigateByUrl('/sakuna/hotlines');
    harness.detectChanges();
    expect(body.querySelector('main .subtabs')).toBeNull();
    // FE-01: the Hotlines board draws the group's tabs as its own chips under the banner, so the shell's row is hidden there.
    expect(body.querySelector('main nav.grouptabs')).toBeNull();
    expect(Array.from(body.querySelectorAll('main app-board-tabs a')).map((a) => a.childNodes[0].textContent!.trim())).toEqual([
      'Hotlines',
      'Coordination directory',
    ]);
  });

  it('a one-tab role sees no tab row; the Auditor (older Evacuation centers grant only) gets no Evacuation centers link, and its typed address explains', async () => {
    const { harness, router, body } = await start('viewer');
    await harness.navigateByUrl('/sakuna/incident-reports');
    harness.detectChanges();
    expect(body.querySelector('main nav.grouptabs')).toBeNull();
    const side = Array.from(body.querySelectorAll<HTMLAnchorElement>('nav.side ul a')).map((a) => a.textContent!.trim());
    expect(side).not.toContain('Evacuation centers');
    expect(Array.from(body.querySelectorAll('main a[href="/sakuna/evacuation-centres"]'))).toEqual([]);
    await harness.navigateByUrl('/sakuna/evacuation-centres');
    expect(router.url).toBe('/sakuna/evacuation-centres/not-available');
  });
});
