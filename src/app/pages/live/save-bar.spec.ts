import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PersonTabs } from './person-tabs';
import { SaveBar } from './save-bar';

function bar(inputs: Record<string, unknown>) {
  const f = TestBed.createComponent(SaveBar),
    el = f.nativeElement as HTMLElement,
    said: string[] = [],
    set = (more: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(more)) f.componentRef.setInput(k, v);
      f.detectChanges();
    },
    button = (label: string) => {
      const b = [...el.querySelectorAll('button')].filter((x) => x.textContent!.trim() === label).at(-1);
      if (!b) throw new Error('No button ' + label);
      return b;
    };
  f.componentInstance.save.subscribe(() => said.push('save'));
  f.componentInstance.discard.subscribe(() => said.push('discard'));
  set(inputs);
  return {
    el,
    said,
    set,
    button,
    text: () => el.textContent!.replace(/\s+/g, ' ').trim(),
    press: (label: string) => {
      button(label).click();
      f.detectChanges();
    },
  };
}

describe('the bar "Not saved" at the bottom of the window', () => {
  it('is there only while something waits, and says what', () => {
    const b = bar({ waits: '' });
    expect(b.text()).toBe('');
    b.set({ waits: '2 to give, 1 to take away' });
    expect(b.text()).toContain('Not saved: 2 to give, 1 to take away.');
    b.press('Discard');
    b.press('Save');
    expect(b.said).toEqual(['discard', 'save']);
    b.set({ waits: '' });
    expect(b.el.querySelector('button')).toBeNull();
  });

  it('a grey Save has its reason beside it, and Discard still works', () => {
    const b = bar({ waits: '1 to take away', off: 'You can give access, not take it away.' });
    expect(b.button('Save').disabled).toBe(true);
    expect(b.button('Discard').disabled).toBe(false);
    expect(b.text()).toContain('You can give access, not take it away.');
  });

  it('while it is being saved nothing can be pressed twice', () => {
    const b = bar({ waits: '1 to give', busy: true, list: [{ title: 'What they can do', lines: ['Sakuna › Hotlines: View'] }] });
    expect([...b.el.querySelectorAll('button')].map((x) => x.disabled)).toEqual([true, true, true]);
    expect(b.text()).toContain('Saving…');
  });

  it('says why the last save did not go through, as an alert', () => {
    const b = bar({ waits: '1 to give', problem: 'The connection dropped and nothing was saved.' });
    expect(b.el.querySelector('[role=alert]')!.textContent).toBe('The connection dropped and nothing was saved.');
    expect(b.button('Save').disabled).toBe(false);
  });

  it('See the list shows every change by part, and can save right there', () => {
    const b = bar({
      waits: '1 to give, offices for Reports',
      list: [
        { title: 'What they can do', lines: ['Give: Sakuna › Hotlines: View'] },
        { title: 'Offices', lines: ['Reports: give MSWDO'] },
      ],
    });
    expect(b.el.querySelector('[role=alertdialog]')).toBeNull();
    b.press('See the list');
    const box = b.el.querySelector('[role=alertdialog]')!;
    expect([...box.querySelectorAll('h3')].map((x) => x.textContent)).toEqual(['What they can do', 'Offices']);
    expect([...box.querySelectorAll('li')].map((x) => x.textContent)).toEqual(['Give: Sakuna › Hotlines: View', 'Reports: give MSWDO']);
    b.press('Close');
    expect(b.el.querySelector('[role=alertdialog]')).toBeNull();
    expect(b.said).toEqual([]);
    b.press('See the list');
    b.press('Save');
    expect(b.said).toEqual(['save']);
    expect(b.el.querySelector('[role=alertdialog]')).toBeNull();
  });
});

describe('the tabs of one staff member', () => {
  function tabs(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(PersonTabs);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    return [...(f.nativeElement as HTMLElement).querySelectorAll('a')];
  }

  it('lead to that person on every page of theirs, with the open one marked', () => {
    const links = tabs({ person: 'mswdo2', active: 'offices' });
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['What they can do', '/access/permissions?person=mswdo2', null],
      ['Offices', '/access/permissions?person=mswdo2&tab=offices', 'page'],
      ['Emergency contacts', '/access/permissions?person=mswdo2&tab=contacts', null],
      ['Relief reviews', '/access/admin-users/mswdo2/relief-intake-assignments', null],
    ]);
  });

  it('leave out Relief reviews for someone who may not open it, and mark what is not saved', () => {
    const links = tabs({ person: 'p1', active: 'access', reviews: false, unsaved: ['contacts'] });
    expect(links.map((a) => a.textContent)).toEqual(['What they can do', 'Offices', 'Emergency contacts, not saved yet']);
  });
});
