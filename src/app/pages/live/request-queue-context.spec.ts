import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { ServicesApi } from '../../core/services-api';
import { DokyuQueueBoard } from '../board/dokyu-queue-board';
import { until } from '../../../testing/until';

// UI review FE-18 (3 Dec 2026): Tulong › Applications is the same board as Dokyu's Request queue; its privacy rules hold.
const person: Person = {
  id: 'staff',
  name: 'Synthetic',
  role: 'Descriptive',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { tulong: { subs: ['applications'], items: { 'Food AICS': ['View', 'Process'] } } },
};
/** The list reads ask for a page of 10; the chip counts ask for 1 each. */
const listCalls = (api: { requests: ReturnType<typeof vi.fn> }) =>
  api.requests.mock.calls.filter((c) => (c[0] as { limit?: number }).limit !== 1);
function setup() {
  const current = signal(person),
    signedIn = signal<Person | null>(person),
    api = {
      catalogue: vi.fn().mockResolvedValue({ tulong: [], dokyu: [] }),
      requests: vi.fn().mockResolvedValue({ items: [{ id: 'private-old' }], total: 1, next_cursor: null }),
      request: vi.fn().mockReturnValue(new Promise(() => {})),
    };
  TestBed.configureTestingModule({
    providers: [
      { provide: ServicesApi, useValue: api },
      { provide: AccessService, useValue: { current, signedIn, scopeFilter: signal('ALL') } },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { tab: 'tulong' } } } },
      { provide: Router, useValue: { navigate: vi.fn() } },
    ],
  });
  TestBed.overrideComponent(DokyuQueueBoard, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(DokyuQueueBoard);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance as any, current, signedIn, api };
}
async function ready(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
it('reads Tulong applications, not Dokyu requests', async () => {
  const s = setup();
  await ready(s);
  expect(listCalls(s.api)[0][0]).toMatchObject({ kind: 'tulong', status: 'open' });
  expect(s.api.requests.mock.calls.every((c) => (c[0] as { kind: string }).kind === 'tulong')).toBe(true);
});
it('clears queue rows and query on a new signed-in actor and drops the old result', async () => {
  const s = setup();
  await ready(s);
  let release!: (v: unknown) => void;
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
  expect(listCalls(s.api)).toHaveLength(1);
  const before = s.api.requests.mock.calls.length;
  s.current.set({ ...person, tabs: {} });
  // Wait for the refused read to settle (the list's time limit adds a step), not a fixed number of ticks.
  await until(
    () => !!s.page.list.error(),
    () => s.fixture.detectChanges(),
  );
  expect(s.api.requests).toHaveBeenCalledTimes(before);
  expect(s.page.list.items()).toEqual([]);
  expect(s.page.list.total()).toBeNull();
  expect(s.page.list.error()).toContain('access');
});
