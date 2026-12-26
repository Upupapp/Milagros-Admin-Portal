import { BehaviorSubject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { LiveCoordinationPage } from './coordination-live';
import { timeRange } from './contact-timeline';
import { NotHere } from '../not-here';
import {
  CoordinationApi,
  CoordinationAudit,
  CoordinationContact,
  CoordinationData,
  CoordinationHistory,
  emptyCoordinationData,
} from '../../core/coordination-api';
import { AccessService } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { auditActor, auditVerb, contactValue, editChanges } from '../../core/coordination-words';
import { OfficeAccessApi } from '../../core/office-access-api';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';

/**
 * Owner's redesign boards 28–31 A (8 Dec 2026), and section 33 (18 Dec 2026): the directory as tiles and rows, the
 * contact as one page of chips and dropdowns with the take-out pop-up, not-here, the history timeline.
 */

const ALL = [
  'View',
  'Edit coordination contacts',
  'Verify coordination contacts',
  'Publish coordination contacts',
  'Report contact availability',
  'Revoke coordination contacts',
  'View coordination private',
  'View coordination audit',
];
const SUPER = { id: 'actor', name: 'Super Admin', role: 'Super Admin', superAdmin: true, scope: { kind: 'lgu' }, tabs: {} };
const DIRECTORY_ONLY = {
  id: 'staff',
  name: 'MDRRMO Staff 1',
  role: 'MDRRMO staff',
  superAdmin: false,
  scope: { kind: 'lgu' },
  tabs: { sakuna: { subs: ['coordination-directory'], items: {} } },
};
const data = (over: Partial<CoordinationData> = {}): CoordinationData => ({
  ...emptyCoordinationData(),
  name: 'Sample Rescue Desk',
  organization: 'Sample responder group',
  group: 'MDRRMO',
  office_id: 'off-1',
  barangay_ids: ['bg1'],
  phone: '09170000000',
  visibility: 'internal',
  private_location: 'Sample staff room',
  public_source_label: 'Sample source',
  source_evidence: 'Called the desk (sample)',
  source_checked_at: '2026-12-08T03:59:00.000Z',
  source_expires_at: '2027-06-08T03:59:00.000Z',
  fallback: 'Call the sample desk line',
  private_note: '',
  ...over,
});
const contact = (id = 'contact', over: Partial<CoordinationData> = {}, version = 1): CoordinationContact =>
  ({
    id,
    version,
    created_at: '2026-12-01T02:00:00.000Z',
    updated_at: '2026-12-08T03:59:00.000Z',
    server_time: '2026-12-08T04:00:00.000Z',
    state: { data: data(over), content_revision: 1, availability: { value: 'unknown' } },
    verification_current: false,
    publication_current: false,
  }) as unknown as CoordinationContact;

async function setup(
  view = 'verify',
  opts: {
    actions?: string[];
    person?: object;
    get?: () => Promise<unknown>;
    context?: object;
    list?: () => Promise<unknown>;
    officeAccess?: object;
    catalogue?: object;
    assignment?: object;
    query?: Record<string, string>;
    mode?: 'api' | 'local';
  } = {},
) {
  const params = new BehaviorSubject(new Map([['id', 'contact']]));
  const current = signal<object>(opts.person ?? SUPER);
  const api = {
    context: vi.fn().mockResolvedValue({
      actions: opts.actions ?? ALL,
      person_id: 'actor',
      super_admin: false,
      scope: { lgu: true, office_ids: [], barangay_ids: [], event_ids: [], centre_ids: [] },
      centre_authority: 'unavailable',
      server_time: '',
      ...opts.context,
    }),
    get: vi.fn(opts.get ?? (() => Promise.resolve(contact()))),
    list: vi.fn(opts.list ?? (() => Promise.resolve({ items: [], next_cursor: null }))),
    catalogue: vi.fn().mockResolvedValue(opts.catalogue ?? { tabs: [], bindings: [] }),
    assignment: vi.fn().mockResolvedValue(opts.assignment ?? { person_id: 'ed', version: 0, scope: null }),
    assign: vi.fn((person: string, body: object) => Promise.resolve({ person_id: person, version: 2, scope: body })),
    barangays: vi.fn().mockResolvedValue({ items: [{ id: 'bg1', name: 'Tawad' }] }),
    audit: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    history: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    edit: vi.fn(),
    verify: vi.fn(),
    publish: vi.fn(),
    suppress: vi.fn(),
    availability: vi.fn(),
    publicList: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
  };
  TestBed.configureTestingModule({
    imports: [LiveCoordinationPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: params,
          snapshot: { data: { view }, paramMap: new Map([['id', 'contact']]), queryParamMap: new Map(Object.entries(opts.query ?? {})) },
        },
      },
      // Signed in as the person whose access applies (nobody is viewing as someone else here).
      { provide: AccessService, useValue: { current, signedIn: current, viewingAs: signal(false), mode: opts.mode } },
      { provide: CoordinationApi, useValue: api },
      ...(opts.officeAccess ? [{ provide: OfficeAccessApi, useValue: opts.officeAccess }] : []),
    ],
  });
  const fixture = TestBed.createComponent(LiveCoordinationPage);
  fixture.detectChanges();
  await fixture.whenStable();
  await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => (el.textContent ?? '').replace(/\s+/g, ' ');
  const button = (label: string) => Array.from(el.querySelectorAll<HTMLElement>('button, a')).find((b) => b.textContent!.trim() === label);
  const settle = async (ready: () => boolean) =>
    vi.waitFor(() => {
      fixture.detectChanges();
      expect(ready()).toBe(true);
    });
  return { page: fixture.componentInstance, fixture, api, el, text, button, settle, current };
}

/** A verified contact in the app (section 33 tests): verification current until 8 Jun 2027, published. */
const live = (id = 'contact', over: Partial<CoordinationData> = {}): CoordinationContact => {
  const c = contact(id, { visibility: 'public', ...over });
  return {
    ...c,
    state: {
      ...c.state,
      verification: {
        id: 'v1',
        content_revision: 1,
        verified_by: null,
        recorded_at: '2026-12-08T04:00:00.000Z',
        checked_at: '2026-12-08T03:59:00.000Z',
        expires_at: '2027-06-08T03:59:00.000Z',
        evidence: 'x',
      },
      publication: { content_revision: 1, verification_id: 'v1', published_by: null, at: '2026-12-08T04:01:00.000Z' },
      revoked_at: null,
      revoked_reason: null,
    },
    verification_current: true,
    publication_current: true,
  } as CoordinationContact;
};

