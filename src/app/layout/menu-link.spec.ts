import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { keepSearch } from '../core/list-search';
import { leaveTyped, typedWork } from '../core/typed-work';
import { GroupRow } from '../pages/group-row';
import { Shell } from './shell';

/**
 * The menu's own link of the page already open (25 Dec 2026): the address is the same, so nothing happened and a search
 * stayed on. It opens the page afresh, and asks first when something typed would be lost.
 */
@Component({ template: 'list' })
class ListPage {
  static open: ListPage;
  static made = 0;
  readonly words = signal('');
  /** A choice this list keeps nowhere: not in the address, not in memory. */
  readonly status = signal('All');
  constructor() {
    ListPage.open = this;
    ListPage.made++;
    keepSearch('menu-link-test', this.words, (w) => this.words.set(w));
  }
}
@Component({ imports: [GroupRow], template: '<app-group-row />form' })
class FormPage {
  static open: FormPage;
  static made = 0;
  readonly words = signal('');
  readonly typed = typedWork({ read: () => ({ words: this.words() }), ask: 'Leave this page?' });
  constructor() {
    FormPage.open = this;
    FormPage.made++;
  }
  type(words: string) {
    this.typed.settled();
    this.words.set(words);
    this.typed.touch();
  }
}
@Component({ template: 'record' })
class RecordPage {}
const LIST = '/residents/resident-registry',
  FORM = '/residents/households';
const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: LIST.slice(1), component: ListPage },
      { path: FORM.slice(1), component: FormPage, canDeactivate: [leaveTyped] },
      { path: '**', component: RecordPage },
    ],
  },
];

describe('the side menu’s link of the page already open', () => {
  async function open(url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    ListPage.made = FormPage.made = 0;
    const harness = await RouterTestingHarness.create(url);
    harness.detectChanges();
    const el = harness.routeNativeElement!;
    return {
      router: TestBed.inject(Router),
      harness,
      el,
      link: (href: string, within = 'nav.side ul') => el.querySelector<HTMLAnchorElement>(`${within} a[href="${href}"]`)!,
      see: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
    };
  }
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('opens the list with no search and no choice left on, and closes the menu on a phone', async () => {
    const { router, el, link, see } = await open(LIST);
    ListPage.open.words.set('Sample');
    ListPage.open.status.set('Rejected');
    el.querySelector<HTMLButtonElement>('button.menu')!.click();
    await see(() => !!el.querySelector('nav.side.open'));
    link(LIST).click();
    await see(() => ListPage.made === 2);
    expect(ListPage.open.words()).toBe('');
    expect(ListPage.open.status()).toBe('All');
    expect(router.url).toBe(LIST);
    await see(() => !el.querySelector('nav.side.open'));
  });
  it('does the same when filters are on in the address', async () => {
    const { router, link, see } = await open(LIST + '?status=rejected&page=3');
    ListPage.open.words.set('Sample');
    link(LIST).click();
    await see(() => router.url === LIST && ListPage.made === 2);
    expect(ListPage.open.words()).toBe('');
  });
  it('anything else that opens the same address leaves the page as it is', async () => {
    const { router, harness } = await open(LIST);
    ListPage.open.words.set('Sample');
    await router.navigateByUrl(LIST);
    harness.detectChanges();
    expect(ListPage.made).toBe(1);
    expect(ListPage.open.words()).toBe('Sample');
  });
  it('asks before typed work is lost: staying keeps it, leaving opens an empty form', async () => {
    const { el, harness, link, see } = await open(FORM);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    FormPage.open.type('Sample');
    link(FORM).click();
    await see(() => ask.mock.calls.length === 1);
    harness.detectChanges();
    expect(FormPage.made).toBe(1);
    expect(FormPage.open.words()).toBe('Sample');
    ask.mockReturnValue(true);
    // The group's own tab on the page works the same way; it goes with the page, so the focus moves to the new one.
    await see(() => !!link(FORM, 'app-group-row'));
    link(FORM, 'app-group-row').focus();
    link(FORM, 'app-group-row').click();
    await see(() => FormPage.made === 2);
    expect(ask).toHaveBeenLastCalledWith('Leave this page?');
    expect(FormPage.open.words()).toBe('');
    await see(() => document.activeElement === el.querySelector('#main'));
  });
});
