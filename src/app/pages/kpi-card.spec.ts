import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { KpiCard } from './kpi-card';

/** The text nodes in order, one space apart (how the card reads, word by word). */
function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/** Option B key-figure card (owner, 24 Nov 2026): the change chip, the chart's empty state and the two-line explanation. */
function render(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(KpiCard);
  f.componentRef.setInput('label', 'Waiting for verification');
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, text: words(el) };
}

describe('KpiCard: the change chip', () => {
  it('shows the arrow and amount, and gives screen readers and the tooltip the words', () => {
    const { el, text } = render({ value: '6', delta: { text: '↑ 6', words: 'Up 6 on the previous 7 days', tone: 'rose' } });
    const chg = el.querySelector('.chg')!;
    expect(chg.classList.contains('rose')).toBe(true);
    expect(chg.getAttribute('title')).toBe('Up 6 on the previous 7 days');
    expect(chg.querySelector('[aria-hidden="true"]')!.textContent).toBe('↑ 6');
    expect(chg.querySelector('.sr-only')!.textContent).toBe('Up 6 on the previous 7 days');
    // On the figure's line, right after it.
    expect(chg.parentElement!.classList.contains('num')).toBe(true);
    expect(text).toBe('Waiting for verification 6 ↑ 6 Up 6 on the previous 7 days');
  });

  it('says "No change" in slate, plain text with no hidden words', () => {
    const { el } = render({ value: '0', delta: { text: 'No change', tone: 'slate' } });
    const chg = el.querySelector('.chg')!;
    expect(chg.classList.contains('slate')).toBe(true);
    expect(chg.textContent!.trim()).toBe('No change');
    expect(chg.querySelector('.sr-only')).toBeNull();
  });

  it('draws no chip without a change', () => {
    expect(render({ value: '3' }).el.querySelector('.chg')).toBeNull();
  });
});

