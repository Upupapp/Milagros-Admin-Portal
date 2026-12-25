import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogKeys } from './dialog';
import { ConfirmDialog } from './live/live-bits';
import { ActionMenu } from './live/report-kit';

/** A page with a button behind, a box, and a question over the box. */
@Component({
  imports: [DialogKeys, ConfirmDialog],
  template: `
    <button type="button" id="opener" (click)="open.set(true)">Edit</button>
    <button type="button" id="behind">Behind</button>
    @if (open()) {
      <div role="dialog" aria-modal="true" aria-label="Box" appDialog (dismiss)="dismissed()">
        <button type="button" id="first">Close</button>
        <fieldset disabled><input id="off" /></fieldset>
        <input id="mid" />
        <button type="button" id="last" (click)="ask.set(true)">Save</button>
        <button type="button" id="gone" disabled>Not yet</button>
      </div>
    }
    @if (ask()) {
      <app-confirm-dialog title="Save it?" (cancel)="ask.set(false)" />
    }
  `,
})
class Host {
  readonly open = signal(false);
  readonly ask = signal(false);
  closed = 0;
  stay = false;
  dismissed() {
    this.closed++;
    if (!this.stay) this.open.set(false);
  }
}

describe('A box over the page and the keyboard (edge cases S5 and S6, 25 Dec 2026)', () => {
  function setup() {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const at = () => document.activeElement?.id || document.activeElement?.textContent?.trim();
    const key = (name: string, shiftKey = false) => {
      const e = new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
      (document.activeElement ?? document).dispatchEvent(e);
      f.detectChanges();
      return e;
    };
    const press = (id: string) => {
      const b = el.querySelector<HTMLElement>('#' + id)!;
      b.focus();
      b.click();
      f.detectChanges();
    };
    return { f, page: f.componentInstance, el, at, key, press };
  }
  it('takes the focus when it opens, keeps Tab inside, and gives the focus back when Escape closes it', () => {
    const { page, at, key, press, el } = setup();
    press('opener');
    expect(at()).toBe('first');
    // Back past the first control goes to the last one that can be used; on past that one, to the first.
    expect(key('Tab', true).defaultPrevented).toBe(true);
    expect(at()).toBe('last');
    key('Tab');
    expect(at()).toBe('first');
    // In between, the browser moves the focus itself.
    el.querySelector<HTMLElement>('#mid')!.focus();
    expect(key('Tab').defaultPrevented).toBe(false);
    // Focus lost to the page behind comes back into the box.
    el.querySelector<HTMLElement>('#behind')!.focus();
    key('Tab');
    expect(at()).toBe('first');
    key('Escape');
    expect(page.open()).toBe(false);
    expect(at()).toBe('opener');
  });
  it('the page decides whether Escape closes it', () => {
    const { page, key, press } = setup();
    page.stay = true;
    press('opener');
    key('Escape');
    expect(page.closed).toBe(1);
    expect(page.open()).toBe(true);
  });
  it('a question over a box answers alone: Cancel has the focus, Escape closes only the question, then Save has it again', () => {
    const { page, at, key, press } = setup();
    press('opener');
    press('last');
    expect(at()).toBe('Cancel');
    key('Tab', true);
    expect(at()).toBe('Confirm');
    key('Tab');
    expect(at()).toBe('Cancel');
    key('Escape');
    expect(page.ask()).toBe(false);
    expect(page.open()).toBe(true);
    expect(page.closed).toBe(0);
    expect(at()).toBe('last');
  });
  it('leaves the focus where the page has already moved it', () => {
    const { f, page, at, press, el } = setup();
    press('opener');
    el.querySelector<HTMLElement>('#behind')!.focus();
    page.open.set(false);
    f.detectChanges();
    expect(at()).toBe('behind');
  });
});

/** A box with a drop-down list, as the portal draws it: when it is open, the focus is on one of its lines. */
@Component({
  imports: [DialogKeys, ActionMenu],
  template: `
    <div role="dialog" aria-modal="true" aria-label="New report" appDialog (dismiss)="closed = closed + 1">
      <select id="disaster">
        <optgroup label="Open"><option id="line">Typhoon Ben</option></optgroup>
      </select>
      <app-action-menu label="Download"><button type="button" id="pdf">PDF</button></app-action-menu>
    </div>
  `,
})
class ListHost {
  closed = 0;
}

describe('Escape with a list open in a box (live run L1.2, 25 Dec 2026)', () => {
  function setup() {
    const f = TestBed.createComponent(ListHost);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const escape = (from: string) => {
      const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      el.querySelector(from)!.dispatchEvent(e);
      return e;
    };
    return { page: f.componentInstance, el, escape };
  }
  it('closes only the list, which the browser does itself; the next Escape closes the box', () => {
    const { page, escape } = setup();
    // Left to the browser: a key the page takes for itself would keep the list open.
    expect(escape('#line').defaultPrevented).toBe(false);
    expect(page.closed).toBe(0);
    escape('#disaster');
    expect(page.closed).toBe(1);
  });
  it('closes only the portal’s own short list too', () => {
    const { page, el, escape } = setup();
    const list = el.querySelector('details')!;
    list.open = true;
    escape('#pdf');
    expect(list.open).toBe(false);
    expect(page.closed).toBe(0);
    escape('summary');
    expect(page.closed).toBe(1);
  });
});
