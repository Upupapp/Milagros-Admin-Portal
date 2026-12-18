import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { ApiClient } from '../../core/api-client';
import { ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { DokyuCatalogueBoard, appScreenFor } from './dokyu-catalogue-board';
import { DokyuFeesBoard } from './dokyu-fees-board';
import { DokyuPickupBoard } from './dokyu-pickup-board';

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

const tabs = (t: { el: HTMLElement }) => [...t.el.querySelectorAll('[role=tab]')].map((b) => b.textContent!.trim());

const CATALOG = {
  dokyu: [
    {
      key: 'dokyu_live_birth',
      mobile_key: 'mcro_live_birth',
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
    // The banner says only what the page is for; the fee rule is in the "i" beside Change in Services.
    const tip = [...t.el.querySelectorAll('app-info')].find(
      (x) => x.querySelector('.i')!.getAttribute('aria-label') === 'About Change in Services',
    )!;
    expect(tip.querySelector('.tip')!.textContent!.trim()).toBe(
      'Requests already sent keep the fee they started with. A new fee applies to requests sent after the new version is published.',
    );
    expect(t.el.querySelector('.banner p')!.textContent!.trim()).toBe('Document fees and how residents pay.');
    expect(t.el.querySelector('.banner')!.textContent).not.toContain('keep the fee');
  });
});

describe('FE-01 Dokyu › Release & pickup board', () => {
  const row = (over: object = {}) => ({
    id: 'req-1',
    reference_no: 'DOK-2026-0001',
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
    await until(() => t.text().includes('DOK-2026-0001') && t.text().replace(/ /g, '').includes('Released4'), t.tick);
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
    await until(() => t.text().includes('DOK-2026-0001'), t.tick);
    expect(t.el.querySelector('a.btn[href="/requests/dokyu/req-1"]')?.textContent).toContain('View request');
    expect(t.text()).not.toContain('Record release');
  });
});

