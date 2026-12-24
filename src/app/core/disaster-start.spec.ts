import {
  blankDisasterStart,
  disasterStartBody,
  disasterStartErrors,
  disasterStartReady,
  firstDisasterStartError,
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
