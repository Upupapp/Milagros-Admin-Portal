import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ResidentsApi, DuplicatePair as StaffDuplicate } from '../../core/residents-api';
import { LiveDuplicates, validDuplicatePending } from './duplicates';

const person: Person = {
  id: 'reviewer-a',
  name: 'Synthetic reviewer',
  role: 'Descriptive title',
  superAdmin: false,
  scope: ['Tawad'],
  tabs: { residents: { subs: ['duplicate-accounts'], items: { 'Duplicate accounts': ['View', 'Verify'] } } },
};
const pair = (): StaffDuplicate => ({
  id: 'pair-a',
  ref: 'DUP-SYNTHETIC',
  barangay: 'Tawad',
  status: 'open',
  resolution: null,
  outcome: '',
  match: { rule: 'Matching details', fields: ['Birthday'], score: 3 },
  detected_by: 'register',
  detected_at: '2026-10-30T00:00:00Z',
  citizen_response: null,
  sides: [
    {
      account_id: 'first',
      resident_no: 'SYN-A',
      name: 'Synthetic first',
      kind: 'Signed up today',
      verified: false,
      status: 'Pending Review',
      blocked: false,
      fields: [['Birthday', '2000-01-01']],
    },
    {
      account_id: 'second',
      resident_no: 'SYN-B',
      name: 'Synthetic second',
      kind: 'Second sign-up',
      verified: false,
      status: 'Pending Review',
      blocked: false,
      fields: [['Birthday', '2000-01-01']],
    },
  ],
  same: [true],
  can_reopen: false,
  merged_request_ids: [],
  history: [],
  version: 1,
});
const settled = (decision: 'same' | 'different' = 'same'): StaffDuplicate => ({
  ...pair(),
  status: 'settled',
  resolution: decision,
  version: 2,
  can_reopen: true,
  history: [{ what: 'Synthetic decision', by: 'Synthetic reviewer', at: '2026-10-30T01:00:00Z' }],
});
function setup() {
  const current = signal(person),
    actor = signal<Person | null>(person),
    scopeFilter = signal('ALL');
  const api = {
    duplicates: vi.fn().mockResolvedValue({ total: 1, items: [pair()], next_cursor: null }),
    duplicate: vi.fn().mockResolvedValue(pair()),
    resolve: vi.fn().mockResolvedValue(settled()),
    reopen: vi.fn().mockResolvedValue({ ...pair(), version: 3 }),
  };
  TestBed.configureTestingModule({
    imports: [LiveDuplicates],
    providers: [
      provideRouter([]),
      { provide: ResidentsApi, useValue: api },
      { provide: AccessService, useValue: { current, signedIn: actor, scopeFilter } },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveDuplicates);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, api, current, actor, scopeFilter };
}
async function ready(s: ReturnType<typeof setup>) {
  await Promise.resolve();
  await Promise.resolve();
  s.fixture.detectChanges();
}
async function review(s: ReturnType<typeof setup>, value = pair()) {
  await ready(s);
  s.api.duplicate.mockResolvedValue(value);
  await s.page.readDetail(value.id);
  s.fixture.detectChanges();
}
describe('canonical duplicate review and write recovery', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  it('reads canonical pair/status/version/history without asserting first account is verified', async () => {
    const s = setup();
    await review(s);
    expect(s.api.duplicate).toHaveBeenCalledWith('pair-a', expect.any(AbortSignal));
    expect(s.fixture.nativeElement.textContent).toContain('First account (kept for Same person)');
    expect(s.fixture.nativeElement.textContent).toContain('Not verified');
    expect(s.fixture.nativeElement.textContent).toContain('(matches)');
    expect(s.fixture.nativeElement.textContent).not.toContain('verified account kept');
  });
  it('sends one confirmed resolve using the reviewed current version and rereads after successful response', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    s.api.duplicate.mockResolvedValueOnce(pair()).mockResolvedValue(settled());
    await s.page.submit();
    s.fixture.detectChanges();
    expect(s.api.resolve).toHaveBeenCalledExactlyOnceWith('pair-a', 'same', 1, false, expect.any(Function));
    expect(s.page.detail()?.version).toBe(2);
    expect(s.page.pending()).toBeNull();
    expect(s.page.notice()).toContain('Saved response received');
    await s.page.submit();
    expect(s.api.resolve).toHaveBeenCalledTimes(1);
  });
  it('does not send after preflight detects a newer version and requires renewed review', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('different');
    s.api.duplicate.mockResolvedValue(settled('different'));
    await s.page.submit();
    expect(s.api.resolve).not.toHaveBeenCalled();
    expect(s.page.asking()).toBeNull();
    expect(s.page.notice()).toContain('No action was sent');
  });
  it('retains uncertain intent through reload and uses current GET without replay or attributing causality', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    s.api.resolve.mockRejectedValue(new ApiError(0, 'NETWORK', 'lost'));
    await s.page.submit();
    expect(s.page.pending()?.action).toBe('same');
    expect(s.page.detail()).toBeNull();
    const saved = sessionStorage.getItem(sessionStorage.key(0)!);
    expect(saved).not.toContain('Synthetic first');
    s.fixture.destroy();
    const t = TestBed.createComponent(LiveDuplicates);
    t.detectChanges();
    await Promise.resolve();
    expect(t.componentInstance.pending()?.id).toBe('pair-a');
    s.api.duplicate.mockResolvedValue(settled());
    await t.componentInstance.readPending();
    t.detectChanges();
    expect(t.componentInstance.changedAfterPending()).toBe(true);
    expect(s.api.resolve).toHaveBeenCalledTimes(1);
    t.componentInstance.acknowledgeCurrent();
    expect(t.componentInstance.notice()).toContain('does not prove who caused');
  });
  it('keeps an unchanged uncertain revision fenced and never silently retries', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('different');
    s.api.resolve.mockRejectedValue(new ApiError(503, 'INTERNAL', 'uncertain'));
    await s.page.submit();
    await s.page.readPending();
    s.page.acknowledgeCurrent();
    s.page.prepare('different');
    await s.page.submit();
    expect(s.page.pending()).not.toBeNull();
    expect(s.api.resolve).toHaveBeenCalledTimes(1);
  });
  it('clears a definite version conflict and leaves subsequent action to explicit current review', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    s.api.resolve.mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'changed'));
    await s.page.submit();
    expect(s.page.pending()).toBeNull();
    expect(s.page.detail()).toBeNull();
    expect(s.page.notice()).toContain('action was refused');
    expect(s.api.resolve).toHaveBeenCalledTimes(1);
  });
  it('requires Verify as well as can_reopen and a 10–500 character reason; no client CAS invented', async () => {
    const s = setup();
    await review(s, settled());
    s.page.prepare('reopen');
    s.page.reason.set('short');
    await s.page.submit();
    expect(s.api.reopen).not.toHaveBeenCalled();
    s.page.reason.set('Synthetic reviewed reason');
    await s.page.submit();
    expect(s.api.reopen).toHaveBeenCalledExactlyOnceWith('pair-a', 'Synthetic reviewed reason', expect.any(Function));
    const viewOnly = {
      ...person,
      role: 'Super Admin',
      tabs: { residents: { subs: ['duplicate-accounts'], items: { 'Duplicate accounts': ['View'] } } },
    };
    s.current.set(viewOnly);
    s.fixture.detectChanges();
    await ready(s);
    await review(s, settled());
    s.page.prepare('reopen');
    expect(s.page.asking()).toBeNull();
  });
  it('clears all private data and pending confirmation on effective authority loss', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    s.page.type('Synthetic private search');
    s.current.set({ ...person, tabs: {} });
    s.fixture.detectChanges();
    expect(s.page.detail()).toBeNull();
    expect(s.page.items()).toEqual([]);
    expect(s.page.asking()).toBeNull();
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic first');
    expect(s.page.typed()).toBe('');
    expect(s.page.query()).toBe('');
  });
  it('does not show late detail from an old identity or dispatch after account replacement during preflight', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    let resolve!: (d: StaffDuplicate) => void;
    s.api.duplicate.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.submit();
    s.actor.set({ ...person, id: 'reviewer-b' });
    s.current.set({ ...person, id: 'reviewer-b' });
    resolve(pair());
    await task;
    s.fixture.detectChanges();
    expect(s.api.resolve).not.toHaveBeenCalled();
    expect(s.page.detail()).toBeNull();
  });
  it('retains the old actor fence but does not expose a late mutation response to a replacement actor', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    let resolve!: (d: StaffDuplicate) => void;
    s.api.resolve.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const task = s.page.submit();
    await Promise.resolve();
    s.actor.set({ ...person, id: 'reviewer-b' });
    s.current.set({ ...person, id: 'reviewer-b' });
    s.fixture.detectChanges();
    resolve(settled());
    await task;
    s.fixture.detectChanges();
    expect(s.page.detail()).toBeNull();
    expect(s.page.pending()).toBeNull();
    expect(sessionStorage.length).toBe(1);
  });
  it('fails closed if it cannot retain the uncertainty marker, without sending the action', async () => {
    const s = setup();
    await review(s);
    s.page.prepare('same');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await s.page.submit();
    expect(s.api.resolve).not.toHaveBeenCalled();
    expect(s.page.storageError()).toBe(true);
  });
  it('does not retain stale details after server denial and has genuine empty/error list states', async () => {
    const s = setup();
    await review(s);
    s.api.duplicate.mockRejectedValueOnce(new ApiError(403, 'OUT_OF_SCOPE', 'denied'));
    await s.page.readDetail('pair-a');
    expect(s.page.denied()).toBe(true);
    expect(s.page.detail()).toBeNull();
    expect(s.page.items()).toEqual([]);
    s.api.duplicates.mockResolvedValueOnce({ total: 0, items: [], next_cursor: null });
    await s.page.loadList();
    s.fixture.detectChanges();
    expect(s.fixture.nativeElement.textContent).toContain('No flagged pairs');
    s.api.duplicates.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'lost'));
    await s.page.loadList();
    expect(s.page.items()).toEqual([]);
    expect(s.page.total()).toBeNull();
  });
  it('retains malformed recovery data as a blocker instead of silently discarding possible writes', () => {
    expect(validDuplicatePending({ schema: 1, id: 'pair-a', action: 'same', version: 1 })).toBe(true);
    expect(validDuplicatePending({ schema: 1, id: 'pair-a', action: 'merge', version: 1 })).toBe(false);
    expect(validDuplicatePending({ schema: 1, id: 'pair-a', action: 'same', version: 1, name: 'private' })).toBe(false);
  });
  it('preserves supported search, header scope and forward/back cursor reads', async () => {
    const s = setup();
    await ready(s);
    s.api.duplicates.mockResolvedValueOnce({ items: [pair()], total: 11, next_cursor: 'page-two' });
    await s.page.loadList();
    s.api.duplicates.mockResolvedValueOnce({ items: [{ ...pair(), id: 'pair-b' }], total: 11, next_cursor: null });
    await s.page.loadList(true);
    expect(s.api.duplicates).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'page-two', limit: 10 }), expect.any(AbortSignal));
    expect(s.page.page()).toBe(1);
    expect(s.page.items()[0].id).toBe('pair-b');
    await s.page.loadList(false, true);
    expect(s.page.page()).toBe(0);
    s.page.query.set('Synthetic');
    s.scopeFilter.set('Tawad');
    s.fixture.detectChanges();
    await ready(s);
    expect(s.api.duplicates).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'Synthetic', barangay: 'Tawad', cursor: null }),
      expect.any(AbortSignal),
    );
  });
});