describe('Section 33: the directory as tiles, service chips and rows', () => {
  it('P3 (25 Dec 2026): prints the contacts on the screen and names the filters, never a search not made yet', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { page, settle } = await setup('directory', {
      list: () =>
        Promise.resolve({
          items: [contact('a', { name: 'Sample Rescue Desk' }), contact('b', { name: 'Sample Health Desk', group: 'Hospital' })],
          next_cursor: null,
        }),
    });
    await settle(() => page.rows().length === 2);
    const sheet = () => {
      page.print();
      const all = document.querySelectorAll('body > .print-sheet');
      const s = all[all.length - 1];
      const out = {
        lines: Array.from(s.querySelectorAll('.ps-line')).map((l) => l.textContent),
        names: Array.from(s.querySelectorAll('tbody tr')).map((r) => r.querySelector('td, th')!.textContent),
      };
      s.remove();
      return out;
    };
    // 26 Dec 2026: with the time the list was read, because a list that can't be read again stays.
    const count = (words: string) => expect.stringMatching(new RegExp('^' + words + ', as of \\d+ \\w+, \\d+:\\d\\d [AP]M$'));
    page.search.set('typed, not searched');
    expect(sheet()).toEqual({ lines: ['All contacts', count('2 contacts')], names: ['Sample Rescue Desk', 'Sample Health Desk'] });
    page.filter.set('staff');
    page.service.set('MDRRMO');
    expect(sheet()).toEqual({ lines: ['Staff only · Service: MDRRMO', count('1 contact')], names: ['Sample Rescue Desk'] });
    page.filter.set('app');
    expect(sheet().names).toEqual(['No contacts match these filters.']);
    document.body.classList.remove('printing');
  });

  it('searches on Enter, reads again from the arrow, prints from beside the title and reads every page', async () => {
    const { page, api, el, text, button, settle } = await setup('directory');
    api.list.mockResolvedValueOnce({ items: [contact('a', { name: 'Sample Rescue Desk' })], next_cursor: null });
    const input = el.querySelector<HTMLInputElement>('form.dsearch input[type=search]')!;
    expect(input.placeholder).toBe('Search contacts');
    input.value = 'rescue';
    input.dispatchEvent(new Event('input'));
    el.querySelector('form.dsearch')!.dispatchEvent(new Event('submit'));
    await settle(() => el.querySelectorAll('tbody tr.rowlink').length === 1);
    expect(api.list).toHaveBeenLastCalledWith({ search: 'rescue', limit: 50, cursor: undefined }, expect.anything());
    // One row per contact: the name (a link), its organization, the number, the service, In the app, Verified until, Line.
    const row = el.querySelector('tbody tr')!;
    const link = row.querySelector<HTMLAnchorElement>('.who a')!;
    expect(link.textContent!.trim()).toBe('Sample Rescue Desk');
    expect(link.getAttribute('href')).toBe('/sakuna/hotlines/verify/a');
    expect(row.querySelector('.who small')!.textContent).toBe('Sample responder group');
    expect(row.querySelector('td.num')!.textContent!.trim()).toBe('09170000000');
    expect(Array.from(row.querySelectorAll('.pill')).map((p) => p.textContent!.trim())).toEqual(['MDRRMO', 'Staff only']);
    expect(row.querySelector('.life small')!.textContent).toBe('Not verified');
    expect(row.querySelector('.ldot')!.textContent).toBe('Not checked');
    expect(text()).toContain('1 contact');
    // The whole row opens the contact.
    const open = vi.spyOn(page, 'open').mockImplementation(() => undefined);
    (row.querySelector('td.num') as HTMLElement).click();
    expect(open).toHaveBeenCalledTimes(1);
    // The arrow reads the same search again, and the pages after the first (O6, 25 Dec 2026): the tiles count them all.
    const calls = api.list.mock.calls.length;
    api.list.mockResolvedValueOnce({ items: [contact('a', { name: 'Sample Rescue Desk' })], next_cursor: 'c2' });
    api.list.mockResolvedValueOnce({ items: [contact('b', { name: 'Sample Health Desk' })], next_cursor: null });
    el.querySelector<HTMLButtonElement>('form.dsearch .ibtn')!.click();
    await settle(() => api.list.mock.calls.length === calls + 2 && !page.busy());
    expect(api.list).toHaveBeenNthCalledWith(calls + 1, { search: 'rescue', limit: 50, cursor: undefined }, expect.anything());
    expect(api.list).toHaveBeenLastCalledWith({ search: 'rescue', limit: 50, cursor: 'c2' }, expect.anything());
    expect(el.querySelectorAll('tbody tr.rowlink').length).toBe(2);
    expect(button('Load more contacts')).toBeUndefined();
    expect(text()).toContain('2 contacts');
    expect(el.querySelector('.ibtn')!.getAttribute('aria-label')).toBe('Read again');
    // Print sits in the banner, as on the Hotlines board (Flow 4, 17 Dec 2026).
    const print = vi.spyOn(page, 'print').mockImplementation(() => undefined);
    const printButton = button('Print contacts')!;
    expect(printButton.closest('app-page-frame')).not.toBeNull();
    printButton.click();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('counts in the tiles, and the tiles and service chips filter the rows', async () => {
    const { el, settle } = await setup('directory', {
      list: () =>
        Promise.resolve({
          items: [live('a', { name: 'Sample Rescue Desk' }), contact('b', { name: 'Sample Fire Desk', group: 'BFP' })],
          next_cursor: null,
        }),
    });
    await settle(() => el.querySelectorAll('tbody tr.rowlink').length === 2);
    const tiles = () =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('.dtile')).map(
        (t) => t.querySelector('b')!.textContent + ' ' + t.querySelector('small')!.textContent,
      );
    expect(tiles()).toEqual(['2 All contacts', '1 In the app', '1 Staff only', '1 Check due in 30 days']);
    const names = () => Array.from(el.querySelectorAll('tbody .who a')).map((a) => a.textContent!.trim());
    // The verified one in the app: its row reads Shown, the date, the days left and the bar.
    const first = el.querySelector('tbody tr')!;
    expect(first.querySelector('.pill.tone-green')!.textContent!.trim()).toBe('Shown');
    expect(first.querySelector('.life small')!.textContent).toMatch(/^8 Jun 2027 · \d+ days?$/);
    el.querySelectorAll<HTMLButtonElement>('.dtile')[1].click();
    await settle(() => names().length === 1);
    expect(names()).toEqual(['Sample Rescue Desk']);
    expect(el.querySelectorAll('.dtile')[1].getAttribute('aria-pressed')).toBe('true');
    el.querySelectorAll<HTMLButtonElement>('.dtile')[0].click();
    Array.from(el.querySelectorAll<HTMLButtonElement>('.svc button'))
      .find((b) => b.textContent!.trim() === 'BFP')!
      .click();
    await settle(() => names().length === 1 && names()[0] === 'Sample Fire Desk');
    // A filter with no contact says how to see the others.
    el.querySelectorAll<HTMLButtonElement>('.dtile')[1].click();
    await settle(() => (el.textContent ?? '').includes('Choose All contacts or All services'));
  });

  it('shows one tab row (the Hotlines group) and links to who can work on the contacts only for someone who can open it', async () => {
    const one = await setup('directory', { person: DIRECTORY_ONLY });
    expect(one.el.querySelector('nav[aria-label="Coordination views"]')).toBeNull();
    expect(one.el.textContent).not.toContain('Who can change these');
    one.current.set(SUPER);
    await one.settle(() => (one.el.textContent ?? '').includes('Who can change these'));
    expect(one.el.querySelector('a[href="/access/roles"]')).not.toBeNull();
  });
});

