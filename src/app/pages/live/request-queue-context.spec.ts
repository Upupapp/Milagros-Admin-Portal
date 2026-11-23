import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ServicesApi } from '../../core/services-api';
import { LiveRequestQueue } from './request-queue';
const person: Person = {
  id: 'staff',
  name: 'Synthetic',
  role: 'Descriptive',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { tulong: { subs: ['applications'], items: { 'Food AICS': ['View', 'Process'] } } },
};
function setup() {
  const current = signal(person),
    signedIn = signal<Person | null>(person),
    api = {
      catalogue: vi.fn().mockResolvedValue({ tulong: [], dokyu: [] }),
      requests: vi.fn().mockResolvedValue({ items: [{ id: 'private-old' }], total: 1, next_cursor: null }),
    };
  TestBed.configureTestingModule({
    providers: [
      { provide: ServicesApi, useValue: api },
      { provide: AccessService, useValue: { current, signedIn, scopeFilter: signal('ALL') } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { tab: 'tulong' } } } },
      { provide: Router, useValue: { navigate: vi.fn() } },
    ],
  });
  TestBed.overrideComponent(LiveRequestQueue, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(LiveRequestQueue);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance as any, current, signedIn, api };
}
async function ready(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
it('clears queue rows and query on a new signed-in actor and drops the old result', async () => {
  const s = setup();
  await ready(s);
  let release!: (v: any) => void;
  s.api.requests.mockImplementationOnce(() => new Promise((r) => (release = r)));
  const old = s.page.list.reload();
  s.page.typed.set('private query');
  s.page.query.set('private query');
  s.signedIn.set({ ...person, id: 'new-actor' });
  s.api.requests.mockResolvedValue({ items: [], total: 0, next_cursor: null });
  await ready(s);
  release({ items: [{ id: 'old-late' }], total: 1, next_cursor: null });
  await old;
  expect(s.page.list.items()).toEqual([]);
  expect(s.page.typed()).toBe('');
  expect(s.page.query()).toBe('');
});
it('does not issue a queue GET without the queue grant and clears its total', async () => {
  const s = setup();
  await ready(s);
  expect(s.page.list.total()).toBe(1);
  s.current.set({ ...person, tabs: {} });
  await ready(s);
  expect(s.api.requests).toHaveBeenCalledTimes(1);
  expect(s.page.list.items()).toEqual([]);
  expect(s.page.list.total()).toBeNull();
  expect(s.page.list.error()).toContain('access');
});
