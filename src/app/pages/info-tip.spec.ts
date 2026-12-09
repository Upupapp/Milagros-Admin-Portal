import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { InfoTip } from './info-tip';

@Component({
  imports: [InfoTip],
  template: `
    <label id="lab">Photos<app-info about="Photos"><p>Up to 10 photos.</p></app-info><input id="photos" aria-describedby="photos-c" /></label>
    <fieldset id="fs"><legend>Families and people<app-info about="Families and people"><p>Removing a family keeps its people.</p></app-info></legend></fieldset>
    <div class="named"><h2 id="h">Stock on hand</h2><app-info about="Stock on hand" for="far"><p>The bar is the free share.</p></app-info></div>
    <input id="far" />
    <button id="elsewhere" type="button">Elsewhere</button>
  `,
})
class Host {}

function setup() {
  TestBed.configureTestingModule({});
  const f = TestBed.createComponent(Host);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const tips = Array.from(el.querySelectorAll('app-info')) as HTMLElement[];
  const btn = (i: number) => tips[i].querySelector('.i') as HTMLElement;
  const bubble = (i: number) => tips[i].querySelector('.tip') as HTMLElement;
  const open = (i: number) => bubble(i).classList.contains('open');
  const tick = () => f.detectChanges();
  return { f, el, tips, btn, bubble, open, tick };
}

describe('the "i" info tip (round 6, one pattern for the portal)', () => {
  it('is an icon-only button named "About <name>", described by its words, which stay in the page while closed', () => {
    const { btn, bubble, open, f } = setup();
    expect(btn(0).textContent!.trim()).toBe('');
    expect(btn(0).querySelector('app-icon svg')).not.toBeNull();
    expect(btn(0).getAttribute('aria-label')).toBe('About Photos');
    expect(btn(0).getAttribute('role')).toBe('button');
    expect(btn(0).tabIndex).toBe(0);
    expect(btn(0).getAttribute('aria-describedby')).toBe(bubble(0).id);
    expect(bubble(0).getAttribute('role')).toBe('tooltip');
    expect(bubble(0).textContent).toContain('Up to 10 photos.');
    expect(open(0)).toBe(false);
    expect(btn(0).getAttribute('aria-expanded')).toBe('false');
    f.destroy();
  });

  it('describes the field it belongs to: the input of its label, the fieldset of its legend, or the one named by `for`', () => {
    const { el, bubble, f } = setup();
    // An existing description is kept.
    expect(el.querySelector('#photos')!.getAttribute('aria-describedby')).toBe('photos-c ' + bubble(0).id);
    expect(el.querySelector('#fs')!.getAttribute('aria-describedby')).toBe(bubble(1).id);
    expect(el.querySelector('#far')!.getAttribute('aria-describedby')).toBe(bubble(2).id);
    f.destroy();
    expect(el.querySelector('#photos')!.getAttribute('aria-describedby')).toBe('photos-c');
  });

  it('opens on hover and on keyboard focus, and closes when the pointer or focus leaves', () => {
    const { tips, btn, open, tick, f } = setup();
    tips[0].dispatchEvent(new MouseEvent('mouseenter'));
    tick();
    expect(open(0)).toBe(true);
    tips[0].dispatchEvent(new MouseEvent('mouseleave'));
    tick();
    expect(open(0)).toBe(false);
    btn(1).dispatchEvent(new FocusEvent('focus'));
    tick();
    expect(open(1)).toBe(true);
    expect(btn(1).getAttribute('aria-expanded')).toBe('true');
    btn(1).dispatchEvent(new FocusEvent('blur'));
    tick();
    expect(open(1)).toBe(false);
    f.destroy();
  });

  it('a tap pins it open; a second tap, Escape or a click elsewhere closes it; opening another closes the first', () => {
    const { el, btn, open, tick, f } = setup();
    btn(2).click();
    tick();
    expect(open(2)).toBe(true);
    btn(2).click();
    tick();
    expect(open(2)).toBe(false);
    btn(2).click();
    tick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    tick();
    expect(open(2)).toBe(false);
    btn(2).click();
    tick();
    (el.querySelector('#elsewhere') as HTMLButtonElement).click();
    tick();
    expect(open(2)).toBe(false);
    btn(2).click();
    tick();
    btn(1).click();
    tick();
    expect(open(2)).toBe(false);
    expect(open(1)).toBe(true);
    f.destroy();
  });

  it('Enter and Space work like a button; inside a label the input stays the label’s control', () => {
    const { el, btn, open, tick, f } = setup();
    btn(1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    tick();
    expect(open(1)).toBe(true);
    btn(1).dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    tick();
    expect(open(1)).toBe(false);
    expect((el.querySelector('#lab') as HTMLLabelElement).control).toBe(el.querySelector('#photos'));
    f.destroy();
  });

  it('inside a label, a click opens the tip and never focuses or clicks the input', () => {
    const { el, btn, bubble, open, tick, f } = setup();
    const input = el.querySelector('#photos') as HTMLInputElement;
    let clicked = 0;
    input.addEventListener('click', () => clicked++);
    btn(0).click();
    tick();
    expect(open(0)).toBe(true);
    bubble(0).querySelector('p')!.click();
    tick();
    expect(clicked).toBe(0);
    expect(document.activeElement).not.toBe(input);
    expect(open(0)).toBe(true);
    f.destroy();
  });

  it('flips to the left near the right edge and above near the bottom edge', () => {
    const { btn, bubble, tick, f } = setup();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const rect = (left: number, top: number) =>
      ({ left, right: left + 24, top, bottom: top + 24, width: 24, height: 24, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(bubble(0), 'offsetWidth', { configurable: true, value: 300 });
    Object.defineProperty(bubble(0), 'offsetHeight', { configurable: true, value: 120 });
    btn(0).getBoundingClientRect = () => rect(vw - 40, vh - 40);
    btn(0).click();
    tick();
    expect(bubble(0).classList.contains('flip-x')).toBe(true);
    expect(bubble(0).classList.contains('flip-y')).toBe(true);
    expect(parseInt(bubble(0).style.left, 10) + 300).toBeLessThanOrEqual(vw);
    expect(parseInt(bubble(0).style.top, 10) + 120).toBeLessThanOrEqual(vh);
    btn(0).click();
    tick();
    btn(0).getBoundingClientRect = () => rect(20, 20);
    btn(0).click();
    tick();
    expect(bubble(0).classList.contains('flip-x')).toBe(false);
    expect(bubble(0).classList.contains('flip-y')).toBe(false);
    expect(bubble(0).style.left).toBe('20px');
    expect(bubble(0).style.top).toBe('48px');
    f.destroy();
  });

  it('lands under the icon when a transformed card, not the window, is its frame', () => {
    const { btn, bubble, tick, f } = setup();
    const rect = (left: number, top: number) =>
      ({ left, right: left + 24, top, bottom: top + 24, width: 24, height: 24, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    // The card starts at 300,200, so style 0,0 shows at 300,200 and every value is read from there.
    bubble(0).getBoundingClientRect = () =>
      rect(300 + parseInt(bubble(0).style.left || '0', 10), 200 + parseInt(bubble(0).style.top || '0', 10));
    btn(0).getBoundingClientRect = () => rect(340, 260);
    btn(0).click();
    tick();
    expect(bubble(0).style.left).toBe('40px');
    expect(bubble(0).style.top).toBe('88px');
    f.destroy();
  });
});