describe('Section 33: the contact on one page', () => {
  /** The control of the form field whose label starts with `label`. */
  const control = <T extends HTMLElement>(el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll('label.field'))
      .find((l) => l.firstChild!.textContent!.trim() === label)
      ?.querySelector<T>('input, select, textarea') ?? null;
  const radio = (el: HTMLElement, group: string, name: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>(`[aria-labelledby="${group}"] [role=radio]`)).find(
      (b) => b.textContent!.trim() === name,
    )!;
  const steps = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.steps3 li')).map(
      (l) =>
        l.querySelector('b')!.textContent + ' ' + l.querySelector('small')!.textContent + (l.classList.contains('no') ? ' (not yet)' : ''),
    );

  it('is one page: Contact, Where the number came from, Check and publish, History and the phone; no steps', async () => {
    const { el, text, settle } = await setup('verify');
    await settle(() => !!el.querySelector('.steps3'));
    expect(el.querySelector('nav.steps')).toBeNull();
    expect(Array.from(el.querySelectorAll('.cd > h2')).map((h) => h.textContent!.trim())).toEqual([
      'Contact',
      'Where the number came from',
      'Check and publish',
    ]);
    expect(el.querySelector('.hist h2')!.textContent).toBe('History');
    expect(el.querySelector('app-phone-frame .pc b')!.textContent).toBe('Sample Rescue Desk');
    expect(text()).toContain('Staff only: residents do not see this contact.');
    // Live test L2.5 (25 Dec 2026): the disasters have the card's whole width; beside Covers their list left a blank under it.
    expect(el.querySelector('#ev-l')!.closest('.g2')).toBeNull();
    expect(el.querySelector('input[name=visibility]')!.closest('.g2')).toBe(el.querySelector('#cov-l')!.closest('.g2'));
    // Chips and dropdowns, not typed fields: the service, Covers with the barangay checklist, Good for.
    expect(radio(el, 'svc-l', 'MDRRMO').getAttribute('aria-checked')).toBe('true');
    expect(radio(el, 'cov-l', 'Some barangays').getAttribute('aria-checked')).toBe('true');
    await settle(() => el.querySelector('.ddbtn span')?.textContent === 'Tawad');
    el.querySelector<HTMLButtonElement>('.ddbtn')!.click();
    await settle(() => !!el.querySelector('.pop .tick'));
    const tawad = Array.from(el.querySelectorAll<HTMLLabelElement>('.pop .tick')).find((t) => t.textContent!.trim() === 'Tawad')!;
    expect(tawad.querySelector('input')!.checked).toBe(true);
    // A source the page has no choice for reads as Other, in the staff's own words.
    await settle(() => control<HTMLSelectElement>(el, 'Source')?.value === 'other');
    await settle(() => control<HTMLInputElement>(el, 'The source, in a few words')?.value === 'Sample source');
    // Checked on is a day; Good for is 6 months, with its Until line.
    const day = control<HTMLInputElement>(el, 'Checked on')!;
    expect(day.type).toBe('date');
    await settle(() => day.value === '2026-12-08');
    expect(radio(el, 'gf-l', '6 mo').getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('.until')!.textContent!.trim()).toBe('Until 8 Jun 2027');
    // A "does not answer" line the page has no choice for stays as it was.
    await settle(() => control<HTMLSelectElement>(el, 'If the line does not answer')?.value === 'keep');
    expect(steps(el)).toEqual(['Saved 8 Dec 2026, 11:59 AM', 'Verified Not yet (not yet)', 'In the app Staff only (not yet)']);
    // Website, Location residents see and Staff note stay closed until opened; the staff location has a value, so it shows.
    expect(Array.from(el.querySelectorAll('.add')).map((b) => b.textContent!.trim())).toEqual([
      'Website',
      'Location residents see',
      'Staff note',
    ]);
    expect(control<HTMLInputElement>(el, 'Location · staff only')!.value).toBe('Sample staff room');
    expect(text()).not.toMatch(/\d{4}-\d\d-\d\dT\d\d:\d\d/);
    expect(text()).not.toContain('View only');
    expect(text()).toContain('Save changes');
    // Nothing is in the app or verified, so there is nothing to take out.
    expect(el.querySelector('.outlink')).toBeNull();
  });

  it('saves what the chips and dropdowns chose into the same fields as before', async () => {
    const { el, api, page, settle } = await setup('verify', {
      context: { choices: { offices: [{ id: 'off-1', name: 'Sample office' }], events: [] } },
    });
    await settle(() => !!el.querySelector('.steps3') && !!control(el, 'Source'));
    const source = control<HTMLSelectElement>(el, 'Source')!;
    source.value = 'lgu';
    source.dispatchEvent(new Event('change'));
    const link = control<HTMLInputElement>(el, 'Link or document')!;
    link.value = 'milagrosmasbate.gov.ph/company';
    link.dispatchEvent(new Event('input'));
    radio(el, 'gf-l', '1 year').click();
    radio(el, 'cov-l', 'Whole municipality').click();
    const fallback = control<HTMLSelectElement>(el, 'If the line does not answer')!;
    fallback.value = '911';
    fallback.dispatchEvent(new Event('change'));
    // The Organization is typed (it is not the office's name); ticking Same as the office takes the office's name.
    el.querySelector<HTMLInputElement>('input[name=same-org]')!.click();
    el.querySelector<HTMLInputElement>('input[name=visibility]')!.click();
    api.edit.mockResolvedValue({ entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 2 });
    page.save();
    await settle(() => api.edit.mock.calls.length === 1);
    expect(api.edit.mock.calls[0][1].data).toEqual(
      data({
        organization: 'Sample office',
        barangay_ids: [],
        visibility: 'public',
        public_source_label: 'Municipality of Milagros website, milagrosmasbate.gov.ph/company',
        source_evidence: 'Municipality of Milagros website, milagrosmasbate.gov.ph/company',
        source_expires_at: '2027-12-08T03:59:00.000Z',
        fallback: 'If this line does not answer, call 911.',
      }),
    );
  });

  it('Verify again, Put in the app and Line status act on the saved contact', async () => {
    // Its source never runs out while these specs are in use: one that has is refused on the page (I18, 25 Dec 2026).
    const saved = {
      ...live('contact', { source_expires_at: '2099-06-08T03:59:00.000Z' }),
      publication_current: false,
    } as CoordinationContact;
    const { el, api, settle, button } = await setup('verify', { get: () => Promise.resolve(saved) });
    const receipt = { entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 1 };
    api.verify.mockResolvedValue(receipt);
    api.publish.mockResolvedValue(receipt);
    api.availability.mockResolvedValue(receipt);
    await settle(() => !!button('Put in the app'));
    expect(steps(el)).toEqual(['Saved 8 Dec 2026, 11:59 AM', 'Verified Until 8 Jun 2027', 'In the app Not yet (not yet)']);
    // Verify again needs the tick; it sends the saved source, checked now, good until the source's own date.
    const again = button('Verify again') as HTMLButtonElement;
    expect(again.disabled).toBe(true);
    el.querySelector<HTMLInputElement>('input[name=checked-today]')!.click();
    await settle(() => !again.disabled);
    again.click();
    await settle(() => api.verify.mock.calls.length === 1);
    const body = api.verify.mock.calls[0][1];
    expect(body).toMatchObject({
      attested: true,
      evidence: 'Checked against the source: Sample source',
      expires_at: '2099-06-08T03:59:00.000Z',
    });
    expect(Date.parse(body.checked_at)).toBeGreaterThanOrEqual(Date.parse('2026-12-08T03:59:00.000Z'));
    // Publishing stays its own step, as before.
    await settle(() => !!button('Put in the app') && !(button('Put in the app') as HTMLButtonElement).disabled);
    button('Put in the app')!.click();
    await settle(() => api.publish.mock.calls.length === 1);
    // Working lasts 3 days from the test call.
    await settle(() => !(radio(el, 'ls-l', 'Working') as HTMLButtonElement).disabled);
    radio(el, 'ls-l', 'Working').click();
    await settle(() => api.availability.mock.calls.length === 1);
    const a = api.availability.mock.calls[0][1].availability;
    expect(a.value).toBe('reported_available');
    expect(a.source_evidence).toBe('Test call by staff: the line answered.');
    expect(Date.parse(a.expires_at) - Date.parse(a.checked_at)).toBe(3 * 86_400_000);
  });

  it('Take out of the app… opens a pop-up: Out of the app or Unverify, a reason, Cancel or the red button', async () => {
    const { el, api, settle } = await setup('verify', { get: () => Promise.resolve(live()) });
    api.suppress.mockResolvedValue({ entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 1 });
    await settle(() => !!el.querySelector('.outlink'));
    const link = el.querySelector<HTMLButtonElement>('.outlink')!;
    expect(link.textContent!.trim()).toBe('Take out of the app…');
    link.click();
    await settle(() => !!el.querySelector('[role=dialog]'));
    const dlg = el.querySelector('[role=dialog]')!;
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.querySelector('h2')!.textContent).toBe('Take this contact out?');
    expect(dlg.querySelector('.what')!.textContent).toBe('Sample Rescue Desk · 09170000000');
    const red = () => dlg.querySelector<HTMLButtonElement>('.btn.danger')!;
    expect(red().textContent!.trim()).toBe('Take out of the app');
    expect(dlg.textContent).toContain('Residents stop seeing it. Staff still see it.');
    // Escape closes it without a write; it opens again.
    dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(() => !el.querySelector('[role=dialog]'));
    el.querySelector<HTMLButtonElement>('.outlink')!.click();
    await settle(() => !!el.querySelector('[role=dialog]'));
    const box = el.querySelector('[role=dialog]')!;
    Array.from(box.querySelectorAll<HTMLButtonElement>('[role=radio]'))
      .find((b) => b.textContent!.trim() === 'Unverify')!
      .click();
    await settle(() => box.querySelector('.btn.danger')!.textContent!.trim() === 'Unverify');
    expect(box.textContent).toContain('It loses Verified and leaves the app.');
    const why = box.querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(why.options).map((o) => o.textContent)).toEqual([
      'The number no longer works',
      'Moved to another number',
      'Duplicate',
      'Other',
    ]);
    // Other asks for the reason in words; the red button waits for it.
    why.value = 'Other';
    why.dispatchEvent(new Event('change'));
    await settle(() => !!box.querySelector('input[name=why-other]'));
    expect(box.querySelector<HTMLButtonElement>('.btn.danger')!.disabled).toBe(true);
    why.value = 'Duplicate';
    why.dispatchEvent(new Event('change'));
    await settle(() => !box.querySelector<HTMLButtonElement>('.btn.danger')!.disabled);
    box.querySelector<HTMLButtonElement>('.btn.danger')!.click();
    await settle(() => api.suppress.mock.calls.length === 1);
    expect(api.suppress.mock.calls[0][1]).toBe('revoke');
    expect(api.suppress.mock.calls[0][2]).toMatchObject({ reason: 'Duplicate' });
    await settle(() => !el.querySelector('[role=dialog]'));
  });

  it('A3 (25 Dec 2026): a take-out stopped by someone else’s save says nothing was saved, where the reader is taken', async () => {
    const { el, page, api, settle } = await setup('verify', { get: () => Promise.resolve(live()) });
    api.suppress.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'server words'));
    await settle(() => !!el.querySelector('.outlink'));
    el.querySelector<HTMLButtonElement>('.outlink')!.click();
    await settle(() => !!el.querySelector('[role=dialog] .btn.danger'));
    el.querySelector<HTMLButtonElement>('[role=dialog] .btn.danger')!.click();
    await settle(() => page.conflict() && !page.busy() && !el.querySelector('[role=dialog]'));
    // The box is gone, so the card has to be in front of the reader: it is the only thing that says the number is still there.
    const card = document.activeElement!;
    expect(card.querySelector('h2')?.textContent).toBe('Someone saved a newer version');
    expect(card.textContent).toContain('Nothing was saved.');
    expect(el.textContent).not.toContain('server words');
  });

  it('A3: Save changes stopped by someone else’s save takes the reader to the same card', async () => {
    const { el, page, api, button, settle } = await setup('verify');
    api.edit.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'server words'));
    await settle(() => !!button('Save changes'));
    page.setField('name', 'Front desk');
    button('Save changes')!.click();
    await settle(() => page.conflict() && !page.busy());
    expect(document.activeElement!.querySelector('h2')?.textContent).toBe('Someone saved a newer version');
  });

  it('A3: a take-out the line stopped keeps its box and says why inside it, once, above the buttons', async () => {
    const { el, page, api, settle } = await setup('verify', { get: () => Promise.resolve(live()) });
    api.suppress.mockRejectedValue(new ApiError(0, 'NETWORK', 'server words'));
    await settle(() => !!el.querySelector('.outlink'));
    page.error.set('An older message.');
    el.querySelector<HTMLButtonElement>('.outlink')!.click();
    await settle(() => !!el.querySelector('[role=dialog] .btn.danger'));
    // The box opens with nothing said in it: the older message was not about it.
    expect(el.querySelectorAll('[role=alert]').length).toBe(0);
    el.querySelector<HTMLButtonElement>('[role=dialog] .btn.danger')!.click();
    await settle(() => !!page.error() && !page.busy());
    const said = Array.from(el.querySelectorAll<HTMLElement>('[role=alert]'));
    expect(said.map((x) => x.textContent!.trim())).toEqual([page.error()]);
    expect(said[0].closest('[role=dialog]')).not.toBeNull();
    expect(said[0].nextElementSibling!.classList.contains('tft')).toBe(true);
    expect(document.activeElement).toBe(said[0]);
    // The reason he chose is still there to send again.
    expect(page.takeOut()).not.toBeNull();
    expect(el.querySelector<HTMLButtonElement>('[role=dialog] .btn.danger')!.disabled).toBe(false);
  });

  it('says View only once to someone who can only read it; every control is locked and nothing can be saved', async () => {
    const { el, text, settle } = await setup('verify', { actions: ['View', 'View coordination private'] });
    await settle(() => text().includes('Tawad'));
    expect(text().match(/View only/g)?.length).toBe(1);
    expect(el.querySelector<HTMLFieldSetElement>('fieldset.rfs')!.disabled).toBe(true);
    expect(text()).not.toMatch(/\d{4}-\d\d-\d\dT\d\d:\d\d/);
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent!.trim() === 'Save changes')).toBe(false);
    expect(Array.from(el.querySelectorAll('button')).some((b) => /^Verify/.test(b.textContent!.trim()))).toBe(false);
    expect(el.querySelector('.outlink')).toBeNull();
  });

  it('Section 36: the name and its two labels open the Contact card; the header keeps only the back link', async () => {
    const { el, settle } = await setup('verify');
    await settle(() => !!el.querySelector('.cdtitle h1'));
    const card = el.querySelector('.cd')!;
    const title = card.firstElementChild!;
    expect(title.classList.contains('cdtitle')).toBe(true);
    expect(title.nextElementSibling!.textContent!.trim()).toBe('Contact');
    expect(title.querySelector('h1')!.textContent).toBe('Sample Rescue Desk');
    expect(Array.from(title.querySelectorAll('.pill')).map((p) => p.textContent!.trim())).toEqual(['Staff only', 'Needs verification']);
    expect(el.querySelectorAll('h1').length).toBe(1);
    expect(el.querySelector('header.chead .pill')).toBeNull();
    expect(el.querySelector('header.chead .vr')).toBeNull();
  });

  /** WA1 (25 Dec 2026): any change, and a new check, takes a contact out of the residents' app, and nothing said so. */
  describe('a change takes a contact out of the residents’ app: said before, and what brings it back after', () => {
    /** MDRRMO staff change and check contacts; putting one in the app is the head's. */
    const STAFF = ALL.filter((a) => !a.startsWith('Publish') && !a.startsWith('Revoke'));
    const AFTER = { entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 2 };
    const HEAD = 'the MDRRMO head, or someone else who can put contacts in the app,';
    const words = (el: HTMLElement, id: string) =>
      el
        .querySelector('#' + id)
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() ?? '';
    const notice = (el: HTMLElement) => el.querySelector('p[role=status]:not([id])')?.textContent?.trim() ?? '';
    const lives = (over: Partial<CoordinationData> = {}) => live('contact', { source_expires_at: '2099-06-08T03:59:00.000Z', ...over });
    /** The contact as the server leaves it: a change takes the check and the app away, a check the app only. */
    const changed = (over: Partial<CoordinationData> = {}) => {
      const c = lives(over);
      return { ...c, version: 2, state: { ...c.state, verification: null }, verification_current: false, publication_current: false };
    };
    const checked = () => ({ ...lives(), version: 2, updated_at: '2026-12-08T04:00:00.000Z', publication_current: false });
    async function open(actions: string[]) {
      let saved: CoordinationContact = lives();
      const x = await setup('verify', { actions, get: () => Promise.resolve(saved) });
      x.api.edit.mockImplementation(async (_id: string, body: { data: CoordinationData }) => {
        saved = changed(body.data) as CoordinationContact;
        return AFTER;
      });
      x.api.verify.mockImplementation(async () => {
        saved = checked() as CoordinationContact;
        return AFTER;
      });
      const toast = vi.spyOn(TestBed.inject(Toasts), 'success');
      await x.settle(() => control<HTMLInputElement>(x.el, 'Name')?.value === 'Sample Rescue Desk');
      const type = async (label: string, value: string) => {
        const box = control<HTMLInputElement>(x.el, label)!;
        box.value = value;
        box.dispatchEvent(new Event('input'));
        await x.settle(() => x.page.dirty());
      };
      return { ...x, toast, type };
    }

    it('beside Save, once something is changed: what residents lose, and who puts it back', async () => {
      const { el, api, page, button, type, settle, toast } = await open(STAFF);
      // Nothing is changed yet, so there is nothing to warn about.
      expect(words(el, 'save-leaves')).toBe('');
      await type('Phone', '09170000001');
      expect(words(el, 'save-leaves')).toBe(
        `Residents see this contact now. Saving takes it out of their app until it is verified and put in the app again. You can verify it here. Then ${HEAD} puts it back.`,
      );
      expect(button('Save changes')!.getAttribute('aria-describedby')).toBe('save-leaves');
      expect(api.edit).not.toHaveBeenCalled();
      void page.save();
      await settle(() => notice(el).startsWith('Saved. It is'));
      expect(notice(el)).toBe(
        `Saved. It is out of the residents’ app now. Next: check the number and press Verify. Then ${HEAD} puts it in the app.`,
      );
      expect(toast).toHaveBeenCalledWith('Contact saved. Out of the app until it is verified and put back.');
      expect(words(el, 'save-leaves')).toBe('');
    });

    it('beside Verify again, before it is pressed; afterwards the page names who puts it in the app', async () => {
      const { el, button, settle, toast } = await open(STAFF);
      expect(words(el, 'verify-leaves')).toBe(
        `Residents see this contact now. Verifying it again takes it out of their app until ${HEAD} puts it back.`,
      );
      expect(button('Verify again')!.getAttribute('aria-describedby')).toBe('verify-leaves');
      el.querySelector<HTMLInputElement>('input[name=checked-today]')!.click();
      await settle(() => !(button('Verify again') as HTMLButtonElement).disabled);
      button('Verify again')!.click();
      await settle(() => notice(el).startsWith('Saved as verified.'));
      const next = `Next: ${HEAD} puts it in the app. It is in their “Waiting for me” list on the Sakuna overview.`;
      expect(notice(el)).toBe('Saved as verified. It is out of the residents’ app now. ' + next);
      expect(toast).toHaveBeenCalledWith('Verified. Out of the app until it is put back.');
      // The line stays on the page for whoever opens the contact next.
      expect(words(el, 'verify-leaves')).toBe('');
      expect(words(el, 'who-next')).toBe(next);
    });

    it('whoever can do both is told so, and a contact made staff only is not said to come back', async () => {
      const { el, page, button, type, settle } = await open(ALL);
      expect(words(el, 'verify-leaves')).toMatch(/until you press Put in the app\.$/);
      await type('Name', 'Sample Rescue Desk 2');
      expect(words(el, 'save-leaves')).toMatch(/put in the app again\. You can do both here once it is saved\.$/);
      page.setChoice('visibility', 'internal');
      await settle(() => words(el, 'save-leaves') === 'Residents see this contact now. Once this is saved, only staff see it.');
      void page.save();
      await settle(() => notice(el).startsWith('Saved. It is'));
      expect(notice(el)).toBe('Saved. It is out of the residents’ app now. This is the contact as it is now.');
      expect(button('Put in the app')).toBeUndefined();
    });

    it('says nothing of it about a contact residents don’t see', async () => {
      const { el, settle, page } = await setup('verify', { actions: STAFF });
      await settle(() => control<HTMLInputElement>(el, 'Name')?.value === 'Sample Rescue Desk');
      expect(words(el, 'verify-leaves')).toBe('');
      page.setField('name', 'Sample Rescue Desk 2');
      await settle(() => page.dirty());
      expect(words(el, 'save-leaves')).toBe('');
      expect(words(el, 'who-next')).toBe('');
    });

    it('Put back in the history asks first, as it is a change too', async () => {
      const { page, api, settle } = await setup('audit', {
        actions: STAFF,
        get: () => Promise.resolve(lives()),
        list: () => Promise.resolve({ items: [lives()], next_cursor: null }),
      });
      api.edit.mockResolvedValue(AFTER);
      page.openAudit(lives());
      await settle(() => !page.busy() && !!page.auditContact());
      const was = '09170000009',
        is = '09170000000';
      const old: Parameters<typeof page.putBack>[0] = {
        changes: [{ key: 'phone', label: 'Phone', before: was, after: is, from: was, to: is }],
      };
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await page.putBack(old);
      expect(ask.mock.calls[0][0]).toContain('takes it out of their app until it is verified and put in the app again');
      expect(api.edit).not.toHaveBeenCalled();
      ask.mockReturnValue(true);
      await page.putBack(old);
      expect(api.edit).toHaveBeenCalledTimes(1);
      expect(page.notice()).toBe(
        `Saved. Phone is “09170000009” again. It is out of the residents’ app now. Next: check the number and press Verify. Then ${HEAD} puts it in the app.`,
      );
    });
  });
});

