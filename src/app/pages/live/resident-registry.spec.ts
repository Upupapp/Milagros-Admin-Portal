import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { RegistryApi, type RegistryPerson } from '../../core/registry-api';
import { ResidentsApi } from '../../core/residents-api';
import { LiveResidentRegistry } from './resident-registry';

/** Residents board (owner, 24 Nov 2026): the registry as a split page. Synthetic people only. */
@Component({ template: '' })
class Blank {}

const person = (tabs: Person['tabs']): Person => ({
  id: 'syn',
  name: 'Synthetic staff',
  role: 'Synthetic',
  superAdmin: false,
  scope: 'lgu',
  tabs,
});
const registry = { 'Resident registry': ['View'] };
const viewer = person({ residents: { subs: ['resident-registry'], items: registry } });
const fullStaff = person({
  residents: {
    subs: ['resident-registry', 'households', 'verification-queue'],
    items: { ...registry, Households: ['View'], 'Verification queue': ['View', 'Verify'] },
  },
  dokyu: { subs: ['request-queue'], items: { 'Barangay Clearance': ['View'] } },
});

const row = (over: Partial<RegistryPerson>): RegistryPerson => ({
  key: 'r:a-1',
  kind: 'resident',
  account_id: 'a-1',
  household_id: 'hh-1',
  resident_no: 'MM-RES-2026-0001',
  name: 'Sample Resident One',
  last_name: 'One',
  first_name: 'Sample Resident',
  sex: 'Female',
  age: 52,
  birthdate: null,
  barangay: 'Tawad',
  purok: 'Purok 1',
  household: 'Sample household',
  relationship: 'Head',
  sectors: ['solo_parent', 'four_ps'],
  status: 'Unverified',
  stored_status: 'Pending Review',
  info_requested: false,
  has_open_duplicate: false,
  life: 'living',
  imported: false,
  ...over,
});
const ROWS = [
  row({}),
  row({
    key: 'm:m-2',
    kind: 'member',
    account_id: null,
    resident_no: null,
    name: 'Sample Member Two',
    sex: null,
    age: 14,
    relationship: 'Child',
    sectors: [],
    status: 'Household member',
    stored_status: null,
  }),
  row({
    key: 'r:a-3',
    account_id: 'a-3',
    household_id: null,
    resident_no: 'MM-RES-2026-0003',
    name: 'Sample Resident Three',
    status: 'Verified',
    stored_status: 'Approved',
    has_open_duplicate: true,
    household: null,
    relationship: null,
  }),
];

function setup(me: Person) {
  const people = vi.fn(async (q: { kind?: string; status?: string }) => {
    const items = ROWS.filter((r) => !q.kind || r.kind === q.kind);
    return {
      items,
      total: items.length,
      counts: { residents: items.filter((r) => r.kind === 'resident').length, members: items.filter((r) => r.kind === 'member').length },
      as_of: '2026-11-24',
    };
  });
  const residentRequests = vi.fn().mockResolvedValue({
    items: [
      {
        id: 'q-1',
        reference_no: 'DOK-2026-0001',
        kind: 'dokyu',
        service: 'Barangay Clearance',
        status: 'Released',
        submitted_at: '2026-11-01T00:00:00Z',
        closed_at: null,
        source: 'App',
        amount_centavos: null,
        name_in_file: null,
        version: 1,
      },
      {
        id: 'q-2',
        reference_no: 'TUL-2026-0002',
        kind: 'tulong',
        service: 'Medical AICS',
        status: 'Released',
        submitted_at: '2024-03-08T00:00:00Z',
        closed_at: '2024-03-09T00:00:00Z',
        source: 'Imported',
        amount_centavos: 300_000,
        name_in_file: 'Sample Resident One',
        version: 1,
      },
    ],
    possible: [],
    released_centavos: 300_000,
    withheld: ['tulong'],
  });
  const queue = vi
    .fn()
    .mockResolvedValue({ items: [{ id: 'v-9', resident_id: 'a-1', resident_no: 'MM-RES-2026-0001' }], total: 1, next_cursor: null });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'residents/verification/:id', component: Blank },
        { path: 'residents/resident/:id', component: Blank },
        { path: 'residents/household/:id', component: Blank },
      ]),
      {
        provide: AccessService,
        useValue: { current: signal(me), signedIn: signal(me), scopeFilter: signal('ALL'), viewingAs: signal(false) },
      },
      { provide: RegistryApi, useValue: { people, residentRequests } },
      { provide: ResidentsApi, useValue: { queue } },
    ],
  });
  const f = TestBed.createComponent(LiveResidentRegistry);
  const el = f.nativeElement as HTMLElement;
  const settle = (ready: () => boolean) => until(ready, () => f.detectChanges());
  /** The text as read, each text node apart ("Everyone 3", not "Everyone3"). */
  const words = (e: Element | null | undefined) => {
    if (!e) return '';
    const out: string[] = [];
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
    return out.join(' ').replace(/\s+/g, ' ').trim();
  };
  const panel = () => el.querySelector('.panel');
  const fact = (dt: string) =>
    words(
      Array.from(el.querySelectorAll('.panel .facts div'))
        .find((d) => d.querySelector('dt')!.textContent === dt)
        ?.querySelector('dd'),
    );
  const button = (label: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => words(b) === label);
  return { f, el, people, residentRequests, queue, settle, words, panel, fact, button };
}

