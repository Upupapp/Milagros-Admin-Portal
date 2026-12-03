import { lateText } from './disasters-api';
import { workStatus } from './work-items';

describe('UI review FE-05: incident phases in work lists', () => {
  it('reads a command incident phase as Sakuna shows it, and keeps other statuses', () => {
    expect(workStatus({ kind: 'command_incident', status: 'validated' })).toBe('Validated');
    expect(workStatus({ kind: 'command_incident', status: 'closure_review' })).toBe('Closure review');
    expect(workStatus({ kind: 'incident', status: 'New' })).toBe('New');
    expect(workStatus({ kind: 'dokyu', status: 'Under Verification' })).toBe('Under Verification');
  });
});

describe('UI review FE-07: how late a SitRep is', () => {
  const now = Date.parse('2026-12-03T08:00:00Z');
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  it('says minutes under an hour, hours under 48 hours, then days', () => {
    expect(lateText(ago(25), now)).toBe('due 25 min ago');
    expect(lateText(ago(5 * 60 + 10), now)).toBe('due 5 h ago');
    expect(lateText(ago(47 * 60), now)).toBe('due 47 h ago');
    expect(lateText(ago(231 * 60 + 4), now)).toBe('overdue by 9 days');
    expect(lateText(ago(48 * 60), now)).toBe('overdue by 2 days');
  });
});
