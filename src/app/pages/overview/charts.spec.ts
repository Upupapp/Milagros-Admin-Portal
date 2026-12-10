import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import {
  DivergingColumns,
  DonutChart,
  Dumbbell,
  Funnel,
  Heatmap,
  Histogram,
  LabelBars,
  LineChart,
  Lollipop,
  MiniColumns,
  PairedBars,
  Pictogram,
  ProgressBar,
  Pyramid,
  RingGauge,
  SegmentBar,
  SemiGauge,
  Sparkline,
  StackedArea,
  StackedColumns,
  Stepper,
  Waffle,
  iconScale,
  largestRemainder,
  niceRange,
  niceTicks,
  shareText,
} from './charts';
import { CLOSE_WORKING_DAYS, OCCUPANCY_BANDS, occupancyBand, pickupBand, targetBand, verifyBand } from './bands';
import { PLAIN_CHANGE_BELOW, changeInWords, compareWords } from '../../core/overview';

/** GF-01: each chart of the kit for a fixed input (marks, labels, aria sentence) and for a zero input (the frame still draws). */
function words(el: Node) {
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
function render<T>(c: Type<T>, inputs: Record<string, unknown>) {
  const f = TestBed.createComponent(c);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, text: words(el), aria: (sel = '[role="img"]') => el.querySelector(sel)?.getAttribute('aria-label') ?? '' };
}
const tones = (el: Element, sel: string) =>
  Array.from(el.querySelectorAll<HTMLElement | SVGElement>(sel)).map(
    (x) => (x as HTMLElement).style.fill || (x as HTMLElement).style.background || (x as HTMLElement).style.backgroundColor,
  );

