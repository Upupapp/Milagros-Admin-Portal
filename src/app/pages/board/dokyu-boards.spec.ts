import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient } from '../../core/api-client';
import { ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { DokyuCatalogueBoard } from './dokyu-catalogue-board';
import { DokyuFeesBoard } from './dokyu-fees-board';
import { DokyuPickupBoard } from './dokyu-pickup-board';
import { DokyuRequirementsBoard } from './dokyu-requirements-board';

/** FE-01 Dokyu boards (API builds): what each shows from the server, and the links only where the person can go. */
const who = (subs: string[], superAdmin = false, extra: Person['tabs'] = {}): Person => ({
  id: 'p',
  name: 'Synthetic person',
  role: 'r',
  roleKey: 'r',
  superAdmin,
  scope: 'lgu',
  tabs: { dokyu: { subs, items: { 'Barangay Clearance': ['View', 'Process', 'Release'] } }, ...extra },
});

function mount<T>(cmp: Type<T>, person: Person, providers: unknown[], query: Record<string, string> = {}) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person), scopeFilter: signal('ALL') } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: {}, queryParamMap: convertToParamMap(query) } } },
      ...(providers as never[]),
    ],
  });
  const fixture = TestBed.createComponent(cmp);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const hrefs = () => [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  return { fixture, el, tick, text, hrefs };
}

const CATALOG = {
  dokyu: [
    {
      key: 'dokyu_live_birth',
      name: 'Live Birth copy',
      office: 'Civil Registrar',
      group: 'Civil registry',
      item: 'Live Birth copy',
      fee: '₱155.00',
      days: '3-5 working days',
      handledBy: 'lgu',
      status: 'Published',
      requirements_detail: [
        { label: 'Valid ID', mandatory: true },
        { label: 'Authorization letter', mandatory: false },
      ],
      payment: { required: true, amount: 155, methods: ['GCash', 'Maya', 'Onsite'] },
    },
    {
      key: 'dokyu_indigency',
      name: 'Certificate of Indigency',
      office: 'MSWDO',
      group: 'Barangay',
      item: 'Indigency',
      fee: 'Free',
      days: '1 day',
      handledBy: 'barangay',
      status: 'Paused',
      requirements_detail: [],
      payment: { required: false, amount: null, methods: [] },
    },
  ],
};

describe('FE-01 Dokyu › Requirements & forms board', () => {
  it("lists the published services, shows the picked one's requirements and the app preview, and links to the catalogue only for its managers", async () => {
    let t = mount(
      DokyuRequirementsBoard,
      who(['requirements-and-forms']),
      [{ provide: ApiClient, useValue: { get: vi.fn().mockResolvedValue(CATALOG) } }],
      { service: 'dokyu_live_birth' },
    );
    await until(() => t.text().includes('Authorization letter'), t.tick);
    expect(t.text()).toContain('2 requirements · 1 required');
    expect(t.el.querySelector('.reqs')!.textContent).toContain('Optional');
    // FE-02: the app's request form (new_request_screen.dart): Purpose, Requirements, one upload box each, its button.
    const phone = t.el.querySelector('.phone')!.textContent!;
    expect(phone).toContain('Live Birth copy');
    expect(phone).toContain('Attach a document for each requirement below.');
    expect(phone).toContain('Upload Valid ID');
    expect(phone).toContain('Upload Authorization letter');
    expect(phone).toContain('Continue to Payment');
    expect(phone).not.toContain('Start request');
    expect(t.el.querySelector('.phone button, .phone a')).toBeNull();
    expect(t.hrefs()).not.toContain('/services/dokyu_live_birth');
    expect(t.text()).not.toContain('Downloadable forms');
    TestBed.resetTestingModule();
    t = mount(DokyuRequirementsBoard, who(['requirements-and-forms', 'services-catalogue']), [
      { provide: ApiClient, useValue: { get: vi.fn().mockResolvedValue(CATALOG) } },
    ]);
    await until(() => t.text().includes('Certificate of Indigency'), t.tick);
    // Sorted by name: Indigency first, with no requirements.
    expect(t.text()).toContain('No requirements listed.');
    expect(t.hrefs()).toContain('/services/dokyu_indigency');
  });
});

