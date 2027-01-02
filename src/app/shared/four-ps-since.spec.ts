import { TestBed } from '@angular/core/testing';
import { ServerClock } from '../core/server-clock';
import { FourPsSince } from './four-ps-since';

/** The two boxes inside a form, with the server's day fixed on 2 Jan 2027. */
function open(value: string | null = null) {
  TestBed.configureTestingModule({
    imports: [FourPsSince],
    providers: [{ provide: ServerClock, useValue: { today: () => '2027-01-02' } }],
  });
  const f = TestBed.createComponent(FourPsSince);
  const given: (string | null)[] = [];
  f.componentInstance.change.subscribe((v) => given.push(v));
  const show = (v: string | null) => {
    f.componentRef.setInput('value', v);
    f.detectChanges();
  };
  show(value);
  const el = f.nativeElement as HTMLElement;
  const box = (name: 'year' | 'month') => el.querySelector<HTMLSelectElement>(`select[name="four-ps-${name}"]`)!;
  const words = (name: 'year' | 'month') => [...box(name).options].map((o) => o.textContent!.trim());
  const choose = (name: 'year' | 'month', v: string) => {
    box(name).value = v;
    box(name).dispatchEvent(new Event('change', { bubbles: true }));
    f.detectChanges();
  };
  return { f, el, given, show, box, words, choose };
}

describe('4Ps member since: a year and, when it is remembered, a month (testers, 2 Jan 2027)', () => {
  it('asks the year first, from this one back to 2008; the month waits for it', () => {
    const s = open();
    expect([...s.el.querySelectorAll('label')].map((l) => l.firstChild!.textContent)).toEqual([
      '4Ps member since: year (Optional)',
      'Month (Optional)',
    ]);
    expect(s.words('year').slice(0, 3)).toEqual(['Choose', '2027', '2026']);
    expect(s.words('year').at(-1)).toBe('2008');
    expect(s.box('month').disabled).toBe(true);
    expect(s.words('month')[0]).toBe('Choose the year first');
    s.choose('year', '2019');
    expect(s.given).toEqual(['2019']);
    s.show('2019');
    expect(s.box('month').disabled).toBe(false);
    expect(s.words('month')).toHaveLength(13);
    s.choose('month', '03');
    expect(s.given).toEqual(['2019', '2019-03']);
  });

  it('shows what is recorded, and gives null when the year is taken away', () => {
    const s = open('2019-03');
    expect([s.box('year').value, s.box('month').value]).toEqual(['2019', '03']);
    s.choose('month', '');
    s.choose('year', '');
    expect(s.given).toEqual(['2019', null]);
  });

  it('offers only months that have come, and says so when a year takes the month away', () => {
    const s = open('2026-12');
    s.choose('year', '2027');
    expect(s.given).toEqual(['2027']);
    s.show('2027');
    expect(s.words('month')).toEqual(['Choose', 'January']);
    expect(s.el.querySelector('#fps-line')!.textContent).toBe(
      'December 2027 has not come yet, so the month is empty again. Choose it again if you know it.',
    );
    s.choose('month', '01');
    expect(s.el.querySelector('#fps-line')).toBeNull();
  });

  it('a change inside it reaches the form once, with the value', () => {
    const s = open('2019');
    const outside = vi.fn();
    s.el.addEventListener('change', outside);
    s.choose('month', '05');
    expect(outside).not.toHaveBeenCalled();
    expect(s.given).toEqual(['2019-05']);
  });

  it('shows the server’s own words about it, and keeps a year that is not in the list', () => {
    const s = open('2007');
    expect(s.box('year').value).toBe('2007');
    s.f.componentRef.setInput('error', '4Ps started in 2008. Check the year.');
    s.f.detectChanges();
    expect(s.el.querySelector('.fps-line.bad')!.textContent).toBe('4Ps started in 2008. Check the year.');
    expect(s.box('year').getAttribute('aria-describedby')).toBe('fps-line');
  });
});
