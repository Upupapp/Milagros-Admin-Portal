import { describe, expect, it } from 'vitest';
import { Person } from './access';
import { peso } from './money';
import {
  barangayChoices,
  barangayLinkProblem,
  deniedTile,
  medianDays,
  medianWorkingDays,
  rowRuns,
  rowBlock,
  seriesLine,
  canExportOverview,
  canOpenOverview,
  changeInWords,
  combineStates,
  compareWords,
  filtersFromQuery,
  kpi,
  overviewSubs,
  MAX_RANGE_DAYS_OF,
  plural,
  presetOf,
  presetRange,
  queryOf,
  rangeProblem,
  rangeText,
  sentence,
  stateOf,
  summaryOf,
  toWeeks,
} from './overview';

/** Dashboard redesign D0 (OVERVIEW-SPEC §1, §2): the helpers every overview shares. Nothing missing becomes a 0. */
const NOW = new Date('2026-11-10T02:00:00.000Z'); // 10 Nov 2026, 10:00 Manila
const T0 = '2026-11-10T02:00:00.000Z';
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: T0, data });
const w7 = compareWords('7', 7);
const person = (tabs: Person['tabs'], scope: Person['scope'] = 'lgu', superAdmin = false): Person => ({
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin,
  scope,
  tabs,
});

describe('DB-05: the change in words', () => {
  it('counts below 20 are absolute, never a percentage (2 → 6 reads "Up 4")', () => {
    expect(changeInWords(6, 2, { kind: 'count', words: w7 })).toMatchObject({
      text: 'Up 4 on the previous 7 days',
      arrow: '▲',
      tone: 'muted',
    });
    expect(changeInWords(6, 2, { kind: 'count', words: w7 })!.text).not.toContain('%');
  });
  it('counts from 20 are whole percent; a rise from 0 is absolute; a tiny change is "less than 1%"', () => {
    expect(changeInWords(86, 77, { kind: 'count', words: w7 })!.text).toBe('Up 12% on the previous 7 days');
    expect(changeInWords(6, 0, { kind: 'count', words: w7 })!.text).toBe('Up 6 on the previous 7 days');
    expect(changeInWords(1001, 1000, { kind: 'count', words: compareWords('30', 30) })!.text).toBe(
      'Up less than 1% on the previous 30 days',
    );
    expect(changeInWords(10, 30, { kind: 'count', words: w7 })).toMatchObject({
      text: 'Down 67% on the previous 7 days',
      arrow: '▼',
      tone: 'muted',
    });
  });
  it('no change says so; Today compares with yesterday; Custom names its length', () => {
    expect(changeInWords(5, 5, { kind: 'count', words: w7 })).toMatchObject({
      text: 'Same as the previous 7 days',
      arrow: '=',
      tone: 'muted',
    });
    expect(changeInWords(3, 1, { kind: 'count', words: compareWords('today', 1) })!.text).toBe('Up 2 on yesterday');
    expect(changeInWords(3, 1, { kind: 'count', words: compareWords('custom', 12) })!.text).toBe('Up 2 on the previous 12 days');
  });
  it('pesos are percent, or absolute pesos when the previous was ₱0; shares are points', () => {
    expect(changeInWords(112_00, 100_00, { kind: 'peso', words: w7 })!.text).toBe('Up 12% on the previous 7 days');
    // QA3-P06: whole pesos, as on the tile.
    expect(changeInWords(1_200_00, 0, { kind: 'peso', words: w7 })!.text).toBe('Up ₱1,200.00 on the previous 7 days');
    expect(changeInWords(64, 58, { kind: 'share', words: compareWords('30', 30) })!.text).toBe('Up 6 points on the previous 30 days');
  });
  it('time medians say faster in green or slower in rose, and need n of 5 in both periods', () => {
    // QA3-P06: under a day the change reads in hours, like the figure.
    expect(changeInWords(1.0, 1.5, { kind: 'median', unit: 'days', words: compareWords('30', 30), n: [9, 7] })).toMatchObject({
      text: '12 hours faster than the previous 30 days',
      arrow: '▼',
      tone: 'green',
    });
    expect(changeInWords(2.5, 1, { kind: 'median', unit: 'days', words: compareWords('30', 30), n: [9, 7] })!.text).toBe(
      '1.5 days slower than the previous 30 days',
    );
    expect(changeInWords(34, 28, { kind: 'median', unit: 'min', words: w7, n: [5, 5] })).toMatchObject({
      text: '6 min slower than the previous 7 days',
      arrow: '▲',
      tone: 'rose',
    });
    expect(changeInWords(34, 28, { kind: 'median', unit: 'min', words: w7, n: [4, 9] })).toBeNull();
  });
  it('a missing previous value is never a 0: no change line at all', () => {
    expect(changeInWords(6, null, { kind: 'count', words: w7 })).toBeNull();
    expect(changeInWords(null, 2, { kind: 'count', words: w7 })).toBeNull();
  });
});

