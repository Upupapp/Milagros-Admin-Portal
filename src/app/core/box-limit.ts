import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { Toasts } from './toast';

/** Boxes shorter than this (a phone, a year, a code) are often filled to the end on purpose, so typing in them says nothing. */
export const LONG_BOX = 100;

/**
 * Edge matrix, limits (25 Dec 2026): a browser stops at a box's limit without a word, and a long paste loses its end. The
 * portal says so once: when a paste is cut, and when typing fills a long box. The shell starts it for every form.
 */
@Injectable({ providedIn: 'root' })
export class BoxLimits {
  private readonly toasts = inject(Toasts);
  /** The box a paste is going into, when the paste is longer than the room left. */
  private cut: EventTarget | null = null;
  /** The long box already said to be full; it is said again only after some room was made. */
  private full: EventTarget | null = null;

  constructor() {
    const doc = inject(DOCUMENT);
    const paste = (e: Event) => this.paste(e as ClipboardEvent);
    const typed = (e: Event) => this.typed(e);
    doc.addEventListener('paste', paste);
    doc.addEventListener('input', typed);
    inject(DestroyRef).onDestroy(() => {
      doc.removeEventListener('paste', paste);
      doc.removeEventListener('input', typed);
    });
  }

  private paste(e: ClipboardEvent) {
    this.cut = null;
    const box = textBox(e.target);
    if (!box || e.defaultPrevented) return;
    const raw = e.clipboardData?.getData('text') ?? '';
    // A one-line box drops line breaks; a note counts each as one character.
    const text = raw.replace(/\r\n?|\n/g, box instanceof HTMLInputElement ? '' : '\n');
    const chosen = (box.selectionEnd ?? 0) - (box.selectionStart ?? 0);
    const room = box.maxLength - (box.value.length - chosen);
    if (text.length <= room) return;
    // With no room at all a browser pastes nothing and sends no `input`.
    if (room <= 0) this.toasts.info(`This box is full: it holds ${holds(box)}. Nothing was pasted.`);
    else this.cut = box;
  }
  private typed(e: Event) {
    const cut = this.cut;
    this.cut = null;
    const box = textBox(e.target);
    if (!box) return;
    if (box.value.length < box.maxLength) {
      if (this.full === box) this.full = null;
      return;
    }
    if (cut === box) this.toasts.info(`This box holds ${holds(box)}, so the end of what you pasted was left out.`);
    else if (box.maxLength >= LONG_BOX && this.full !== box) this.toasts.info(`This box is full: it holds ${holds(box)}.`);
    this.full = box;
  }
}

/** "120 characters". */
const holds = (box: { maxLength: number }) => box.maxLength.toLocaleString('en-US') + (box.maxLength === 1 ? ' character' : ' characters');

/** A box people type words in that has a limit of its own. */
function textBox(t: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | null {
  return (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t.maxLength > 0 ? t : null;
}
