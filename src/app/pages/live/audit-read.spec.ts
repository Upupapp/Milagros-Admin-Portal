import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../../core/api-client';
import { AuditEntry, foldRepeats } from '../../core/audit-labels';
import { AuditAsk, RECORD_CHOICES, beginRead, byDay, dayTitle, readOn, recordChoice } from './audit-read';

const entry = (id: string, action: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id,
  at: '2026-12-26T02:00:00Z',
  actor_user_id: 'u-1',
  actor_person_id: 'p-1',
  actor_name: 'MSWDO Staff 2',
  viewing_as_person_id: null,
  viewing_as_name: null,
  actor_label: null,
  action,
  entity: action.split('.')[0],
  entity_id: 'r-' + id,
  request_id: null,
  ...extra,
});
const ask = (more: Partial<AuditAsk> = {}): AuditAsk => ({ show: 'changes', who: '', kinds: [], from: '', to: '', ...more });
/** What the server of 26 Dec 2026 says it sorts out itself. */
const filters = ['from', 'to', 'kind', 'actor', 'entities', 'related', 'number'];
type Answer = { items: AuditEntry[]; next_cursor?: string | null; filters?: string[]; about?: unknown };
/** The answers one after another, the last one again and again; and what was asked for. */
function server(...answers: (Answer | Error)[]) {
  const get = vi.fn(async (_path: string, _o: { query: Record<string, unknown> }) => {
    const a = answers.length > 1 ? answers.shift()! : answers[0];
    if (a instanceof Error) throw a;
    return { next_cursor: null, ...a };
  });
  return { api: { get } as unknown as ApiClient, asked: () => get.mock.calls.map((c) => c[1].query) };
}
const lines = (n: number) => (rows: readonly AuditEntry[]) => foldRepeats(rows).length >= n;
const ids = (r: { rows: AuditEntry[] }) => r.rows.map((e) => e.id);

describe('Reading the audit log: days (L3)', () => {
  const day = (id: string, d: string) => entry(id, 'role.update', { at: `2026-12-${d}T02:00:00Z` });
  it('asks the server for the days, and stops an older one at the first day before them', async () => {
    const s = server({ items: [day('a', '26'), day('b', '25'), day('c', '25'), day('d', '24')], next_cursor: 'c1' });
    const r = await readOn(s.api, beginRead(ask({ from: '2026-12-25', to: '2026-12-25' })), lines(16));
    expect(s.asked()).toMatchObject([{ from: '2026-12-25', to: '2026-12-25', kind: 'changes', limit: 100 }]);
    expect(ids(r)).toEqual(['b', 'c']);
    expect(r.done).toBe(true);
  });
  it('counts a day as it is in Milagros, not in Greenwich', async () => {
    const late = entry('late', 'role.update', { at: '2026-12-25T15:59:00Z' }),
      early = entry('early', 'role.update', { at: '2026-12-25T16:00:00Z' });
    const s = server({ items: [early, late] });
    expect(ids(await readOn(s.api, beginRead(ask({ from: '2026-12-26' })), lines(16)))).toEqual(['early']);
    expect(ids(await readOn(s.api, beginRead(ask({ to: '2026-12-25' })), lines(16)))).toEqual(['late']);
  });
  it('gives up after eight requests on a quiet stretch and says how far it looked', async () => {
    const s = server({ items: [day('v', '20')], next_cursor: 'more' });
    const r = await readOn(s.api, beginRead(ask({ to: '2026-12-01' })), lines(16));
    expect(s.asked()).toHaveLength(8);
    expect([r.rows.length, r.done, r.back]).toEqual([0, false, '2026-12-20T02:00:00Z']);
    // From its second request on, an older server is asked for as many as it gives.
    expect(s.asked().map((q) => q['limit'])).toEqual([100, 500, 500, 500, 500, 500, 500, 500]);
  });
});

