import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { distributionPhaseLabel } from '../core/relief-distribution-view';
import { ReliefSteps, reliefAppWord, reliefGuide, reliefNow, reliefProgress, reliefStageTone } from './relief-steps';

describe('Flow 3: the relief request stepper', () => {
  async function render(current: string, stage: string | null) {
    TestBed.configureTestingModule({ imports: [ReliefSteps], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ReliefSteps);
    fixture.componentRef.setInput('id', 'intake-1');
    fixture.componentRef.setInput('current', current);
    fixture.componentRef.setInput('stage', stage);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('marks the finished steps and opens only the steps the request has reached', () => {
    expect(reliefProgress('requested')).toEqual({ done: 0, reach: 0 });
    expect(reliefProgress('under_review')).toEqual({ done: 1, reach: 3 });
    expect(reliefProgress('approved')).toEqual({ done: 4, reach: 4 });
    expect(reliefProgress('received')).toEqual({ done: 5, reach: 4 });
    expect(reliefProgress('declined')).toEqual({ done: 4, reach: 3 });
    expect(reliefProgress(null)).toEqual({ done: 0, reach: 4 });
  });

  it('links the reached steps, names the current one, and leaves the hand-out as text before approval', async () => {
    const el = await render('coverage', 'under_review');
    const links = Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      '/sakuna/relief-and-logistics/needs/intake-1',
      '/sakuna/relief-and-logistics/needs/intake-1/assessment',
      '/sakuna/relief-and-logistics/needs/intake-1/decision',
    ]);
    expect(el.querySelector('[aria-current="step"]')?.textContent).toContain('Past relief');
    expect(el.querySelector('.later')?.textContent).toContain('Hand out');
  });

  it('opens the hand-out once the request is approved', async () => {
    const el = await render('decision', 'approved');
    expect(Array.from(el.querySelectorAll('a')).some((a) => a.getAttribute('href')?.endsWith('/physical'))).toBe(true);
    expect(el.querySelectorAll('li.done').length).toBe(4);
  });

  it('colours a status by where the request stands', () => {
    // Beginner-clear pass (22 Dec 2026): one colour per status word on every relief tab.
    expect(reliefStageTone('requested')).toBe('tone-blue');
    expect(reliefStageTone('under_review')).toBe('tone-blue');
    expect(reliefStageTone('waiting')).toBe('tone-gold');
    expect(reliefStageTone('approved')).toBe('tone-brand-soft');
    expect(reliefStageTone('reserved')).toBe('tone-brand');
    expect(reliefStageTone('received')).toBe('tone-green');
    expect(reliefStageTone('declined')).toBe('tone-rose');
  });

  it('Edge matrix U11 (25 Dec 2026): a released pack not yet recorded as received reads Being handed out, as the app has moved on too', () => {
    expect(distributionPhaseLabel('reserved')).toBe('Ready to hand out');
    for (const stage of ['released', 'in_transit', 'delivery_recorded'] as const)
      expect(distributionPhaseLabel(stage)).toBe('Being handed out');
    expect(distributionPhaseLabel('received')).toBe('Handed out');
  });
});

@Component({
  imports: [ReliefSteps],
  template: `<app-relief-steps id="intake-1" current="decision" stage="under_review"><button type="button">Reload request</button></app-relief-steps>`,
})
class StepsWithButton {}

describe('Owner (14 Dec 2026): the page’s buttons sit in the stepper’s row', () => {
  it('puts what the page passes in at the right end of the stepper row', async () => {
    TestBed.configureTestingModule({ imports: [StepsWithButton], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(StepsWithButton);
    fixture.detectChanges();
    await fixture.whenStable();
    const row = (fixture.nativeElement as HTMLElement).querySelector('.row') as HTMLElement;
    expect(row.querySelector('nav')).not.toBeNull();
    expect(row.querySelector('.end button')?.textContent).toBe('Reload request');
  });
});

describe('Flow 3 (16 Dec 2026): the steps bar says what to do and what the app shows', () => {
  async function render(current: string, stage: string | null, mapped: boolean | null) {
    TestBed.configureTestingModule({ imports: [ReliefSteps], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ReliefSteps);
    fixture.componentRef.setInput('id', 'intake-1');
    fixture.componentRef.setInput('current', current);
    fixture.componentRef.setInput('stage', stage);
    fixture.componentRef.setInput('mapped', mapped);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('keeps Past relief and Decision closed until a program is chosen, and tags Program as Now', async () => {
    expect(reliefProgress('under_review', false)).toEqual({ done: 1, reach: 1 });
    expect(reliefProgress('under_review', true)).toEqual({ done: 2, reach: 3 });
    const el = await render('request', 'under_review', false);
    expect(Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/relief-and-logistics/needs/intake-1/assessment',
    ]);
    expect(el.querySelector('li.now')?.textContent).toContain('What to give');
    expect(el.querySelector('.later')?.textContent).toContain('not yet: choose what to give first');
  });

  it("names the resident app's status under each step and in the guide line, in the app's words", async () => {
    expect(reliefNow('approved')).toBe('handout');
    expect(reliefAppWord('received')).toBe('Collected');
    // The app's own words (Milagros-Mobile stageLabel): a new request reads Sent, never Requested.
    expect(['requested', 'under_review', 'approved', 'reserved', 'released', 'waiting'].map(reliefAppWord)).toEqual([
      'Sent',
      'Under review',
      'Approved',
      'Ready to collect',
      'Being handed out',
      'Waiting',
    ]);
    const el = await render('decision', 'approved', true);
    const apps = Array.from(el.querySelectorAll('.app')).map((a) => a.textContent?.trim());
    expect(apps).toEqual(['app: Under review', 'app: Under review', 'app: Under review', 'app: Approved', 'app: Collected']);
    expect(el.querySelector('.guide')?.textContent).toContain('Next: step 5, Hand out');
    expect(el.querySelector('.appnow')?.textContent).toContain('Approved');
    expect(reliefGuide('handout', 'received')).toContain('Collected');
  });
});
