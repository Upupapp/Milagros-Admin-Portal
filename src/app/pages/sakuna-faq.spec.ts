import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import {
  FAQ_ITEMS,
  FAQ_PAGES,
  SAKUNA_FAQ,
  faqParts,
  groupOfAnchor,
  markFaq,
  plainFaq,
  rankFaq,
  searchFaq,
  whereParts,
} from '../core/sakuna-faq';
import { SAKUNA_GROUPS, landingTabs } from '../core/sakuna-groups';
import { SearchService } from '../core/search-service';
import { until } from '../../testing/until';

/** FE-17: the staff Sakuna FAQ holds the reading notes that used to sit on the Sakuna screens. */
describe('Sakuna FAQ content', () => {
  it('has the agreed groups, each with questions and plain answers, and unique anchors', () => {
    // Sakuna review (23 Dec 2026): in the order of a disaster, "Reading figures" last. FI-58 (24 Dec 2026): the first hour
    // of each kind of disaster comes first, then "Before a storm".
    expect(SAKUNA_FAQ.map((g) => g.title)).toEqual([
      'First hour, by hazard',
      'Before a storm',
      'Incidents & response',
      'Evacuation centers & evacuees',
      'Relief & stock',
      'Damage & needs',
      'Advisories',
      'Hotlines & directory',
      'Preparedness & household support',
      'Reports',
      'Reading figures',
    ]);
    const ids = [...SAKUNA_FAQ.map((g) => g.id), ...FAQ_ITEMS.map(({ item }) => item.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const { item } of FAQ_ITEMS) {
      expect(item.q.endsWith('?'), item.id).toBe(true);
      expect(item.a.length, item.id).toBeGreaterThan(0);
      expect(item.where.length, item.id).toBeGreaterThan(0);
    }
  });

  it('names no practice screen: none is linked (live test, 25 Dec 2026)', () => {
    expect(FAQ_ITEMS.map(({ item }) => [item.q, ...item.a, item.where].join(' ')).filter((t) => /practice/i.test(t))).toEqual([]);
  });

  it('C4 (25 Dec 2026): names no sample tool, and answers in everyday words', () => {
    const texts = FAQ_ITEMS.map(({ item }) => [item.q, ...item.a, item.where].join(' '));
    // The sample tools have no link anywhere, so an answer that points to one leads nowhere.
    expect(texts.filter((t) => /\bsample\b|evacuation planning|planning fit/i.test(t))).toEqual([]);
    const system = /deduplicated|event field|device fix|binding evidence|past cutoff|hidden scope|ledger group/i;
    expect(texts.filter((t) => system.test(t))).toEqual([]);
    const all = texts.join(' ');
    expect(all).toContain('A check-in does not say which disaster it was for, so check that yourself.');
    // The page for original files is called Evidence files.
    expect(all).toContain('Evidence files');
    expect(all).not.toContain('Original evidence');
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

  it('lists the answers whose question holds the words first (owner, 18 Dec 2026)', () => {
    const r = rankFaq('stock');
    expect(r.inQuestion.map((h) => h.item.id)).toEqual(['stock-levels', 'stock-changes', 'planning']);
    expect(r.also.length).toBe(searchFaq('stock').size - 3);
    expect(r.also.every((h) => /stock/i.test(h.snippet))).toBe(true);
    expect(r.inQuestion.every((h) => h.snippet === '')).toBe(true);
    expect(rankFaq('   ')).toEqual({ inQuestion: [], also: [] });
  });

  it('FI-58: covers every kind of disaster, and names only pages it can link to', () => {
    const first = SAKUNA_FAQ[0];
    expect(first.id).toBe('first-hour');
    const text = first.items.map((i) => i.q + ' ' + i.a.join(' ')).join(' ');
    for (const hazard of ['typhoon', 'flood', 'earthquake', 'fire', 'landslide', 'drought'])
      expect(text.toLowerCase(), hazard).toContain(hazard);
    // Each answer says who starts the record, the SitRep pace, centers or staying outside, and the first relief.
    expect(text).toContain('manage disasters for the whole municipality');
    expect(text).toContain('Generate SitRep');
    // Every page an answer marks is one the guide can link to.
    for (const { item } of FAQ_ITEMS)
      for (const a of item.a) for (const m of a.matchAll(/\[\[([^\]]+)\]\]/g)) expect(FAQ_PAGES[m[1]], item.id + ': ' + m[1]).toBeDefined();
    // Every address in the list is a Sakuna tab, so the sidebar's rule decides who sees the link.
    const paths = new Set(SAKUNA_GROUPS.flatMap((g) => g.tabs.map((t) => t.path)));
    for (const [name, to] of Object.entries(FAQ_PAGES)) for (const p of to) expect(paths.has(p), name + ' ' + p).toBe(true);
  });

  it('FI-58: splits an answer and an "Applies to" line into words and pages', () => {
    expect(faqParts('Open [[Hotlines]] or [[Nowhere]].')).toEqual([
      { t: 'Open ' },
      { t: 'Hotlines', pages: ['/sakuna/hotlines'] },
      { t: ' or ' },
      { t: 'Nowhere' },
      { t: '.' },
    ]);
    expect(plainFaq('See [[Disasters]] first.')).toBe('See Disasters first.');
    expect(whereParts('Disasters, the sample tools')).toEqual([
      { t: 'Applies to: ' },
      { t: 'Disasters', pages: ['/sakuna/disasters'] },
      { t: ', ' },
      { t: 'the sample tools' },
    ]);
    // A search snippet never shows the marks.
    const also = rankFaq('generate').also;
    expect(also.length).toBeGreaterThan(0);
    expect(also.every((h) => !h.snippet.includes('[['))).toBe(true);
  });

  it('marks every word that starts with a word typed', () => {
    expect(markFaq('Relief stock, Stock correction', 'stock')).toEqual([
      { t: 'Relief ', m: false },
      { t: 'stock', m: true },
      { t: ', ', m: false },
      { t: 'Stock', m: true },
      { t: ' correction', m: false },
    ]);
    expect(markFaq('restock', 'stock')).toEqual([{ t: 'restock', m: false }]);
    expect(markFaq('Plain text', '')).toEqual([{ t: 'Plain text', m: false }]);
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
    expect(openGroups(body)).toEqual(['faq-first-hour']); // FI-58 (24 Dec 2026): the guide starts with the first hour.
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

  it('lists the topics without numbers, and a topic opens on its own', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq');
    const topics = Array.from(body.querySelectorAll<HTMLButtonElement>('main nav.topics button'));
    expect(topics.map((b) => b.textContent!.trim())).toEqual(SAKUNA_FAQ.map((g) => g.title));
    expect(topics.some((b) => /\d/.test(b.textContent!))).toBe(false);
    expect(topics[0].classList).toContain('on');
    topics[4].click();
    harness.detectChanges();
    expect(openGroups(body)).toEqual(['faq-relief']);
    expect(body.querySelector('main nav.topics button.on')?.textContent?.trim()).toBe('Relief & stock');
    // On a phone the same topics are a dropdown.
    expect(Array.from(body.querySelectorAll('main .pick select option')).map((o) => o.textContent!.trim())).toEqual(
      SAKUNA_FAQ.map((g) => g.title),
    );
  });

  it('puts the questions that hold the word first, marks it, and narrows by topic (owner, 18 Dec 2026)', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq');
    const input = body.querySelector<HTMLInputElement>('main input[type=search]')!;
    input.value = 'stock';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    const status = body.querySelector('main [role=status]')!.textContent!.replace(/\s+/g, ' ');
    expect(status).toContain(searchFaq('stock').size + ' answers mention “stock”.');
    expect(status).toContain('3 have it in the question.');
    const heads = Array.from(body.querySelectorAll('main .results h2')).map((h) => h.textContent!.replace(/\s+/g, ' ').trim());
    expect(heads[0]).toBe('In the question 3');
    expect(heads[1]).toMatch(/^Also mentioned \d+$/);
    const ids = Array.from(body.querySelectorAll<HTMLDetailsElement>('main .results details.q')).map((d) => d.id);
    expect(ids.slice(0, 3)).toEqual(['faq-stock-levels', 'faq-stock-changes', 'faq-planning']);
    expect(body.querySelector<HTMLDetailsElement>('#faq-stock-levels')!.open).toBe(true);
    expect(body.querySelector<HTMLDetailsElement>('#faq-stock-changes')!.open).toBe(false);
    expect(body.querySelector('#faq-stock-levels summary mark')?.textContent).toBe('stock');
    expect(body.querySelectorAll('main details.group').length).toBe(0);
    // Topics with no match are off; pressing one narrows the results and keeps the search.
    const btn = (t: string) =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('main nav.topics button')).find((b) => b.textContent!.trim() === t)!;
    expect(btn('Advisories').disabled).toBe(true);
    btn('Relief & stock').click();
    harness.detectChanges();
    expect(input.value).toBe('stock');
    expect(body.querySelector('main [role=status]')!.textContent).toContain('Showing Relief & stock only.');
    expect(Array.from(body.querySelectorAll('main .results .tag')).every((t) => t.textContent === 'Relief & stock')).toBe(true);
    btn('Relief & stock').click();
    harness.detectChanges();
    expect(body.querySelectorAll('main .results details.q').length).toBe(searchFaq('stock').size);
  });

  it('searches every answer, and says so when nothing matches', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq');
    const input = body.querySelector<HTMLInputElement>('main input[type=search]')!;
    input.value = 'all-clear';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(body.querySelector('main [role=status]')?.textContent?.replace(/\s+/g, ' ')).toContain(
      '1 answer mentions “all-clear”. 1 has it in the question.',
    );
    expect(body.querySelector<HTMLDetailsElement>('#faq-all-clear')?.open).toBe(true);
    input.value = 'zzzz';
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(body.querySelector('main [role=status]')?.textContent).toContain('No answer mentions “zzzz”.');
    body.querySelector<HTMLButtonElement>('main [role=status] button')!.click();
    harness.detectChanges();
    expect(body.querySelectorAll('main details.group').length).toBe(SAKUNA_FAQ.length);
  });

  it('FI-58: links the pages an answer names, only where the person can open them', async () => {
    const { body, go, harness } = await open('sa');
    await go('/sakuna/faq#first-hour-any');
    await until(
      () => !!body.querySelector<HTMLDetailsElement>('#faq-first-hour-any')?.open,
      () => harness.detectChanges(),
    );
    const answer = body.querySelector('#faq-first-hour-any')!;
    const hrefs = Array.from(answer.querySelectorAll('p a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/sakuna/advisories-and-alerts');
    expect(hrefs).toContain('/sakuna/evacuation-centres');
    expect(hrefs).toContain('/sakuna/incident-reports');
    // This build has no Disasters page, so the name stays words.
    expect(hrefs).not.toContain('/sakuna/disasters');
    expect(answer.textContent).toContain('Start the disaster record on Disasters with Start a disaster record');
    expect(answer.textContent).not.toContain('[[');
    // A person sees a link only to a page their sidebar would open.
    TestBed.resetTestingModule();
    const t = await open('tawad1');
    await t.go('/sakuna/faq');
    const me = TestBed.inject(AccessService).current();
    const theirs = new Set(SAKUNA_GROUPS.flatMap((g) => landingTabs(g, me, 'local').map((x) => x.path)));
    const links = Array.from(t.body.querySelectorAll('main .q p a')).map((a) => a.getAttribute('href')!);
    expect(links.every((h) => theirs.has(h))).toBe(true);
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