describe('Board 30 A: a contact outside your access', () => {
  it('says why, offers Back to directory, and Try again reads the contact again', async () => {
    let calls = 0;
    const { el, text, api, button, settle } = await setup('verify', {
      get: () => (++calls === 1 ? Promise.reject(new ApiError(403, 'OUT_OF_SCOPE', 'server words')) : Promise.resolve(contact())),
    });
    await settle(() => text().includes('That contact is not here'));
    expect(text()).toContain('It belongs to a barangay outside your access. Nothing was changed.');
    expect(text()).not.toContain('server words');
    const back = button('Back to directory') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/sakuna/hotlines/coordination');
    button('Try again')!.click();
    await settle(() => !text().includes('That contact is not here'));
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(el.querySelector('h1')!.textContent).toContain('Sample Rescue Desk');
  });

  it('says a contact outside directory access in the same card', async () => {
    const { text, settle } = await setup('verify', { get: () => Promise.reject(new ApiError(403, 'DIRECTORY_OBJECT_SCOPE', 'x')) });
    await settle(() => text().includes('That contact is not here'));
    expect(text()).toContain('It is outside your contacts area. Nothing was changed.');
  });
});

@Component({
  imports: [NotHere],
  template: `<app-not-here what="resident" [retryLabel]="label()" (retry)="tries = tries + 1" />`,
})
class NotHereHost {
  label = signal('');
  tries = 0;
}

