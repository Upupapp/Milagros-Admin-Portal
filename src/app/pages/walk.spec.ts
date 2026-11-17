import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';
import { routes } from '../app.routes';
import { AccessService, PEOPLE, Person, can, canOpenSub } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiError } from '../core/api-client';
import { FilesApi } from '../core/files-api';
import { Payment, ServicesApi } from '../core/services-api';
import { TABS } from '../core/nav';
import { until } from '../../testing/until';
import { LivePayments } from './live/payments';
import { LiveRequestPage } from './live/request-page';

/**
 * Walks the portal as each sample person: opens every page they are given, switches every tab on it,
 * and follows every link it shows. A link shown to someone must never lead them to a dead end.
 */
const DEAD = /is not here|^No access|not found|Page not found/i;

async function walk(as: string) {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  const router = TestBed.inject(Router);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const me = access.current();
  const starts = TABS.flatMap((t) => t.subs.filter((s) => canOpenSub(me, t.key, s.slug)).map((s) => '/' + t.key + '/' + s.slug));

  const seen = new Set<string>();
  const queue: { url: string; from: string }[] = starts.map((url) => ({ url, from: 'sidebar' }));
  const dead: string[] = [];
  const errors: string[] = [];
  let visited = 0;

  const collect = (from: string) => {
    for (const a of Array.from(body().querySelectorAll<HTMLAnchorElement>('main a[href], nav a[href], header a[href]'))) {
      const href = a.getAttribute('href')!;
      if (!href.startsWith('/') || seen.has(href)) continue;
      seen.add(href);
      queue.push({ url: href, from });
    }
  };

  while (queue.length && visited < 700) {
    const { url, from } = queue.shift()!;
    visited++;
    try {
      await harness.navigateByUrl(url);
      harness.detectChanges();
    } catch (e) {
      errors.push(url + ' (from ' + from + '): ' + String(e).slice(0, 160));
      continue;
    }
    const h1 = body().querySelector('main h1')?.textContent?.trim() ?? '';
    if (/^\/(no-access|not-found)/.test(router.url) || DEAD.test(h1)) { dead.push(url + ' -> "' + (h1 || router.url) + '" (shown on ' + from + ')'); continue; }
    if (!h1) dead.push(url + ' -> no heading (shown on ' + from + ')');
    // Template code showing as text means a binding did not compile as intended.
    if ((body().querySelector('main')?.textContent ?? '').includes('{{')) errors.push(url + ': raw template text on the page');
    collect(url);
    // Each tab of a record page can show more links.
    const tabs = Array.from(body().querySelectorAll<HTMLButtonElement>('main [role=tab]'));
    for (let i = 0; i < tabs.length; i++) {
      try {
        Array.from(body().querySelectorAll<HTMLButtonElement>('main [role=tab]'))[i]?.click();
        harness.detectChanges();
        collect(url + ' › ' + (tabs[i].textContent ?? '').trim());
      } catch (e) {
        errors.push(url + ' tab ' + i + ': ' + String(e).slice(0, 160));
      }
    }
  }
  return { dead, errors, visited, starts: starts.length };
}

describe('walking the portal as each sample person', () => {
  for (const p of PEOPLE) {
    it(p.name + ': every link shown leads somewhere they can open', async () => {
      const r = await walk(p.id);
      expect(r.errors, 'errors').toEqual([]);
      expect(r.dead, 'dead ends').toEqual([]);
      expect(r.visited).toBeGreaterThanOrEqual(r.starts);
    }, 120000);
  }
});

/**
 * FE-18 (QA-02): a cashier on Payments › Transactions (API build). Every request link the list shows is followed to the
 * request's page, served by a fake server that refuses as the real one does (403 MISSING_ACTION without View on the
 * item, 403 OUT_OF_SCOPE outside the person's barangays). None may end on "That request is not here".
 */