describe('FE-01 Dokyu › Services board (Services catalogue with Requirements & forms, owner, 7 Dec 2026)', () => {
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

  it("shows the services in the app by group, the panel's links filtered by service, and switched-off services apart", async () => {
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue', 'fees', 'request-queue']), [{ provide: ServicesApi, useValue: api() }]);
    await until(() => t.text().includes('7 open'), t.tick);
    expect(t.el.querySelector('h1')!.textContent!.trim()).toBe('Services');
    expect([...t.el.querySelectorAll('app-board-tabs button')].map((b) => b.textContent!.replace(/\s+/g, '').trim())).toEqual([
      'All2',
      'Barangay1',
      'Civilregistry1',
    ]);
    expect(tabs(t)).toEqual(['Details', 'Requirements · 2', 'What residents see']);
    expect(t.text()).toContain('Open requests for this service');
    expect(t.text()).toContain('Fee and payment methods');
    expect(t.hrefs().filter((h) => h!.includes('requirements-and-forms'))).toEqual([]);
    expect(t.hrefs()).toContain('/dokyu/fees?service=dokyu_live_birth');
    expect(t.hrefs()).toContain('/dokyu/request-queue?service=dokyu_live_birth');
    // Switched off: folded away inside the list, kept in the page for reading.
    const off = t.el.querySelector('[aria-labelledby="sc-off-h"]')!;
    expect(off.textContent).toContain('Cedula');
    expect(off.querySelector('details')!.open).toBe(false);
    expect(t.el.querySelector('table.blist:not(.plain)')!.textContent).not.toContain('Cedula');
    // Not the Super Admin: no Add a service.
    expect(t.hrefs()).not.toContain('/dokyu/add-service');
  });

  it('leaves out the links the person cannot open, and the open counts without the Request queue', async () => {
    const services = api();
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: services }]);
    await until(() => t.text().includes('Live Birth copy') && t.text().includes('View service'), t.tick);
    expect(t.text()).not.toContain('Open requests for this service');
    expect(t.text()).not.toContain('Fee and payment methods');
    expect(t.text()).not.toContain('Open now');
    expect(services.requests).not.toHaveBeenCalled();
  });

  it('shows the Requirements tab named in the address, with Required and Optional, and keeps Edit and Pause on it', async () => {
    const t = mount(DokyuCatalogueBoard, who([], true), [{ provide: ServicesApi, useValue: api() }], {
      service: 'dokyu_live_birth',
      tab: 'requirements',
    });
    await until(() => t.text().includes('Authorization letter'), t.tick);
    expect(t.el.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe('Requirements · 2');
    const pane = t.el.querySelector('[role=tabpanel]')!.textContent!.replace(/\s+/g, ' ');
    expect(pane).toContain('What residents must send with this request. The app shows this list before they start');
    expect(pane).toMatch(/Valid ID\s*Required/);
    expect(pane).toMatch(/Authorization letter\s*Optional/);
    expect(pane).toContain('Changing a requirement does not affect requests already sent. Only new requests follow the new list.');
    expect(t.hrefs()).toContain('/services/dokyu_live_birth');
    expect(t.text()).toContain('Edit service');
    expect(t.text()).toContain('Pause new requests');
  });

  it("shows What residents see as the app's request form, and puts the picked tab in the address", async () => {
    const catalogue = vi.fn().mockResolvedValue({
      dokyu: [{ ...CATALOG.dokyu[0], process: ['Submit request', 'Records verification', 'Payment', 'Release'] }, CATALOG.dokyu[1]],
    });
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: api({ catalogue }) }], {
      service: 'dokyu_live_birth',
    });
    await until(() => tabs(t).includes('Requirements · 2'), t.tick);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    [...t.el.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((b) => b.textContent!.trim() === 'What residents see')!.click();
    t.tick();
    // FE-02: the app's request form (new_request_screen.dart): Process, Purpose, Requirements, one upload box each, its button.
    const phone = t.el.querySelector('.phone')!.textContent!;
    expect(phone).toContain('Live Birth copy');
    expect(phone).toContain('Records verification');
    expect(phone).not.toContain('Attach a document for each requirement below.');
    expect(phone).toContain('Purpose (required)');
    expect(phone).toContain('e.g. For employment');
    expect(phone).toContain('Upload Valid ID');
    expect(phone).toContain('Upload Authorization letter');
    expect(phone).toContain('Continue to payment');
    // Each requirement in its own card, "Optional" on the optional one.
    expect([...t.el.querySelectorAll('.phone .rcard')].map((c) => c.textContent!.replace(/\s+/g, ''))).toEqual([
      'ValidIDUploadValidID',
      'AuthorizationletterOptionalUploadAuthorizationletter',
    ]);
    expect(t.el.querySelector('.phone button, .phone a')).toBeNull();
    expect(t.text()).toContain("This is the app's request screen for the selected service");
    // It manages the service (can_manage), so it reads where a change comes from.
    expect(t.text()).toContain('A change shows here once you publish it with Edit service.');
    expect(String(nav.mock.calls.at(-1)![0])).toBe('/?service=dokyu_live_birth&tab=preview');
    expect(nav.mock.calls.at(-1)![1]).toEqual({ replaceUrl: true });
    // Back to Details takes the tab out of the address.
    [...t.el.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((b) => b.textContent!.trim() === 'Details')!.click();
    t.tick();
    expect(String(nav.mock.calls.at(-1)![0])).toBe('/?service=dokyu_live_birth');
  });

  it('draws a free record service as the app does, and says in words when the app opens another screen', async () => {
    const birth = {
      ...CATALOG.dokyu[0],
      fee: 'Free',
      payment: { required: false, amount: null, methods: [] },
      requirements_detail: [
        { label: 'One (1) valid government-issued ID (sample: confirm with the office)', mandatory: true },
        { label: 'Details of the record being requested', mandatory: true },
        { label: 'Brief interview with the office', mandatory: true },
      ],
    };
    const catalogue = vi.fn().mockResolvedValue({ dokyu: [birth, CATALOG.dokyu[1]] });
    let t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: api({ catalogue }) }], {
      service: 'dokyu_live_birth',
      tab: 'preview',
    });
    await until(() => !!t.el.querySelector('.phone .rcard'), t.tick);
    const phone = t.el.querySelector('.phone')!.textContent!.replace(/\s+/g, ' ');
    expect(phone).toContain('Purpose (required)e.g. For school enrollment. Record of: full name, date and place of birth');
    const cards = [...t.el.querySelectorAll('.phone .rcard')];
    // The upload button drops the sample note; the name keeps it.
    expect(cards[0].querySelector('.up')!.textContent!.trim()).toBe('Upload One (1) valid government-issued ID');
    expect(cards[0].querySelector('.rn')!.textContent).toContain('(sample: confirm with the office)');
    // Record details: its name and the (i) only, no box.
    expect(cards[1].querySelector('.staff, .up')).toBeNull();
    expect(cards[1].querySelector('.rn app-icon')).not.toBeNull();
    // An interview is staff work: the grey note, as in the app.
    expect(cards[2].querySelector('.staff')!.textContent!.trim()).toBe(
      'Handled by our staff during processing — no document to upload here.',
    );
    expect(t.el.querySelector('.phone .go')!.textContent!.trim()).toBe('Submit request');
    t.el.remove();
    TestBed.resetTestingModule();
    // Indigency opens the app's step-by-step form: no phone, the words say so.
    t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: api() }], {
      service: 'dokyu_indigency',
      tab: 'preview',
    });
    await until(() => t.text().includes('step-by-step form'), t.tick);
    expect(t.el.querySelector('.phone')).toBeNull();
    expect(t.text()).toContain('In the app, Certificate of Indigency opens as a step-by-step form, not the one-page request form.');
  });

  it("appScreenFor follows the app's own list of Dokyu services", () => {
    expect(appScreenFor('dokyu_mcro_live_birth', 'mcro_live_birth')).toBe('form');
    expect(appScreenFor('dokyu_mcro_death_certificate', 'mcro_death_certificate')).toBe('form');
    expect(appScreenFor('dokyu_barangay_clearance')).toBe('wizard');
    expect(appScreenFor('dokyu_new_admin_service')).toBe('none');
  });

  it('says a switched-off service named in the address has no published requirements, and unfolds its group', async () => {
    const t = mount(DokyuCatalogueBoard, who(['services-catalogue']), [{ provide: ServicesApi, useValue: api() }], {
      service: 'dokyu_cedula',
      tab: 'requirements',
    });
    await until(() => t.text().includes('Not in the app, so residents see no requirements for it.'), t.tick);
    expect(tabs(t)).toEqual(['Details', 'Requirements', 'What residents see']);
    expect(t.el.querySelector<HTMLDetailsElement>('[aria-labelledby="sc-off-h"] details')!.open).toBe(true);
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
