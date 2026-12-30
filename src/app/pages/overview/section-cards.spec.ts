import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { Mini, SectionCard, SectionCards } from './section-cards';

/** One card with this small chart; true when the chart is drawn. */
function drawn(mini: Mini | null): boolean {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(SectionCards);
  const card: SectionCard = { key: 'k', title: 'Sample section', icon: 'list', path: '/sample', value: '3', sub: 'Sample line', mini };
  f.componentRef.setInput('cards', [card]);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  // The figure and its line are always there, with or without a chart.
  expect(el.querySelector('.v')!.textContent).toBe('3');
  expect(el.querySelector('.sub')!.textContent).toBe('Sample line');
  const has = !!el.querySelector('.mini');
  TestBed.resetTestingModule();
  return has;
}

describe('SectionCards: a small chart with nothing in it is not drawn (30 Dec 2026)', () => {
  const part = (value: number) => ({ label: 'Sample', value, tone: 'var(--rose)' });
  it('leaves out a bar of 0, columns of 0 and a line without a figure', () => {
    expect(drawn(null)).toBe(false);
    expect(drawn({ kind: 'progress', share: 0, tone: 'var(--gold)' })).toBe(false);
    expect(drawn({ kind: 'progress', share: null, tone: 'var(--gold)' })).toBe(false);
    expect(drawn({ kind: 'segments', parts: [part(0), part(0)] })).toBe(false);
    expect(drawn({ kind: 'columns', values: [0, null, 0] })).toBe(false);
    expect(drawn({ kind: 'spark', points: [null, 0], tone: 'var(--brand)' })).toBe(false);
  });
  it('draws each as soon as there is something in it', () => {
    expect(drawn({ kind: 'progress', share: 0.01, tone: 'var(--gold)' })).toBe(true);
    expect(drawn({ kind: 'segments', parts: [part(0), part(1)] })).toBe(true);
    expect(drawn({ kind: 'columns', values: [0, 1, 0] })).toBe(true);
    expect(drawn({ kind: 'spark', points: [null, 2], tone: 'var(--brand)' })).toBe(true);
  });
});