describe('FE-01 Dokyu › Fees board', () => {
  it('shows each fee with its ways to pay, a read-only panel, and Open Payments only for someone with Payments', async () => {
    let t = mount(DokyuFeesBoard, who(['fees']), [{ provide: ApiClient, useValue: { get: vi.fn().mockResolvedValue(CATALOG) } }], {
      service: 'dokyu_live_birth',
    });
    await until(() => t.text().includes('Live Birth copy'), t.tick);
    const row = [...t.el.querySelectorAll('tbody tr')].find((r) => r.textContent!.includes('Live Birth copy'))!;
    expect([...row.querySelectorAll('.tag')].map((x) => x.textContent!.trim())).toEqual(['GCash', 'Maya', 'Onsite']);
    expect([...t.el.querySelectorAll('tbody tr')].find((r) => r.textContent!.includes('Indigency'))!.textContent).toContain('No payment');
    const panel = t.el.querySelector('aside')!;
    expect(panel.textContent).toContain('Live Birth copy');
    expect(panel.querySelector('input, select, textarea, button')).toBeNull();
    expect(t.text()).not.toContain('Starts on');
    expect(t.hrefs()).not.toContain('/payments/transactions');
    expect(t.hrefs()).not.toContain('/services/dokyu_live_birth');
    TestBed.resetTestingModule();
    t = mount(
      DokyuFeesBoard,
      who(['fees', 'services-catalogue'], false, { payments: { subs: ['transactions'], items: {} } }),
      [{ provide: ApiClient, useValue: { get: vi.fn().mockResolvedValue(CATALOG) } }],
      { service: 'dokyu_live_birth' },
    );
    await until(() => t.text().includes('Live Birth copy'), t.tick);
    expect(t.hrefs()).toContain('/payments/transactions');
    expect(t.hrefs()).toContain('/services/dokyu_live_birth');
  });
});

describe('FE-01 Dokyu › Release & pickup board', () => {
  const row = (over: object = {}) => ({
    id: 'req-1',
    reference_no: 'DR-2026-0001',
    kind: 'dokyu',
    item: 'Barangay Clearance',
    type_name: 'Barangay Clearance',
    applicant_name: 'Synthetic Resident',
    barangay: 'Tawad',
    barangay_id: 'b',
    status: 'Mark to Release',
    pickup: 'Barangay hall',
    since: '2026-11-09T01:00:00Z',
    released_to: null,
    released_by: null,
    can_release: true,
    ...over,
  });
  it("reads the server's waiting list, counts the chips from the same route, and Record release opens the request", async () => {
    const get = vi
      .fn()
      .mockImplementation(async (_p: string, o: { query: Record<string, unknown> }) =>
        o.query['status'] === 'released' ? { items: [], next_cursor: null, total: 4 } : { items: [row()], next_cursor: null, total: 1 },
      );
    const t = mount(DokyuPickupBoard, who(['release-and-pickup']), [
      { provide: ApiClient, useValue: { get } },
      { provide: ServicesApi, useValue: { request: vi.fn().mockRejectedValue(new Error('no')) } },
    ]);
    await until(() => t.text().includes('DR-2026-0001') && t.text().replace(/ /g, '').includes('Released4'), t.tick);
    expect(get).toHaveBeenCalledWith(
      '/staff/pickup',
      expect.objectContaining({ query: expect.objectContaining({ kind: 'dokyu', status: 'waiting', limit: 10 }) }),
    );
    expect(t.el.querySelector('a.btn[href="/requests/dokyu/req-1"]')?.textContent).toContain('Record release');
    expect(t.text()).not.toMatch(/remind/i);
    expect(t.text()).not.toContain('Sample');
  });
  it('offers only View request when the person cannot release it', async () => {
    const t = mount(DokyuPickupBoard, who(['release-and-pickup']), [
      {
        provide: ApiClient,
        useValue: { get: vi.fn().mockResolvedValue({ items: [row({ can_release: false })], next_cursor: null, total: 1 }) },
      },
      { provide: ServicesApi, useValue: { request: vi.fn().mockRejectedValue(new Error('no')) } },
    ]);
    await until(() => t.text().includes('DR-2026-0001'), t.tick);
    expect(t.el.querySelector('a.btn[href="/requests/dokyu/req-1"]')?.textContent).toContain('View request');
    expect(t.text()).not.toContain('Record release');
  });
});