describe('dates (§1.2)', () => {
  it('presets end today in Manila and are recognized back from the address', () => {
    expect(presetRange('7', NOW)).toEqual({ from: '2026-11-04', to: '2026-11-10' });
    expect(presetRange('today', NOW)).toEqual({ from: '2026-11-10', to: '2026-11-10' });
    expect(presetOf('2026-10-12', '2026-11-10', NOW)).toBe('30');
    expect(presetOf('2026-10-12', '2026-11-09', NOW)).toBe('custom');
  });
  it('writes the range as the spec does, and refuses more than 366 days', () => {
    expect(rangeText('2026-11-04', '2026-11-10')).toBe('4 to 10 Nov 2026');
    expect(rangeText('2026-10-28', '2026-11-03')).toBe('28 Oct to 3 Nov 2026');
    expect(rangeText('2025-12-28', '2026-01-03')).toBe('28 Dec 2025 to 3 Jan 2026');
    expect(rangeProblem('2025-01-01', '2026-01-02')).toBe('Choose 366 days or fewer.');
    expect(rangeProblem('2026-02-31', '2026-03-02')).toBe('Choose a start and an end date.');
    // N8 (25 Dec 2026): an impossible month or day in a link threw while the page was drawn.
    expect(rangeProblem('2026-13-40', '2026-12-32')).toBe('Choose a start and an end date.');
    expect(rangeProblem('2025-11-10', '2026-11-10')).toBe('');
  });
  it('Sakuna takes ten years (Kim, 20 Nov 2026); the other overviews keep 366 days', () => {
    expect(MAX_RANGE_DAYS_OF.sakuna).toBe(3660);
    expect(MAX_RANGE_DAYS_OF.tulong).toBe(366);
    expect(rangeProblem('2016-11-25', '2026-11-20', MAX_RANGE_DAYS_OF.sakuna)).toBe('');
    expect(rangeProblem('2015-01-01', '2026-11-20', MAX_RANGE_DAYS_OF.sakuna)).toBe('Choose 3,660 days (about 10 years) or fewer.');
    expect(
      seriesLine(
        [
          { start: '2026-10-01', count: 2 },
          { start: '2026-11-01', count: 5 },
        ],
        ['report', 'reports'],
        'month',
      ),
    ).toBe('7 reports in this range; the most in one month was 5.');
  });
  it('sums days into Monday weeks for the phone', () => {
    expect(
      toWeeks([
        { start: '2026-11-08', count: 1 },
        { start: '2026-11-09', count: 2 },
        { start: '2026-11-10', count: 3 },
      ]),
    ).toEqual([
      { start: '2026-11-02', count: 1 },
      { start: '2026-11-09', count: 5 },
    ]);
  });
});

