import { TestBed } from '@angular/core/testing';
import { AgeCard, AgeCards, AgeTotal } from './age-cards';

const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const CARDS: AgeCard[] = [
  { key: 'a', name: 'Children', ages: '0–17 years', tall: 20, n: '0', male: '0', female: '0' },
  { key: 'b', name: 'Adults', ages: '18–59 years', tall: 28, n: '12–20', male: '0', female: '<5', extra: ['2 no sex'] },
  { key: 'c', name: 'Seniors', ages: '60 and over', tall: 28, senior: true, n: 'hidden', male: 'hidden', female: 'hidden' },
  { key: 'd', name: 'Teens', ages: '13–17 years', tall: 25, n: '9', male: 'hidden', female: 'hidden' },
  { key: 'e', name: 'No age', ages: 'No birth date', tall: 0, n: '2', out: true },
];
function render(inputs: { cards: AgeCard[]; total?: AgeTotal; compact?: boolean; safe?: string }) {
  const f = TestBed.createComponent(AgeCards);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

describe('AgeCards', () => {
  it('keeps every group: 0 reads "No one", a protected count reads as sent or "Hidden", never 0', () => {
    const el = render({ cards: CARDS });
    expect(Array.from(el.querySelectorAll('.ages li')).map(words)).toEqual([
      '0 Children 0–17 years No one',
      '12–20 Adults 18–59 years 0 male <5 female 2 no sex',
      '–HiddenSeniors 60 and over Hidden',
      '9 Teens 13–17 years Too few',
      '2 No age No birth date',
    ]);
    expect(Array.from(el.querySelectorAll('.ages li')).map((x) => x.className)).toEqual(['none', '', 'none', '', 'out']);
  });
  it('draws the male and female bar only from exact totals', () => {
    const bar = (male: string, female: string) => {
      const el = render({ cards: CARDS, total: { n: '30', words: ['people', 'in 3 families'], male, female } });
      return [words(el.querySelector('.split')), el.querySelectorAll('.bar i').length];
    };
    expect(bar('1,200', '9')).toEqual(['Male 1,200Female 9', 2]);
    expect(bar('12–20', '9')).toEqual(['Male 12–20Female 9', 0]);
    expect(bar('hidden', '9')).toEqual(['', 0]);
    expect(bar('0', '0')).toEqual(['', 0]);
  });
  it('says why the male and female bar is not there when the server hides the two counts, and only then (30 Dec 2026)', () => {
    const why = (male?: string, female?: string) =>
      words(render({ cards: CARDS, total: { n: '30', words: ['residents', 'on the app'], male, female } }).querySelector('.hid'));
    expect(why('hidden', 'hidden')).toBe('Male and female counts are hidden: too few people to show them safely.');
    expect(why('hidden', '9')).toContain('too few people');
    expect(why('12', '9')).toBe('');
    expect(why('0', '0')).toBe('');
    expect(why()).toBe('');
    // All counts hidden: the reason stands beside the total, once, not again under the cards.
    const el = render({
      cards: CARDS,
      total: { n: '20', words: ['residents', 'on the app'] },
      safe: 'Too few residents to show their ages safely.',
    });
    expect(words(el.querySelector('.who .hid'))).toBe('Too few residents to show their ages safely.');
    expect(el.querySelector('.safe')).toBeNull();
  });
  it('on a small card: short M and F labels that still read in full, and one line for hidden counts', () => {
    const el = render({ cards: [{ ...CARDS[1], n: '3', male: '1', female: '2', extra: [] }], compact: true, safe: 'Too few people.' });
    expect(Array.from(el.querySelectorAll('.mf [aria-hidden]')).map(words)).toEqual(['M 1', 'F 2']);
    expect(Array.from(el.querySelectorAll('.mf .sr-only')).map(words)).toEqual(['1 male', '2 female']);
    expect(words(el.querySelector('.safe'))).toBe('Too few people.');
  });
  it('lets long words take a second line: held on one, they ran over the figure beside them (2 Jan 2027)', () => {
    const el = render({ cards: [{ ...CARDS[4], extra: ['1 prefers not to say'] }], compact: true });
    const pill = el.querySelector('.mf > span')!;
    expect(words(pill)).toBe('1 prefers not to say');
    // The styles are really read here, or the next line could never fail.
    expect(getComputedStyle(pill.parentElement!).display).toBe('flex');
    expect(getComputedStyle(pill).whiteSpace).not.toBe('nowrap');
  });
});