describe('FE-01 Dokyu › Services catalogue board', () => {
  const rows = [
    {
      key: 'dokyu_live_birth',
      kind: 'dokyu',
      item: 'Live Birth copy',
      name: 'Live Birth copy',
      group: 'Civil registry',
      office: 'Civil Registrar',
      fee: '₱155.00',
      days: '3-5 working days',
      status: 'Published',
      published_version: 1,
      has_draft: false,
      can_manage: true,
      version: 3,
    },
    {
      key: 'dokyu_indigency',
      kind: 'dokyu',
      item: 'Indigency',
      name: 'Certificate of Indigency',
      group: 'Barangay',
      office: 'MSWDO',
      fee: 'Free',
      days: '1 day',
      status: 'Paused',
      published_version: 1,
      has_draft: false,
      can_manage: false,
    },
    {
      key: 'dokyu_cedula',
      kind: 'dokyu',
      item: 'Cedula',
      name: 'Cedula',
      group: 'Business & tax',
      office: 'Treasurer',
      fee: '₱5.00',
      days: 'Same day',
      status: 'Archived',
      published_version: 1,
      has_draft: false,
      can_manage: true,
      switched_off: true,
    },
  ];
  const api = (over: object = {}) => ({
    services: vi.fn().mockResolvedValue({ items: rows, can_add: true }),
    catalogue: vi.fn().mockResolvedValue(CATALOG),
    requests: vi
      .fn()
      .mockImplementation(async (q: { item: string }) => ({ items: [], next_cursor: null, total: q.item === 'Live Birth copy' ? 7 : 2 })),
    move: vi.fn().mockResolvedValue({}),
    ...over,
  });

  it("shows the services in the app by group, the panel's shortcuts filtered by service, and switched-off services apart", async () => {
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue', 'requirements-and-forms', 'fees', 'request-queue']), [
      { provide: ServicesApi, useValue: api() },
    ]);
    await until(() => t.text().includes('7 open'), t.tick);
    expect([...t.el.querySelectorAll('app-board-tabs button')].map((b) => b.textContent!.replace(/\s+/g, '').trim())).toEqual([
      'All2',
      'Barangay1',
      'Civilregistry1',
    ]);
    expect(t.hrefs()).toContain('/dokyu/requirements-and-forms?service=dokyu_live_birth');
    expect(t.hrefs()).toContain('/dokyu/fees?service=dokyu_live_birth');
    expect(t.hrefs()).toContain('/dokyu/request-queue?service=dokyu_live_birth');
    expect(t.el.querySelector('[aria-labelledby="sc-off-h"]')!.textContent).toContain('Cedula');
    expect(t.el.querySelector('[aria-labelledby="sc-h"]')!.textContent).not.toContain('Cedula');
    // Not the Super Admin: no Add a service.
    expect(t.hrefs()).not.toContain('/dokyu/add-service');
  });

  it('leaves out the shortcuts the person cannot open, and the open counts without the Request queue', async () => {
    const services = api();
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: services }]);
    await until(() => t.text().includes('Live Birth copy') && t.text().includes('View service'), t.tick);
    expect(t.text()).not.toContain('Shortcuts');
    expect(t.text()).not.toContain('Open now');
    expect(services.requests).not.toHaveBeenCalled();
  });

  it('gives the Super Admin no Add a service (no server version yet), and pauses only after the confirm dialog, sending the version', async () => {
    const services = api();
    const t = mount(DokyuCatalogueBoard, who([], true), [{ provide: ServicesApi, useValue: services }]);
    await until(() => t.text().includes('Pause new requests'), t.tick);
    expect(t.hrefs()).not.toContain('/dokyu/add-service');
    [...t.el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Pause new requests')!.click();
    t.tick();
    expect(services.move).not.toHaveBeenCalled();
    [...document.querySelectorAll('[role=alertdialog] button')]
      .find((b) => b.textContent!.trim() === 'Pause new requests')!
      .dispatchEvent(new Event('click'));
    await until(
      () => services.move.mock.calls.length === 1 && t.text().includes('Paused. The app no longer takes new requests for it.'),
      t.tick,
    );
    expect(services.move).toHaveBeenCalledWith('dokyu_live_birth', 'pause', 3);
  });

  it('shows View service and no Pause or Resume to someone who does not manage the service', async () => {
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: api() }], {
      service: 'dokyu_indigency',
    });
    await until(() => t.text().includes('View service'), t.tick);
    expect(t.text()).not.toContain('Resume');
    expect(t.hrefs()).toContain('/services/dokyu_indigency');
  });
});
