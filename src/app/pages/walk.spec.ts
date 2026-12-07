import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';
import { AccessService, PEOPLE, Person, can } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { ApiError } from '../core/api-client';
import { FilesApi } from '../core/files-api';
import { Payment, ServicesApi } from '../core/services-api';
import { until } from '../../testing/until';
import { DEAD, WALKED_ALONE, describeWalk } from '../../testing/walk';
import { LivePayments } from './live/payments';
import { LiveRequestPage } from './live/request-page';

// The walk itself is in `src/testing/walk.ts`. Everyone in PEOPLE is walked: here, or in a file of their own.
describe('the link walk covers every sample person', () => {
  it('walks the people kept for their own files there, and everyone else here', () => {
    for (const id of WALKED_ALONE)
      expect(
        PEOPLE.some((p) => p.id === id),
        id,
      ).toBe(true);
  });
});
describeWalk(PEOPLE.filter((p) => !WALKED_ALONE.includes(p.id)));

/**
 * FE-18 (QA-02): a cashier on Payments › Transactions (API build). Every request link the list shows is followed to the
 * request's page, served by a fake server that refuses as the real one does (403 MISSING_ACTION without View on the
 * item, 403 OUT_OF_SCOPE outside the person's barangays). None may end on "That request is not here".
 */
describe('walking Payments › Transactions as a cashier (API build)', () => {
  const synthetic = (roleKey: string, scope: Person['scope'], items: Record<string, string[]>): Person => ({
    id: roleKey,
    name: 'Synthetic ' + roleKey,
    role: roleKey,
    roleKey,
    superAdmin: false,
    scope,
    tabs: { payments: { subs: ['transactions'], items: { Transactions: ['View'] } }, dokyu: { subs: ['request-queue'], items } },
  });
  const cashiers = [
    synthetic('treasurer', 'lgu', { Cedula: ['View', 'Process', 'Approve', 'Release'] }),
    synthetic('barangay-treasurer', ['Tawad'], { 'Barangay Clearance': ['View'] }),
  ];
  const rows: Payment[] = [
    ['1', 'Live Birth copy', 'Matanglad', 'lgu'],
    ['2', 'Live Birth copy', 'Tawad', 'lgu'],
    ['3', 'Cedula', 'Tawad', 'lgu'],
    ['4', 'Barangay Clearance', 'Tawad', 'barangay'],
    ['5', 'Barangay Clearance', 'Bacolod', 'barangay'],
  ].map(
    ([id, item, barangay, handled_by]) =>
      ({
        id,
        ref: 'PAY-2026-' + id.padStart(4, '0'),
        request_id: 'req-' + id,
        request_reference: 'DOK-2026-' + id.padStart(4, '0'),
        method: 'Onsite',
        provider: 'counter',
        amount_centavos: 5000,
        amount: '₱50.00',
        status: 'paid',
        paid_at: '2026-11-17T01:00:00Z',
        refunded_centavos: 0,
        created_at: '2026-11-17T01:00:00Z',
        barangay,
        item,
        handled_by,
        refunds: [],
        version: 1,
      }) as Payment,
  );
  /** The server's answer to GET /staff/requests/:id for this person. */
  const server = (me: Person) => (id: string) => {
    const p = rows.find((x) => x.request_id === id)!;
    if (!can(me, 'dokyu', p.item, 'View')) return Promise.reject(new ApiError(403, 'MISSING_ACTION', 'View is needed', { item: p.item }));
    if (Array.isArray(me.scope) && !me.scope.includes(p.barangay))
      return Promise.reject(new ApiError(403, 'OUT_OF_SCOPE', 'Outside your barangays'));
    return Promise.resolve({
      id,
      reference_no: p.request_reference,
      kind: 'dokyu',
      service_key: 'k',
      item: p.item,
      type_name: p.item,
      applicant_name: 'Synthetic Resident',
      barangay: p.barangay,
      status: 'Approved',
      stage: 3,
      submitted_at: '2026-11-17T01:00:00Z',
      source: 'Mobile App',
      handled_by: p.handled_by,
      claimed_by_user_id: null,
      claimed_by_name: null,
      open_flags: 0,
      requires_payment: true,
      paid: true,
      appeal_state: null,
      can_work: true,
      version: 1,
      answers: [],
      history: [],
      missing_actions: [],
      wrong_level: false,
      appeal: null,
      release: null,
      rejection: null,
      requirements: [],
      steps: [],
      payment: { required: true, fee: '₱50.00', needs_fee: false, paid: true, method: 'Onsite', reference: p.ref },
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
      const api = {
        payments: vi.fn().mockResolvedValue({ items: rows, next_cursor: null }),
        catalogue: vi.fn().mockRejectedValue(new Error('offline')),
        request: vi.fn(server(me)),
      };
      TestBed.configureTestingModule({ providers: providers(me, [{ provide: ServicesApi, useValue: api }]) });
      const list = TestBed.createComponent(LivePayments);
      const el = list.nativeElement as HTMLElement;
      await until(
        () => el.querySelectorAll('tbody tr').length === rows.length,
        () => list.detectChanges(),
      );
      const links = [...el.querySelectorAll<HTMLAnchorElement>('tbody a[href^="/requests/"]')].map((a) => a.getAttribute('href')!);
      // Each refused request is plain text: the walk below must still find at least one link to follow.
      expect(links.length).toBeGreaterThan(0);
      expect(links.length).toBeLessThan(rows.length);
      const dead: string[] = [];
      for (const href of links) {
        TestBed.resetTestingModule();
        const [, , tab, id] = href.split('/');
        TestBed.configureTestingModule({
          providers: providers(me, [
            { provide: ServicesApi, useValue: api },
            { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab, id })) } },
          ]),
        });
        const page = TestBed.createComponent(LiveRequestPage);
        const pe = page.nativeElement as HTMLElement;
        await until(
          () => !!pe.querySelector('h1') || /is not here/i.test(pe.textContent ?? ''),
          () => page.detectChanges(),
        );
        if (DEAD.test(pe.textContent ?? '') || !pe.querySelector('h1')) dead.push(href);
      }
      expect(dead, 'dead ends').toEqual([]);
    });
  }
});
