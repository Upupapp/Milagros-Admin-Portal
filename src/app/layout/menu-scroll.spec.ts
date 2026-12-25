import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { fakeBackend } from '../../testing/fake-api';
import { until } from '../../testing/until';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { Disaster, PinnedDisasters } from '../core/disasters-api';
import { bringInto, cutOff } from './menu-scroll';
import { Shell } from './shell';

/**
 * The side menu stays in place while the page scrolls, and its list scrolls inside it (25 Dec 2026). jsdom lays nothing
 * out, so here every row of the list is ROW high and the list shows TALL of them, from TOP down.
 */
const TOP = 100,
  TALL = 300,
  ROW = 40;
/** The menu is folded away: it has no size until it opens. */
let folded = false;
const listOf = (el: Element) => el.closest<HTMLElement>('.sidelist');
const rowsOf = (list: Element) => Array.from(list.querySelectorAll('.cluster-head, a'));
const shows = (list: HTMLElement) => (folded && !list.closest('nav.side.open') ? 0 : TALL);
const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 200, width: 200 }) as DOMRect;

function layOut() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const list = listOf(this);
    if (!list) return box(0, 0);
    if (list === this) return box(TOP, shows(list));
    return box(TOP + rowsOf(list).indexOf(this) * ROW - list.scrollTop, ROW);
  });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.classList.contains('sidelist') ? shows(this as HTMLElement) : 0;
  });
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.classList.contains('sidelist') ? rowsOf(this).length * ROW : 0;
  });
}

@Component({ template: 'page' })
class AnyPage {}
const routes: Routes = [{ path: '', component: Shell, children: [{ path: '**', component: AnyPage }] }];

describe('a link brought into view in the menu’s list', () => {
  const at = (top: number) => {
    const list = document.createElement('div');
    const link = document.createElement('a');
    list.scrollTop = 500;
    list.getBoundingClientRect = () => box(TOP, TALL);
    link.getBoundingClientRect = () => box(top, ROW);
    bringInto(list, link);
    return list.scrollTop;
  };
  it('leaves the list alone when the whole link shows, at either edge too', () => {
    expect([at(TOP), at(TOP + 90), at(TOP + TALL - ROW)]).toEqual([500, 500, 500]);
  });
  it('moves just enough for a link above or below, with room for the next one', () => {
    expect(at(TOP - 20)).toBe(500 - 20 - 48);
    expect(at(TOP + TALL)).toBe(500 + ROW + 48);
  });
  it('says what is cut off, and a pixel of rounding is nothing', () => {
    const list = (scrollTop: number) => ({ scrollTop, scrollHeight: 1000.4, clientHeight: 300 }) as HTMLElement;
    expect(cutOff(list(0))).toEqual({ above: false, below: true });
    expect(cutOff(list(350))).toEqual({ above: true, below: true });
    expect(cutOff(list(700))).toEqual({ above: true, below: false });
  });
});