describe('app-not-here', () => {
  it('shows Try again only when a page asks for it, and the button asks the page to read again', async () => {
    TestBed.configureTestingModule({ imports: [NotHereHost], providers: [provideRouter([])] });
    const f = TestBed.createComponent(NotHereHost);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('button').length).toBe(0);
    expect(el.querySelector('a')!.textContent!.trim()).toBe('Go to my first page');
    f.componentInstance.label.set('Try again');
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button')!.click();
    expect(f.componentInstance.tries).toBe(1);
  });
});

const entry = (id: string, at: string, action: string, over: Partial<CoordinationAudit> = {}): CoordinationAudit => ({
  id,
  at,
  actor_user_id: null,
  acting_person_id: null,
  actor_name: 'MDRRMO Staff 1',
  actor_role: 'MDRRMO staff',
  action,
  revision: null,
  ...over,
});
const version = (v: number, over: Partial<CoordinationData>): CoordinationHistory =>
  ({
    id: 'h' + v,
    version: 1,
    created_at: '',
    updated_at: '',
    contact_id: 'contact',
    action: 'edit',
    actor_user_id: null,
    recorded_at: '',
    reason: null,
    snapshot: { ...contact('contact', over, v) },
  }) as CoordinationHistory;
const AUDIT: CoordinationAudit[] = [
  // Oldest first, as the server pages them.
  entry('a1', '2026-12-07T01:00:00.000Z', 'coordination.create', { revision: { version: 1 }, actor_name: null, actor_role: null }),
  entry('a2', '2026-12-08T03:59:00.000Z', 'coordination.edit', { revision: { version: 2 } }),
  entry('a3', '2026-12-08T04:00:10.000Z', 'coordination.read', { actor_name: 'Auditor', actor_role: null }),
  entry('a4', '2026-12-08T04:00:40.000Z', 'coordination.history_read', { actor_name: 'Auditor', actor_role: null }),
  entry('a5', '2026-12-08T04:01:00.000Z', 'coordination.audit_read', { actor_name: 'Auditor', actor_role: null }),
  entry('a6', '2026-12-08T05:00:00.000Z', 'coordination.verify', { revision: { version: 3 }, actor_role: null }),
];
const VERSIONS = [version(1, { phone: '09170000000' }), version(2, { phone: '09171111111' })];

