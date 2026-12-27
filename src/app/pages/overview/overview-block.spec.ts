import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../core/api-client';
import { BlockState, Source } from '../../core/overview';
import { OverviewBlock } from './overview-block';

/** DB-02 (OVERVIEW-SPEC §2): one spec per state, with the spec's exact copy. A denied block never shows a 0. */
const T0 = '2026-11-10T02:00:00.000Z';
const src = (status: Source<unknown>['status'], reasons: string[] = [], data: unknown = null): Source<unknown> => ({
  status,
  reasons,
  complete: status === 'available',
  checked_at: T0,
  data,
});

@Component({
  imports: [OverviewBlock],
  template: `<app-overview-block heading="Evacuation centers" subject="Evacuation center figures" [state]="state()" [source]="source()" [error]="error()"
    emptyText="No center has people checked in." [filteredOut]="filteredOut()" caption="Fullest first"><p class="figure">Present 0 of 120</p></app-overview-block>`,
})
class Host {
  readonly state = input<BlockState>('loading');
  readonly source = input<Source<unknown> | null>(null);
  readonly error = input<unknown>(undefined);
  readonly filteredOut = input(false);
}

function render(state: BlockState, source: Source<unknown> | null = null, error?: unknown, filteredOut = false) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(Host);
  f.componentRef.setInput('state', state);
  f.componentRef.setInput('source', source);
  f.componentRef.setInput('error', error);
  f.componentRef.setInput('filteredOut', filteredOut);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, text: el.textContent!.replace(/\s+/g, ' ').trim(), section: el.querySelector('section')! };
}

describe('DB-02 OverviewBlock: the seven states', () => {
  it('loading: names the block, busy, no figure', () => {
    const { el, text, section } = render('loading');
    expect(text).toContain('Loading evacuation centers…');
    expect(section.getAttribute('aria-busy')).toBe('true');
    expect(el.querySelector('[role="status"]')).not.toBeNull();
    expect(el.querySelector('.figure')).toBeNull();
  });
  it('ok: the figures, labeled by its h2', () => {
    const { el, section } = render('ok', src('available'));
    expect(el.querySelector('.figure')?.textContent).toBe('Present 0 of 120');
    expect(section.getAttribute('aria-labelledby')).toBe(el.querySelector('h2')!.id);
    expect(section.getAttribute('aria-busy')).toBeNull();
  });
  it('empty: the chart frame and the block\'s own sentence together, or "Your filters leave these out."', () => {
    const { el, text } = render('empty', src('available'));
    // GF-12 (decided 11 Nov 2026): the chart frame (here the projected figure) draws, with the sentence inside it.
    const body = el.querySelector('.body.empty')!;
    expect(body.querySelector('.figure')?.textContent).toBe('Present 0 of 120');
    expect(body.querySelector('.say[role="status"]')?.textContent?.trim()).toBe('No center has people checked in.');
    expect(text).toContain('No center has people checked in.');
    TestBed.resetTestingModule();
    expect(render('empty', src('available'), undefined, true).text).toContain('Your filters leave these out.');
  });
  it('denied: the sentence, never a 0 or a figure', () => {
    const { el, text } = render('denied', src('denied', ['NO_ACCESS']));
    expect(text).toContain('Evacuation center figures are not in your access.');
    expect(el.querySelector('.figure')).toBeNull();
    expect(text).not.toMatch(/\b0\b/);
    TestBed.resetTestingModule();
    expect(render('denied', src('denied', ['READINESS_CENTRE_UNASSIGNED'])).text).toContain(
      'Evacuation center figures are not shown: no center is assigned to you for readiness.',
    );
  });
  it('partial: the figures, a "Partial data" chip and the lower-bound note', () => {
    const { el, text } = render('partial', src('partial', ['SOME_CENTRES_UNKNOWN'], {}));
    expect(el.querySelector('.figure')).not.toBeNull();
    expect(el.querySelector('.pill.tone-gold')?.textContent).toBe('Partial data');
    expect(text).toContain(
      'Some records couldn’t be read, so the real numbers may be higher: some centers have no approved readiness yet.',
    );
  });
  it('unavailable: why, in words', () => {
    const { el, text } = render('unavailable', src('unavailable', ['ANALYTICS_LOCAL_LIMIT']));
    expect(text).toContain('Evacuation center figures are not available: too many matching records; choose a shorter date range.');
    expect(el.querySelector('.figure')).toBeNull();
  });
  it('error: an alert with the reason and Try again', () => {
    const { el, text } = render('error', null, new ApiError(503, 'UNAVAILABLE', 'down'));
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(text).toContain('Could not load evacuation center figures.');
    expect(el.querySelector('button')?.textContent).toContain('Try again');
    expect(el.querySelector('.figure')).toBeNull();
  });
});

@Component({
  imports: [OverviewBlock],
  template: `<app-overview-block heading="Waiting for verification" subject="Residents waiting" [state]="state()" emptyText="No one is waiting for verification."
    caption="By how long they have waited" aside="Now" [bareEmpty]="true" [link]="{ label: 'Open the verification queue', path: '/residents/verification-queue' }"><p class="figure">0 residents</p></app-overview-block>`,
})
class BareHost {
  readonly state = input<BlockState>('empty');
}

describe('UI review FE-10: a bare empty card', () => {
  const show = (state: BlockState) => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(BareHost);
    f.componentRef.setInput('state', state);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    return { el, text: el.textContent!.replace(/\s+/g, ' ').trim() };
  };
  it('says its empty sentence once, with its heading and link, and no zero figures', () => {
    const { el, text } = show('empty');
    expect(text).toBe('Waiting for verificationNo one is waiting for verification.Open the verification queue');
    expect(el.querySelector('.figure')).toBeNull();
  });
  it('shows its figures as before when there is something to count', () => {
    const { el, text } = show('ok');
    expect(el.querySelector('.figure')).not.toBeNull();
    expect(text).toContain('By how long they have waited');
  });
});