describe('filters in the web address (§1.2)', () => {
  const opts = { section: 'sakuna' as const, barangays: ['Tawad', 'Bacolod'], header: 'ALL', now: NOW };
  it('Edge matrix M10 (25 Dec 2026): names a barangay in the link that the page can’t show', () => {
    const tawad = barangayChoices(person({}, ['Tawad']), 'sakuna'),
      two = barangayChoices(person({}, ['Tawad', 'Bacolod']), 'sakuna'),
      town = barangayChoices(person({}), 'sakuna');
    expect(barangayLinkProblem('Bara', tawad)).toBe('Barangay Bara in this link isn’t in your access, so the page shows Barangay Tawad.');
    expect(barangayLinkProblem('Bara', two)).toBe('Barangay Bara in this link isn’t in your access, so the page shows all your barangays.');
    expect(barangayLinkProblem('Nowhere', town)).toBe('The barangay in this link isn’t one in Milagros, so the page shows every barangay.');
    for (const asked of [undefined, '', 'ALL', 'Tawad']) expect(barangayLinkProblem(asked, tawad)).toBe('');
    expect(barangayLinkProblem('Bara', town)).toBe('');
  });

  it('defaults to the section preset and the header scope, and drops unknown values', () => {
    expect(filtersFromQuery({}, opts)).toEqual({ preset: '7', from: '2026-11-04', to: '2026-11-10', barangay: '', section: '' });
    expect(filtersFromQuery({}, { ...opts, section: 'tulong', header: 'Tawad' })).toMatchObject({ preset: '30', barangay: 'Tawad' });
    expect(filtersFromQuery({ barangay: 'Bara', type: 'meteor' }, { ...opts, sectionValues: ['sos'] })).toMatchObject({
      barangay: '',
      section: '',
    });
    expect(
      filtersFromQuery({ from: '2026-11-01', to: '2026-11-03', barangay: 'Tawad', type: 'sos' }, { ...opts, sectionValues: ['sos'] }),
    ).toEqual({ preset: 'custom', from: '2026-11-01', to: '2026-11-03', barangay: 'Tawad', section: 'sos' });
  });
  it('a ten-year link works on Sakuna and falls back elsewhere', () => {
    expect(filtersFromQuery({ from: '2016-11-25', to: '2026-11-10' }, opts)).toMatchObject({
      preset: 'custom',
      from: '2016-11-25',
      to: '2026-11-10',
    });
    expect(filtersFromQuery({ from: '2016-11-25', to: '2026-11-10' }, { ...opts, section: 'tulong' })).toMatchObject({ preset: '30' });
  });
  it('a person with one barangay always has it', () => {
    expect(filtersFromQuery({}, { ...opts, barangays: ['Tawad'] }).barangay).toBe('Tawad');
  });
  it('writes the section key the list pages read', () => {
    expect(queryOf({ preset: '7', from: '2026-11-04', to: '2026-11-10', barangay: '', section: 'sos' }, 'sakuna')).toEqual({
      from: '2026-11-04',
      to: '2026-11-10',
      barangay: null,
      type: 'sos',
    });
    expect(queryOf({ preset: '7', from: '2026-11-04', to: '2026-11-10', barangay: 'Tawad', section: '' }, 'payments')).toEqual({
      from: '2026-11-04',
      to: '2026-11-10',
      barangay: 'Tawad',
      method: null,
    });
  });
  it('lists all 27 for LGU-wide staff and only their own for scoped staff', () => {
    expect(barangayChoices(person({}), 'sakuna')).toMatchObject({ all: 'All barangays', fixed: false });
    expect(barangayChoices(person({}), 'sakuna').names).toHaveLength(27);
    expect(barangayChoices(person({}, ['Tawad']), 'sakuna')).toEqual({ all: 'All my barangays', names: ['Tawad'], fixed: true });
  });
});

