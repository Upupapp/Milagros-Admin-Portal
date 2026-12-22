import { CUSTOM_ELEMENTS_SCHEMA, Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PAGE_GUIDES } from '../core/page-guides';
import { PageGuide } from './page-guide';

// Kim (23 Dec 2026): an "i" beside each banner title opens a short tutorial, a few lines per step with Next and Back;
// a step about one part of the page points at it, and a general step opens beside the "i".

describe('page tutorials', () => {
  it('keep every step short, and start each tutorial with a general step', () => {
    for (const [page, steps] of Object.entries(PAGE_GUIDES)) {
      expect(page.startsWith('/'), page).toBe(false);
      expect(steps.length, page).toBeGreaterThanOrEqual(2);
      expect(steps.length, page).toBeLessThanOrEqual(6);
      expect(steps[0].target, page + ' step 1').toBeUndefined();
      for (const s of steps) {
        expect(s.title.length, page + ': ' + s.title).toBeLessThanOrEqual(32);
        expect(s.body.split(/\s+/).length, page + ': ' + s.title).toBeLessThanOrEqual(40);
      }
    }
  });

  it('cover the most used pages first', () => {
    for (const page of [
      'dashboard/overview',
      'dashboard/my-work-queue',
      'residents/resident-registry',
      'residents/verification-queue',
      'dokyu/request-queue',
      'tulong/applications',
      'sakuna/incident-reports',
      'payments/transactions',
      'support/problem-reports',
    ])
      expect(PAGE_GUIDES[page]?.length, page).toBeGreaterThan(0);
  });
});

@Component({
  imports: [PageGuide],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <button id="i" type="button" (click)="guide().show($event.currentTarget)">i</button>
    <app-live-work-queue><div class="ntabs" style="display: block; height: 40px">Tabs</div></app-live-work-queue>
    <app-page-guide [page]="'dashboard/my-work-queue'" [title]="'My notifications'" />
  `,
})
class Host {
  readonly guide = viewChild.required(PageGuide);
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('PageGuide', () => {
  it('opens at step 1, moves with Next and Back, and closes with Escape back to the "i"', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const i = el.querySelector<HTMLButtonElement>('#i')!;
    i.focus();
    i.click();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const box = () => el.querySelector('[role=dialog]');
    expect(box()?.querySelector('h2')?.textContent).toBe(PAGE_GUIDES['dashboard/my-work-queue'][0].title);
    expect(box()?.textContent).toContain('Step 1 of 5');
    // A general step points at the "i".
    expect(box()?.getAttribute('data-side')).not.toBe('none');
    expect(Array.from(box()!.querySelectorAll('button')).map((b) => b.textContent?.trim())).not.toContain('Back');

    Array.from(box()!.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Next')!
      .click();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    expect(box()?.querySelector('h2')?.textContent).toBe('Two tabs');
    expect(box()?.textContent).toContain('Step 2 of 5');
    // Where it points needs a real layout; the page screenshots check that (jsdom draws nothing).
    expect(el.querySelector('.hole')).not.toBeNull();

    Array.from(box()!.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Back')!
      .click();
    fixture.detectChanges();
    await settle();
    expect(box()?.textContent).toContain('Step 1 of 5');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(i);
  });

  it('ends with Done instead of Next', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    el.querySelector<HTMLButtonElement>('#i')!.click();
    fixture.detectChanges();
    await settle();
    for (let s = 1; s < 5; s++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      fixture.detectChanges();
      await settle();
    }
    fixture.detectChanges();
    const labels = Array.from(el.querySelectorAll('[role=dialog] button')).map((b) => b.textContent?.trim());
    expect(labels).toContain('Done');
    expect(labels).not.toContain('Next');
  });
});
