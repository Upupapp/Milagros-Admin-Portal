import { EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router, UrlTree } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { CommandApi } from '../../core/command-api';
import { centresEntryGuard } from '../../core/guards';
import { pageFor } from '../../core/pages';
import { Call, envelope, fakeBackend } from '../../../testing/fake-api';
import { until } from '../../../testing/until';
import { LiveCommandPage } from './command-live';
import { EVAC_LABELS } from './evacuees';

/** E2E-1 portal findings (E2E-FINDINGS.md § E2E-1). */
const sakuna = (subs: string[], items: Record<string, string[]> = {}): Person => ({
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs, items } },
});

describe('E2E1-05 a locked command form says which permission is missing', () => {
  it('Staff intake without Edit on Command & response names it', () => {
    TestBed.configureTestingModule({
      imports: [LiveCommandPage],
      providers: [
        {
          provide: AccessService,
          useValue: { current: signal(sakuna(['command-and-response'], { 'Command & response': ['View', 'Verify', 'Respond'] })) },
        },
        {
          provide: CommandApi,
          useValue: {
            context: vi.fn().mockResolvedValue({ offices: [], barangays: [] }),
            events: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
          },
        },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { view: 'intake' } }, paramMap: of(convertToParamMap({})) } },
      ],
    }).overrideComponent(LiveCommandPage, { set: { template: '', imports: [] } });
    const page = TestBed.createComponent(LiveCommandPage).componentInstance;
    expect(page.formLock('Edit')).toBe('Your access does not include Edit for Command & response.');
  });
});

describe('E2E1-06 the assistance form names the empty field', () => {
  it('turns the server\'s "Too small" into the field label and a plain request', () => {
    const e = new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [
      { path: '/fields/kind', message: 'Too small: expected string to have >=1 characters' },
      { path: '/fields/provider', message: 'Too small: expected string to have >=1 characters' },
    ]);
    const text = describeError(e, EVAC_LABELS);
    expect(text).toContain('Assistance kind: fill this in.');
    // Test matrix D7.1 (24 Dec 2026): each field by its label on screen ("Given by"), never the server's name for it.
    expect(text).toContain('Given by: fill this in.');
    expect(text).not.toContain('Recorded provider');
    expect(text).not.toContain('Too small');
  });
});

describe('E2E1-12 the Evacuation centers address lands on the first tab the person can use', () => {
  const guard = (p: Person) => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessService, useValue: { current: signal(p), mode: 'api' } }],
    });
    const out = runInInjectionContext(TestBed.inject(EnvironmentInjector), () => centresEntryGuard({} as never, {} as never));
    return out instanceof UrlTree ? TestBed.inject(Router).serializeUrl(out) : out;
  };
  it('the MSWDO Officer (Evacuee monitoring only) goes to Evacuees, not to "no access"', () => {
    expect(guard(sakuna(['evacuee-monitoring', 'relief-and-logistics']))).toBe('/sakuna/evacuee-monitoring');
  });
  it('the Center Manager goes to Readiness; the Head still gets the explanation page; Center profiles opens it', () => {
    expect(guard(sakuna(['evacuee-monitoring', 'centre-readiness']))).toBe('/sakuna/centre-readiness');
    TestBed.resetTestingModule();
    expect(guard(sakuna(['evacuation-centres']))).toBe('/sakuna/evacuation-centres/not-available');
    TestBed.resetTestingModule();
    expect(guard(sakuna(['centre-profiles']))).toBe(true);
    TestBed.resetTestingModule();
    expect(guard(sakuna(['incident-reports']))).toBe('/no-access');
  });
});

describe('E2E1-16 Tulong pages do not claim a fixed number of programs', () => {
  it('has no hard-coded count', () => {
    for (const slug of ['applications', 'programs']) expect(pageFor('tulong', slug)?.desc ?? '', slug).not.toMatch(/\b10\b/);
  });
});

describe('E2E1-11 and E2E1-15 in API mode', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });
  async function open(url: string, handler: (c: Call) => { status: number; body?: unknown } | undefined) {
    sessionStorage.clear();
    api = fakeBackend();
    api.on(handler, true);
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const body = document.body;
    return {
      harness,
      body,
      settle: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
      text: () => body.textContent!.replace(/\s+/g, ' '),
    };
  }

  it('E2E1-11: Categories & tags reads the server, adds and hides categories, and says what hiding does', async () => {
    const cats = [
      { id: 'c1', key: 'health', name: 'Health', used_for: 'Clinics and health drives', status: 'Active', sort: 1, posts: 2, events: 1 },
    ];
    const t = await open('/balita/categories-and-tags', (c) => {
      if (c.path === '/staff/categories' && c.method === 'GET') return { status: 200, body: { items: cats } };
      if (c.path === '/staff/categories/c1' && c.method === 'PATCH') {
        Object.assign(cats[0], c.body as object);
        return { status: 200, body: cats[0] };
      }
      return undefined;
    });
    await t.settle(() => t.text().includes('Clinics and health drives'));
    expect(t.text()).not.toContain('Sample data, not live');
    expect(t.text()).toContain('Hidden categories stay on the posts that have them but are not offered for new ones.');
    expect(t.text()).not.toContain('There are no separate tags.');
    [...t.body.querySelectorAll<HTMLButtonElement>('main button')].find((b) => b.textContent?.trim() === 'Health')!.click();
    t.harness.detectChanges();
    [...t.body.querySelectorAll<HTMLButtonElement>('main button')].find((b) => b.textContent?.trim() === 'Hide')!.click();
    t.harness.detectChanges();
    [...t.body.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find((b) => b.textContent?.trim() === 'Hide')!.click();
    await t.settle(() => t.text().includes('The category is hidden.'));
    const patch = api.calls.find((c) => c.path === '/staff/categories/c1' && c.method === 'PATCH')!;
    expect(patch.body).toMatchObject({ status: 'Hidden' });
  });

  it('E2E1-15: the Incident reports search applies as you type, after a short pause', async () => {
    const t = await open('/sakuna/incident-reports', (c) => {
      if (c.path === '/staff/incident-register')
        return {
          status: 200,
          body: {
            items: [],
            next_cursor: null,
            sources: {
              command: { status: 'available', reasons: [], complete: true, checked_at: '', data: { matched: 0 } },
              legacy: { status: 'available', reasons: [], complete: true, checked_at: '', data: { matched: 0 } },
            },
          },
        };
      if (c.path === '/staff/sakuna-analytics/incidents') return envelope(404, 'NOT_FOUND') as { status: number; body: unknown };
      return undefined;
    });
    await t.settle(() => api.calls.some((c) => c.path === '/staff/incident-register'));
    const box = t.body.querySelector<HTMLInputElement>('main .toolbar input[type=search]')!;
    box.value = 'IR-2026';
    box.dispatchEvent(new Event('input'));
    t.harness.detectChanges();
    await t.settle(() =>
      api.calls.some((c) => c.path === '/staff/incident-register' && new URLSearchParams(c.search).get('q') === 'IR-2026'),
    );
  });
});