describe('Reading the audit log: who and what', () => {
  const resident = { actor_person_id: null, actor_user_id: 'account-1', actor_name: 'Resident' },
    system = { actor_person_id: null, actor_user_id: null, actor_name: 'system' };
  it('finds what residents or the system did, with either server (L16)', async () => {
    const all = [entry('staff', 'role.update'), entry('app', 'household.update', resident), entry('night', 'retention.sweep', system)];
    const s = server({ items: all });
    expect(ids(await readOn(s.api, beginRead(ask({ who: 'resident' })), lines(16)))).toEqual(['app']);
    expect(ids(await readOn(s.api, beginRead(ask({ who: 'system' })), lines(16)))).toEqual(['night']);
    await readOn(s.api, beginRead(ask({ who: 'p-1' })), lines(16));
    expect(s.asked().map((q) => [q['actor'], q['actor_person_id']])).toEqual([
      ['resident', undefined],
      ['system', undefined],
      [undefined, 'p-1'],
    ]);
  });
  it('asks for two kinds of record at once, and an older server again without them', async () => {
    const both = ask({ kinds: ['disaster', 'damage_event'] });
    const items = [entry('a', 'disaster.create'), entry('b', 'role.update'), entry('c', 'damage_event.create')];
    const now = server({ items: [items[0], items[2]], filters });
    expect(ids(await readOn(now.api, beginRead(both), lines(16)))).toEqual(['a', 'c']);
    expect(now.asked().map((q) => q['entity'])).toEqual(['disaster,damage_event']);
    // An older one takes the two for one kind with a long name and finds nothing.
    const old = server({ items: [] }, { items });
    expect(ids(await readOn(old.api, beginRead(both), lines(16)))).toEqual(['a', 'c']);
    expect(old.asked().map((q) => q['entity'])).toEqual(['disaster,damage_event', undefined]);
  });
  it('asks for opened personal files by their action', async () => {
    const s = server({ items: [entry('f', 'file.url_issue')] });
    const r = await readOn(s.api, beginRead(ask({ show: 'files' })), lines(16));
    expect(ids(r)).toEqual(['f']);
    expect(s.asked()[0]).toMatchObject({ action: 'file.url_issue', kind: undefined });
  });
  it('leaves out who only looked, and knows that there were some (L10)', async () => {
    const old = server({ items: [entry('v', 'resident.read')] });
    expect(await readOn(old.api, beginRead(ask()), lines(16))).toMatchObject({ rows: [], looks: true, done: true });
    // The newer server leaves them out itself: one small question more, and only when nothing was found.
    const now = server({ items: [], filters }, { items: [entry('v', 'resident.read')], filters });
    expect(await readOn(now.api, beginRead(ask()), lines(16))).toMatchObject({ rows: [], looks: true });
    expect(now.asked()[1]).toMatchObject({ kind: 'looks', limit: 1 });
    const found = server({ items: [entry('a', 'role.update')], filters });
    await readOn(found.api, beginRead(ask()), lines(16));
    expect(found.asked()).toHaveLength(1);
  });
  it('starts again from the newest entry, once, when the server lost its place (L37)', async () => {
    const lost = new ApiError(400, 'INVALID_CURSOR', 'no', undefined);
    const from = { ...beginRead(ask()), rows: [entry('old', 'role.update')], cursor: 'gone' };
    const s = server(lost, { items: [entry('new', 'role.update')] });
    expect(ids(await readOn(s.api, from, lines(16)))).toEqual(['new']);
    expect(s.asked().map((q) => q['cursor'])).toEqual(['gone', undefined]);
    await expect(readOn(server(lost).api, from, lines(16))).rejects.toBe(lost);
  });
  it('asks for everything about one record, and never takes the whole log for the history of a number', async () => {
    const one = server({
      items: [entry('a', 'resident.update')],
      filters,
      about: { entity: 'resident', id: 'r-1', label: 'MM-RES-2026-0001' },
    });
    const r = await readOn(one.api, beginRead(ask({ show: 'all', about: { entity: 'resident', id: 'r-1' } })), lines(16));
    expect(one.asked()[0]).toMatchObject({ entity: 'resident', entity_id: 'r-1', related: '1', limit: 100 });
    expect(r.about?.label).toBe('MM-RES-2026-0001');
    const old = server({ items: [entry('a', 'role.update')], next_cursor: 'c1' });
    const none = await readOn(old.api, beginRead(ask({ show: 'all', about: { number: 'MM-RES-2026-0001' } })), lines(16));
    expect(old.asked()).toHaveLength(1);
    expect(none).toMatchObject({ rows: [], done: true });
  });
});

describe('The Record box and the days as headings', () => {
  it('offers each name once, with every kind that is filed under it', () => {
    const names = RECORD_CHOICES.flatMap((g) => g.choices.map((c) => c.label));
    expect(new Set(names).size).toBe(names.length);
    expect(recordChoice('disaster')?.kinds).toContain('damage_event');
    expect(recordChoice('damage_event')).toBe(recordChoice('disaster'));
    expect(recordChoice('no_such_kind')).toBeNull();
  });
  it('puts the rows under their day in Milagros', () => {
    const rows = ['2026-12-25T16:10:00Z', '2026-12-25T02:00:00Z', '2026-12-22T02:00:00Z'].map((at) => ({ at }));
    expect(byDay(rows, (r) => r.at, '2026-12-26').map((d) => [d.label, d.rows.length])).toEqual([
      ['Today, 26 Dec 2026', 1],
      ['Yesterday, 25 Dec 2026', 1],
      ['Tuesday, 22 Dec 2026', 1],
    ]);
    expect(dayTitle('2025-12-26T02:00:00Z', '2026-12-26')).toBe('Friday, 26 Dec 2025');
  });
});
