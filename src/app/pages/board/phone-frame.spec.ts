import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PhoneFrame } from './phone-frame';

/** The shared phone frame: the app's bar is one line (a long title ends in "…"), with the round refresh button when asked. */
@Component({
  imports: [PhoneFrame],
  template: `<app-phone-frame [title]="title()" [refresh]="refresh()" [fit]="fit()"><p>Screen</p></app-phone-frame>`,
})
class Host {
  readonly title = signal('Public contact');
  readonly refresh = signal(false);
  readonly fit = signal(false);
}

describe('PhoneFrame', () => {
  const render = (title: string, refresh: boolean) => {
    const f = TestBed.createComponent(Host);
    f.componentInstance.title.set(title);
    f.componentInstance.refresh.set(refresh);
    f.detectChanges();
    document.body.appendChild(f.nativeElement);
    return f.nativeElement as HTMLElement;
  };

  it('keeps the title on one line and cuts it with an ellipsis, as the app bar does', () => {
    const el = render('Certified true copy of a certificate of live birth from the civil registry', false);
    const b = el.querySelector('.abar b') as HTMLElement;
    const css = getComputedStyle(b);
    expect(css.whiteSpace).toBe('nowrap');
    expect(css.textOverflow).toBe('ellipsis');
    expect(css.overflow).toBe('hidden');
    el.remove();
  });

  it('ends where a short screen does when asked (live run H1.16), and is one size otherwise', () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const phone = (f.nativeElement as HTMLElement).querySelector('.phone')!;
    expect(phone.classList.contains('fit')).toBe(false);
    f.componentInstance.fit.set(true);
    f.detectChanges();
    expect(phone.classList.contains('fit')).toBe(true);
  });

  it('draws the round refresh button at the right only when asked', () => {
    const plain = render('Public contact', false);
    expect(plain.querySelectorAll('.abar .back').length).toBe(1);
    plain.remove();
    const withRefresh = render('Public contact', true);
    const buttons = withRefresh.querySelectorAll('.abar .back');
    expect(buttons.length).toBe(2);
    expect(buttons[1].classList.contains('ghost')).toBe(false);
    withRefresh.remove();
  });
});