describe('the side menu in place beside the page', () => {
  /** The pretend server, for the one test of what only a live build shows. */
  let api: ReturnType<typeof fakeBackend> | null = null;
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), ...(api ? [{ provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }] : [])],
    });
    if (api) await TestBed.inject(AccessService).signInWithPassword('sa@milagros-admin.test', 'demo');
    else TestBed.inject(AccessService).signIn('sa');
    const harness = await RouterTestingHarness.create(url);
    harness.detectChanges();
    const el = harness.routeNativeElement!;
    const list = el.querySelector<HTMLElement>('nav.side .sidelist')!;
    const own = () => list.querySelector<HTMLElement>('ul a[aria-current="page"]')!;
    return {
      el,
      list,
      own,
      router: TestBed.inject(Router),
      more: () => el.querySelector<HTMLButtonElement>('nav.side .morebelow')!,
      see: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
      inView: () => {
        const r = own()?.getBoundingClientRect();
        return !!r && r.top >= TOP && r.bottom <= TOP + TALL;
      },
      scrollTo: (top: number) => {
        list.scrollTop = top;
        list.dispatchEvent(new Event('scroll'));
      },
    };
  }
  /** A section's last entry: its link starts far below what the list shows. */
  const DEEP = '/sakuna/reports-and-executive';

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    folded = false;
    layOut();
  });
  afterEach(() => {
    api?.restore();
    api = null;
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows the open page’s own link when the portal loads on it', async () => {
    const { list, own, see, inView } = await open(DEEP);
    await see(inView);
    expect(own().getAttribute('href')).toContain('/sakuna/');
    // The link really started out of view: the list had to move.
    expect(rowsOf(list).indexOf(own()) * ROW).toBeGreaterThan(TALL);
    expect(list.scrollTop).toBeGreaterThan(0);
  });
  it('stays where the person left it when the next page’s link shows already', async () => {
    const { list, own, router, see, inView, scrollTo } = await open(DEEP);
    await see(inView);
    const rows = rowsOf(list) as HTMLAnchorElement[];
    const next = rows[rows.indexOf(own() as HTMLAnchorElement) - 2];
    const here = list.scrollTop - 10;
    scrollTo(here);
    next.click();
    await see(() => own() === next);
    expect(router.url).toBe(next.getAttribute('href'));
    expect(inView()).toBe(true);
    expect(list.scrollTop).toBe(here);
  });
  it('a filter in the address is the same page: a menu scrolled elsewhere is left alone', async () => {
    const { list, router, see, inView, scrollTo } = await open(DEEP);
    await see(inView);
    scrollTo(0);
    await router.navigateByUrl(DEEP + '?status=open');
    await see(() => router.url.endsWith('?status=open'));
    expect(list.scrollTop).toBe(0);
    expect(inView()).toBe(false);
  });
  it('the pinned disasters arrive above the own link and push it down: the list follows it', async () => {
    api = fakeBackend();
    vi.spyOn(PinnedDisasters.prototype, 'refresh').mockResolvedValue();
    const { list, own, see, inView, scrollTo } = await open(DEEP);
    await see(inView);
    // The own link stands on the list's lower edge.
    scrollTo((rowsOf(list).indexOf(own()) + 1) * ROW - TALL);
    const here = list.scrollTop;
    expect(inView()).toBe(true);
    TestBed.inject(PinnedDisasters).set(
      [1, 2, 3, 4].map((n) => ({ id: 'd' + n, name: 'Sample flood ' + n, state: 'active', started_on: '2026-12-0' + n }) as Disaster),
    );
    await see(() => list.querySelectorAll('li.pin').length === 3 && inView());
    expect(list.scrollTop).toBeGreaterThan(here);
  });
  it('says there is more below while there is, on a line of its own under the list', async () => {
    const { el, list, more, see, inView, scrollTo } = await open(DEEP);
    await see(inView);
    scrollTo(0);
    await see(() => more().classList.contains('on'));
    expect(more().textContent!.trim()).toBe('More below');
    expect(list.contains(more())).toBe(false);
    expect(el.querySelector('.sidetop.cut')).toBeNull();
    scrollTo(rowsOf(list).length * ROW - TALL);
    await see(() => !more().classList.contains('on'));
    expect(el.querySelector('.sidetop.cut')).not.toBeNull();
  });
  it('a press on More below moves the list; the keyboard never stops there', async () => {
    const { list, own, more, see, inView, scrollTo } = await open(DEEP);
    await see(inView);
    scrollTo(0);
    own().focus();
    expect(more().tabIndex).toBe(-1);
    expect(more().getAttribute('aria-hidden')).toBe('true');
    // A press that is not taken would move the focus to a control screen readers are told to skip.
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    more().dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    more().click();
    expect(list.scrollTop).toBe(TALL * 0.8);
    expect(document.activeElement).toBe(own());
  });
  it('folded away it waits; opened, it shows the own link and the keyboard is on Close', async () => {
    folded = true;
    const { el, list, see, inView } = await open(DEEP);
    await see(() => !!el.querySelector('nav.side ul a[aria-current="page"]'));
    expect(list.scrollTop).toBe(0);
    el.querySelector<HTMLButtonElement>('button.menu')!.click();
    await see(() => !!el.querySelector('nav.side.open') && inView());
    expect(document.activeElement).toBe(el.querySelector('button.shutmenu'));
    expect(list.scrollTop).toBeGreaterThan(0);
  });
});
