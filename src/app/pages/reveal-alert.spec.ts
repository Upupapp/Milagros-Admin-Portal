import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { until } from '../../testing/until';
import { revealRefusals } from './reveal-alert';

@Component({
  template: `
    @if (error()) {
      <p role="alert" data-reveal>{{ error() }}</p>
    }
    <input />
    <button type="button" class="primary" (click)="save()">Save changes</button>
    <button type="button" (click)="more.set(true)">Show more</button>
  `,
})
class Form {
  readonly error = signal('');
  readonly more = signal(false);
  answer = '';
  constructor() {
    revealRefusals(() => this.error());
  }
  save() {
    this.error.set(this.answer);
  }
}

describe('A refused save is seen (live run L3.4, 25 Dec 2026)', () => {
  function open() {
    const f = TestBed.createComponent(Form);
    f.autoDetectChanges();
    document.body.append(f.nativeElement);
    const el = f.nativeElement as HTMLElement;
    return { f, form: f.componentInstance, el, button: el.querySelector('button')!, box: el.querySelector('input')! };
  }

  it('takes the reader to the reason after a press of Save, each time', () => {
    const { f, form, el, button } = open();
    form.answer = 'These details changed. Nothing was saved.';
    button.focus();
    button.click();
    f.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('[role=alert]'));
    expect(document.activeElement!.textContent).toBe('These details changed. Nothing was saved.');
    button.focus();
    form.answer = 'The line is down. Nothing was saved.';
    button.click();
    f.detectChanges();
    expect(document.activeElement!.textContent).toBe('The line is down. Nothing was saved.');
  });

  it('shows the same reason again when Save is pressed again; another button leaves the reader where they are', async () => {
    const { f, form, el, button } = open(),
      reason = () => el.querySelector('[role=alert]');
    form.answer = 'Write who checked it.';
    button.click();
    f.detectChanges();
    expect(document.activeElement).toBe(reason());
    const more = el.querySelectorAll('button')[1];
    more.focus();
    more.click();
    await f.whenStable();
    expect(document.activeElement).toBe(more);
    button.focus();
    button.click();
    await until(
      () => document.activeElement === reason(),
      () => f.detectChanges(),
    );
  });

  it('leaves the reader where they are when nothing was pressed (a first read that failed, a search while typing)', () => {
    const { f, form, box, el } = open();
    box.focus();
    box.click();
    form.error.set('The list could not be read.');
    f.detectChanges();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(document.activeElement).toBe(box);
  });
});
