import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { BalitaPhone, EarlierPost, PreviewMode, PreviewPost, postTime } from './balita-phone';

/** The Balita phone preview copies the app (Milagros-Mobile 7d3d868); these hold the app's words and rules. */
describe('BalitaPhone: a copy of the app screens', () => {
  const post = (over: Partial<PreviewPost> = {}): PreviewPost => ({
    kind: 'Barangay',
    title: 'Sample clean-up drive (test only)',
    body: 'SAMPLE first paragraph that is long enough to pass the old preview cut of one hundred and eighty letters, so the whole text must still show here.\nA second line in the same paragraph.\n\nSecond paragraph.\n\nThird.\n\nFourth.\n\nFifth paragraph.',
    official: '',
    author: 'Milagros, Masbate LGU',
    barangay: 'Tawad',
    category: '',
    photo: null,
    comments: true,
    when: '',
    ...over,
  });
  function render(mode: PreviewMode, p: PreviewPost, earlier: EarlierPost[] = []) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient()] });
    const f = TestBed.createComponent(BalitaPhone);
    f.componentRef.setInput('mode', mode);
    f.componentRef.setInput('p', p);
    f.componentRef.setInput('earlier', earlier);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    return { el, text: () => el.textContent!.replace(/\s+/g, ' ').trim() };
  }

  it('feed: the app chips, Saved posts, the whole text, "Barangay" once, and like, comment, share, save', () => {
    const p = post();
    const { el, text } = render('feed', p, [
      {
        id: 'e1',
        kind: 'Abiso',
        category: '',
        title: 'Sample older notice',
        body: 'SAMPLE older text.',
        photo: null,
        date: '3 h ago',
        likes: 4,
        comments: 2,
      },
    ]);
    expect([...el.querySelectorAll('.chips span')].map((s) => s.textContent!.trim())).toEqual(['All', 'Advisories', 'My barangay', 'More']);
    expect(el.querySelector('.saved b')!.textContent!.trim()).toBe('Saved posts');
    expect(el.querySelector('.saved small')!.textContent!.trim()).toBe('0');
    expect(el.querySelector('.ah')!.textContent).toContain('Municipal news');
    expect(el.querySelector('.ah')!.textContent).not.toContain('·');
    const mine = el.querySelector('article.mine')!;
    expect(mine.querySelector('.eye')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Barangay · Tawad · just now');
    expect(mine.querySelector('.tx')!.textContent).toBe(p.body);
    expect(text()).not.toContain('…');
    const older = el.querySelector('article.card:not(.mine)')!;
    expect(older.querySelector('.eye')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Abiso · 3 h ago');
    expect([...older.querySelectorAll('.soc > span')].map((x) => x.textContent!.trim())).toEqual(['4', '2', 'Share', '']);
    expect(older.querySelector('.soc .bm')).not.toBeNull();
    expect(text()).not.toContain('Earlier');
    expect([...el.querySelectorAll('.bar > span')].map((s) => s.textContent!.trim())).toEqual([
      'Home',
      'Tulong',
      'Balita',
      'Events',
      'Menu',
    ]);
  });

  it('feed: a text longer than four lines ends with "See more", as in the app; the opened post never does', () => {
    // jsdom has no layout: every text taller than what is shown, except the short one.
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.textContent === 'Short.' ? 0 : 200;
    });
    try {
      const short: EarlierPost = { id: 'e1', kind: 'Abiso', category: '', title: 'Sample', body: 'Short.', photo: null, date: '3 h ago' };
      const { el } = render('feed', post(), [short]);
      expect(el.querySelector('article.mine .four')).not.toBeNull();
      expect(el.querySelector('article.mine .smore')!.textContent!.trim()).toBe('See more');
      expect(el.querySelector('article:not(.mine) .smore')).toBeNull();
      expect(render('opened', post()).text()).not.toContain('See more');
    } finally {
      height.mockRestore();
    }
  });

  it('opened: the detail bar, no bottom bar, no empty photo box, every paragraph, the panels and comments', () => {
    const { el, text } = render('opened', post({ comments: false }));
    expect(el.querySelector('.dbar')!.textContent!.trim()).toBe('Balita');
    expect(el.querySelector('.bar')).toBeNull();
    expect(el.querySelector('app-media-grid')).toBeNull();
    expect(el.querySelector('.krow .time')!.textContent!.trim()).toBe('just now');
    expect(el.querySelectorAll('.tx')).toHaveLength(5);
    expect(el.querySelector('.tx')!.textContent).toContain('\nA second line in the same paragraph.');
    expect(el.querySelector('.src')!.textContent!.replace(/\s+/g, '')).toBe('SourceMilagros,MasbateLGUBarangayTawad');
    expect([...el.querySelectorAll('.acts > span')].map((x) => x.textContent!.trim())).toEqual(['0', '0', 'Share']);
    expect(el.querySelector('.cmh b')!.textContent!.trim()).toBe('Comments · 0');
    expect(el.querySelector('.cmh .vc')!.textContent!.trim()).toBe('View comments');
    expect(el.querySelector('.cm .off')!.textContent!.trim()).toBe('Comments are turned off for this post.');
    // A photo sits inset with rounded corners at the app's 16:8.2 shape.
    const withPhoto = render('opened', post({ photo: 'f1', comments: true }));
    expect(withPhoto.el.querySelector('app-media-grid')).not.toBeNull();
    expect(withPhoto.text()).not.toContain('turned off');
  });

  it('notification: "{kind}: {title}" and the first 90 letters, no "…", as the server sends it', () => {
    const p = post({ kind: 'Abiso', body: 'SAMPLE ' + 'x'.repeat(200) });
    const { el } = render('notification', p);
    expect(el.querySelector('.nt')!.textContent!.trim()).toBe('Abiso: Sample clean-up drive (test only)');
    const nb = el.querySelector('.nb')!.textContent!;
    expect(nb).toBe(('SAMPLE ' + 'x'.repeat(200)).slice(0, 90));
    expect(nb).not.toContain('…');
  });

  it("postTime words a post's time as the app does", () => {
    const now = Date.parse('2026-12-19T06:00:00Z'); // 2 PM in Manila
    expect(postTime('2026-12-19T05:59:40Z', now)).toBe('just now');
    expect(postTime('2026-12-19T05:55:00Z', now)).toBe('5 min ago');
    expect(postTime('2026-12-18T20:00:00Z', now)).toBe('10 h ago');
    expect(postTime('2026-12-17T20:00:00Z', now)).toBe('Yesterday');
    expect(postTime('2026-11-24T02:00:00Z', now)).toBe('24 Nov');
  });
});
