import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { RegistryApi } from '../../core/registry-api';
import { ResidentDetail, ResidentsApi } from '../../core/residents-api';
import { RESIDENT_DETAILS } from '../../../testing/residents.fixtures';
import { until } from '../../../testing/until';
import { LiveResidentPage } from './resident-page';

// Owner's picks (10 Dec 2026): Resident record B for a resident who signed up in the app, Walk-in record B for a record
// staff added. Synthetic data only.
const editor: Person = {
  id: 'synthetic-editor',
  name: 'Synthetic registry editor',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: 'lgu',
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Edit'] } } },
};
const resident = (o: Partial<ResidentDetail> = {}) =>
  ({ ...Object.values(RESIDENT_DETAILS)[0], name: 'Synthetic citizen', ...o }) as ResidentDetail;
const change = (what: string, at: string, field?: string) => ({ what, by: 'Synthetic staff', at, ...(field ? { field } : {}) });
const request = {
  id: 'rq-1',
  reference_no: 'DOK-2026-0001',
  kind: 'dokyu',
  service: 'Synthetic clearance',
  status: 'Completed',
  submitted_at: '2026-11-01T00:00:00.000Z',
  closed_at: null,
  source: 'Mobile App',
  amount_centavos: null,
  name_in_file: null,
  version: 1,
};

function setup(r: ResidentDetail) {
  const current = signal(editor),
    actor = signal<Person | null>(editor),
    scopeFilter = signal('ALL');
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: r.id })) } },
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter } },
      { provide: ResidentsApi, useValue: { resident: vi.fn().mockResolvedValue(r), verification: vi.fn() } },
      {
        provide: RegistryApi,
        useValue: { residentRequests: vi.fn().mockResolvedValue({ items: [request], possible: [], released_centavos: 0, withheld: [] }) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveResidentPage);
  const el = fixture.nativeElement as HTMLElement;
  const text = () => {
    fixture.detectChanges();
    return (el.textContent ?? '').replace(/\s+/g, ' ');
  };
  const tabs = () => Array.from(el.querySelectorAll<HTMLButtonElement>('[role=tab]')).map((b) => b.textContent!.trim());
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  return { fixture, el, text, tabs, button };
}
afterEach(() => vi.restoreAllMocks());

describe('Resident record B (signed up in the app)', () => {
  it('shows the overview cards under Overview, Requests and History tabs, and the latest changes open History', async () => {
    const s = setup(
      resident({
        source: 'Mobile App',
        email: null,
        classes: ['Solo Parent'],
        history: [
          change('Occupation changed', '2026-11-02T00:00:00.000Z'),
          change('Household water source changed', '2026-11-03T00:00:00.000Z', 'household.water_source'),
          change('Solo parent sector changed', '2026-11-04T00:00:00.000Z', 'classes'),
          change('Sex changed', '2026-11-01T00:00:00.000Z'),
        ],
      }),
    );
    await until(() => s.text().includes('Requests · 1'));
    expect(s.tabs()).toEqual(['Overview', 'Requests · 1', 'History · 4']);
    for (const h of ['Profile not complete', 'Contact', 'Home', 'About', 'Latest changes']) expect(s.text()).toContain(h);
    // E2E round 9 (11 Dec 2026): the profile card lists only what its percentage counts; Email is optional, as in the app.
    expect(s.text()).toContain('Not recorded: Housing ownership');
    expect(s.text()).not.toContain('Not recorded: Email');
    expect(s.text()).toContain('Solo parent');
    expect(s.text()).toContain('Household 1 · Personal 2 · Sectors 1');
    // Newest first, three of them.
    const latest = Array.from(s.el.querySelectorAll('.ov .tl li')).map((li) => li.textContent!.trim());
    expect(latest).toEqual(['Solo parent sector changed', 'Household water source changed', 'Occupation changed']);
    // Move to another barangay sits under More actions; the walk-in's sheet is not shown.
    expect(s.el.querySelector('details.more')!.textContent).toContain('Move to another barangay');
    expect(s.el.querySelector('.sheet')).toBeNull();

    s.button('All 4 in History').click();
    expect(s.text()).toContain('Sex changed');
    expect(s.el.querySelector('.ov')).toBeNull();
    s.el.querySelectorAll<HTMLButtonElement>('[role=tab]')[1].click();
    expect(s.text()).toContain('DOK-2026-0001');
  });
});

describe('Resident record B with nothing changed yet (30 Dec 2026)', () => {
  it('has no empty "Latest changes" card; About takes the whole row, and a long email breaks behind its @', async () => {
    const s = setup(resident({ history: [], email: 'synthetic.citizen@milagros.invalid' }));
    await until(() => s.text().includes('Household 1') || !!s.el.querySelector('.ov .whole'));
    expect(s.text()).not.toContain('Latest changes');
    expect(s.text()).not.toContain('No changes yet');
    expect(s.el.querySelector('.ov .whole h2')!.textContent).toBe('About');
    const email = Array.from(s.el.querySelectorAll('.ov .facts.one dd')).find((d) => d.textContent!.includes('@'))!;
    expect(email.textContent).toBe('synthetic.citizen@milagros.invalid');
    expect(email.querySelector('wbr')!.previousSibling!.textContent).toBe('synthetic.citizen@');
  });
});

describe('Walk-in record B (added by staff)', () => {
  it('shows the fact strip, one details sheet with Add on empty fields, and the rail, without tabs', async () => {
    const s = setup(
      resident({ source: 'Barangay Encoder', status: 'Unverified', queue: '', mobile: null, mobileSource: null, email: null, history: [] }),
    );
    await until(() => s.text().includes('Synthetic citizen'));
    expect(s.tabs()).toEqual([]);
    const strip = Array.from(s.el.querySelectorAll('.strip dt')).map((dt) => dt.textContent!.trim());
    expect(strip).toEqual(['Age', 'Sex', 'Civil status', 'Work', 'Profile complete']);
    expect(Array.from(s.el.querySelectorAll('.sheet .gh')).map((h) => h.textContent!.trim())).toEqual([
      'Personal',
      'Contact',
      'Home and sectors',
    ]);
    expect(s.text()).toContain('added by staff');
    expect(s.text()).toContain('Added by staff');
    await until(() => s.text().includes('DOK-2026-0001'));
    expect(s.el.querySelector('.rail table')).toBeNull();

    // Add on Email opens Correct details with the email field focused.
    s.el.querySelector<HTMLButtonElement>('button[aria-label="Add email"]')!.click();
    await until(() => document.activeElement === s.el.querySelector('input[name=email]'));
    expect(s.text()).toContain('Save corrections');
    s.button('Cancel').click();

    // Add on Mobile opens the mobile number form.
    s.fixture.detectChanges();
    s.el.querySelector<HTMLButtonElement>('button[aria-label="Add mobile"]')!.click();
    await until(() => document.activeElement === s.el.querySelector('input[name=mobile]'));
  });
});
