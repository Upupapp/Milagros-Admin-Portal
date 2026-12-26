import { TestBed } from '@angular/core/testing';
import { TickList } from './tick-list';

const names = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 'o' + (i + 1), name: 'Office ' + (i + 1) }));

describe('names to tick', () => {
  function show(set: Record<string, unknown>) {
    const f = TestBed.createComponent(TickList);
    for (const [k, v] of Object.entries({ label: 'Offices', items: names(3), chosen: [], ...set })) f.componentRef.setInput(k, v);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement,
      rows = () => Array.from(el.querySelectorAll('label')).map((l) => l.textContent!.trim());
    return { f, el, rows };
  }
  it('puts what was ticked first, and a tick does not make its name jump', () => {
    const { f, el, rows } = show({ chosen: ['o3'] });
    expect(rows()).toEqual(['Office 3', 'Office 1', 'Office 2']);
    const ticked: string[] = [];
    f.componentInstance.tick.subscribe((id) => ticked.push(id));
    el.querySelectorAll('input')[2].click();
    expect(ticked).toEqual(['o2']);
    f.componentRef.setInput('chosen', ['o3', 'o2']);
    f.detectChanges();
    expect(rows()).toEqual(['Office 3', 'Office 1', 'Office 2']);
  });
  it('a ticked one that is not listed any more can still be unticked, without a code', () => {
    const { rows } = show({ chosen: ['gone-id'], unlisted: 'An office that is no longer listed' });
    expect(rows()[0]).toBe('An office that is no longer listed');
  });
  it('says how many there are behind one button, and what is missing when there are none', () => {
    const { f, el } = show({ items: names(12) });
    const more = el.querySelector<HTMLButtonElement>('.rest')!;
    expect(more.textContent!.trim()).toBe('Show all 12');
    more.click();
    f.detectChanges();
    expect(el.querySelector('.rest')).toBeNull();
    expect(show({ items: [], empty: 'No offices to choose from yet.' }).el.textContent).toContain('No offices to choose from yet.');
  });
});