describe('GF-01 helpers', () => {
  it('nice ticks reach the largest value in whole steps, and an empty series still has a scale', () => {
    expect(niceTicks(20, 2)).toEqual([0, 10, 20]);
    expect(niceTicks(80, 3)).toEqual([0, 30, 60, 90]);
    expect(niceTicks(0, 2)).toEqual([0, 1, 2]);
    expect(niceRange(9000, 10359, 3)).toEqual([9000, 9500, 10000, 10500]);
  });
  it('largest remainder adds up to 100 and keeps order on ties', () => {
    expect(largestRemainder([1, 1, 1])).toEqual([34, 33, 33]);
    expect(largestRemainder([68, 14, 12, 6]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(largestRemainder([0, 0])).toEqual([0, 0]);
  });
  it('the pictogram scale is 1, 10 or 100 people per icon', () => {
    expect([iconScale(12), iconScale(166), iconScale(1500)]).toEqual([1, 10, 100]);
  });
});

describe('GF-01 minis', () => {
  it('Sparkline: a line, an area and an end dot in the given tone; nothing at all without a series (no fake line)', () => {
    const r = render(Sparkline, { points: [3, 5, null, 4, 8], tone: 'var(--rose)', label: 'Open, day by day' });
    expect(r.el.querySelectorAll('path[fill="none"]').length).toBe(2); // split at the gap
    expect(r.el.querySelectorAll('circle').length).toBe(1);
    expect(r.aria()).toBe('Open, day by day');
    // QA5-03: a known value between two gaps (a median between days with too few cases) is a dot, never dropped.
    const lone = render(Sparkline, { points: [4, null, 5, null, 6], tone: 'var(--brand)', label: 'x' });
    expect(lone.el.querySelectorAll('circle.lone').length).toBe(2);
    expect(lone.el.querySelectorAll('circle').length).toBe(3);
    const e = render(Sparkline, { points: [] });
    expect(e.el.querySelector('svg')).toBeNull();
    expect(e.el.querySelector('.slot')).not.toBeNull();
  });
  it('MiniColumns: one column per value, the peak highlighted; zeros draw only the baseline', () => {
    const r = render(MiniColumns, { values: [2, 5, 3] });
    const rects = Array.from(r.el.querySelectorAll('rect')) as unknown as SVGElement[];
    expect(rects.length).toBe(3);
    expect(rects.map((x) => (x as unknown as HTMLElement).style.fill)).toEqual([
      'var(--brand-300)',
      'var(--brand-700)',
      'var(--brand-300)',
    ]);
    // QA5-13: a day with no figure is no column, not a 0.
    expect(render(MiniColumns, { values: [2, null, 3] }).el.querySelectorAll('rect').length).toBe(2);
    const z = render(MiniColumns, { values: [0, 0, 0] });
    expect(z.el.querySelectorAll('rect').length).toBe(0);
    expect(z.el.querySelector('line')).not.toBeNull();
  });
  it('ProgressBar, RingGauge and SemiGauge show their share; zero draws the track only', () => {
    expect(render(ProgressBar, { share: 0.74, tone: 'var(--gold)', label: 'Used 74%' }).aria()).toBe('Used 74%');
    expect(render(ProgressBar, { share: 0 }).el.querySelector('.f')).toBeNull();
    const ring = render(RingGauge, { share: 1 });
    expect(ring.text).toBe('100%');
    expect(ring.el.querySelectorAll('circle').length).toBe(2);
    expect(render(RingGauge, { share: 0 }).el.querySelectorAll('circle').length).toBe(1);
    const g = render(SemiGauge, { share: 0.7, label: 'Days reconciled: 21 of 30' });
    expect(g.text).toBe('70%');
    expect(g.aria()).toBe('Days reconciled: 21 of 30');
    expect(render(SemiGauge, { share: 0 }).el.querySelectorAll('path').length).toBe(1);
    // QA5-12: nothing to measure draws the track only, with no percent.
    const none = render(SemiGauge, { share: null, label: 'None to measure' });
    expect(none.el.querySelectorAll('path').length).toBe(1);
    expect(none.text).toBe('');
  });
  it('SegmentBar: one part per non-zero value with its label inside, the sentence and a hidden table', () => {
    const r = render(SegmentBar, {
      name: 'Waiting',
      inside: true,
      segments: [
        { label: 'Today', value: 96, tone: 'var(--brand)' },
        { label: '1 day', value: 104, tone: 'var(--gold)' },
        { label: '2 days or more', value: 0, tone: 'var(--rose)' },
      ],
    });
    expect(r.el.querySelectorAll('.seg').length).toBe(2);
    expect(r.aria()).toBe('Waiting: Today 96, 1 day 104, 2 days or more 0');
    expect(r.el.querySelector('.sr-only > table')).not.toBeNull();
    expect(render(SegmentBar, { segments: [] }).el.querySelector('.seg.empty')).not.toBeNull();
  });
});

describe('GF-01 parts of a whole', () => {
  it('DonutChart: an arc per part in its own tone, the total in the middle, shares that add up to 100', () => {
    const r = render(DonutChart, {
      name: 'Open work',
      unit: 'open items',
      showPct: true,
      parts: [
        { key: 'd', label: 'Dokyu', value: 373, tone: 'var(--brand)' },
        { key: 'v', label: 'Verification', value: 256, tone: 'var(--gold-600)' },
        { key: 't', label: 'Tulong', value: 171, tone: 'var(--processing)' },
      ],
    });
    expect(
      Array.from(r.el.querySelectorAll('circle'))
        .map((c) => (c as unknown as HTMLElement).style.stroke)
        .filter(Boolean),
    ).toEqual(['var(--brand)', 'var(--gold-600)', 'var(--processing)']);
    expect(r.el.querySelector('.tot')?.textContent).toBe('800');
    expect(r.aria()).toBe('Open work: Dokyu 373, Verification 256, Tulong 171, 800 open items in all');
    expect(r.text).toContain('Dokyu 373 47%');
    const z = render(DonutChart, { parts: [], unit: 'open items' });
    expect(z.el.querySelector('.tot')?.textContent).toBe('0');
    expect(z.el.querySelectorAll('circle').length).toBe(1);
  });
  it("Waffle: 100 squares in the parts' tones by largest remainder; the legend prints the real counts", () => {
    const r = render(Waffle, {
      name: 'Applications',
      parts: [
        { label: 'Approved', value: 68, tone: 'var(--green)' },
        { label: 'Rejected', value: 6, tone: 'var(--rose)' },
      ],
    });
    const sq = Array.from(r.el.querySelectorAll('.wf span')) as HTMLElement[];
    expect(sq.length).toBe(100);
    expect(sq.filter((s) => s.style.background === 'var(--green)').length).toBe(92);
    expect(r.text).toContain('Approved 68');
    expect(r.aria()).toContain('out of 74 applications, Approved 68 (92 in 100), Rejected 6 (8 in 100)');
    expect(
      (Array.from(render(Waffle, { parts: [] }).el.querySelectorAll('.wf span')) as HTMLElement[]).every(
        (s) => s.style.background === 'var(--slate-50)',
      ),
    ).toBe(true);
  });
  it('Pictogram: icons at the scale with a partial last icon, "of N approved"', () => {
    const r = render(Pictogram, {
      name: 'Who received',
      rows: [
        { label: 'Senior Citizen', value: 166, tone: 'var(--brand)', text: 'of 437 approved' },
        { label: 'Solo Parent', value: 0, tone: 'var(--processing)' },
      ],
    });
    expect(r.text).toContain('= 10 people');
    expect(r.el.querySelectorAll('li')[0].querySelectorAll('.icons svg').length).toBe(17);
    expect(r.el.querySelectorAll('clipPath').length).toBe(1);
    expect(r.text).toContain('Solo Parent 0');
    expect(r.text).toContain('None');
  });
  it('LabelBars: label and value, then a bar in the row tone', () => {
    const r = render(LabelBars, {
      rows: [
        { key: 's', label: 'Submitted', value: 120, tone: 'var(--slate)' },
        { key: 'r', label: 'Released this week', value: 0, tone: 'var(--brand)' },
      ],
    });
    expect(r.text).toBe('Submitted 120 Released this week 0');
    expect(tones(r.el, '.tr span')).toEqual(['var(--slate)']);
  });
});

describe('GF-01 columns, lines and areas', () => {
  const cols = [
    { label: '4 Nov', parts: [5, 2] },
    { label: '5 Nov', parts: [16, 4] },
    { label: '6 Nov', parts: [3, 0] },
  ];
  it("StackedColumns: layers stacked in their tones, the total over each column, the peak's base layer highlighted, gridlines", () => {
    const r = render(StackedColumns, {
      name: 'Incident reports per day',
      columns: cols,
      layers: [
        { name: 'Command', tone: 'var(--brand)' },
        { name: 'Older app', tone: 'var(--brand-300)' },
      ],
    });
    expect(Array.from(r.el.querySelectorAll('text.vl')).map((t) => t.textContent)).toEqual(['7', '20', '3']);
    // The marks only: the hover strips and the highlight band (9 Dec 2026) are rects too.
    const rects = Array.from(r.el.querySelectorAll('g.mk rect')) as unknown as HTMLElement[];
    expect(rects.map((x) => x.style.fill)).toEqual([
      'var(--brand)',
      'var(--brand-300)',
      'var(--brand-700)',
      'var(--brand-300)',
      'var(--brand)',
    ]);
    expect(Array.from(r.el.querySelectorAll('text.yl')).map((t) => t.textContent)).toEqual(['0', '10', '20']);
    expect(r.aria()).toBe('Incident reports per day: 30 reports (Command 24, Older app 6), the most on 5 Nov with 20.');
    expect(r.el.querySelector('table')!.parentElement!.classList.contains('sr-only')).toBe(true);
    expect(
      render(StackedColumns, { columns: cols, table: true }).el.querySelector('table')!.parentElement!.classList.contains('sr-only'),
    ).toBe(false);
    const z = render(StackedColumns, {
      columns: [
        { label: '4 Nov', parts: [0] },
        { label: '5 Nov', parts: [0] },
      ],
    });
    expect(z.el.querySelectorAll('g.mk rect').length).toBe(0);
    expect(Array.from(z.el.querySelectorAll('text.vl')).map((t) => t.textContent)).toEqual(['0', '0']);
    expect(z.el.querySelectorAll('line.gl').length).toBe(3);
  });
  it('DivergingColumns: in above the zero line, out below, the signed net over each day', () => {
    const r = render(DivergingColumns, {
      name: 'Evacuee movements',
      columns: [
        { label: '4 Nov', up: [30, 4], down: [0, 0] },
        { label: '5 Nov', up: [2, 0], down: [20, 4] },
      ],
      upLayers: [
        { name: 'Arrived', tone: 'var(--brand)' },
        { name: 'Transfer in', tone: 'var(--brand-300)' },
      ],
      downLayers: [
        { name: 'Checked out', tone: 'var(--gold-600)' },
        { name: 'Transfer out', tone: 'var(--gold-300)' },
      ],
    });
    expect(Array.from(r.el.querySelectorAll('text.vl')).map((t) => t.textContent)).toEqual(['+34', '−22']);
    expect(r.aria()).toBe('Evacuee movements: 36 people in, 24 out, net +12.');
    expect(r.el.querySelector('line.zero')).not.toBeNull();
  });
  it('LineChart: a path per series, an area where asked, the end ring with its label, weekday labels; a gap stays a gap', () => {
    const r = render(LineChart, {
      name: 'Requests this week',
      labels: ['Mon', 'Tue', 'Wed'],
      series: [
        {
          name: 'Dokyu',
          tone: 'var(--brand)',
          values: [52, 70, 58],
          area: 'var(--brand-100)',
          areaOpacity: 0.6,
          end: 'ring',
          endLabel: '58',
        },
        { name: 'Tulong', tone: 'var(--gold-600)', values: [30, null, 29] },
      ],
    });
    expect(r.el.querySelectorAll('path[fill="none"]').length).toBe(3);
    // The area fades from the series' tone to nothing at the base, through the chart's own gradient.
    const areas = r.el.querySelectorAll('path[fill^="url(#line-fill-"]');
    expect(areas.length).toBe(1);
    const id = areas[0].getAttribute('fill')!.slice(5, -1);
    expect(r.el.querySelector('linearGradient#' + id)).not.toBeNull();
    expect(r.el.querySelector('circle.ring')).not.toBeNull();
    expect(Array.from(r.el.querySelectorAll('text.xl')).map((t) => t.textContent)).toEqual(['Mon', 'Tue', 'Wed']);
    expect(r.aria()).toBe('Requests this week: Dokyu from 52 to 58, highest 70; Tulong from 30 to 29, highest 30.');
    expect(r.text).toContain('Not recorded');
    const z = render(LineChart, { labels: ['Mon'], series: [{ name: 'Dokyu', tone: 'var(--brand)', values: [0] }] });
    expect(z.el.querySelectorAll('line.gl').length).toBeGreaterThan(1);
  });
  it('StackedArea: a band per layer, the day totals and a table', () => {
    const r = render(StackedArea, {
      name: 'Collections by method',
      labels: ['Mon', 'Tue'],
      layers: [
        { name: 'GCash', tone: 'var(--brand-700)', values: [100, 200] },
        { name: 'Onsite', tone: 'var(--gold)', values: [50, 0] },
      ],
    });
    expect(r.el.querySelectorAll('path').length).toBe(2);
    expect(r.aria()).toBe('Collections by method: GCash 300, Onsite 50.');
    expect(r.text).toContain('Mon 100 50 150');
  });
  it('Histogram: a total over every bucket, bars split within and over, the target line only when asked', () => {
    const b = [
      { label: 'Same day', within: 30, over: 0 },
      { label: '1 day', within: 50, over: 10 },
      { label: '2 days', within: 0, over: 5 },
    ];
    const r = render(Histogram, { name: 'Releases', buckets: b, targetAfter: 0, targetLabel: '1-day target' });
    expect(Array.from(r.el.querySelectorAll('text.vl')).map((t) => t.textContent)).toEqual(['30', '60', '5']);
    expect(r.el.querySelector('line.tg')).not.toBeNull();
    expect(r.text).toContain('1-day target');
    expect(render(Histogram, { buckets: b }).el.querySelector('line.tg')).toBeNull();
    expect(
      Array.from(render(Histogram, { buckets: [{ label: 'Same day', within: 0, over: 0 }] }).el.querySelectorAll('text.vl')).map(
        (t) => t.textContent,
      ),
    ).toEqual(['0']);
  });
  it('Heatmap: a cell per day with its count, five shades, white text on the two darkest, dashed cells for days not yet', () => {
    const r = render(Heatmap, {
      name: 'Requests by day',
      rows: ['Mon', 'Tue'],
      cols: ['5 Oct', '12 Oct'],
      cells: [
        [58, 80],
        [12, null],
      ],
    });
    const cells = Array.from(r.el.querySelectorAll('.cell')) as HTMLElement[];
    expect(cells.map((c) => c.textContent?.trim())).toEqual(['58', '80', '12', '']);
    expect(cells[1].style.background).toBe('var(--brand-700)');
    expect(cells[1].style.color).toBe('var(--white)');
    expect(cells[3].classList.contains('none')).toBe(true);
    expect(r.text).toContain('Fewer');
  });
});

describe('GF-01 rows', () => {
  it('Funnel: widths in proportion to the first step; the light last step uses ink text (AA); a missing step says why', () => {
    const r = render(Funnel, {
      steps: [
        { label: 'Signed up', value: 1640, display: '1,640' },
        { label: 'Verified', value: 820, display: '820', note: '50% of the step before' },
        { label: 'Claimed', value: null, display: 'Not recorded' },
      ],
      tones: ['var(--brand-700)', 'var(--brand-300)', 'var(--brand-200)'],
    });
    const bars = Array.from(r.el.querySelectorAll('.bar')) as HTMLElement[];
    expect(bars.map((b) => b.style.width)).toEqual(['100%', '50%', '50%']);
    expect(bars[1].style.color).toBe('var(--ink)');
    expect(bars[2].classList.contains('none')).toBe(true);
    expect(r.text).toContain('Claimed Not recorded');
  });
  it('Pyramid: solid to the minimum, a light extension to the maximum, labeled as sent', () => {
    const r = render(Pyramid, {
      name: 'Age and sex',
      bands: ['60+', '18–24'],
      left: {
        label: 'Women',
        tone: 'var(--gold-300)',
        light: 'var(--gold-50)',
        total: '17',
        cells: [
          { min: 12, max: 12, display: '12' },
          { min: 1, max: 4, display: '<5' },
        ],
      },
      right: {
        label: 'Men',
        tone: 'var(--brand-700)',
        light: 'var(--brand-100)',
        total: '12–20',
        cells: [
          { min: 12, max: 20, display: '12–20' },
          { min: 0, max: 0, display: '0' },
        ],
      },
    });
    expect(r.text).toContain('Women · 17');
    expect(r.text).toContain('<5');
    const ext = Array.from(r.el.querySelectorAll('.side.r .ext')) as HTMLElement[];
    expect(parseFloat(ext[0].style.width)).toBeGreaterThan(0);
    expect(r.aria()).toContain('60+ Women 12, Men 12–20');
  });
  it('PairedBars: before and this range on one scale, both labeled, the change chip with its words', () => {
    const r = render(PairedBars, {
      names: ['Before', 'This range'],
      rows: [
        {
          label: 'Barangay Clearance',
          prev: 100,
          cur: 150,
          prevText: '₱100',
          curText: '₱150',
          change: { arrow: '↑', short: '50%', words: 'Up 50% on the previous 7 days', tone: 'green' },
        },
      ],
    });
    expect(r.text).toContain('Barangay Clearance ↑ 50% Up 50% on the previous 7 days');
    expect(r.aria()).toBe('Barangay Clearance: Before ₱100, This range ₱150');
  });
  it('Dumbbell: median dot to p90 ring, each row on its own scale; too few cases say so', () => {
    const r = render(Dumbbell, {
      rows: [
        { label: 'Received → Validated', median: 22, p90: 48, medianText: '22 min', p90Text: '48 min', n: 'n=61' },
        { label: 'Closure review → Closed', median: null, p90: null, medianText: '', p90Text: '', n: 'n=3' },
      ],
    });
    expect(r.el.querySelectorAll('.dot').length).toBe(1);
    expect(r.aria()).toBe('Received → Validated: median 22 min, 90th percentile 48 min, n=61');
    expect(r.text).toContain('Too few cases to measure n=3');
  });
  it('Stepper: rings for open phases, a dot for Closed, the busiest open phase highlighted in words', () => {
    const r = render(Stepper, {
      steps: [
        { key: 'a', label: 'Received', value: 5 },
        { key: 'b', label: 'Responding', value: 16 },
        { key: 'c', label: 'Closed', value: 22, done: true },
      ],
    });
    expect(r.el.querySelector('li.hl')?.textContent).toContain('Responding · most open cases');
    expect(r.el.querySelectorAll('.mk.done').length).toBe(1);
  });
  it('Lollipop: a dot per row with its count, one color', () => {
    const r = render(Lollipop, {
      name: 'Registered residents by barangay',
      rows: [
        { label: 'Tawad', value: 318 },
        { label: 'Bara', value: 52 },
      ],
    });
    expect(r.aria()).toBe('Registered residents by barangay: Tawad 318, Bara 52.');
    expect(r.el.querySelectorAll('.dot').length).toBe(2);
  });
});

describe('Q-67 to Q-70 (decided 11 Nov 2026): one constant each, every band with its word', () => {
  it('occupancy: under 70% green, 70–90% gold, over 90% rose', () => {
    expect(OCCUPANCY_BANDS).toEqual({ gold: 70, rose: 90 });
    expect([occupancyBand(62), occupancyBand(70), occupancyBand(90), occupancyBand(99)].map((b) => b.word + ' ' + b.tone)).toEqual([
      'under 70% green',
      '70–90% gold',
      '70–90% gold',
      'over 90% rose',
    ]);
  });
  it('waits: pickup gray to 2 days, gold at 3, rose from 4; verification today, 1 day gold, 2 days or more rose', () => {
    expect([1.5, 3.2, 4, 9].map((d) => pickupBand(d).tone)).toEqual(['slate', 'gold', 'rose', 'rose']);
    expect([0.4, 1.2, 2, 6].map((d) => verifyBand(d).word)).toEqual(['Today', '1 day', '2 days or more', '2 days or more']);
  });
  it('a service is Close when over its published time by at most one working day', () => {
    expect(CLOSE_WORKING_DAYS).toBe(1);
    expect([targetBand(2.1, 3).word, targetBand(3.8, 3).word, targetBand(4.6, 3).word]).toEqual(['Within', 'Close', 'Over']);
  });
  it('a change on an earlier figure under 20 is a plain number, from 20 a percent; the badge has its short form', () => {
    expect(PLAIN_CHANGE_BELOW).toBe(20);
    const w = compareWords('7', 7);
    expect(changeInWords(6, 2, { kind: 'count', words: w })).toMatchObject({ short: '4' });
    expect(changeInWords(30, 20, { kind: 'count', words: w })).toMatchObject({ short: '50%' });
  });
});

describe('Chart details on hover and keyboard (9 Dec 2026)', () => {
  function mount<T>(c: Type<T>, inputs: Record<string, unknown>) {
    const f = TestBed.createComponent(c);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const fire = (target: Element, ev: Event) => {
      target.dispatchEvent(ev);
      f.detectChanges();
    };
    const key = (target: Element, k: string) => fire(target, new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const tip = () => el.querySelector('.tip');
    return { el, fire, key, tip, tipText: () => (tip() ? words(tip()!) : '') };
  }
  const cols = [
    { label: '4 Nov', parts: [5, 2] },
    { label: '5 Nov', parts: [16, 4] },
    { label: '6 Nov', parts: [3, 0] },
  ];
  const layers = [
    { name: 'Command', tone: 'var(--brand)' },
    { name: 'Older app', tone: 'var(--brand-300)' },
  ];

  it('shareText gives a whole percent, and nothing when there is no whole', () => {
    expect(shareText(20, 30)).toBe('67%');
    expect(shareText(0, 30)).toBe('0%');
    expect(shareText(3, 0)).toBe('');
  });

  it('StackedColumns: pointing at a column names its layers, total and share; leaving clears it', () => {
    const m = mount(StackedColumns, { name: 'Incident reports per day', columns: cols, layers });
    expect(m.tip()).toBeNull();
    m.fire(m.el.querySelectorAll('rect.hit')[1], new MouseEvent('mouseenter'));
    expect(m.tipText()).toContain('5 Nov');
    expect(m.tipText()).toContain('Command 16');
    expect(m.tipText()).toContain('Older app 4');
    expect(m.tipText()).toContain('Total 20');
    expect(m.tipText()).toContain('67% of the 30 reports shown · the most');
    expect(m.tip()!.getAttribute('role')).toBe('status');
    expect(m.el.querySelectorAll('g.mk.on').length).toBe(1);
    expect(m.el.querySelector('rect.band')).not.toBeNull();
    m.fire(m.el.querySelector('svg')!, new MouseEvent('mouseleave'));
    expect(m.tip()).toBeNull();
    expect(m.el.querySelector('rect.band')).toBeNull();
  });

  it('StackedColumns: the keyboard walks the columns (arrows, Home, End) and Escape closes the card', () => {
    const m = mount(StackedColumns, { name: 'Incident reports per day', columns: cols, layers });
    const svg = m.el.querySelector('svg')!;
    expect(svg.getAttribute('tabindex')).toBe('0');
    m.key(svg, 'Home');
    expect(m.tipText()).toContain('4 Nov');
    m.key(svg, 'ArrowRight');
    expect(m.tipText()).toContain('5 Nov');
    m.key(svg, 'End');
    expect(m.tipText()).toContain('6 Nov');
    m.key(svg, 'ArrowRight');
    expect(m.tipText()).toContain('6 Nov');
    m.key(svg, 'Escape');
    expect(m.tip()).toBeNull();
  });

  it('DonutChart: the part under the pointer takes the middle with its share; Escape puts the total back', () => {
    const m = mount(DonutChart, {
      name: 'Open work',
      unit: 'open items',
      showPct: true,
      parts: [
        { key: 'd', label: 'Dokyu', value: 373, tone: 'var(--brand)' },
        { key: 'v', label: 'Verification', value: 256, tone: 'var(--gold-600)' },
        { key: 't', label: 'Tulong', value: 171, tone: 'var(--processing)' },
      ],
    });
    expect(m.el.querySelector('.tot')!.textContent).toBe('800');
    m.fire(m.el.querySelectorAll('.lg li')[1], new MouseEvent('mouseenter'));
    expect(m.el.querySelector('.tot')!.textContent).toBe('256');
    expect(words(m.el.querySelector('svg')!)).toContain('Verification');
    expect(words(m.el.querySelector('svg')!)).toContain('32%');
    expect(m.el.querySelectorAll('.lg li.on').length).toBe(1);
    expect(m.el.querySelectorAll('circle.arc.on').length).toBe(1);
    m.key(m.el.querySelector('svg')!, 'ArrowRight');
    expect(m.el.querySelector('.tot')!.textContent).toBe('171');
    m.key(m.el.querySelector('svg')!, 'Escape');
    expect(m.el.querySelector('.tot')!.textContent).toBe('800');
    expect(m.el.querySelectorAll('.lg li.on').length).toBe(0);
  });

  it('Lollipop: a row under the pointer gives its count, share and rank', () => {
    const m = mount(Lollipop, {
      name: 'Registered residents by barangay',
      unit: 'residents',
      rows: [
        { label: 'Tawad', value: 318 },
        { label: 'Bara', value: 52 },
      ],
    });
    m.fire(m.el.querySelectorAll('li.hv-row')[1], new MouseEvent('mouseenter'));
    expect(m.tipText()).toContain('Bara');
    expect(m.tipText()).toContain('residents 52');
    expect(m.tipText()).toContain('14% of all 370 · rank 2 of 2');
    expect(m.el.querySelectorAll('li.hv-row.on').length).toBe(1);
  });
});
