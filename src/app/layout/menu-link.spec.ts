import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { keepSearch } from '../core/list-search';
import { NavHistory } from '../core/nav-history';
import { SuperAdminRelief } from '../core/super-admin-relief';
import { leaveTyped, typedWork } from '../core/typed-work';
import { DialogKeys } from '../pages/dialog';
import { GroupRow } from '../pages/group-row';
import { Shell } from './shell';

/**
 * The folded side menu (a window of 1000 px or less, 25 Dec 2026): it opens over the page, and works by keyboard alone.
 *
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
/** A page with a box open over it. */
@Component({
  imports: [DialogKeys],
  template: `@if (box()) {
    <div role="dialog" aria-modal="true" aria-label="Sample box" appDialog (dismiss)="box.set(false)"><button type="button">In the box</button></div>
  }`,
})
class BoxPage {
  static open: BoxPage;
  readonly box = signal(false);
  constructor() {
    BoxPage.open = this;
  }
}
const LIST = '/residents/resident-registry',
  FORM = '/residents/households',
  BOX = '/residents/barangays';
const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: LIST.slice(1), component: ListPage },
      { path: FORM.slice(1), component: FormPage, canDeactivate: [leaveTyped] },
      { path: BOX.slice(1), component: BoxPage },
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
  it('a menu link pressed with the mouse gives the keys to the page; pressed with Enter it keeps the focus', async () => {
    const { router, el, link, see } = await open(LIST);
    const press = (href: string, clicks: number) => {
      link(href).focus();
      link(href).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: clicks }));
    };
    press(FORM, 1);
    await see(() => router.url === FORM);
    expect(document.activeElement).toBe(el.querySelector('#main'));
    press(LIST, 0);
    await see(() => router.url === LIST);
    expect(document.activeElement).toBe(link(LIST));
  });
  it('“Skip to content” puts the keyboard on the page and leaves the page as it is', async () => {
    const { router, el } = await open(LIST);
    ListPage.open.words.set('Sample');
    const skip = el.querySelector<HTMLAnchorElement>('a.skip')!,
      press = new MouseEvent('click', { bubbles: true, cancelable: true });
    skip.focus();
    skip.dispatchEvent(press);
    // Followed by the browser, the link would load the portal's first page.
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('#main'));
    expect(router.url).toBe(LIST);
    expect(ListPage.open.words()).toBe('Sample');
  });
  it('relief access given for the first time reads the page again, but never over something typed on it', async () => {
    TestBed.overrideProvider(SuperAdminRelief, { useValue: { ensure: async () => true } });
    const { router, harness } = await open(FORM),
      shell = harness.routeDebugElement!.componentInstance as Shell,
      ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    FormPage.open.type('Sample');
    await shell['openReliefToSuperAdmin'](FORM);
    expect(ask).not.toHaveBeenCalled();
    expect(FormPage.made).toBe(1);
    expect(FormPage.open.words()).toBe('Sample');
    FormPage.open.typed.settled();
    await shell['openReliefToSuperAdmin'](FORM);
    expect(FormPage.made).toBe(2);
    expect(router.url).toBe(FORM);
  });
  it('the page read again for it keeps its Back link: no other page opens on the way', async () => {
    TestBed.overrideProvider(SuperAdminRelief, { useValue: { ensure: async () => true } });
    const { router, harness } = await open(LIST);
    await router.navigateByUrl(FORM);
    const go = vi.spyOn(router, 'navigateByUrl');
    await (harness.routeDebugElement!.componentInstance as Shell)['openReliefToSuperAdmin'](FORM);
    expect(FormPage.made).toBe(2);
    expect(go).not.toHaveBeenCalled();
    expect(TestBed.inject(NavHistory).previous()?.url).toBe(LIST);
  });

  describe('folded away on a tablet or a phone', () => {
    async function opened(url = LIST) {
      const s = await open(url);
      const menu = s.el.querySelector<HTMLButtonElement>('button.menu')!;
      menu.focus();
      menu.click();
      await s.see(() => !!s.el.querySelector('nav.side.open') && document.activeElement === s.el.querySelector('button.shutmenu'));
      expect(menu.getAttribute('aria-expanded')).toBe('true');
      return { ...s, menu, shut: () => !s.el.querySelector('nav.side.open') && !s.el.querySelector('.shade') };
    }
    it('Menu puts the keyboard in it; Escape and Close bring it back to Menu', async () => {
      const { el, menu, see, shut } = await opened();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await see(shut);
      expect(document.activeElement).toBe(menu);
      expect(menu.getAttribute('aria-expanded')).toBe('false');
      menu.click();
      await see(() => document.activeElement === el.querySelector('button.shutmenu'));
      el.querySelector<HTMLButtonElement>('button.shutmenu')!.click();
      await see(shut);
      expect(document.activeElement).toBe(menu);
    });
    it('Escape closes the menu over an open box and leaves the box; the next one is the box’s', async () => {
      const { el, menu, see, shut } = await opened(BOX);
      const press = () =>
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      // A box that opens over the menu takes the focus, which folds the menu.
      BoxPage.open.box.set(true);
      await see(() => !!el.querySelector('[role="dialog"]') && shut());
      menu.click();
      await see(() => document.activeElement === el.querySelector('button.shutmenu'));
      press();
      await see(shut);
      expect(BoxPage.open.box()).toBe(true);
      press();
      expect(BoxPage.open.box()).toBe(false);
    });
    it('closes on a press beside it, and once a page is chosen', async () => {
      const { router, el, link, menu, see, shut } = await opened();
      el.querySelector<HTMLElement>('.shade')!.click();
      await see(shut);
      menu.click();
      await see(() => !!el.querySelector('nav.side.open'));
      link(FORM).click();
      await see(() => router.url === FORM && shut());
      expect(document.activeElement).toBe(menu);
    });
    it('folding a section keeps it open; going on into the page closes it', async () => {
      const { el, see, shut } = await opened();
      el.querySelector<HTMLButtonElement>('nav.side .cluster-head')!.click();
      await see(() => !!el.querySelector('nav.side .cluster-head[aria-expanded="false"]'));
      expect(shut()).toBe(false);
      el.querySelector<HTMLElement>('#gsearch')!.focus();
      await see(shut);
    });
  });
});