describe('DB-02 block states and DB-03 access', () => {
  it('maps each source status to its state; denied and unavailable are never a figure', () => {
    expect(stateOf(null)).toBe('loading');
    expect(stateOf(null, { error: 'boom' })).toBe('error');
    expect(stateOf({ status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null })).toBe('denied');
    expect(stateOf({ status: 'unavailable', reasons: ['ANALYTICS_LOCAL_LIMIT'], complete: false, checked_at: T0, data: null })).toBe(
      'unavailable',
    );
    expect(stateOf({ status: 'partial', reasons: ['SOME_CENTRES_UNKNOWN'], complete: false, checked_at: T0, data: { total: 3 } })).toBe(
      'partial',
    );
    expect(stateOf(ok({ total: 0 }), { isEmpty: (d) => d.total === 0 })).toBe('empty');
    expect(stateOf(ok({ total: 0, excluded_by_filter: true }))).toBe('empty');
    expect(stateOf(ok({ total: 4 }), { isEmpty: (d) => d.total === 0 })).toBe('ok');
  });
  it('a block from two stores: all denied is denied, one readable store decides', () => {
    expect(combineStates(['denied', 'denied'])).toBe('denied');
    expect(combineStates(['denied', 'unavailable'])).toBe('unavailable');
    expect(combineStates(['ok', 'denied'])).toBe('ok');
    expect(combineStates(['empty', 'partial'])).toBe('partial');
    expect(combineStates(['empty', 'empty'])).toBe('empty');
    expect(combineStates(['ok', 'loading'])).toBe('loading');
  });
  it('a tile shows "Not in your access", never 0, and a partial figure as "at least"', () => {
    const v = { value: (d: { n: number }) => d.n };
    expect(kpi('k', 'Open', { status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null }, v)).toEqual({
      key: 'k',
      label: 'Open',
      state: 'denied',
      sub: undefined,
    });
    expect(kpi('k', 'Open', { status: 'partial', reasons: ['X'], complete: false, checked_at: T0, data: { n: 4 } }, v)).toMatchObject({
      state: 'partial',
      value: '4',
      sub: 'At least 4; some records could not be read',
      change: null,
    });
    expect(kpi('k', 'Open', ok({ n: 0 }), v)).toMatchObject({ state: 'ok', value: '0' });
  });
  it('25 Dec 2026: a reason the page has no words for is not shown as the server’s code', () => {
    const src = { status: 'unavailable' as const, reasons: ['SOMETHING_NEW'], complete: false, checked_at: T0, data: null };
    expect(kpi('k', 'Open', src, { value: () => 0 })).toMatchObject({ state: 'unavailable', sub: 'The server could not read it' });
  });
  it('opens an overview for anyone with any sub of the section, including the Sakuna subs the backend adds', () => {
    expect(overviewSubs('dokyu')).toEqual(['request-queue', 'services-catalogue', 'fees', 'release-and-pickup']);
    expect(overviewSubs('sakuna')).toContain('centre-readiness');
    expect(canOpenOverview(person({ sakuna: { subs: ['centre-readiness'], items: {} } }), 'sakuna')).toBe(true);
    expect(canOpenOverview(person({ dokyu: { subs: ['fees'], items: {} } }), 'dokyu')).toBe(true);
    expect(canOpenOverview(person({ dokyu: { subs: ['fees'], items: {} } }), 'tulong')).toBe(false);
  });
});