describe('Board 31 A: the contact history as a timeline', () => {
  it('says when the history could not be read, and reads it on Try again', async () => {
    const { el, api, settle } = await setup('verify');
    api.audit.mockRejectedValueOnce(new Error('no connection'));
    api.history.mockResolvedValue({ items: VERSIONS, next_cursor: null });
    await settle(() => !!el.querySelector('.hist .lnk'));
    el.querySelector<HTMLButtonElement>('.hist .lnk')!.click();
    const said = () => el.querySelector('app-contact-timeline')?.textContent ?? '';
    await settle(() => said().includes('The history could not be read.'));
    expect(said()).not.toContain('Nothing recorded yet.');
    api.audit.mockResolvedValueOnce({ items: AUDIT, next_cursor: null });
    el.querySelector<HTMLButtonElement>('app-contact-timeline .btn')!.click();
    await settle(() => el.querySelectorAll('app-contact-timeline li.ev').length > 0);
    expect(said()).not.toContain('could not be read');
  });

  it('reads when History opens, newest first, with plain verbs, who and their role then, and edits before → after', async () => {
    const { el, api, settle } = await setup('verify');
    api.audit.mockResolvedValueOnce({ items: AUDIT, next_cursor: 'n2' });
    api.history.mockResolvedValue({ items: VERSIONS, next_cursor: null });
    // Section 33: History is one row with Show; nothing is read until it opens.
    await settle(() => !!el.querySelector('.hist .lnk'));
    expect(el.querySelector('.hist .muted')!.textContent).toBe('Last change 8 Dec 2026, 11:59 AM');
    expect(el.querySelector('app-contact-timeline')).toBeNull();
    expect(api.audit).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('.hist .lnk')!.click();
    await settle(() => el.querySelectorAll('app-contact-timeline li.ev').length > 0);
    expect(api.audit).toHaveBeenCalledWith('contact', undefined, expect.anything(), 50);
    const tl = el.querySelector('app-contact-timeline')!;
    expect(Array.from(tl.querySelectorAll('h3.day')).map((d) => d.textContent!.trim())).toEqual(['8 Dec 2026', '7 Dec 2026']);
    const verbs = () => Array.from(tl.querySelectorAll('li.ev:not(.fold) .verb')).map((v) => v.textContent!.trim());
    // Views are folded by default.
    expect(verbs()).toEqual(['Verified', 'Edited', 'Created']);
    const fold = tl.querySelector('li.fold')!;
    expect(fold.textContent!.replace(/\s+/g, ' ')).toContain('3 views hidden · Auditor · 12:00–12:01 PM');
    // Who and their role at the time; no role when none was recorded; "Unknown staff" without a name.
    const who = Array.from(tl.querySelectorAll('li.ev:not(.fold) .who')).map((w) => w.textContent!.replace(/\s+/g, ' ').trim());
    expect(who).toEqual(['by MDRRMO Staff 1', 'by MDRRMO Staff 1 · MDRRMO staff', 'by Unknown staff']);
    // The edit's changed field, before → after; the time.
    const edit = Array.from(tl.querySelectorAll('li.ev')).find((li) => li.querySelector('.verb')?.textContent === 'Edited')!;
    expect(edit.querySelector('.diff dt')!.textContent).toBe('Phone');
    expect(edit.querySelector('.diff s')!.textContent).toBe('09170000000');
    expect(edit.querySelector('.diff .after')!.textContent).toBe('09171111111');
    expect(edit.querySelector('.time')!.textContent).toBe('11:59 AM');
    // The whole audit entry behind a closed fold, in plain words: no raw JSON (E2E 11 Dec 2026).
    const tech = edit.querySelector<HTMLDetailsElement>('details.tech')!;
    expect(tech.open).toBe(false);
    expect(tech.querySelector('summary')!.textContent!.trim()).toBe('All details');
    expect(tech.querySelector('pre')).toBeNull();
    const entry = tech.querySelector('app-plain-record')!.textContent!.replace(/\s+/g, ' ');
    expect(entry).toContain('Coordination edit');
    expect(entry).not.toContain('"action"');
    // Show opens the fold; Hide closes it again.
    fold.querySelector<HTMLButtonElement>('button')!.click();
    await settle(() => verbs().length === 6);
    expect(verbs()).toEqual(['Verified', 'Viewed history', 'Viewed saved versions', 'Viewed', 'Edited', 'Created']);
    expect(tl.textContent).toContain('3 views shown');
    Array.from(tl.querySelectorAll<HTMLButtonElement>('li.fold button'))
      .find((b) => b.textContent!.trim() === 'Hide')!
      .click();
    await settle(() => verbs().length === 3);
    // The Hide views switch, on by default, turns the folding off.
    const sw = el.querySelector<HTMLInputElement>('.hist input[role=switch]')!;
    expect(sw.checked).toBe(true);
    sw.click();
    await settle(() => verbs().length === 6);
    expect(tl.querySelector('li.fold')).toBeNull();
    // Flow 4 (16 Dec 2026): every page is read before the timeline shows, so the newest edit is on top with no Load more history.
    expect(api.audit).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenLastCalledWith('contact', 'n2', expect.anything(), 50);
    expect(Array.from(tl.querySelectorAll<HTMLButtonElement>('button')).some((b) => b.textContent!.trim() === 'Load more history')).toBe(
      false,
    );
    // Hide folds the row again, and Show again does not read it a second time.
    el.querySelector<HTMLButtonElement>('.hist .lnk')!.click();
    await settle(() => !el.querySelector('app-contact-timeline'));
    el.querySelector<HTMLButtonElement>('.hist .lnk')!.click();
    await settle(() => !!el.querySelector('app-contact-timeline'));
    expect(api.audit).toHaveBeenCalledTimes(2);
  });

  it('says so without the audit grant, and reads nothing', async () => {
    const { el, text, api, settle } = await setup('verify', { actions: ALL.filter((a) => a !== 'View coordination audit') });
    await settle(() => !!el.querySelector('.hist .lnk'));
    el.querySelector<HTMLButtonElement>('.hist .lnk')!.click();
    await settle(() => text().includes("Your access does not include this contact's history."));
    expect(api.audit).not.toHaveBeenCalled();
    expect(el.querySelector('.hist input[role=switch]')).toBeNull();
  });
});

describe('contact words', () => {
  it('gives a time range in one AM/PM when it can', () => {
    expect(timeRange('2026-12-08T04:00:00Z', '2026-12-08T04:01:00Z')).toBe('12:00–12:01 PM');
    expect(timeRange('2026-12-08T03:59:00Z', '2026-12-08T04:01:00Z')).toBe('11:59 AM–12:01 PM');
    expect(timeRange('2026-12-08T04:00:00Z', '2026-12-08T04:00:20Z')).toBe('12:00 PM');
  });
  it('names actions with plain verbs, and folds only reads', () => {
    expect(auditVerb('coordination.publish')).toMatchObject({ verb: 'Published', view: false });
    expect(auditVerb('coordination.read')).toMatchObject({ verb: 'Viewed', view: true });
    expect(auditVerb('coordination.history_read')).toMatchObject({ verb: 'Viewed saved versions', view: true });
    expect(auditVerb('coordination.something_new').view).toBe(false);
  });
  it('falls back to Unknown staff and leaves out a role it does not have', () => {
    expect(auditActor({ actor_name: null, actor_role: null })).toEqual({ name: 'Unknown staff', role: '' });
    expect(auditActor({ actor_name: '  ', actor_role: 'MDRRMO staff' })).toEqual({ name: 'Unknown staff', role: 'MDRRMO staff' });
    expect(auditActor({})).toEqual({ name: 'Unknown staff', role: '' });
  });
  it('diffs an edit against the version before it, and nothing when a version is missing', () => {
    const edit = entry('e', '2026-12-08T03:59:00Z', 'coordination.edit', { revision: { version: 2 } });
    expect(editChanges(edit, VERSIONS)).toEqual([
      { key: 'phone', label: 'Phone', before: '09170000000', after: '09171111111', from: '09170000000', to: '09171111111' },
    ]);
    expect(editChanges(edit, [VERSIONS[1]])).toEqual([]);
    expect(editChanges({ ...edit, revision: null }, VERSIONS)).toEqual([]);
  });
  it('reads values as people do', () => {
    expect(contactValue('source_checked_at', '2026-12-08T03:59:00.000Z')).toBe('8 Dec 2026, 11:59 AM');
    expect(contactValue('barangay_ids', ['bg1', 'bg9'], new Map([['bg1', 'Tawad']]))).toBe('Tawad, bg9');
    expect(contactValue('event_ids', [])).toBe('None');
    expect(contactValue('fallback', '')).toBe('Not set');
    expect(contactValue('visibility', 'public')).toBe('Residents, once published');
  });
});

