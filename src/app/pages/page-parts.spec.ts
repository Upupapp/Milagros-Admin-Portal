import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { until } from '../../testing/until';
import { PageParts } from './page-parts';

@Component({
  imports: [PageParts],
  template: `
    <app-page-parts label="Steps" [open]="open()">
      <p class="always">A note with no heading</p>
      <section class="card"><h2>Report</h2><p>The report</p></section>
      <form class="card"><h2>Validate</h2><input name="why" /></form>
      @if (third()) { <section class="card"><h2>History</h2>@if (problem()) { <p role="alert">Could not load the history.</p> }</section> }
    </app-page-parts>
  `,
})
class Host {
  readonly open = signal('');
  readonly third = signal(true);
  readonly problem = signal(false);
}

/** QA-04 M8: a long page shows its parts one at a time, keeps every field, and never hides an alert. */
describe('PageParts', () => {
  const setup = async (open = '') => {
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(Host);
    f.componentInstance.open.set(open);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const steps = () => Array.from(el.querySelectorAll<HTMLAnchorElement>('nav.steps a')).map((a) => a.textContent!.trim());
    const shown = () =>
      Array.from(el.querySelectorAll<HTMLElement>('.card'))
        .filter((c) => c.style.display !== 'none')
        .map((c) => c.querySelector('h2')!.textContent);
    await until(
      () => steps().length > 0,
      () => f.detectChanges(),
    );
    return { f, el, steps, shown };
  };

  it('names a step after each heading, shows one at a time with Back and Next, and keeps hidden fields in the page', async () => {
    const { f, el, steps, shown } = await setup();
    expect(steps()).toEqual(['1Report', '2Validate', '3History']);
    expect(shown()).toEqual(['Report']);
    expect((el.querySelector('.always') as HTMLElement).style.display).toBe('');
    expect(el.querySelector('input[name=why]')).not.toBeNull();
    const next = Array.from(el.querySelectorAll<HTMLAnchorElement>('.pager a')).find((a) => a.textContent!.startsWith('Next'))!;
    expect(next.textContent!.trim()).toBe('Next: Validate');
    next.click();
    f.detectChanges();
    expect(shown()).toEqual(['Validate']);
    expect(el.querySelector('.pager')!.textContent).toContain('Back: Report');
    expect(el.querySelector('.pager')!.textContent).toContain('Step 2 of 3');
  });

  it('S7 (25 Dec 2026): Space works a step control, and Next, Back and a step take the focus to the heading they open', async () => {
    const { f, el, shown } = await setup();
    document.body.appendChild(el);
    // Nothing takes the focus while the page opens.
    expect(el.contains(document.activeElement)).toBe(false);
    const control = (name: string) =>
      Array.from(el.querySelectorAll<HTMLAnchorElement>('a[role="button"]')).find((a) => a.textContent!.includes(name))!;
    const press = (name: string) => {
      const e = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      control(name).dispatchEvent(e);
      f.detectChanges();
      return e;
    };
    expect(press('Next: Validate').defaultPrevented).toBe(true);
    expect(shown()).toEqual(['Validate']);
    expect(document.activeElement?.textContent).toBe('Validate');
    press('Back: Report');
    expect(shown()).toEqual(['Report']);
    expect(document.activeElement?.textContent).toBe('Report');
    // Space in a field is only a space.
    press('Next: Validate');
    const typed = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    el.querySelector('input[name=why]')!.dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(false);
    expect(shown()).toEqual(['Validate']);
    el.remove();
  });

  it("opens on the page's main step, and an alert in a hidden step brings it forward", async () => {
    const { f, shown } = await setup('Validate');
    await until(
      () => shown()[0] === 'Validate',
      () => f.detectChanges(),
    );
    f.componentInstance.problem.set(true);
    f.detectChanges();
    await until(
      () => shown()[0] === 'History',
      () => f.detectChanges(),
    );
  });

  it('follows a step that goes away', async () => {
    const { f, el, steps } = await setup();
    f.componentInstance.third.set(false);
    f.detectChanges();
    await until(
      () => steps().length === 2,
      () => f.detectChanges(),
    );
    expect(el.querySelector('nav.steps')).not.toBeNull();
  });

  it('asks before leaving a step: going on waits for a yes, going back does not', async () => {
    @Component({
      imports: [PageParts],
      template: `<app-page-parts [leave]="leave"><section><h2>One</h2></section><section><h2>Two</h2></section></app-page-parts>`,
    })
    class Asks {
      answer = false;
      readonly asked: boolean[] = [];
      readonly leave = async (forward: boolean) => {
        this.asked.push(forward);
        return this.answer;
      };
    }
    TestBed.configureTestingModule({});
    const f = TestBed.createComponent(Asks),
      el = f.nativeElement as HTMLElement;
    const on = () => el.querySelector('.steps .on')?.textContent?.trim();
    const press = async (word: string) => {
      const n = f.componentInstance.asked.length;
      Array.from(el.querySelectorAll<HTMLAnchorElement>('.pager a'))
        .find((a) => a.textContent!.startsWith(word))!
        .click();
      await until(() => f.componentInstance.asked.length > n);
      await f.whenStable();
      f.detectChanges();
    };
    await until(
      () => !!on(),
      () => f.detectChanges(),
    );
    await press('Next');
    expect(on()).toBe('1One');
    f.componentInstance.answer = true;
    await press('Next');
    await until(
      () => on() === '2Two',
      () => f.detectChanges(),
    );
    f.componentInstance.answer = false;
    await press('Back');
    await until(
      () => on() === '1One',
      () => f.detectChanges(),
    );
    expect(f.componentInstance.asked).toEqual([true, true, false]);
  });

  it("wide: ticks the finished steps, shows only Back, a note and Next, and puts the page's own buttons at the ends", async () => {
    @Component({
      imports: [PageParts],
      template: `<app-page-parts label="Steps" [wide]="true" (shown)="at = $event">
        <section class="card"><h2>One</h2></section><section class="card"><h2>Two</h2></section>
        <button pagerFirst>Save draft</button><span pagerNote>Saved</span><button pagerLast>Send</button>
      </app-page-parts>`,
    })
    class Wide {
      at = '';
    }
    const f = TestBed.createComponent(Wide),
      el = f.nativeElement as HTMLElement,
      pager = () => el.querySelector('.pager')!.textContent!.replace(/\s+/g, ' ').trim();
    await until(
      () => !!el.querySelector('.steps.full'),
      () => f.detectChanges(),
    );
    expect(pager()).toBe('Save draftSavedNext: Two');
    el.querySelector<HTMLAnchorElement>('.pager a')!.click();
    await until(
      () => f.componentInstance.at === 'Two',
      () => f.detectChanges(),
    );
    expect(pager()).toBe('BackSavedSend');
    expect(el.querySelectorAll('.steps .done app-icon')).toHaveLength(1);
  });
});
