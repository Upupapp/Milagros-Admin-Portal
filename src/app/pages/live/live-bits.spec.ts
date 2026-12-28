import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { dayTime, timeOfDay } from '../../core/dates';
import { WhoCanRound } from '../../core/who-can';
import { AsOf, ConfirmDialog } from './live-bits';

@Component({
  imports: [ConfirmDialog],
  template: `<app-confirm-dialog title="Turn the account off?" [busy]="busy()" (cancel)="closed = closed + 1" />`,
})
class Host {
  readonly busy = signal(false);
  closed = 0;
}

describe('confirm dialog', () => {
  it('Cancel, Escape and the dimmed page close it, but not while the change is being sent', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const scrim = () => el.querySelector<HTMLElement>('.scrim')!;
    const cancel = () => el.querySelector<HTMLButtonElement>('button')!;
    fixture.componentInstance.busy.set(true);
    fixture.detectChanges();
    escape();
    scrim().click();
    expect(cancel().disabled).toBe(true);
    expect(fixture.componentInstance.closed).toBe(0);
    fixture.componentInstance.busy.set(false);
    fixture.detectChanges();
    escape();
    scrim().click();
    cancel().click();
    expect(fixture.componentInstance.closed).toBe(3);
  });

  it('is never higher than the window: only what stands between its title and its buttons scrolls (26 Dec 2026)', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      box = el.querySelector<HTMLElement>('.box')!,
      what = el.querySelector<HTMLElement>('.what')!;
    expect(getComputedStyle(box).maxHeight).toBe('100%');
    expect(getComputedStyle(what).overflowY).toBe('auto');
    expect(what.querySelector('[id$="-d"]')!.id).toBe(box.getAttribute('aria-describedby'));
    expect(what.querySelector('h2, button')).toBeNull();
    expect([...box.children].map((x) => x.className || x.tagName)).toEqual(['H2', 'what', 'wrap']);
  });
});

@Component({
  imports: [AsOf],
  template: `<app-as-of [at]="at()" [busy]="busy()" label="Refresh the reports" (again)="pressed = pressed + 1"><i class="tip">i</i></app-as-of>`,
})
class AsOfHost {
  readonly at = signal<string | null>(null);
  readonly busy = signal(false);
  pressed = 0;
}

it('28 Dec 2026: Refresh reads the names of who can do what again too', () => {
  const fixture = TestBed.createComponent(AsOfHost),
    round = TestBed.inject(WhoCanRound),
    before = round.n();
  fixture.componentInstance.at.set('2026-12-28T01:00:00Z');
  fixture.detectChanges();
  (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.again')!.click();
  expect([fixture.componentInstance.pressed, round.n()]).toEqual([1, before + 1]);
});

describe('P3-7 (26 Dec 2026): “As of” with the button that reads a page again', () => {
  const open = () => {
    const fixture = TestBed.createComponent(AsOfHost),
      el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    return {
      host: fixture.componentInstance,
      text: () => el.textContent!.trim(),
      button: () => el.querySelector<HTMLButtonElement>('button'),
      el,
      render: () => fixture.detectChanges(),
    };
  };

  it('shows nothing until something was read, then the time, what the page puts beside it, and the button', () => {
    const x = open();
    expect(x.button()).toBeNull();
    expect(x.text()).toBe('');
    const now = new Date().toISOString();
    x.host.at.set(now);
    x.render();
    expect(x.el.querySelector('.at')!.textContent).toBe('As of ' + timeOfDay(now));
    expect([...x.el.querySelectorAll('app-as-of > *, .end > *')].map((c) => c.className)).toEqual(['at', 'end', 'tip', 'again']);
    expect(x.button()!.getAttribute('aria-label')).toBe('Refresh the reports');
    // In a row with little room the words give way: pointing at the button says the time too.
    expect(x.button()!.title).toBe('Refresh the reports. As of ' + timeOfDay(now));
  });

  it('says the day too when the last good reading is not of today', () => {
    const x = open(),
      before = '2026-12-01T07:42:00Z';
    x.host.at.set(before);
    x.render();
    expect(x.el.querySelector('.at')!.textContent).toBe('As of ' + dayTime(before));
  });

  it('asks the page to read again, once: the button waits while it reads', () => {
    const x = open();
    x.host.at.set(new Date().toISOString());
    x.render();
    x.button()!.click();
    expect(x.host.pressed).toBe(1);
    x.host.busy.set(true);
    x.render();
    expect(x.button()!.disabled).toBe(true);
    x.button()!.click();
    expect(x.host.pressed).toBe(1);
  });
});