describe('Designer 15 Dec 2026: coordination and access without typed IDs', () => {
  const ticks = (el: HTMLElement, legend: string) =>
    Array.from(el.querySelectorAll('fieldset.pick'))
      .find((f) => f.querySelector('legend')!.textContent!.trim() === legend)!
      .querySelectorAll<HTMLLabelElement>('.tick');
  const tick = (el: HTMLElement, legend: string, name: string) =>
    Array.from(ticks(el, legend))
      .find((t) => t.textContent!.trim() === name)!
      .querySelector('input')!;

  it('a scoped editor chooses her own office by name and ticks her barangay; no ID boxes', async () => {
    const { el, settle } = await setup('verify', {
      context: {
        scope: { lgu: false, office_ids: ['off-1'], barangay_ids: ['bg1'], event_ids: [], centre_ids: [] },
        choices: { offices: [{ id: 'off-1', name: 'MDRRMO' }], events: [] },
      },
    });
    const form = el.querySelector('form')!;
    const office = () =>
      Array.from(form.querySelectorAll('label.field'))
        .find((l) => l.firstChild!.textContent!.trim() === 'Office in charge')
        ?.querySelector('select');
    await settle(() => !!office());
    expect(Array.from(office()!.options).map((o) => o.textContent)).toEqual(['MDRRMO']);
    // Section 33: the barangays are a checklist in the Covers dropdown.
    await settle(() => !!form.querySelector('.ddbtn'));
    form.querySelector<HTMLButtonElement>('.ddbtn')!.click();
    await settle(() => form.querySelectorAll('.pop .tick').length === 1);
    expect(form.querySelector<HTMLInputElement>('.pop .tick input')!.checked).toBe(true);
    expect(form.querySelector('.pop .tick')!.textContent!.trim()).toBe('Tawad');
    expect(form.textContent).toContain('No disaster events to choose from.');
    expect(form.textContent).not.toContain('comma-separated');
  });

  it('Flow 4 (16 Dec 2026): Directory access says the role, what it allows in the directory, and which contacts', async () => {
    const editor = {
      superAdmin: false,
      tabs: { sakuna: { subs: ['coordination-directory'], items: { 'Coordination directory': ['View'] } } },
    };
    const mdrrmo = {
      superAdmin: false,
      tabs: {
        sakuna: {
          subs: ['coordination-directory'],
          items: { 'Coordination directory': ['View', 'Edit coordination contacts', 'View coordination private'] },
        },
      },
    };
    const officeAccess = {
      staff: vi.fn().mockResolvedValue([
        { person_id: 'ed', name: 'Content Editor 1', role: 'Content editor', super_admin: false, disabled_at: null, person: editor },
        { person_id: 'md', name: 'MDRRMO Staff 1', role: 'MDRRMO staff', super_admin: false, disabled_at: null, person: mdrrmo },
      ]),
      references: vi.fn().mockResolvedValue({ offices: [{ id: 'off-1', name: 'MDRRMO' }], events: [] }),
    };
    const x = await setup('matrix', {
      officeAccess,
      assignment: {
        person_id: 'ed',
        version: 1,
        scope: { lgu: false, office_ids: ['off-1'], barangay_ids: ['bg1'], event_ids: [], centre_ids: [] },
      },
    });
    await x.settle(() => !!x.el.querySelector('select[name=person]'));
    x.page.choosePerson('ed');
    await x.settle(() => !!x.el.querySelector('.sum'));
    // Flow 4 (17 Dec 2026): the person, then what their role lets them do beside which contacts (set on this page).
    expect(x.el.querySelector('.sumhead')!.textContent).toContain('Content editor');
    const dd = Array.from(x.el.querySelectorAll('.sumrows dd')).map((d) => d.textContent!.replace(/\s+/g, ' ').trim());
    expect(dd).toEqual(['See contacts only (view only).', 'Barangay Tawad and MDRRMO']);
    expect(x.page.canDoText({ opens: true, actions: mdrrmo.tabs.sakuna.items['Coordination directory'] })).toBe(
      'See contacts, add and change contacts and see staff-only details.',
    );
    expect(x.page.canDoText({ opens: false, actions: [] })).toContain("Can't open emergency contacts");
  });

  it('Directory access: choose a staff member by name, read their access in words, tick and save', async () => {
    const officeAccess = {
      staff: vi.fn().mockResolvedValue([
        { person_id: 'ed', name: 'Content Editor 2', role: 'Content editor', super_admin: false, disabled_at: null },
        { person_id: 'sa', name: 'Super Admin', role: 'Super Admin', super_admin: true, disabled_at: null },
      ]),
      references: vi
        .fn()
        .mockResolvedValue({ offices: [{ id: 'off-1', name: 'MDRRMO' }], events: [{ id: 'ev1', name: 'Sample typhoon' }] }),
    };
    const x = await setup('matrix', {
      officeAccess,
      assignment: {
        person_id: 'ed',
        version: 1,
        scope: { lgu: false, office_ids: ['off-1'], barangay_ids: ['bg1'], event_ids: [], centre_ids: [] },
      },
    });
    await x.settle(() => !!x.el.querySelector('select[name=person]'));
    const people = Array.from(x.el.querySelector<HTMLSelectElement>('select[name=person]')!.options).map((o) => o.textContent);
    expect(people).toEqual(['Choose a staff member', 'Content Editor 2 · Content editor']);
    expect(x.text()).not.toContain('Staff person ID');
    x.page.choosePerson('ed');
    await x.settle(() => (x.el.querySelector('.sumrows')?.textContent ?? '').includes('Barangay Tawad and MDRRMO'));
    expect(x.el.querySelector('.sumrows')!.textContent).toContain('Set by their role.');
    expect(tick(x.el, 'Offices', 'MDRRMO').checked).toBe(true);
    expect(tick(x.el, 'Barangays', 'Tawad').checked).toBe(true);
    tick(x.el, 'Disaster events', 'Sample typhoon').click();
    x.button('Save contacts area')!.click();
    await x.settle(() => x.api.assign.mock.calls.length === 1);
    expect(x.api.assign).toHaveBeenCalledWith('ed', {
      lgu: false,
      office_ids: ['off-1'],
      barangay_ids: ['bg1'],
      event_ids: ['ev1'],
      centre_ids: [],
      expected_version: 1,
    });
    expect(x.text()).not.toContain('comma-separated');
  });

  it('Contact history: choose a contact from the list and read its history; a pasted link works without the list', async () => {
    const x = await setup('audit', { list: () => Promise.resolve({ items: [contact('c1')], next_cursor: null }) });
    await x.settle(() => !!x.button('Show history'));
    expect(x.text()).not.toContain('Contact ID');
    x.button('Show history')!.click();
    await x.settle(() => x.api.audit.mock.calls.length === 1);
    expect(x.api.audit.mock.calls[0][0]).toBe('c1');
    // Owner, 18 Dec 2026: the history has a way back to the Audit log instead of "Choose another contact".
    await x.settle(() => x.text().includes('Sample Rescue Desk'));
    expect(x.button('Choose another contact')).toBeFalsy();

    TestBed.resetTestingModule();
    const id = '7bf31c76-a91b-42fe-9334-84644e272f14';
    const y = await setup('audit', { list: () => Promise.reject(new ApiError(403, 'NO_ACCESS', 'denied')) });
    await y.settle(() => y.text().includes('Contact link or ID'));
    y.page.auditId.set('https://milagros-admin.netlify.app/sakuna/hotlines/verify/' + id);
    y.page.openTyped();
    await y.settle(() => y.api.audit.mock.calls.length === 1);
    expect(y.api.audit.mock.calls[0][0]).toBe(id);
  });

  it('One person page (owner, 18 Dec 2026): opened from a person in Admin users, no staff list and no repeats', async () => {
    const officeAccess = {
      staff: vi
        .fn()
        .mockResolvedValue([{ person_id: 'ed', name: 'Content Editor 1', role: 'Content editor', super_admin: false, disabled_at: null }]),
      references: vi.fn().mockResolvedValue({ offices: [{ id: 'off-1', name: 'MDRRMO' }], events: [] }),
    };
    const x = await setup('matrix', {
      mode: 'api',
      query: { person: 'ed' },
      officeAccess,
      assignment: {
        person_id: 'ed',
        version: 1,
        scope: { lgu: false, office_ids: ['off-1'], barangay_ids: ['bg1'], event_ids: [], centre_ids: [] },
      },
    });
    await x.settle(() => !!x.el.querySelector('p.now'));
    // The person is never chosen again: no staff list, the way back to them above the page.
    expect(x.el.querySelector('select[name=person]')).toBeNull();
    expect(x.el.querySelector('a.pback')!.textContent!.trim()).toBe('Content Editor 1');
    expect(x.el.querySelector('a.pback')!.getAttribute('href')).toBe('/access/admin-users?person=ed');
    // The role, extra access and seeing the portal as them are on their page in Admin users, not repeated here.
    expect(x.text()).not.toContain('Change the role');
    expect(x.text()).not.toContain('See the directory as');
    expect(x.text()).not.toContain('Let them see contacts');
    expect(x.button('Save contacts area')).toBeTruthy();
  });

  it('only the Super Admin changes a contacts area: anyone else reads it, with no ticks and no Save (server: SUPER_ADMIN_ONLY)', async () => {
    const admin = {
      id: 'adm',
      name: 'Synthetic administrator',
      role: 'Administrator',
      superAdmin: false,
      scope: { kind: 'lgu' },
      tabs: { access: { subs: ['admin-users', 'permissions'], items: { Permissions: ['View', 'Grant', 'Revoke'] } } },
    };
    const officeAccess = {
      staff: vi
        .fn()
        .mockResolvedValue([{ person_id: 'ed', name: 'Content Editor 1', role: 'Content editor', super_admin: false, disabled_at: null }]),
      references: vi.fn().mockResolvedValue({ offices: [{ id: 'off-1', name: 'MDRRMO' }], events: [] }),
    };
    const x = await setup('matrix', {
      mode: 'api',
      person: admin,
      query: { person: 'ed' },
      officeAccess,
      assignment: {
        person_id: 'ed',
        version: 1,
        scope: { lgu: false, office_ids: ['off-1'], barangay_ids: ['bg1'], event_ids: [], centre_ids: [] },
      },
    });
    await x.settle(() => x.text().includes('Which contacts they see:'));
    expect(x.text()).toContain('Only the Super Admin, signed in as themselves, can change which contacts someone sees.');
    expect(x.button('Save contacts area')).toBeFalsy();
    expect(x.el.querySelector('input[name=mode]')).toBeNull();
    expect(x.api.assign).not.toHaveBeenCalled();
  });

  it('Contact history: Open the contact only for someone who can open the Coordination directory', async () => {
    const auditor = {
      id: 'aud',
      name: 'Synthetic auditor',
      role: 'Auditor',
      superAdmin: false,
      scope: { kind: 'lgu' },
      tabs: { access: { subs: ['audit-log'], items: { 'Audit log': ['View'] } } },
    };
    const x = await setup('audit', { person: auditor, list: () => Promise.resolve({ items: [contact('c1')], next_cursor: null }) });
    await x.settle(() => !!x.button('Show history'));
    x.button('Show history')!.click();
    await x.settle(() => x.text().includes('Sample Rescue Desk') && x.text().includes('Hide views'));
    expect(x.button('Open the contact')).toBeFalsy();
  });
});

