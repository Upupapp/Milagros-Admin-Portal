import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog } from './live-bits';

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
});