describe('DB-44 review helpers', () => {
  it('UX-20: a row whose every block is denied folds, and a run of them is one line with the total', () => {
    expect(rowRuns([['ok', 'denied'], ['denied', 'denied'], ['denied', 'denied'], ['denied'], ['ok']])).toEqual([
      { show: true, note: '' },
      { show: false, note: '5 more figures are not in your access.' },
      { show: false, note: '' },
      { show: false, note: '' },
      { show: true, note: '' },
    ]);
  });
  it('QA4-P02: a folded denial keeps its own reason; only plain NO_ACCESS ones are counted together', () => {
    const d = (r: string) => ({ status: 'denied' as const, reasons: [r], complete: false, checked_at: T0, data: null });
    expect(
      rowRuns([
        ['ok'],
        [rowBlock('denied', 'Evacuation centers', d('READINESS_CENTRE_UNASSIGNED'))],
        [rowBlock('denied', 'Evacuee flows', d('NO_ACCESS')), 'denied'],
        ['ok'],
      ]),
    ).toEqual([
      { show: true, note: '' },
      { show: false, note: '2 more figures are not in your access. Evacuation centers: no center is assigned to you for readiness.' },
      { show: false, note: '' },
      { show: true, note: '' },
    ]);
    expect(rowRuns([[rowBlock('denied', 'Evacuation centers', d('READINESS_CENTRE_UNASSIGNED'))]])[0].note).toBe(
      'Evacuation centers: no center is assigned to you for readiness.',
    );
  });
  it('UX-05: a denial with a reason says "Not shown" and why; plain NO_ACCESS stays "not in your access"', () => {
    expect(
      deniedTile('k', 'Capacity left', {
        status: 'denied',
        reasons: ['READINESS_CENTRE_UNASSIGNED'],
        complete: false,
        checked_at: T0,
        data: null,
      }),
    ).toEqual({ key: 'k', label: 'Capacity left', state: 'denied', say: 'Not shown', sub: 'No center is assigned to you for readiness' });
    expect(deniedTile('k', 'x', { status: 'denied', reasons: ['NO_ACCESS'], complete: false, checked_at: T0, data: null })).toEqual({
      key: 'k',
      label: 'x',
      state: 'denied',
    });
  });
  it('UX-18 and UX-32: medians under a day in hours, pesos with centavos on tiles, series lines from figures only', () => {
    expect(medianDays(0.2)).toBe('5 hours');
    expect(medianDays(0.01)).toBe('Under 1 hour');
    expect(medianDays(1.4)).toBe('1.4 days');
    expect(medianWorkingDays(0)).toBe('Same day');
    expect(peso(500_000_00)).toBe('₱500,000.00');
    expect(
      seriesLine(
        [
          { start: '2026-11-09', count: 2 },
          { start: '2026-11-10', count: 5 },
        ],
        ['report', 'reports'],
        'day',
      ),
    ).toBe('7 reports in this range; the most in one day was 5, on 10 Nov 2026.');
    expect(seriesLine([], ['report', 'reports'], 'day')).toBe('');
  });
});

describe('the template summary (Q-51) and the export rule (Q-56 interim)', () => {
  it('a sentence shows only when every block it uses is ok; a real zero counts', () => {
    expect(sentence(['ok', 'empty'], () => 'No requests are open.')).toBe('No requests are open.');
    expect(sentence(['ok', 'partial'], () => 'x')).toBeNull();
    expect(sentence(['ok', 'denied'], () => 'x')).toBeNull();
    expect(summaryOf(['a', null, 'b', 'c', 'd'])).toEqual(['a', 'b', 'c']);
    expect(plural(1, 'request', 'requests')).toBe('1 request');
    expect(plural(1250, 'person', 'people')).toBe('1,250 people');
  });
  it('Export shows for Sakuna with Export reports and Residents with Export; Dokyu, Tulong and Payments for the Super Admin and the heads (Q-56)', () => {
    const desk = person({ sakuna: { subs: ['incident-reports'], items: { 'Incident reports': ['View', 'Export reports'] } } });
    expect(canExportOverview(desk, 'sakuna')).toBe(true);
    expect(canExportOverview(person({ sakuna: { subs: ['incident-reports'], items: { 'Incident reports': ['View'] } } }), 'sakuna')).toBe(
      false,
    );
    expect(
      canExportOverview(
        person({ residents: { subs: ['resident-registry'], items: { 'Resident registry': ['View', 'Export'] } } }),
        'residents',
      ),
    ).toBe(true);
    const sa = person({}, 'lgu', true);
    expect(['dokyu', 'tulong', 'payments'].map((s) => canExportOverview(sa, s as 'dokyu'))).toEqual([true, true, true]);
    const treasurer = {
      ...person({ payments: { subs: ['transactions'], items: { Transactions: ['View', 'Reconcile', 'Refund'] } } }),
      roleKey: 'treasurer',
    };
    expect(canExportOverview(treasurer, 'payments')).toBe(true);
    expect(canExportOverview(treasurer, 'dokyu')).toBe(false);
    const staff = { ...treasurer, roleKey: 'treasurer-staff' };
    expect(canExportOverview(staff, 'payments')).toBe(false);
    expect(canExportOverview(sa, 'sakuna')).toBe(true);
  });
});