describe("Proposal section 1 (Kim, 19 Dec 2026): the phone is the app's Public contact page", () => {
  const LONG = 'https://www.example.gov.ph/a-very-long-path/that-would-not-fit/on-any-button-in-the-phone/index.html';
  const phone = (el: HTMLElement) => el.querySelector('app-phone-frame')!;
  const words = (el: HTMLElement) => phone(el).textContent!.replace(/\s+/g, ' ');

  it("holds the app's words (Milagros-Mobile app_en.arb, 7d3d868) and never writes the number or the address on a button", async () => {
    const { el, settle, api } = await setup('verify', {
      get: () =>
        Promise.resolve(
          live('contact', {
            phone: '+639630000916',
            website: LONG,
            public_location: 'Sample municipal hall, ground floor',
            public_source_label: 'Municipality of Milagros website, example.gov.ph/contacts',
            fallback: 'If this line does not answer, call 911.',
          }),
        ),
    });
    await settle(() => words(el).includes('0963 000 0916'));
    expect(phone(el).querySelector('.abar b')!.textContent).toBe('Public contact');
    for (const w of [
      'Life in danger?',
      'National emergency line',
      'Call 911',
      'Sample Rescue Desk',
      'Sample responder group',
      'Sample municipal hall, ground floor',
      'Open phone dialer',
      'Open official website',
      'Checked 8 Dec 2026 · Source: Municipality of Milagros website, example.gov.ph/contacts',
      'We can’t be sure someone will answer. If this line does not answer, call 911.',
    ])
      expect(words(el)).toContain(w);
    const buttons = Array.from(phone(el).querySelectorAll('.pbtn, .sosbtn')).map((b) => b.textContent!.trim());
    expect(buttons).toEqual(['Call 911', 'Open phone dialer', 'Open official website']);
    expect(words(el)).not.toContain(LONG);
    // The old card's dimmed list of other contacts is gone, so the page no longer reads the public list for it.
    expect(phone(el).querySelector('.pc.dim')).toBeNull();
    expect(api.publicList).not.toHaveBeenCalled();
  });

  it('leaves out the office when it is the name, the dialer and the note without a number, and the website button without one', async () => {
    const { el, settle } = await setup('verify', {
      get: () =>
        Promise.resolve(
          live('contact', {
            name: 'Sample Desk',
            organization: 'Sample Desk',
            phone: null,
            website: 'https://example.gov.ph',
            fallback: '',
          }),
        ),
    });
    await settle(() => words(el).includes('Open official website'));
    expect(words(el).match(/Sample Desk/g)).toHaveLength(1);
    expect(words(el)).not.toContain('Open phone dialer');
    expect(words(el)).not.toContain('We can’t be sure');
    expect(phone(el).querySelector('.pnote')).toBeNull();
    expect(words(el)).not.toContain('example.gov.ph');
  });
});

describe('Test matrix E6.4 (24 Dec 2026): Line status only for a contact with a phone', () => {
  const lineRadios = (el: HTMLElement) => el.querySelectorAll('[aria-labelledby="ls-l"] [role=radio]');
  it('offers no Working or Not working without a phone, says a phone is needed and where to add it, and sends nothing', async () => {
    const hour = 3_600_000;
    // A website-only contact that still reads Working from a check made before this fix.
    const saved = live('contact', { phone: null, website: 'https://milagrosmasbate.gov.ph/' });
    saved.state.availability = {
      value: 'reported_available',
      source_evidence: 'Test call by staff: the line answered.',
      checked_at: new Date(Date.now() - hour).toISOString(),
      expires_at: new Date(Date.now() + 48 * hour).toISOString(),
    };
    const { page, el, api, text, button, fixture } = await setup('verify', { get: () => Promise.resolve(saved) });
    await until(
      () => text().includes('A phone number is needed to test the line.'),
      () => fixture.detectChanges(),
    );
    expect(lineRadios(el).length).toBe(0);
    expect(text()).toContain('A phone number is needed to test the line. Add one under Phone above, then Save changes.');
    expect(text()).toContain('It still reads Working from an earlier check.');
    expect(text()).not.toContain('After a test call.');
    // The save path refuses it too, not only the page.
    page.setLine('reported_unavailable');
    expect(api.availability).not.toHaveBeenCalled();
    expect(page.error()).toBe('A phone number is needed to test the line. Add one under Phone, then Save changes. Nothing was saved.');
    // Set to Not checked puts the old Working back.
    api.availability.mockResolvedValue({ entity_id: 'contact', version: 2, command_uuid: 'r', recorded_at: 'now', content_revision: 1 });
    (button('Set to Not checked') as HTMLButtonElement).click();
    await until(() => api.availability.mock.calls.length === 1);
    expect(api.availability.mock.calls[0][1].availability).toEqual({
      value: 'unknown',
      source_evidence: '',
      checked_at: null,
      expires_at: null,
    });
  });

  it('a contact with a phone keeps the three choices and the test-call line', async () => {
    const { el, text, fixture } = await setup('verify');
    await until(
      () => lineRadios(el).length === 3,
      () => fixture.detectChanges(),
    );
    expect(Array.from(lineRadios(el)).map((b) => b.textContent!.trim())).toEqual(['Not checked', 'Working', 'Not working']);
    expect(text()).toContain('After a test call. It lasts 3 days.');
    expect(text()).not.toContain('A phone number is needed');
  });
});

describe('Test matrix E6.1 (24 Dec 2026, FI-55): the directory narrowed to a disaster', () => {
  const events = [
    { id: 'ev-ben', name: 'Typhoon Ben' },
    { id: 'ev-ada', name: 'Typhoon Ada' },
  ];
  const rows = () =>
    Promise.resolve({
      items: [
        contact('a', { name: 'Sample Rescue Desk', event_ids: ['ev-ben'] }),
        contact('b', { name: 'Sample Fire Desk', group: 'BFP' }),
      ],
      next_cursor: null,
    });
  const names = (el: HTMLElement) => Array.from(el.querySelectorAll('tbody .who a')).map((a) => a.textContent!.trim());
  const pick = (el: HTMLElement, value: string) => {
    const select = el.querySelector<HTMLSelectElement>('.vfields select[name=disaster]')!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };

  it('lists the disasters of "Also for a disaster" with how many contacts each has, and narrows the rows to one', async () => {
    const { el, text, fixture } = await setup('directory', { context: { choices: { offices: [], events } }, list: rows });
    const tick = () => fixture.detectChanges();
    const options = () => Array.from(el.querySelector<HTMLSelectElement>('select[name=disaster]')?.options ?? []);
    await until(() => names(el).length === 2 && options().length === 3, tick);
    const select = el.querySelector<HTMLSelectElement>('.vfields select[name=disaster]')!;
    expect(select.closest('label')!.firstElementChild!.textContent).toBe('Disaster');
    expect(Array.from(select.options).map((o) => o.textContent!.trim())).toEqual(['All disasters', 'Typhoon Ada (0)', 'Typhoon Ben (1)']);
    pick(el, 'ev-ben');
    await until(() => names(el).length === 1, tick);
    expect(names(el)).toEqual(['Sample Rescue Desk']);
    // A disaster no contact is marked for says how to mark one.
    pick(el, 'ev-ada');
    await until(() => names(el).length === 0, tick);
    expect(text()).toContain(
      'No contact here is marked for Typhoon Ada. To mark one, choose All disasters, open the contact and tick Typhoon Ada under “Also for a disaster”.',
    );
    pick(el, '');
    await until(() => names(el).length === 2, tick);
    // With the service chips, the way back names All disasters too.
    pick(el, 'ev-ben');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.svc button'))
      .find((b) => b.textContent!.trim() === 'BFP')!
      .click();
    await until(() => text().includes('Choose All contacts, All services or All disasters to see the others.'), tick);
  });

  it('opens narrowed to the disaster in the link (?event=)', async () => {
    const { el, fixture } = await setup('directory', {
      context: { choices: { offices: [], events } },
      list: rows,
      query: { event: 'ev-ben' },
    });
    const tick = () => fixture.detectChanges();
    await until(() => names(el).length === 1, tick);
    expect(names(el)).toEqual(['Sample Rescue Desk']);
    await until(() => el.querySelector<HTMLSelectElement>('select[name=disaster]')?.value === 'ev-ben', tick);
  });

  it('shows no Disaster box when there is no disaster to choose', async () => {
    const { el, page } = await setup('directory');
    expect(page.disasterOptions()).toEqual([]);
    expect(el.querySelector('select[name=disaster]')).toBeNull();
  });
});