describe('walking Payments › Transactions as a cashier (API build)', () => {
  const synthetic = (roleKey: string, scope: Person['scope'], items: Record<string, string[]>): Person => ({
    id: roleKey, name: 'Synthetic ' + roleKey, role: roleKey, roleKey, superAdmin: false, scope,
    tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View'] } }, dokyu: { subs: ['request-queue'], items } },
  });
  const cashiers = [
    synthetic('treasurer', 'lgu', { Cedula: ['View', 'Process', 'Approve', 'Release'] }),
    synthetic('barangay-treasurer', ['Tawad'], { 'Barangay Clearance': ['View'] }),
  ];
  const rows: Payment[] = [
    ['1', 'Live Birth copy', 'Matanglad', 'lgu'], ['2', 'Live Birth copy', 'Tawad', 'lgu'], ['3', 'Cedula', 'Tawad', 'lgu'],
    ['4', 'Barangay Clearance', 'Tawad', 'barangay'], ['5', 'Barangay Clearance', 'Bacolod', 'barangay'],
  ].map(([id, item, barangay, handled_by]) => ({
    id, ref: 'PAY-' + id, request_id: 'req-' + id, request_reference: 'DR-' + id, method: 'Onsite', provider: 'counter', amount_centavos: 5000, amount: '₱50.00',
    status: 'paid', paid_at: '2026-11-17T01:00:00Z', refunded_centavos: 0, created_at: '2026-11-17T01:00:00Z', barangay, item, handled_by, refunds: [], version: 1,
  }) as Payment);
  /** The server's answer to GET /staff/requests/:id for this person. */
  const server = (me: Person) => (id: string) => {
    const p = rows.find((x) => x.request_id === id)!;
    if (!can(me, 'dokyu', p.item, 'View')) return Promise.reject(new ApiError(403, 'MISSING_ACTION', 'View is needed', { item: p.item }));
    if (Array.isArray(me.scope) && !me.scope.includes(p.barangay)) return Promise.reject(new ApiError(403, 'OUT_OF_SCOPE', 'Outside your barangays'));
    return Promise.resolve({
      id, reference_no: p.request_reference, kind: 'dokyu', service_key: 'k', item: p.item, type_name: p.item, applicant_name: 'Synthetic Resident', barangay: p.barangay,
      status: 'Approved', stage: 3, submitted_at: '2026-11-17T01:00:00Z', source: 'Mobile App', handled_by: p.handled_by, claimed_by_user_id: null, claimed_by_name: null,
      open_flags: 0, requires_payment: true, paid: true, appeal_state: null, can_work: true, version: 1, answers: [], history: [], missing_actions: [], wrong_level: false,
      appeal: null, release: null, rejection: null, requirements: [], steps: [], payment: { required: true, fee: '₱50.00', needs_fee: false, paid: true, method: 'Onsite', reference: p.ref },
    });
  };
  const providers = (me: Person, extra: unknown[]) => [
    provideRouter([]),
    { provide: AccessService, useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL') } },
    { provide: FilesApi, useValue: { sample: false, meta: vi.fn(), bytes: vi.fn() } },
    { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ...extra,
  ];

  for (const me of cashiers) {
    it(me.role + ': every request link on Transactions opens that request', async () => {
      const api = { payments: vi.fn().mockResolvedValue({ items: rows, next_cursor: null }), catalogue: vi.fn().mockRejectedValue(new Error('offline')), request: vi.fn(server(me)) };
      TestBed.configureTestingModule({ providers: providers(me, [{ provide: ServicesApi, useValue: api }]) });
      const list = TestBed.createComponent(LivePayments);
      const el = list.nativeElement as HTMLElement;
      await until(() => el.querySelectorAll('tbody tr').length === rows.length, () => list.detectChanges());
      const links = [...el.querySelectorAll<HTMLAnchorElement>('tbody a[href^="/requests/"]')].map((a) => a.getAttribute('href')!);
      // Each refused request is plain text: the walk below must still find at least one link to follow.
      expect(links.length).toBeGreaterThan(0);
      expect(links.length).toBeLessThan(rows.length);
      const dead: string[] = [];
      for (const href of links) {
        TestBed.resetTestingModule();
        const [, , tab, id] = href.split('/');
        TestBed.configureTestingModule({ providers: providers(me, [{ provide: ServicesApi, useValue: api }, { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab, id })) } }]) });
        const page = TestBed.createComponent(LiveRequestPage);
        const pe = page.nativeElement as HTMLElement;
        await until(() => !!pe.querySelector('h1') || /is not here/i.test(pe.textContent ?? ''), () => page.detectChanges());
        if (DEAD.test(pe.textContent ?? '') || !pe.querySelector('h1')) dead.push(href);
      }
      expect(dead, 'dead ends').toEqual([]);
    });
  }
});
