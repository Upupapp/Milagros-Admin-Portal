import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { FAQ_ITEMS, SAKUNA_FAQ, groupOfAnchor, searchFaq } from '../core/sakuna-faq';
import { SearchService } from '../core/search-service';
import { until } from '../../testing/until';

/** FE-17: the staff Sakuna FAQ holds the reading notes that used to sit on the Sakuna screens. */
describe('Sakuna FAQ content', () => {
  it('has the agreed groups, each with questions and plain answers, and unique anchors', () => {
    expect(SAKUNA_FAQ.map((g) => g.title)).toEqual([
      'Reading figures',
      'Incidents & response',
      'Evacuation centers & evacuees',
      'Relief & stock',
      'Damage & needs',
      'Preparedness & household support',
      'Advisories',
      'Hotlines & directory',
      'Reports',
      'Before a storm',
    ]);
    const ids = [...SAKUNA_FAQ.map((g) => g.id), ...FAQ_ITEMS.map(({ item }) => item.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const { item } of FAQ_ITEMS) {
      expect(item.q.endsWith('?'), item.id).toBe(true);
      expect(item.a.length, item.id).toBeGreaterThan(0);
      expect(item.where.length, item.id).toBeGreaterThan(0);
    }
  });

  it('carries the notes the owner named', () => {
    const all = FAQ_ITEMS.map(({ item }) => item.a.join(' ')).join(' ');
    for (const note of [
      'Unknown is not zero',
      'A reservation is not an arrival',
      'An empty advisory list is not an all-clear',
      'Capacity residual is not a guarantee of assignable beds',
      'A saved draft is not a submitted request',
    ]) {
      expect(all, note).toContain(note);
    }
  });

  it('finds answers by every word typed, and names the group of an anchor', () => {
    expect([...searchFaq('reservation arrival')]).toContain('reservations');
    expect(searchFaq('all-clear').has('all-clear')).toBe(true);
    expect(searchFaq('zzzz').size).toBe(0);
    expect(searchFaq('').size).toBe(FAQ_ITEMS.length);
    expect(groupOfAnchor('reservations')?.id).toBe('centres');
    expect(groupOfAnchor('relief')?.id).toBe('relief');
    expect(groupOfAnchor('nope')).toBeNull();
  });
});

describe('the Sakuna FAQ page', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  async function open(as: string) {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn(as);
    const body = document.body;
    const go = async (url: string) => {
      await harness.navigateByUrl(url);
      harness.detectChanges();
    };
    return { harness, body, go, router: TestBed.inject(Router) };
  }
  const sideLinks = (body: HTMLElement) =>
    Array.from(body.querySelectorAll<HTMLAnchorElement>('nav.side ul a')).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
  const openGroups = (body: HTMLElement) =>
    Array.from(body.querySelectorAll<HTMLDetailsElement>('main details.group'))
      .filter((d) => d.open)
      .map((d) => d.id);

  it('is listed last under Sakuna and opens with one group open', async () => {
    const { body, go, router } = await open('sa');
    await go('/sakuna/faq');
    expect(router.url).toBe('/sakuna/faq');
    expect(body.querySelector('main h1')?.textContent?.trim()).toBe('Sakuna staff guide');
    expect(sideLinks(body).at(-1)).toEqual(['Staff guide', '/sakuna/faq']);
    expect(body.querySelector('nav.side ul a.active')?.textContent?.trim()).toBe('Staff guide');
    expect(openGroups(body)).toEqual(['faq-figures']);
    expect(body.querySelectorAll('main details.group').length).toBe(SAKUNA_FAQ.length);
    // Not the residents' Help & FAQ, and not passed off as data.
    expect(body.querySelector('main .banner')?.textContent).toContain('Staff only');
    expect(body.querySelector('main .banner')?.textContent).toContain('For staff only: residents never see this.');
  });

  it('opens the group and the answer a link names', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq#reservations');
    await until(
      () => openGroups(body).join() === 'faq-centres',
      () => harness.detectChanges(),
    );
    expect(body.querySelector<HTMLDetailsElement>('#faq-reservations')?.open).toBe(true);
    expect(body.querySelector<HTMLDetailsElement>('#faq-capacity')?.open).toBe(false);
  });

  it('searches every answer and shows the matches open', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq');
    const input = body.querySelector<HTMLInputElement>('main input[type=search]')!;
    input.value = 'all-clear';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(body.querySelector('main [role=status]')?.textContent).toContain('1 answer matches.');
    expect(openGroups(body)).toEqual(['faq-advisories']);
    expect(body.querySelector<HTMLDetailsElement>('#faq-all-clear')?.open).toBe(true);
    input.value = 'zzzz';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(body.querySelector('main [role=status]')?.textContent).toContain('No answer matches "zzzz".');
    body.querySelector<HTMLButtonElement>('main [role=status] button')!.click();
    harness.detectChanges();
    expect(body.querySelectorAll('main details.group').length).toBe(SAKUNA_FAQ.length);
  });

  it('opens for anyone with a Sakuna page, and for nobody else (no grant of its own)', async () => {
    const t = await open('tawad1');
    await t.go('/sakuna/faq');
    expect(t.router.url).toBe('/sakuna/faq');
    expect(sideLinks(t.body).map((l) => l[0])).toContain('Staff guide');
    expect(
      TestBed.inject(SearchService)
        .search('reserved places')
        .some((h) => h.title === 'Sakuna staff guide'),
    ).toBe(true);
    TestBed.resetTestingModule();
    const m = await open('mswdo2');
    await m.go('/sakuna/faq');
    expect(m.router.url).toBe('/no-access');
    expect(
      TestBed.inject(SearchService)
        .search('reserved places')
        .some((h) => h.title === 'Sakuna staff guide'),
    ).toBe(false);
  });
});
