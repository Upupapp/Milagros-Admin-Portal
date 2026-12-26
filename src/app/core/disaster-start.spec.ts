import {
  blankDisasterStart,
  disasterStartBody,
  disasterStartErrors,
  disasterStartReady,
  firstDisasterStartError,
  freshDisasterStart,
  startLongAgo,
  withDisasterField,
} from './disaster-start';

// DR-1 (Sakuna data review, 24 Dec 2026): one set of rules for every "Start a disaster" form. Sample data only.
describe('DR-1: the shared start-a-disaster rules', () => {
  const today = '2026-12-24';

  it('starts with no kind chosen, so the kind is never a silent Typhoon', () => {
    const d = blankDisasterStart(today);
    expect(d).toEqual({ name: '', hazard: '', level: 'none', started_on: today });
    const e = disasterStartErrors(d, today);
    expect(e).toEqual({ name: 'Enter the disaster’s name.', hazard: 'Choose what kind of disaster it is.', start: '' });
    expect(disasterStartReady(e)).toBe(false);
    expect(firstDisasterStartError(e)).toBe('name');
    expect(firstDisasterStartError(disasterStartErrors({ ...d, name: 'Sample flood' }, today))).toBe('hazard');
  });

  it('refuses a start day after today and a blank day', () => {
    const d = { ...blankDisasterStart(today), name: 'Sample fire', hazard: 'fire' as const };
    expect(disasterStartErrors({ ...d, started_on: '2026-12-25' }, today).start).toBe('The start day can’t be after today.');
    expect(disasterStartErrors({ ...d, started_on: '' }, today).start).toBe('Choose the day it started.');
    expect(disasterStartReady(disasterStartErrors(d, today))).toBe(true);
  });

  it('FI-41: a kind with no signal drops a level picked for a typhoon, and sends none', () => {
    let d = withDisasterField(blankDisasterStart(today), 'hazard', 'typhoon');
    d = withDisasterField(d, 'level', 'signal_3');
    expect(d.level).toBe('signal_3');
    d = withDisasterField(d, 'hazard', 'earthquake');
    expect(d.level).toBe('none');
    d = withDisasterField(withDisasterField(d, 'hazard', 'storm_surge'), 'level', 'signal_2');
    expect(disasterStartBody({ ...d, name: '  Sample surge  ' })).toEqual({
      name: 'Sample surge',
      hazard: 'storm_surge',
      level: 'signal_2',
      started_on: today,
    });
    expect(disasterStartBody({ ...d, hazard: 'flood' }).level).toBe('none');
  });
});

// Edge checks J1 and J2 (25 Dec 2026): a page left open past midnight, and a slip of the year. Sample data only.
describe('Edge checks: the start day', () => {
  const today = '2026-12-25';
  const filled = { ...blankDisasterStart(today), name: 'Sample drought', hazard: 'drought' as const };
  const start = (started_on: string, over = {}) => disasterStartErrors({ ...filled, started_on, ...over }, today).start;

  it('J2: refuses 1900 and a year typed as "26", naming the year', () => {
    expect(start('1900-01-01')).toBe('The year 1900 can’t be right. Type the full year, for example 2026.');
    expect(start('0026-12-24')).toBe('The year 26 can’t be right. Type the full year, for example 2026.');
    expect(start('12026-12-24')).toContain('The year 12026 can’t be right.');
    expect(startLongAgo('0026-12-24', today)).toBe(false);
  });

  it('J2: more than a year back it asks about the year, and takes the answer for that day only', () => {
    expect(start('2025-12-25')).toBe('');
    expect(startLongAgo('2025-12-24', today)).toBe(true);
    expect(start('2025-12-24')).toBe('Is this the right year? 24 Dec 2025 is more than a year ago. Correct it, or tick the box below.');
    expect(start('2025-12-24', { year_ok: '2025-12-24' })).toBe('');
    expect(start('2024-12-24', { year_ok: '2025-12-24' })).toContain('Is this the right year?');
    expect(disasterStartBody({ ...filled, started_on: '2025-12-24', year_ok: '2025-12-24', day_set: true })).toEqual({
      name: 'Sample drought',
      hazard: 'drought',
      level: 'none',
      started_on: '2025-12-24',
    });
  });

  it('J1: a start day nobody picked follows today when the form opens, and while it is blank', () => {
    const old = blankDisasterStart('2026-12-24');
    expect(freshDisasterStart(old, today).started_on).toBe(today);
    // Being filled in: it stays as staff see it, until the form is opened again.
    expect(freshDisasterStart({ ...old, name: 'Sample fire' }, today).started_on).toBe('2026-12-24');
    expect(freshDisasterStart({ ...old, name: 'Sample fire' }, today, true).started_on).toBe(today);
    const picked = withDisasterField(old, 'started_on', '2026-12-24');
    expect(freshDisasterStart(picked, today, true)).toBe(picked);
  });

  it('comes back to today from a day after it, which can’t be saved (the computer ran ahead); a day staff picked stays (26 Dec 2026)', () => {
    const ahead = blankDisasterStart('2026-12-27');
    expect(freshDisasterStart(ahead, today).started_on).toBe(today);
    expect(freshDisasterStart({ ...ahead, name: 'Sample fire', hazard: 'fire' }, today).started_on).toBe(today);
    const picked = withDisasterField(ahead, 'started_on', '2026-12-26');
    expect(freshDisasterStart(picked, today, true)).toBe(picked);
  });
});