afterEach(() => vi.restoreAllMocks());

describe('Resident registry split page', () => {
  it('selects the first card on load and shows the person in the panel, actions first, then the details', async () => {
    const t = await (async () => {
      const s = setup(fullStaff);
      await s.settle(() => s.el.querySelectorAll('.pc').length === 3);
      return s;
    })();
    const cards = Array.from(t.el.querySelectorAll<HTMLButtonElement>('.pc'));
    expect(cards.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    // Two lines: the name; the record number, barangay, sex and age. The status pill; a short duplicate tag.
    expect(t.words(cards[0])).toBe('SR Sample Resident One MM-RES-2026-0001 · Tawad · Female · 52 Pending Review');
    expect(t.words(cards[2])).toContain('Verified Duplicate? Possible duplicate');
    expect(t.panel()!.querySelector('h2')!.textContent).toBe('Sample Resident One');
    const links = Array.from(t.panel()!.querySelectorAll('.ph a')).map((a) => [t.words(a), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Open the record', '/residents/resident/a-1'],
      ['Household', '/residents/household/hh-1'],
    ]);
    // The actions come before the details.
    const order = Array.from(t.panel()!.querySelectorAll('.acts, .facts'));
    expect(order.map((e) => e.className)).toEqual(['acts', 'facts']);
    expect(t.fact('Barangay')).toBe('Tawad · Purok 1');
    expect(t.fact('Household')).toBe('Sample household · Head');
    expect(t.fact('Sectors')).toBe('Solo parent, 4Ps');
    expect(t.fact('Living, deceased or moved out')).toBe('Living here');
    expect(t.fact('Imported')).toBe('No');
    // The pager sits beside the count, above the list.
    expect(t.el.querySelector('.lhead app-cursor-pager')).not.toBeNull();
  });

  it('the search and its filters share one bar; whose records and the exports stand above it (28 Dec 2026)', async () => {
    const t = setup(person({ residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Export'] } } }));
    await t.settle(() => t.el.querySelectorAll('.pc').length === 3);
    const bar = t.el.querySelector('.toolbar')!,
      top = t.el.querySelector('.topbar')!;
    expect(Array.from(bar.children).map((c) => c.localName)).toEqual(['label', 'label', 'app-barangay-pick', 'app-filter-panel']);
    expect(bar.querySelector('input[type="search"]')).not.toBeNull();
    expect(top.nextElementSibling).toBe(bar);
    expect(t.words(top)).toContain('Export CSV');
    expect(top.querySelectorAll('[role="group"] button').length).toBe(3);
  });

  it('a chosen card fills the panel; a household member has no record of their own, only the household', async () => {
    const t = setup(fullStaff);
    await t.settle(() => t.el.querySelectorAll('.pc').length === 3);
    t.el.querySelectorAll<HTMLButtonElement>('.pc')[1].click();
    t.f.detectChanges();
    expect(t.el.querySelectorAll('.pc')[1].getAttribute('aria-pressed')).toBe('true');
    expect(t.panel()!.querySelector('h2')!.textContent).toBe('Sample Member Two');
    expect(Array.from(t.panel()!.querySelectorAll('a')).map((a) => t.words(a))).toEqual(['Household']);
    expect(t.fact('Sex · age')).toBe('Sex not recorded · 14');
    expect(t.panel()!.textContent).not.toContain('Dokyu and Tulong');
    expect(t.panel()!.textContent).not.toContain('Review the verification');
  });

  it('2 Jan 2027: finds who prefers not to say apart from who is not recorded yet, and shows it in full', async () => {
    const t = setup(fullStaff);
    t.people.mockResolvedValue({
      items: [row({ sex: 'Prefer not' })],
      total: 1,
      counts: { residents: 1, members: 0 },
      as_of: '2027-01-02',
    });
    await t.settle(() => t.fact('Sex · age') === 'Prefer not to say · 52');
    const sex = Array.from(t.el.querySelectorAll('app-filter-panel label.fl')).find((l) => l.querySelector('span')!.textContent === 'Sex')!;
    const box = sex.querySelector('select')!;
    expect(Array.from(box.options).map((o) => o.textContent)).toEqual([
      'Any sex',
      'Male',
      'Female',
      'Prefer not to say',
      'Sex not recorded',
    ]);
    box.value = 'Prefer not';
    box.dispatchEvent(new Event('change'));
    await t.settle(() => t.people.mock.calls.some(([q]) => (q as { sex?: string }).sex === 'Prefer not'));
  });

  it('Review the verification finds the open verification by the resident number and opens it', async () => {
    const t = setup(fullStaff);
    await t.settle(() => !!t.button('Review the verification ›'));
    const router = TestBed.inject(Router);
    t.button('Review the verification ›')!.click();
    await t.settle(() => router.url === '/residents/verification/v-9');
    expect(t.queue).toHaveBeenCalledWith({ status: 'open', q: 'MM-RES-2026-0001', limit: 20 });
  });

  it('Dokyu and Tulong load as soon as a resident is selected and list each request, or say there are none', async () => {
    const t = setup(fullStaff);
    const rq = () => t.panel()?.querySelector('.rq') ?? null;
    await t.settle(() => (rq()?.querySelectorAll('li').length ?? 0) === 2);
    expect(t.residentRequests).toHaveBeenCalledWith('a-1');
    expect(t.button('Show Dokyu and Tulong')).toBeFalsy();
    const rows = Array.from(rq()!.querySelectorAll('li')).map((li) => t.words(li));
    expect(rows[0]).toContain('DOK-2026-0001 Dokyu · Barangay Clearance Released');
    expect(rows[1]).toContain('TUL-2026-0002 Tulong · Medical AICS · imported Released');
    expect(rq()!.querySelector('li a')!.getAttribute('href')).toBe('/requests/dokyu/q-1');
    expect(t.words(rq())).toContain('2 requests · 1 imported past record · released in all ₱3,000.00');
    expect(t.words(rq())).toContain('Not shown: Tulong applications, which your access does not include.');
    // Another resident with nothing filed: read straight away, and said plainly.
    t.residentRequests.mockResolvedValueOnce({ items: [], possible: [], released_centavos: 0, withheld: [] });
    t.el.querySelectorAll<HTMLButtonElement>('.pc')[2].click();
    await t.settle(() => t.words(rq()).includes('No Dokyu requests or Tulong applications yet.'));
    expect(t.residentRequests).toHaveBeenCalledTimes(2);
    expect(rq()!.querySelectorAll('li').length).toBe(0);
  });

  it('access hides what the person cannot open: no household link, no verification, no Dokyu and Tulong', async () => {
    const t = setup(viewer);
    await t.settle(() => !!t.panel());
    expect(Array.from(t.panel()!.querySelectorAll('a')).map((a) => t.words(a))).toEqual(['Open the record']);
    expect(t.panel()!.textContent).not.toContain('verification');
    expect(t.panel()!.textContent).not.toContain('Dokyu and Tulong');
    // A member of a household the person cannot open: no link at all, and the details stay.
    t.el.querySelectorAll<HTMLButtonElement>('.pc')[1].click();
    t.f.detectChanges();
    expect(t.panel()!.querySelectorAll('a').length).toBe(0);
    expect(t.fact('Household')).toBe('Sample household · Child');
  });

  it('the record kind is a segmented control with the server’s counts', async () => {
    const t = setup(viewer);
    await t.settle(() => t.el.querySelectorAll('.pc').length === 3);
    const seg = () => Array.from(t.el.querySelectorAll<HTMLButtonElement>('.seg button'));
    expect(t.el.querySelector('.seg')!.getAttribute('aria-label')).toBe('Record');
    expect(seg().map((b) => t.words(b))).toEqual(['Everyone 3', 'Registered residents 2', 'Household members 1']);
    seg()[1].click();
    await t.settle(() => t.el.querySelectorAll('.pc').length === 2);
    expect(t.people.mock.calls.at(-1)![0]).toMatchObject({ kind: 'resident' });
    expect(seg().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(seg().map((b) => t.words(b))).toEqual(['Everyone 3', 'Registered residents 2', 'Household members 1']);
    // Other filters: the counts read for everyone no longer apply; only the kind just read has its count.
    const status = t.el.querySelector<HTMLSelectElement>('select:has(option[value="Verified"])')!;
    status.value = 'Verified';
    status.dispatchEvent(new Event('change'));
    await t.settle(() => t.people.mock.calls.at(-1)![0].status === 'Verified' && !t.el.querySelector('[aria-busy="true"]'));
    t.f.detectChanges();
    expect(seg().map((b) => t.words(b))).toEqual(['Everyone', 'Registered residents 2', 'Household members']);
  });
});

describe('Resident registry status words', () => {
  it('reads Revoked for a revoked verification (the account is stored as Rejected), and Rejected otherwise', () => {
    const t = setup(fullStaff);
    const label = (p: RegistryPerson) => (t.f.componentInstance as unknown as { label(p: RegistryPerson): string }).label(p);
    expect(label(row({ status: 'Rejected', stored_status: 'Rejected', latest_verification_status: 'Revoked' }))).toBe('Revoked');
    expect(label(row({ status: 'Rejected', stored_status: 'Rejected', latest_verification_status: 'Rejected' }))).toBe('Rejected');
    expect(label(row({ status: 'Rejected', stored_status: 'Rejected' }))).toBe('Rejected');
  });
});
