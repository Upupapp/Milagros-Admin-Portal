import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ResidentsApi, DuplicatePair as StaffDuplicate } from '../../core/residents-api';
import { until } from '../../../testing/until';
import { LiveDuplicates, detailKey, foundWords, validDuplicatePending } from './duplicates';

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
  it('says in plain words what the resident answered in the app (26 Dec 2026)', async () => {
    const s = setup();
    await review(s);
    expect(s.fixture.nativeElement.textContent).toContain('What the resident answered in the app');
    expect(s.fixture.nativeElement.textContent).toContain('No answer yet.');
    const answer = (citizen_response: string) => s.page.answerWords({ ...pair(), citizen_response });
    expect(answer('confirmed')).toBe('“Yes, this is me”: the second account is theirs too.');
    expect(answer('reported')).toBe('“No, this is not me”: the second account is not theirs.');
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
    expect(s.page.notice()).toContain('Saved. The record and its history below are up to date.');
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
    // The replacement actor's own list selects its first pair; the old actor's settled reply is never shown.
    expect(s.page.detail()?.status ?? null).not.toBe('settled');
    expect(s.fixture.nativeElement.textContent).not.toContain('Synthetic decision');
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
  it('selects the first pair when the list loads and shows a clicked card in the panel, decisions at its top', async () => {
    const s = setup();
    const second: StaffDuplicate = {
      ...pair(),
      id: 'pair-b',
      ref: 'DUP-SECOND',
      sides: pair().sides.map((x) => ({ ...x, name: x.name + ' B' })),
    };
    s.api.duplicates.mockResolvedValue({ total: 2, items: [pair(), second], next_cursor: null });
    s.api.duplicate.mockImplementation(async (id: string) => (id === 'pair-b' ? second : pair()));
    await s.page.loadList();
    const el = s.fixture.nativeElement as HTMLElement;
    await until(
      () => s.page.detail()?.id === 'pair-a' && !!el.querySelector('.panel h2'),
      () => s.fixture.detectChanges(),
    );
    const cards = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.cards .pick'));
    expect(cards().map((c) => c.getAttribute('aria-current'))).toEqual(['true', 'false']);
    expect(el.querySelector('.panel h2')!.textContent!.trim()).toBe('DUP-SYNTHETIC · Synthetic first and Synthetic second');
    expect(el.querySelector('.lhead .count')!.textContent).toContain('2 open pairs');
    // The decision buttons are at the top of the panel, before the two accounts.
    const head = el.querySelector('.panel .panel-head')!;
    expect(Array.from(head.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual([
      'Same person: keep first account',
      'Different people',
    ]);
    expect(head.compareDocumentPosition(el.querySelector('.panel .sides')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cards()[1].click();
    await until(
      () => s.page.detail()?.id === 'pair-b',
      () => s.fixture.detectChanges(),
    );
    expect(cards().map((c) => c.getAttribute('aria-current'))).toEqual(['false', 'true']);
    expect(el.querySelector('.panel h2')!.textContent!.trim()).toBe('DUP-SECOND · Synthetic first B and Synthetic second B');
    Array.from(el.querySelectorAll<HTMLButtonElement>('.panel-head button'))
      .find((b) => b.textContent!.trim() === 'Different people')!
      .click();
    s.fixture.detectChanges();
    expect(s.page.asking()).toBe('different');
    expect(document.querySelector('[role=alertdialog]')!.textContent).toContain('Different people?');
  });
  it('switches Open, Settled and All with the segmented control, and a settled pair offers Reopen at the panel top', async () => {
    const s = setup();
    await ready(s);
    s.api.duplicates.mockResolvedValue({ total: 1, items: [settled()], next_cursor: null });
    s.api.duplicate.mockResolvedValue(settled());
    const el = s.fixture.nativeElement as HTMLElement;
    const seg = Array.from(el.querySelectorAll<HTMLButtonElement>('.seg button'));
    expect(seg.map((b) => [b.textContent!.trim(), b.getAttribute('aria-pressed')])).toEqual([
      ['Open', 'true'],
      ['Settled', 'false'],
      ['All', 'false'],
    ]);
    seg[1].click();
    await until(
      () => s.page.detail()?.status === 'settled' && !!el.querySelector('.panel-head'),
      () => s.fixture.detectChanges(),
    );
    expect(s.api.duplicates).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'settled' }), expect.any(AbortSignal));
    const head = el.querySelector('.panel-head')!;
    expect(Array.from(head.querySelectorAll('button')).map((b) => b.textContent!.trim())).toEqual(['Reopen this pair']);
    expect(el.querySelector('#pair-history')).not.toBeNull();
    expect(el.textContent).toContain('Synthetic decision');
  });
  it('hides decisions without Verify and Open this account without the registry', async () => {
    const s = setup();
    await ready(s);
    const el = s.fixture.nativeElement as HTMLElement;
    await until(
      () => !!el.querySelector('.panel-head'),
      () => s.fixture.detectChanges(),
    );
    expect(el.querySelectorAll('.side a')).toHaveLength(0); // the person has no resident registry
    s.current.set({
      ...person,
      tabs: { residents: { subs: ['duplicate-accounts', 'resident-registry'], items: { 'Duplicate accounts': ['View'] } } },
    });
    s.fixture.detectChanges();
    await until(
      () => !!el.querySelector('.panel-head'),
      () => s.fixture.detectChanges(),
    );
    expect(el.querySelectorAll('.panel-head button')).toHaveLength(0);
    expect(el.textContent).toContain(
      'You can read this pair, but not decide it. Who can join the accounts or keep them apart: the Super Admin.',
    );
    expect(Array.from(el.querySelectorAll('.side a')).map((a) => a.getAttribute('href'))).toEqual([
      '/residents/resident/first',
      '/residents/resident/second',
    ]);
    // A settled pair waits for nobody any more (28 Dec 2026).
    s.page.detail.update((d) => ({ ...d!, status: 'settled' }));
    s.fixture.detectChanges();
    expect(el.textContent).not.toContain('Who can join the accounts or keep them apart');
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

/** E2E 11 Dec 2026: "Match 100 · Same name, date of birth and barangay" beside two different names, after a rename. */
describe('settling a pair as the same person', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  it('FA-3 (25 Dec 2026): says to wait while the second account’s family is inside a center, which it would stop for everyone', async () => {
    const s = setup();
    await review(s);
    s.page.asking.set('same');
    s.fixture.detectChanges();
    const words = document.querySelector('[role=alertdialog]')!.textContent!.replace(/\s+/g, ' ');
    expect(words).toContain('Same person?');
    expect(words).toContain("If the second account's family is inside an evacuation center now, settle this pair after they have left.");
    s.page.asking.set('different');
    s.fixture.detectChanges();
    expect(document.querySelector('[role=alertdialog]')!.textContent).not.toContain('inside an evacuation center');
  });
});

describe('a pair whose residents changed their details since it was flagged', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  const flagged = { rule: 'name_birthdate_barangay', fields: ['name', 'birthdate', 'barangay'], score: 100 };
  const text = (s: ReturnType<typeof setup>) => (s.fixture.nativeElement.textContent as string).replace(/\s+/g, ' ');
  const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ');
  const panel = (s: ReturnType<typeof setup>) => (s.fixture.nativeElement as HTMLElement).querySelector('.panel')!;
  const decisions = (s: ReturnType<typeof setup>) =>
    Array.from(s.fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .map((b) => b.textContent?.trim())
      .filter((t) => t === 'Same person: keep first account' || t === 'Different people');

  it('says so and shows how the accounts compare now, keeping the decision buttons', async () => {
    const s = setup();
    await review(s, {
      ...pair(),
      match: flagged,
      match_now: { rule: 'name_birthdate', fields: ['name', 'birthdate'], score: 80 },
      details_changed: true,
    });
    expect(text(s)).toContain("The residents' details changed since this pair was flagged.");
    expect(text(s)).toContain('When flagged: Match 100');
    expect(text(s)).toContain('Now: Match 80 · Same name and date of birth (name and date of birth match).');
    expect(text(s)).not.toContain('No longer matches');
    expect(panel(s).querySelector('.scorebar')).not.toBeNull();
    expect(decisions(s)).toEqual(['Same person: keep first account', 'Different people']);
  });

  it('says they no longer match when the server finds no rule that matches now', async () => {
    const s = setup();
    await review(s, { ...pair(), match: flagged, match_now: null, details_changed: true });
    expect(text(s)).toContain("The residents' details changed since this pair was flagged.");
    expect(text(s)).toContain('They no longer match by name and date of birth, by mobile number or by email.');
    expect(text(s)).not.toContain('Now: Match');
    // E2E 11 Dec 2026: no flagged score and full bar beside that note; the flagged rule stays, named as such.
    expect(words(panel(s))).toContain('No longer matches · when flagged: Same name, date of birth and barangay');
    expect(words(panel(s))).not.toContain('Match 100');
    expect(panel(s).querySelector('.scorebar')).toBeNull();
    expect(decisions(s)).toEqual(['Same person: keep first account', 'Different people']);
  });

  it('a card whose pair no longer matches says so, with no score or bar; a pair that still matches keeps both', async () => {
    const s = setup();
    const gone: StaffDuplicate = { ...pair(), match: flagged, match_now: null, details_changed: true };
    const still: StaffDuplicate = {
      ...pair(),
      id: 'pair-b',
      ref: 'DUP-SECOND',
      match: flagged,
      match_now: flagged,
      details_changed: false,
    };
    s.api.duplicates.mockResolvedValue({ total: 2, items: [gone, still], next_cursor: null });
    s.api.duplicate.mockImplementation(async (id: string) => (id === 'pair-b' ? still : gone));
    await s.page.loadList();
    const el = s.fixture.nativeElement as HTMLElement;
    const cards = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.cards .pick'));
    await until(
      () => cards().length === 2 && s.page.detail()?.id === 'pair-a' && !!el.querySelector('.panel h2'),
      () => s.fixture.detectChanges(),
    );
    expect(words(cards()[0])).toContain('No longer matches · Brgy. Tawad');
    expect(words(cards()[0])).not.toContain('Match 100');
    expect(words(cards()[0])).not.toContain('details changed');
    expect(cards()[0].querySelector('.scorebar')).toBeNull();
    expect(words(cards()[1])).toContain('Match 100 · Brgy. Tawad');
    expect(cards()[1].querySelector('.scorebar')).not.toBeNull();
    // The open pair's panel says the same under its heading.
    expect(panel(s).querySelector('.scorebar')).toBeNull();
    expect(words(panel(s))).not.toContain('Match 100');
  });

  it('says nothing more when the details still match, or when an older server sends neither field', async () => {
    const s = setup();
    await review(s, { ...pair(), match: flagged, match_now: flagged, details_changed: false });
    expect(text(s)).not.toContain('details changed');
    expect(text(s)).not.toContain('When flagged');
    expect(text(s)).toContain('Match 100');
    expect(text(s)).toContain('Same name, date of birth and barangay');
    s.api.duplicate.mockResolvedValue(pair());
    await s.page.readDetail('pair-a');
    s.fixture.detectChanges();
    expect(text(s)).not.toContain('details changed');
    expect(text(s)).not.toContain('When flagged');
  });
});

/** E2E round 9 (11 Dec 2026): "(matches)" beside two dates of birth of a pair that no longer matches; "found by Register". */
describe('the details of a pair are compared as they are now, and its source is named in plain words', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  const flagged = { rule: 'name_birthdate_barangay', fields: ['name', 'birthdate', 'barangay'], score: 100 };
  const sides = (first: [string, string][], second: [string, string][]) =>
    pair().sides.map((s, i) => ({ ...s, fields: i === 0 ? first : second }));
  const shown = (s: ReturnType<typeof setup>) =>
    Array.from((s.fixture.nativeElement as HTMLElement).querySelectorAll('.side dd')).map((e) =>
      (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const panel = (s: ReturnType<typeof setup>) =>
    ((s.fixture.nativeElement as HTMLElement).querySelector('.panel')?.textContent ?? '').replace(/\s+/g, ' ');

  it('E2E round 9 (11 Dec 2026): reads "(matches)" only beside details that are recorded and the same on both accounts now', async () => {
    const s = setup();
    const el = s.fixture.nativeElement as HTMLElement;
    // The server's list still says the dates of birth match; the accounts carry different dates now.
    await review(s, {
      ...pair(),
      match: flagged,
      match_now: null,
      details_changed: true,
      sides: sides(
        [
          ['Date of birth', '2000-01-01'],
          ['Address', 'Purok 1, Tawad'],
          ['ID shown', 'Not recorded'],
        ],
        [
          ['Date of birth', '2000-02-01'],
          ['Address', ' purok 1,  TAWAD '],
          ['ID shown', 'Not recorded'],
        ],
      ),
      same: [true, false, true],
    });
    await until(
      () => el.querySelectorAll('.side dd').length === 6,
      () => s.fixture.detectChanges(),
    );
    expect(shown(s)).toEqual([
      '1 Jan 2000',
      'Purok 1, Tawad (matches)',
      'Not recorded',
      '1 Feb 2000',
      'purok 1, TAWAD (matches)',
      'Not recorded',
    ]);
    expect(el.querySelectorAll('.side dd.match').length).toBe(2);

    // The same calendar day written as a date and as a Manila date and time still matches.
    await review(s, {
      ...pair(),
      sides: sides([['Date of birth', '2000-01-01']], [['Date of birth', '2000-01-01T00:00:00+08:00']]),
      same: [false],
    });
    await until(
      () => shown(s).length === 2,
      () => s.fixture.detectChanges(),
    );
    expect(shown(s).every((t) => t.endsWith('(matches)'))).toBe(true);
  });

  it('E2E round 9 (11 Dec 2026): two equal masked mobile numbers match only when the current match names the mobile number', async () => {
    const s = setup();
    const mobile = sides([['Mobile', '09XX XXX 0004']], [['Mobile', '09XX XXX 0004']]);
    await review(s, { ...pair(), match: flagged, match_now: flagged, details_changed: false, sides: mobile, same: [true] });
    await until(
      () => shown(s).length === 2,
      () => s.fixture.detectChanges(),
    );
    expect(shown(s)).toEqual(['09XX XXX 0004', '09XX XXX 0004']);
    const byMobile = { rule: 'mobile', fields: ['mobile'], score: 90 };
    await review(s, { ...pair(), match: byMobile, match_now: byMobile, details_changed: false, sides: mobile, same: [true] });
    await until(
      () => shown(s).every((t) => t.endsWith('(matches)')),
      () => s.fixture.detectChanges(),
    );
    expect(
      s.page.sameNow({ ...pair(), match: byMobile, match_now: null, details_changed: true, sides: mobile }, ['Mobile', '09XX XXX 0004']),
    ).toBe(false);
  });

  it('E2E round 9 (11 Dec 2026): says where the pair was found in plain words, for every source the server sends', async () => {
    const s = setup();
    await review(s, { ...pair(), detected_by: 'register' });
    await until(
      () => panel(s).includes('Found at sign-up'),
      () => s.fixture.detectChanges(),
    );
    expect(panel(s)).not.toContain('found by');
    expect(panel(s)).not.toContain('Register');
    await review(s, { ...pair(), match: flagged, match_now: null, details_changed: true, detected_by: 'scan' });
    await until(
      () => panel(s).includes('No longer matches') && panel(s).includes('Found in the nightly check'),
      () => s.fixture.detectChanges(),
    );
    expect(foundWords('Register')).toBe('Found at sign-up');
    expect(foundWords('import_review')).toBe('Found by the duplicate check');
    expect(foundWords('')).toBe('Found by the duplicate check');
    expect(detailKey('Not recorded')).toBe('');
    expect(detailKey('1999-12-31T16:00:00Z')).toBe('2000-01-01');
  });
});

/** E2E 11 Dec 2026: "DUP-0001 · <first name>" named one account of a pair whose second account carries another name. */
describe('a pair is named by both its accounts', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  const heading = (el: HTMLElement) => el.querySelector('.panel h2')?.textContent?.trim();

  it('in the panel heading and on its card; one name once when both accounts carry it', async () => {
    const s = setup();
    const el = s.fixture.nativeElement as HTMLElement;
    await review(s);
    await until(
      () => !!el.querySelector('.cards .pick .name') && !!heading(el),
      () => s.fixture.detectChanges(),
    );
    expect(heading(el)).toBe('DUP-SYNTHETIC · Synthetic first and Synthetic second');
    expect(el.querySelector('.cards .pick .name')!.textContent!.trim()).toBe('Synthetic first and Synthetic second');
    await review(s, { ...pair(), sides: pair().sides.map((x) => ({ ...x, name: 'Synthetic same' })) });
    expect(heading(el)).toBe('DUP-SYNTHETIC · Synthetic same (both accounts)');
    expect(s.page.pairNames({ ...pair(), sides: [] })).toBe('');
  });
});