describe('KpiCard: the chart', () => {
  it('draws a line, a soft area and the latest point, named by its first and last values', () => {
    const { el } = render({ value: '26', series: [1, 2, 4, 7, 26] });
    const svg = el.querySelector('app-kpi-chart svg')!;
    expect(svg.classList.contains('empty')).toBe(false);
    expect(svg.querySelectorAll('.line')).toHaveLength(1);
    expect(svg.querySelectorAll('.area')).toHaveLength(1);
    expect(svg.querySelector('.line')!.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expect(el.querySelectorAll('app-kpi-chart .dot')).toHaveLength(1);
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Trend over the range: from 1 to 26');
  });

  // Designer, 10 Dec 2026: the dot was pulled in from the card's edge while the line ran on, so it sat off the line.
  it('puts the latest-point dot on the end of the line, in the same box as the line, and runs the shading on to the edge', () => {
    const { el } = render({ value: '0', series: [0, 0, 5, 0] });
    const plot = el.querySelector('app-kpi-chart .plot')!;
    const dot = plot.querySelector<HTMLElement>(':scope > .dot')!;
    expect(dot).not.toBeNull();
    expect(plot.querySelector(':scope > svg .line')).not.toBeNull();
    expect(dot.style.left).toBe('100%');
    expect(dot.style.top).toBe('90%');
    expect(plot.querySelector('.line')!.getAttribute('d')!.endsWith('100.00 90.00')).toBe(true);
    expect(plot.querySelector('.area')!.getAttribute('d')).toContain('L150 90.00 L150 100');
  });

  it('keeps the page’s own accessible name for the chart', () => {
    const { el } = render({ series: [3, 5], chartLabel: 'Open requests, day by day: 3 on 5 Nov to 5 on 6 Nov, highest 5' });
    expect(el.querySelector('app-kpi-chart svg')!.getAttribute('aria-label')).toBe(
      'Open requests, day by day: 3 on 5 Nov to 5 on 6 Nov, highest 5',
    );
  });

  it('with no series, or too few points, is a faint dashed line at the flat line’s height, with no dot', () => {
    for (const series of [[], null, [4], [null, 4, null]]) {
      const { el } = render({ value: '0', series });
      const svg = el.querySelector('app-kpi-chart svg')!;
      expect(svg.classList.contains('empty')).toBe(true);
      expect(svg.querySelector('.line')).toBeNull();
      expect(svg.querySelector('.none')!.getAttribute('d')).toBe('M0 74 L150 74');
      expect(el.querySelector('app-kpi-chart .dot')).toBeNull();
      expect(el.querySelector('app-kpi-chart .why')).toBeNull();
      TestBed.resetTestingModule();
    }
    // A flat series sits on the same line, so the charts in a row line up.
    const flat = render({ series: [0, 0, 0] })
      .el.querySelector('app-kpi-chart .line')!
      .getAttribute('d')!;
    expect(flat.startsWith('M0.00 74.00')).toBe(true);
  });

  it('says the page’s short reason over the empty line when it has one', () => {
    const { el } = render({ series: [], emptyText: 'Needs more verified cases' });
    expect(el.querySelector('app-kpi-chart .why')!.textContent).toBe('Needs more verified cases');
  });

  it('has no chart area at all when the card is too short for one', () => {
    const { el } = render({ chart: false });
    expect(el.querySelector('app-kpi-chart')).toBeNull();
    expect(el.querySelector('.kc')!.classList.contains('nochart')).toBe(true);
  });
});

describe('KpiCard: the explanation', () => {
  const long = 'Opened by the resident at least once · Recorded since 12 Nov 2026 · 2 not recorded on the older app';

  it('is clamped to two lines on screen, with the whole text in the page and in the tooltip', () => {
    const { el } = render({ value: '0', note: long });
    const sub = el.querySelector('.sub')!;
    expect(sub.textContent).toBe(long);
    expect(sub.getAttribute('title')).toBe(long);
    expect(sub.getAttribute('aria-hidden')).toBeNull();
    const css = ((KpiCard as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles ?? []).join('\n');
    expect(css).toMatch(/\.sub\[[^\]]+\]\s*\{[^}]*-webkit-line-clamp:\s*2/);
  });

  it('leaves one line for the tags under it, and the tags stay in the page', () => {
    const { el, text } = render({ value: '₱155.00', note: 'Paid, net of refunds', tags: [{ text: 'Test payments', tone: 'tone-slate' }] });
    expect(el.querySelector('.sub')!.classList.contains('one')).toBe(true);
    expect(el.querySelector('.tags .tg.tone-slate')!.textContent).toBe('Test payments');
    expect(text).toBe('Waiting for verification ₱155.00 Paid, net of refunds Test payments');
  });
});

describe('KpiCard: words and links', () => {
  it('shows a figure in words smaller, and a state in the figure’s place', () => {
    expect(render({ value: 'Under 1 hour', words: true }).el.querySelector('.val.words')!.getAttribute('title')).toBe('Under 1 hour');
    TestBed.resetTestingModule();
    const { el } = render({ value: '5', say: 'Too few cases to measure' });
    expect(el.querySelector('.val')).toBeNull();
    expect(el.querySelector('.say')!.textContent).toBe('Too few cases to measure');
  });

  it('is a link only when it leads somewhere, and says where for screen readers', () => {
    const { el } = render({ value: '6', link: '/residents/verification-queue', linkWords: 'Open verification queue' });
    const a = el.querySelector('a.kc')!;
    expect(a.getAttribute('href')).toBe('/residents/verification-queue');
    expect(a.textContent).toContain('Open verification queue');
    TestBed.resetTestingModule();
    expect(render({ value: '6' }).el.querySelector('a')).toBeNull();
  });

  it('takes its tone from the icon tone', () => {
    expect(render({ tone: 'tone-gold' }).el.style.getPropertyValue('--kpi-tone')).toBe('var(--gold)');
  });
});
