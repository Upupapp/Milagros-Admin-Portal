import { Location } from '@angular/common';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { NavHistory } from '../core/nav-history';
import { Pager } from '../pages/pager';
import { Shell } from './shell';

/** How many rows of the list have arrived. */
const rows = signal(0);

@Component({
  imports: [Pager],
  template: `<app-pager [total]="rows()" [(page)]="page" label="Pages of samples" />`,
})
class ListPage {
  protected readonly rows = rows;
  protected readonly page = signal(0);
}
@Component({ template: 'page' })
class AnyPage {}
const LIST = '/residents/resident-registry',
  RECORD = '/residents/resident/sample';
const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: LIST.slice(1), component: ListPage },
      { path: '**', component: AnyPage },
    ],
  },
];

describe('a list the person goes back to', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    rows.set(0);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    vi.stubGlobal('scrollTo', () => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });

  /** The person turned to the third page of the list and opened a record from there. */
  async function onRecord() {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const router = TestBed.inject(Router),
      history = TestBed.inject(NavHistory),
      location = TestBed.inject(Location);
    let opened = 0;
    router.events.subscribe((e) => e instanceof NavigationEnd && opened++);
    router.setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(LIST);
    const shown = () => {
      harness.detectChanges();
      return (harness.fixture.nativeElement as HTMLElement).querySelector('app-pager .range')?.textContent ?? '';
    };
    const next = () => {
      const all = (harness.fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('app-pager .pg');
      all[all.length - 1].click();
    };
    rows.set(34);
    expect(shown()).toBe('1–10 of 34');
    next();
    expect(shown()).toBe('11–20 of 34');
    next();
    expect(shown()).toBe('21–30 of 34');
    await router.navigateByUrl(RECORD);
    rows.set(0);
    const goes = async (how: () => unknown) => {
      const before = opened;
      how();
      await until(() => opened > before);
      expect(router.url).toBe(LIST);
      expect(shown()).toBe('');
    };
    return { router, shown, back: () => goes(() => location.back()), backLink: () => goes(() => history.back()) };
  }

  it('opens on the page it was left on once its rows are there: the browser’s Back', async () => {
    const { back, shown } = await onRecord();
    await back();
    rows.set(34);
    expect(shown()).toBe('21–30 of 34');
  });
  it('the page’s own back link does the same, also when the rows come in parts', async () => {
    const { backLink, shown } = await onRecord();
    await backLink();
    rows.set(20);
    expect(shown()).toBe('1–10 of 20');
    rows.set(34);
    expect(shown()).toBe('21–30 of 34');
  });
  it('a few rows more or less in the meantime make no difference', async () => {
    const { back, shown } = await onRecord();
    await back();
    rows.set(36);
    expect(shown()).toBe('21–30 of 36');
  });
  it('is another list when its filter was not kept, and opens on its first page', async () => {
    const { back, shown } = await onRecord();
    await back();
    rows.set(60);
    expect(shown()).toBe('1–10 of 60');
  });
  it('is left alone once the person works on it', async () => {
    const { back, shown } = await onRecord();
    await back();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    rows.set(34);
    expect(shown()).toBe('1–10 of 34');
  });
  it('opened afresh, starts on its first page', async () => {
    const { router, shown } = await onRecord();
    await router.navigateByUrl(LIST);
    rows.set(34);
    expect(shown()).toBe('1–10 of 34');
  });
});
