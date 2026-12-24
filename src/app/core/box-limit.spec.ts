import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BoxLimits } from './box-limit';
import { Toasts } from './toast';

/** Edge matrix, limits (25 Dec 2026): a box at its limit says so before words are lost. */
describe('BoxLimits', () => {
  let said: () => string[];
  beforeEach(() => {
    TestBed.inject(BoxLimits);
    const toasts = TestBed.inject(Toasts);
    said = () => toasts.list().map((t) => t.text);
  });
  afterEach(() => document.body.replaceChildren());

  function box<K extends 'input' | 'textarea'>(kind: K, max?: number): HTMLElementTagNameMap[K] {
    const el = document.createElement(kind);
    if (max) el.setAttribute('maxlength', String(max));
    document.body.append(el);
    return el;
  }
  /** Types or pastes as a browser does: the text is cut at the limit, then `input` is sent. */
  function type(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
    el.value = el.maxLength > 0 ? text.slice(0, el.maxLength) : text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function paste(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { getData: () => text } });
    el.dispatchEvent(e);
    type(el, el.value + text);
  }

  it('says that the end of a long paste was left out, and how much the box holds', () => {
    const el = box('input', 120);
    paste(el, 'x'.repeat(120));
    expect(said()).toEqual(['This box is full: it holds 120 characters.']);
    el.value = '';
    paste(el, 'x'.repeat(121));
    expect(said()).toContain('This box holds 120 characters, so the end of what you pasted was left out.');
  });
  it('says so for a short box too, but not when a paste fits', () => {
    const phone = box('input', 40);
    paste(phone, '0917 555 0100');
    paste(phone, ' or 0917 555 0101');
    expect(said()).toEqual([]);
    paste(phone, ' or 0917 555 0102');
    expect(said()).toEqual(['This box holds 40 characters, so the end of what you pasted was left out.']);
  });
  it('says so when a paste finds no room at all', () => {
    const phone = box('input', 13);
    phone.value = '0917 555 0100';
    paste(phone, '0917 555 0101');
    expect(said()).toEqual(['This box is full: it holds 13 characters. Nothing was pasted.']);
    expect(phone.value).toBe('0917 555 0100');
  });
  it('says a long box is full once while typing, and again only after some room was made', () => {
    const note = box('textarea', 4000);
    type(note, 'x'.repeat(3999));
    expect(said()).toEqual([]);
    type(note, 'x'.repeat(4000));
    expect(said()).toEqual(['This box is full: it holds 4,000 characters.']);
    const toasts = TestBed.inject(Toasts);
    toasts.dismiss(toasts.list()[0].id);
    type(note, 'x'.repeat(4000));
    expect(said()).toEqual([]);
    type(note, 'x'.repeat(10));
    type(note, 'x'.repeat(4000));
    expect(said()).toEqual(['This box is full: it holds 4,000 characters.']);
  });
  it('is silent in a short box filled to its end, and in a box with no limit', () => {
    type(box('input', 6), '123456');
    paste(box('textarea'), 'x'.repeat(9000));
    expect(said()).toEqual([]);
  });
});
