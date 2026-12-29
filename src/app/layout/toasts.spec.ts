import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MAX, TOAST_MS, Toasts, toastTime } from '../core/toast';
import { ToastHost, wayUp } from './toasts';

// Toasts (owner, 26 Nov 2026): lower right, newest at the bottom, at most three, gone after a few seconds unless the
// person is on them. The clock is Vitest's fake one, moved by hand: no test waits real time.
function render() {
  const f = TestBed.createComponent(ToastHost);
  f.detectChanges();
  return { f, el: f.nativeElement as HTMLElement, toasts: TestBed.inject(Toasts) };
}
/** The pointer on a message: moved there, or only resting where the message appeared. */
const pointer = (moved: number) => Object.defineProperty(new MouseEvent('mousemove'), 'movementX', { value: moved });
const texts = (el: HTMLElement) => [...el.querySelectorAll('.toast p')].map((p) => p.textContent?.trim());

describe('toasts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    TestBed.inject(Toasts).clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows a toast in a polite live region that is on the page before the toast arrives', () => {
    const { f, el, toasts } = render();
    const status = el.querySelector('[role="status"]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.children.length).toBe(0);
    toasts.success('Application TUL-2026-0012 moved to Approved.');
    f.detectChanges();
    expect(status.querySelector('.toast.success p')?.textContent).toBe('Application TUL-2026-0012 moved to Approved.');
    expect(el.querySelector('[role="alert"] .toast')).toBeNull();
  });

  it('puts an error in the alert region, and never moves focus', () => {
    const { f, el, toasts } = render();
    const before = document.activeElement;
    toasts.error('The file could not be saved.');
    toasts.info('Sent to the barangay.');
    f.detectChanges();
    expect(el.querySelector('[role="alert"] .toast.error p')?.textContent).toBe('The file could not be saved.');
    expect(el.querySelector('[role="status"] .toast.info p')?.textContent).toBe('Sent to the barangay.');
    expect(document.activeElement).toBe(before);
  });

  it('a longer message stays longer, so that who acts next can be read (29 Dec 2026)', () => {
    const { f, el, toasts } = render(),
      long = 'Readiness sent for approval. The center’s approver decides it next. If none is chosen yet, the Super Admin chooses one.';
    toasts.success(long);
    vi.advanceTimersByTime(TOAST_MS.success + 3000);
    f.detectChanges();
    expect(texts(el)).toEqual([long]);
    vi.advanceTimersByTime(12000);
    f.detectChanges();
    expect(texts(el)).toEqual([]);
    expect(toastTime('success', 'Saved.')).toBe(TOAST_MS.success);
    expect(toastTime('info', 'x'.repeat(900))).toBe(12000);
  });

  it('a toast with a button runs it once, closes, and stays longer than one without', () => {
    const { f, el, toasts } = render(),
      undo = vi.fn();
    toasts.success('Marked Full.', { label: 'Undo', run: undo });
    f.detectChanges();
    vi.advanceTimersByTime(TOAST_MS.success + 1);
    f.detectChanges();
    const button = [...el.querySelectorAll('.toast button')].find((b) => b.textContent?.trim() === 'Undo') as HTMLButtonElement;
    button.click();
    f.detectChanges();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(texts(el)).toEqual([]);
  });

  it('stacks the newest at the bottom and keeps at most three', () => {
    const { f, el, toasts } = render();
    for (const n of [1, 2, 3, 4]) toasts.success('Saved ' + n + '.');
    f.detectChanges();
    expect(TOAST_MAX).toBe(3);
    expect(texts(el)).toEqual(['Saved 2.', 'Saved 3.', 'Saved 4.']);
  });

  it('shows the same words once, as the newest', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    toasts.success('Downloaded a.csv.');
    toasts.success('Saved.');
    f.detectChanges();
    expect(texts(el)).toEqual(['Downloaded a.csv.', 'Saved.']);
  });

  it('goes by itself after a few seconds; an error stays longer', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    toasts.error('Not sent.');
    f.detectChanges();
    vi.advanceTimersByTime(TOAST_MS.success - 1);
    f.detectChanges();
    expect(texts(el)).toEqual(['Saved.', 'Not sent.']);
    vi.advanceTimersByTime(1);
    f.detectChanges();
    expect(texts(el)).toEqual(['Not sent.']);
    expect(TOAST_MS.error).toBeGreaterThan(TOAST_MS.success);
    vi.advanceTimersByTime(TOAST_MS.error - TOAST_MS.success);
    f.detectChanges();
    expect(texts(el)).toEqual([]);
  });

  it('waits while the pointer is on it, then takes the time it had left', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    f.detectChanges();
    vi.advanceTimersByTime(1000);
    const card = el.querySelector('.toast')!;
    card.dispatchEvent(pointer(3));
    vi.advanceTimersByTime(TOAST_MS.success * 3);
    f.detectChanges();
    expect(texts(el)).toEqual(['Saved.']);
    // A toast that arrives while the person reads another waits too.
    toasts.info('Sent.');
    vi.advanceTimersByTime(TOAST_MS.info * 2);
    f.detectChanges();
    expect(texts(el)).toEqual(['Saved.', 'Sent.']);
    card.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(TOAST_MS.success - 1000 - 1);
    f.detectChanges();
    expect(texts(el)).toEqual(['Saved.', 'Sent.']);
    vi.advanceTimersByTime(1);
    f.detectChanges();
    expect(texts(el)).toEqual(['Sent.']);
  });

  it('a pointer that only rests where the message appeared, as after a press on Save, holds nothing', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    f.detectChanges();
    el.querySelector('.toast')!.dispatchEvent(pointer(0));
    expect(toasts.held).toBe(false);
    vi.advanceTimersByTime(TOAST_MS.success);
    f.detectChanges();
    expect(texts(el)).toEqual([]);
  });

  it('waits while the keyboard is on it', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    f.detectChanges();
    const close = el.querySelector<HTMLButtonElement>('.toast .x')!;
    close.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    vi.advanceTimersByTime(TOAST_MS.success * 2);
    f.detectChanges();
    expect(texts(el)).toEqual(['Saved.']);
    close.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    vi.advanceTimersByTime(TOAST_MS.success);
    f.detectChanges();
    expect(texts(el)).toEqual([]);
  });

  it('closes with its × button, which is named for a screen reader', () => {
    const { f, el, toasts } = render();
    toasts.success('Saved.');
    toasts.success('Downloaded a.csv.');
    f.detectChanges();
    const close = el.querySelectorAll<HTMLButtonElement>('.toast .x')[0];
    expect(close.getAttribute('aria-label')).toBe('Close this message');
    close.click();
    f.detectChanges();
    expect(texts(el)).toEqual(['Downloaded a.csv.']);
    // Closing let go of the stack: the other one still counts down.
    vi.advanceTimersByTime(TOAST_MS.success);
    f.detectChanges();
    expect(texts(el)).toEqual([]);
  });

  // Practice run, 26 Dec 2026: "Saved." lay over the button that comes next.
  it('goes above the buttons in its corner, as far as the lower half of the screen has room', () => {
    const at = (left: number, top: number, width = 100, height = 40) => ({ left, top, right: left + width, bottom: top + height }),
      stack = at(960, 690, 380, 58);
    expect(wayUp(stack, [], 768)).toBe(0);
    // Beside it, or higher up, a button is free anyway.
    expect(wayUp(stack, [at(700, 700), at(1000, 600)], 768)).toBe(0);
    expect(stack.bottom - wayUp(stack, [at(1000, 700)], 768)).toBe(692);
    // Two rows of buttons: above both. What is free between them is too low for it.
    expect(stack.bottom - wayUp(stack, [at(1000, 700), at(1200, 650)], 768)).toBe(642);
    // No room below the middle of the screen: its usual place.
    expect(wayUp(stack, [at(1000, 700), at(1000, 640), at(1000, 580), at(1000, 520), at(1000, 460), at(1000, 400)], 768)).toBe(0);
  });

  it('a bar with the next button stays free, also when it appears a moment after the message', () => {
    const { f, el, toasts } = render();
    const box = (left: number, top: number, width: number, height: number) => () =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.innerHTML = '<button class="btn">Save</button>';
    const save = bar.firstElementChild as HTMLElement;
    bar.getBoundingClientRect = box(300, 700, 1040, 56);
    save.getBoundingClientRect = box(1200, 708, 120, 40);
    el.getBoundingClientRect = box(960, 690, 380, 58);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(768);
    const were = document.elementsFromPoint;
    document.elementsFromPoint = () => [save, bar];
    try {
      toasts.success('Saved.');
      f.detectChanges();
      vi.advanceTimersByTime(10);
      f.detectChanges();
      expect(el.style.getPropertyValue('--up')).toBe('');
      // Any time while it stands: the panel that opens may bring the button seconds later.
      vi.advanceTimersByTime(TOAST_MS.success - 1000);
      f.detectChanges();
      document.body.append(bar);
      vi.advanceTimersByTime(500);
      f.detectChanges();
      // From the lower edge of the screen to the top of the bar, and a little space.
      expect(el.style.getPropertyValue('--up')).toBe('76px');
      // It fades where it stands, and the next one starts from the usual place.
      vi.advanceTimersByTime(TOAST_MS.success);
      f.detectChanges();
      expect(texts(el)).toEqual([]);
      expect(el.style.getPropertyValue('--up')).toBe('76px');
      bar.remove();
      toasts.success('Sent.');
      f.detectChanges();
      vi.advanceTimersByTime(2000);
      f.detectChanges();
      expect(el.style.getPropertyValue('--up')).toBe('');
    } finally {
      document.elementsFromPoint = were;
      bar.remove();
      vi.restoreAllMocks();
    }
  });

  it('shows nothing for empty words', () => {
    const { f, el, toasts } = render();
    toasts.success('  ');
    f.detectChanges();
    expect(texts(el)).toEqual([]);
  });

  it('does not slide in when the person asked for reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q }));
    const { el } = render();
    expect(el.classList.contains('still')).toBe(true);
    vi.unstubAllGlobals();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q }));
    TestBed.resetTestingModule();
    const again = render();
    expect(again.el.classList.contains('still')).toBe(false);
  });

  it('a newer message about the same record takes the older one’s place; other records keep theirs (28 Dec 2026)', () => {
    const { f, el, toasts } = render();
    toasts.about('ids:1', toasts.success('The ID is suspended.'));
    toasts.about('ids:2', toasts.success('Another ID is suspended.'));
    toasts.about('ids:1', toasts.success('The ID is valid again.'));
    f.detectChanges();
    expect(texts(el)).toEqual(['Another ID is suspended.', 'The ID is valid again.']);
  });
});
