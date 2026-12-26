import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from './access';
import { keepInAddress } from './address-filters';
import { ListSearches, keepSearch } from './list-search';
import { NavHistory } from './nav-history';

@Component({ template: '' })
class Record {}

/** A list of people as the pages build one: a search box and one filter. */
@Component({ template: `<input type="search" [value]="find()" (input)="find.set($any($event.target).value)" />` })
class People {
  private readonly asked = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly find = signal(this.asked.get('q') ?? '');
  readonly status = signal(this.asked.get('status') ?? '');
  constructor() {
    keepSearch('people', this.find, (words) => this.find.set(words));
    keepInAddress(
      () => ({ q: null, status: this.status() || null }),
      (q) => {
        this.find.set(q.get('q') ?? '');
        this.status.set(q.get('status') ?? '');
      },
    );
  }
}

/** The search on a list of people is a person's name: in memory only (25 Dec 2026). Sample names only. */
describe('keepSearch', () => {
  const NAME = 'Sample Resident';
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  async function open(url: string) {
    const current = signal({ id: 'staff-a' }),
      signedIn = signal<{ id: string } | null>({ id: 'staff-a' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'people', component: People, title: 'People · Milagros Admin' },
          { path: 'record', component: Record, title: 'Record · Milagros Admin' },
        ]),
        { provide: AccessService, useValue: { current, signedIn } },
      ],
    });
    const harness = await RouterTestingHarness.create(),
      history = TestBed.inject(NavHistory),
      router = TestBed.inject(Router);
    await harness.navigateByUrl(url);
    const box = () => (harness.routeNativeElement as HTMLElement).querySelector('input');
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    const type = (words: string) => {
      box()!.value = words;
      box()!.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    const back = async () => {
      expect(history.back()).toBe(true);
      await settle(() => router.url.startsWith('/people') && !!box());
    };
    const stored = () => JSON.stringify(Object.entries(sessionStorage)) + JSON.stringify(Object.entries(localStorage));
    return { harness, router, current, signedIn, box, settle, type, back, stored };
  }

  it('Back from a record brings the search back; it is never in the address nor in the browser’s storage', async () => {
    const t = await open('/people?status=open');
    t.type(NAME);
    expect(t.router.url).toBe('/people?status=open');
    await t.harness.navigateByUrl('/record');
    expect(t.stored()).not.toContain('Sample');
    await t.back();
    await t.settle(() => t.box()!.value === NAME);
    expect(t.router.url).toBe('/people?status=open');
    expect(t.stored()).not.toContain('Sample');
  });

  it('the list opened afresh starts with no search, and Back after that finds none', async () => {
    const t = await open('/people');
    t.type(NAME);
    await t.harness.navigateByUrl('/record');
    await t.harness.navigateByUrl('/people');
    t.harness.detectChanges();
    expect(t.box()!.value).toBe('');
    await t.harness.navigateByUrl('/record');
    await t.back();
    expect(t.box()!.value).toBe('');
  });

  it('an older link with a name works once, then the name is taken out of the address and the rest stays', async () => {
    const t = await open('/people?q=Sample%20Resident&status=open');
    await t.settle(() => t.router.url === '/people?status=open' && t.box()!.value === NAME);
    // The same on the page already open.
    await t.harness.navigateByUrl('/people?q=Another%20Sample');
    await t.settle(() => t.router.url === '/people' && t.box()!.value === 'Another Sample');
    await t.settle(() => !t.stored().includes('Sample'));
  });

  it('is forgotten at sign-out and when another person takes over, on the open list and on the way back to it', async () => {
    const t = await open('/people');
    t.type(NAME);
    t.current.set({ id: 'staff-b' });
    await t.settle(() => t.box()!.value === '');
    t.type(NAME);
    await t.harness.navigateByUrl('/record');
    t.signedIn.set(null);
    TestBed.tick();
    t.signedIn.set({ id: 'staff-a' });
    await t.back();
    expect(t.box()!.value).toBe('');
  });

  it('the pages of a searched list are held the same way', async () => {
    const t = await open('/people');
    const searches = TestBed.inject(ListSearches);
    searches.keepPages('reports ' + NAME, [null, 'c2']);
    expect(searches.recallPages('reports ' + NAME, 2)).toEqual([null, 'c2']);
    expect(searches.recallPages('reports', 2)).toBeNull();
    expect(t.stored()).not.toContain('Sample');
    t.current.set({ id: 'staff-b' });
    expect(searches.recallPages('reports ' + NAME, 2)).toBeNull();
  });
});
