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
    <button type="button" class="primary" (click)="opened.set(true)">Next: Count</button>
    @if (opened()) {
      <h2>Count what is there</h2>
    }
  `,
})
class Form {
  readonly error = signal('');
  readonly more = signal(false);
  readonly opened = signal(false);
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

  it('a main button that opens something leaves the reader there, not at an old reason', async () => {
    const { f, form, el } = open();
    form.error.set('Write who checked it.');
    f.detectChanges();
    const next = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Next: Count')!;
    next.focus();
    next.click();
    await until(
      () => !!el.querySelector('h2'),
      () => f.detectChanges(),
    );
    // The look at the press comes after it, and once more after the page is drawn.
    await new Promise((done) => setTimeout(done));
    f.detectChanges();
    await f.whenStable();
    expect(document.activeElement).toBe(next);
  });

  it('leaves the reader where they are when nothing was pressed: a first read that failed', () => {
    const { f, form, box, el } = open();
    box.focus();
    box.click();
    form.error.set('The list could not be read.');
    f.detectChanges();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('typing after a press ends the wait: a background read that fails then never takes the cursor', () => {
    const { f, form, box, el } = open();
    box.focus();
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'Show more')!.click();
    f.detectChanges();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    form.error.set('The families could not be counted.');
    f.detectChanges();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(document.activeElement).toBe(box);
    // The next press counts again.
    form.answer = 'Write who checked it.';
    el.querySelector('button')!.click();
    f.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('[role=alert]'));
  });

  it('never takes the cursor out of a text box the person moved on to after the press', () => {
    const { f, form, box, el, button } = open();
    button.focus();
    button.click();
    f.detectChanges();
    box.focus();
    form.error.set('The line is down. Nothing was saved.');
    f.detectChanges();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('Enter in a text box is a press of Save: the reason is shown', () => {
    const { f, form, box, el, button } = open();
    form.answer = 'Write who checked it.';
    box.focus();
    // A browser presses the form's button for the person; the cursor is still in the box.
    button.click();
    f.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('[role=alert]'));
  });
});
