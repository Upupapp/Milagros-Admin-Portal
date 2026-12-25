import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PersonChoice, PersonPick } from './person-pick';

@Component({
  imports: [PersonPick],
  template: `<app-person-pick
    inputId="pp"
    [choices]="choices()"
    [exclude]="taken()"
    [loading]="loading()"
    (picked)="got.push($event)"
  />`,
})
class Host {
  readonly choices = signal<PersonChoice[]>([
    { id: 'p-head', name: 'MDRRMO Head', note: 'Local Disaster Risk Reduction and Management Officer' },
    { id: 'p-staff', name: 'MDRRMO Staff 1', note: 'MDRRMO staff' },
    { id: 'p-me', name: 'Super Admin', note: 'You' },
  ]);
  readonly taken = signal<string[]>(['p-staff']);
  readonly loading = signal(false);
  readonly got: string[] = [];
}

describe('PersonPick: a staff member chosen by name (owner, 17 Dec 2026)', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('#pp')!;
    const type = (v: string) => {
      input.value = v;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const options = () => Array.from(el.querySelectorAll('li[role=option]')).map((li) => li.querySelector('.pn')!.textContent);
    return { fixture, el, input, type, options, host: fixture.componentInstance };
  }

  it('lists the staff A to Z when the box is focused, leaving out people already chosen', async () => {
    const { fixture, input, options } = await render();
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(options()).toEqual(['MDRRMO Head', 'Super Admin']);
  });

  it('narrows the list as you type, and a click adds the person and empties the box', async () => {
    const { fixture, el, type, options, host, input } = await render();
    type('super');
    expect(options()).toEqual(['Super Admin']);
    el.querySelector<HTMLElement>('li[role=option]')!.click();
    fixture.detectChanges();
    expect(host.got).toEqual(['p-me']);
    expect(input.value).toBe('');
    expect(el.querySelector('ul[role=listbox]')).toBeNull();
  });

  it('picks with the arrow keys and Enter', async () => {
    const { fixture, input, host, type } = await render();
    type('');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    fixture.detectChanges();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    expect(host.got).toEqual(['p-me']);
  });

  it('still takes a whole staff ID for someone not on the list, and says when nothing matches', async () => {
    const { fixture, el, type, host } = await render();
    type('P-0042');
    const row = el.querySelector<HTMLElement>('li[role=option]')!;
    expect(row.textContent).toContain('Add staff ID “P-0042”');
    row.click();
    fixture.detectChanges();
    expect(host.got).toEqual(['P-0042']);
    type('no such name');
    expect(el.querySelector('li.pempty')!.textContent).toBe('No staff match “no such name”.');
  });

  it('25 Dec 2026: while the names are still loading, a surname is not offered as a staff ID', async () => {
    const { fixture, el, input, type, options, host } = await render();
    const names = host.choices();
    host.choices.set([]);
    host.loading.set(true);
    type('head');
    expect(options()).toEqual([]);
    expect(el.querySelector('li.pempty')!.textContent).toBe('Loading staff…');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    expect(host.got).toEqual([]);
    // The names are in: the same word finds the person, and a whole staff ID can be added again.
    host.choices.set(names);
    host.loading.set(false);
    fixture.detectChanges();
    expect(options()).toEqual(['MDRRMO Head']);
    type('P-0042');
    expect(options()).toEqual(['Add staff ID “P-0042”']);
  });
});
