import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ResidentsApi, ResidentDetail } from '../../core/residents-api';
import { RESIDENT_DETAILS } from '../../../testing/residents.fixtures';
import { LiveResidentPage } from './resident-page';
import { LiveResidentRegistry } from './resident-registry';

const person: Person = {
  id: 'synthetic-viewer',
  name: 'Synthetic assigned viewer',
  role: 'Descriptive title only',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View'] } } },
};
const resident = () =>
  ({
    ...Object.values(RESIDENT_DETAILS)[0],
    name: 'Synthetic citizen',
    barangay: 'Tawad',
    occupation: 'Synthetic occupation',
  }) as ResidentDetail;
function setup(registry = false) {
  const current = signal(person),
    actor = signal<Person | null>(person),
    scopeFilter = signal('ALL');
  const api = {
    resident: vi.fn().mockResolvedValue(resident()),
    residents: vi.fn().mockResolvedValue({ items: [resident()], total: 1, next_cursor: null }),
    verification: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: resident().id })) } },
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter } },
      { provide: ResidentsApi, useValue: api },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
    ],
  });
  const fixture = registry ? TestBed.createComponent(LiveResidentRegistry) : TestBed.createComponent(LiveResidentPage);
  fixture.detectChanges();
  return { fixture, current, actor, api };
}
async function ready(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
afterEach(() => vi.restoreAllMocks());
it('shows the returned household ownership under Registry View without household navigation or edit access', async () => {
  const s = setup();
  s.api.resident.mockResolvedValue(
    Object.assign(resident(), { household: { housingOwnership: 'Owned' }, householdId: 'synthetic-household' }),
  );
  await (s.fixture.componentInstance as LiveResidentPage).load();
  await ready(s);
  const text = s.fixture.nativeElement.textContent;
  expect(text).toContain('Housing ownership');
  expect(text).toContain('Owned');
  expect(text).not.toContain('Open the household');
  expect(text).not.toContain('Correct details');
});
it('shows Not given for missing household ownership without a default ownership claim', async () => {
  const s = setup();
  await ready(s);
  const fact = () =>
    Array.from(s.fixture.nativeElement.querySelectorAll('dt') as NodeListOf<HTMLElement>).find(
      (dt) => dt.textContent === 'Housing ownership',
    )?.nextElementSibling?.textContent;
  expect(fact()).toBe('Not given');
  s.api.resident.mockResolvedValue(Object.assign(resident(), { household: { housingOwnership: '   ' } }));
  await (s.fixture.componentInstance as LiveResidentPage).load();
  await ready(s);
  expect(fact()).toBe('Not given');
});
it('clears a previously shown household fact on a failed reread and does not retain it after access loss', async () => {
  const s = setup();
  s.api.resident.mockResolvedValue(Object.assign(resident(), { household: { housingOwnership: 'Synthetic private ownership' } }));
  await (s.fixture.componentInstance as LiveResidentPage).load();
  await ready(s);
  expect(s.fixture.nativeElement.textContent).toContain('Synthetic private ownership');
  s.api.resident.mockRejectedValueOnce(new Error('offline'));
  await (s.fixture.componentInstance as LiveResidentPage).load();
  s.fixture.detectChanges();
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic private ownership');
  expect(s.fixture.nativeElement.textContent).not.toContain('Housing ownership');
  s.current.set({ ...person, tabs: {} });
  await ready(s);
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic private ownership');
});
it('reuses canonical profile fields with View only and no verification fetch', async () => {
  const s = setup();
  await ready(s);
  const text = s.fixture.nativeElement.textContent;
  expect(text).toContain('Synthetic citizen');
  expect(text).toContain('Synthetic occupation');
  expect(text).not.toContain('Correct details');
  expect(text).not.toContain('Revoke verification');
  expect(s.api.verification).not.toHaveBeenCalled();
});
it('clears old detail on reread and does not redisplay it on failure', async () => {
  const s = setup();
  await ready(s);
  s.api.resident.mockRejectedValueOnce(new Error('offline'));
  await (s.fixture.componentInstance as LiveResidentPage).load();
  s.fixture.detectChanges();
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
  expect(s.fixture.nativeElement.textContent).toContain('Try again');
});
it('drops a late detail when registry permission is removed', async () => {
  const s = setup();
  await ready(s);
  let release!: (r: ResidentDetail) => void;
  s.api.resident.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
  const pending = (s.fixture.componentInstance as LiveResidentPage).load();
  s.current.set({ ...person, tabs: {} });
  await ready(s);
  release(resident());
  await pending;
  s.fixture.detectChanges();
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
  expect(s.fixture.nativeElement.textContent).toContain('Your current access does not include');
});
it('does not replace a new context detail with an older response', async () => {
  const s = setup();
  await ready(s);
  let release!: (r: ResidentDetail) => void;
  s.api.resident.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
  const pending = (s.fixture.componentInstance as LiveResidentPage).load();
  s.api.resident.mockResolvedValue({ ...resident(), name: 'Replacement context citizen' });
  s.actor.set({ ...person, id: 'replacement-actor' });
  await ready(s);
  release(resident());
  await pending;
  s.fixture.detectChanges();
  expect(s.fixture.nativeElement.textContent).toContain('Replacement context citizen');
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
});
it('clears registry rows and search when context changes and ignores late results', async () => {
  const s = setup(true);
  await ready(s);
  expect(s.fixture.nativeElement.textContent).toContain('Synthetic citizen');
  const input = s.fixture.nativeElement.querySelector('input[type=search]') as HTMLInputElement;
  input.value = 'private search';
  input.dispatchEvent(new Event('input'));
  s.fixture.detectChanges();
  let release!: (r: { items: ResidentDetail[]; total: number }) => void;
  s.api.residents.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
  const page = s.fixture.componentInstance as unknown as { list: { reload: () => Promise<void> } };
  const pending = page.list.reload();
  s.current.set({ ...person, tabs: {} });
  await ready(s);
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
  expect(s.fixture.nativeElement.querySelector('input[type=search]')).toBeNull();
  expect((s.fixture.componentInstance as unknown as { typed: () => string }).typed()).toBe('');
  release({ items: [resident()], total: 1 });
  await pending;
  s.fixture.detectChanges();
  expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic citizen');
});
