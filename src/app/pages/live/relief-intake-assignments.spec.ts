import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, type Person } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import type { AssignmentBody, AssignmentControl, AssignmentOutcome, AssignmentRecord } from '../../core/relief-intake-assignment-types';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import type { StaffAccount } from '../../core/staff-accounts';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { ReliefIntakeAssignmentsPage } from './relief-intake-assignments';

const ME = 'admin-person';
const THEM = 'staff-target';
const NAME = 'MSWDO Staff 2';
const LABELS: Record<string, string> = {
  tulong_food: 'Food / Relief Assistance',
  tulong_hygiene: 'Hygiene kits',
  tulong_pension: 'Social Pension',
  tulong_burial: 'Burial Assistance',
};
const RELIEF = { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } };

/** Someone who may give and take away, and who can open the Audit log. */
const admin = (actions = ['Grant', 'Revoke'], subs = ['admin-users', 'permissions', 'audit-log']): Person => ({
  id: ME,
  name: 'Synthetic administrator',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { access: { subs, items: { 'Admin users': ['View'], Permissions: ['View', ...actions] } } },
});
/** They can also open Relief & logistics, so the relief rules can be read (relief-rules/service.ts `staff`). */
const reliefAdmin = (actions?: string[]): Person => ({ ...admin(actions), tabs: { ...admin(actions).tabs, ...RELIEF } });
const account = (more: Partial<StaffAccount> = {}): StaffAccount => ({
  id: 'u-2',
  person_id: THEM,
  name: NAME,
  email: 'mswdo2@milagros-admin.test',
  role: 'MSWDO staff',
  role_key: 'mswdo-staff',
  super_admin: false,
  scope: ['Tawad'],
  tab_count: 1,
  disabled_at: null,
  version: 3,
  person: { tabs: RELIEF },
  ...more,
});
/** One assignment as the server keeps it: of one program, or of every request (null). */
const given = (program: string | null, more: Partial<AssignmentRecord> = {}): AssignmentRecord => ({
  id: 'a-' + (program ?? 'every'),
  version: 1,
  person_id: THEM,
  active: true,
  recorded_at: '2026-12-18T02:00:00Z',
  scope: program
    ? { kind: 'program', program: { key: program, label: LABELS[program] ?? program, label_source: 'current_lookup' } }
    : { kind: 'tulong_overall' },
  ...more,
});
/** The relief reviews of one person as the server keeps them (Milagros-Backend relief-intake/service.ts `control`, `assign`). */
class Reviews {
  active = true;
  grant = true;
  revoke = true;
  programs = Object.keys(LABELS);
  readonly sent: AssignmentBody[] = [];
  constructor(public rows: AssignmentRecord[] = []) {}
  now(): AssignmentControl {
    const capability = (allowed: boolean) => ({
      allowed,
      reasons: allowed ? [] : [{ code: 'INTAKE_PERMISSION_REQUIRED', detail: 'Current assignment and action required' }],
    });
    return structuredClone({
      contract: 'S07-INTAKE-ASSIGNMENTS-1',
      actor: { user_id: 'u-1', person_id: ME },
      target: { user_id: 'u-2', person_id: THEM, label: NAME, active: this.active },
      capabilities: { grant: capability(this.grant), revoke: capability(this.revoke) },
      assignments: this.rows,
      programs: this.programs.map((key) => ({ key, label: LABELS[key], label_source: 'current_lookup' })),
      server_time: '2026-12-19T00:00:00Z',
    } as AssignmentControl);
  }
  save(body: AssignmentBody): AssignmentOutcome {
    this.sent.push(body);
    const fresh = given(body.scope.kind === 'program' ? body.scope.program_key : null),
      old = this.rows.find((r) => r.id === fresh.id);
    if ((old?.version ?? 0) !== body.expected_version) throw new ApiError(409, 'VERSION_CONFLICT', 'Changed meanwhile');
    this.rows = [...this.rows.filter((r) => r !== old), { ...fresh, version: body.expected_version + 1, active: body.active }];
    return { original: {} as never, current: this.now() };
  }
  readonly control = vi.fn(async (): Promise<AssignmentControl> => this.now());
  readonly update = vi.fn(async (_person: string, body: AssignmentBody): Promise<AssignmentOutcome> => this.save(body));
}
/** Which programs give relief: 'relief', 'other', 'closed' (this person can't open it) or 'fails' (its rule can't be read). */
const rules = (kinds: Record<string, 'relief' | 'other' | 'closed' | 'fails'>) => ({
  programs: vi.fn(async () => ({
    items: Object.entries(kinds).map(([key, kind]) => ({
      program: { key, label: LABELS[key] },
      can_open: { allowed: kind !== 'closed' },
    })),
    next_cursor: null,
  })),
  rules: vi.fn(async (key: string) => {
    if (kinds[key] === 'fails') throw new ApiError(500, 'INTERNAL', 'x');
    return { head: kinds[key] === 'relief' ? { active: null, draft: { id: 'd' }, last_revocation: null } : null, options: {} };
  }),
});
const ALL = { tulong_food: 'relief', tulong_hygiene: 'relief', tulong_pension: 'other', tulong_burial: 'closed' } as const;

async function open(
  server = new Reviews(),
  opts: { who?: Person; viewingAs?: string; person?: Partial<StaffAccount>; operations?: unknown } = {},
) {
  const who = opts.who ?? reliefAdmin();
  const get = vi.fn(async (path: string) => {
    if (path === '/staff/users/' + THEM) return account(opts.person);
    if (path === '/staff/roles') return { items: [] };
    if (path === '/staff/audit-log') return { items: [{ actor_person_id: 'sa', actor_name: 'Super Admin' }] };
    throw new ApiError(404, 'NOT_FOUND', path);
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'access/admin-users/:personId/relief-intake-assignments', component: ReliefIntakeAssignmentsPage }]),
      {
        provide: AccessService,
        useValue: {
          current: signal(who),
          signedIn: signal(who),
          viewingAs: signal(opts.viewingAs ?? null),
          scopeFilter: signal(null),
        },
      },
      { provide: ApiClient, useValue: { get } },
      { provide: ReliefIntakeAssignmentApi, useValue: server },
      { provide: ReliefOperationsApi, useValue: opts.operations ?? rules(ALL) },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/access/admin-users/' + THEM + '/relief-intake-assignments', ReliefIntakeAssignmentsPage);
  const el = harness.routeNativeElement as HTMLElement;
  const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
  const lines = () => [...el.querySelectorAll('tbody tr')];
  const rows = () =>
    lines().map((tr) => ({
      label: words(tr.querySelector('b')),
      note: words(tr.querySelector('.s')),
      where: words(tr.querySelector('.where')),
      since: words(tr.querySelector('.since')),
      on: tr.querySelector('input')!.checked,
      fixed: tr.querySelector('input')!.disabled,
    }));
  const press = (e: HTMLElement | null | undefined) => {
    if (!e) throw new Error('Nothing to press');
    e.click();
    harness.detectChanges();
  };
  const tick = (label: string) =>
    press(
      lines()
        .find((tr) => words(tr.querySelector('b')) === label)
        ?.querySelector('input'),
    );
  const bar = () => el.querySelector<HTMLElement>('app-save-bar .bar');
  const button = (text: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => words(b) === text);
  const text = () => words(el);
  return { page, el, words, settle, rows, press, tick, bar, button, text };
}

describe('Relief reviews of one staff member', () => {
  it('shows one row for each thing with a tick, the barangays, since when and by whom, as a tab of that person', async () => {
    const x = await open(new Reviews([given('tulong_food')]));
    await x.settle(() => x.rows().length === 3 && x.rows()[1].since.includes('by'));
    expect(x.rows()).toEqual([
      { label: 'Every relief request', note: 'New ones too, whatever the program', where: '', since: '', on: false, fixed: false },
      { label: LABELS['tulong_food'], note: '', where: 'Tawad', since: 'Since 18 Dec 2026, by Super Admin', on: true, fixed: false },
      { label: 'Hygiene kits', note: '', where: '', since: '', on: false, fixed: false },
    ]);
    expect(x.words(x.el.querySelector('h1'))).toBe(NAME);
    expect(x.text()).toContain('MSWDO staff · Tawad');
    expect(x.words(x.el.querySelector('app-person-tabs [aria-current=page]'))).toBe('Relief reviews');
    expect(x.bar()).toBeNull();
    for (const old of ['I checked', 'Activate', 'Revoke', 'Recorded', 'assignment']) expect(x.text()).not.toContain(old);
  });

  it('says it when they review nothing yet', async () => {
    const x = await open(new Reviews([given('tulong_food', { active: false, version: 2 })]));
    await x.settle(() => x.rows().length === 3);
    expect(x.text()).toContain('They review no relief requests yet.');
    expect(x.rows().some((r) => r.on)).toBe(false);
  });

  it('saves several ticks in one go, giving first, each with the version it was read with', async () => {
    const server = new Reviews([given('tulong_food', { version: 4 })]);
    const x = await open(server);
    await x.settle(() => x.rows().length === 3);
    x.tick(LABELS['tulong_food']);
    x.tick('Hygiene kits');
    expect(x.words(x.bar())).toContain('Not saved: 1 to give, 1 to take away.');
    expect(x.rows().map((r) => r.since)).toEqual(['', 'Taken away when you save', 'Not saved yet']);
    expect(server.update).not.toHaveBeenCalled();
    x.press(x.button('Save'));
    await x.settle(() => !x.bar());
    expect(server.sent.map((b) => [b.scope, b.active, b.expected_version])).toEqual([
      [{ kind: 'program', program_key: 'tulong_hygiene' }, true, 0],
      [{ kind: 'program', program_key: 'tulong_food' }, false, 4],
    ]);
    expect(x.text()).toContain('Saved. They review the relief requests for Hygiene kits.');
    expect(
      TestBed.inject(Toasts)
        .list()
        .map((t) => t.text),
    ).toContain('Saved. They review the relief requests for Hygiene kits.');
    expect(x.page.typed.dirty()).toBe(false);
  });

  it('counts every program as part of "Every relief request", and leaves one given on its own to be taken away', async () => {
    const server = new Reviews([given('tulong_food')]);
    const x = await open(server);
    await x.settle(() => x.rows().length === 3);
    x.tick('Every relief request');
    expect(x.rows().map((r) => [r.on, r.fixed, r.note])).toEqual([
      [true, false, 'New ones too, whatever the program'],
      [true, false, 'Also given on its own'],
      [true, true, 'Part of every relief request'],
    ]);
    expect(x.words(x.bar())).toContain('Not saved: 1 to give.');
    x.press(x.button('Save'));
    await x.settle(() => !x.bar());
    expect(server.sent.map((b) => b.scope)).toEqual([{ kind: 'tulong_overall' }]);
    expect(x.text()).toContain('Saved. They review every relief request.');
  });

  it('asks before a tick that is not saved is lost, and Discard puts it back', async () => {
    const x = await open();
    await x.settle(() => x.rows().length === 3);
    x.tick('Every relief request');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(x.page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    x.press(x.button('Discard'));
    expect(x.bar()).toBeNull();
    expect(x.rows()[0].on).toBe(false);
    expect(x.page.typed.leave()).toBe(true);
    ask.mockRestore();
  });

  it.each<[string, Partial<Reviews>, { who?: Person; person?: Partial<StaffAccount> }, string, boolean[]]>([
    [
      'a turned-off account',
      { active: false, grant: false },
      { person: { disabled_at: '2026-12-01T00:00:00Z' } },
      'This account is turned off, so nothing can be given. What they review can still be taken away.',
      [true, false, true],
    ],
    [
      'someone who may only give',
      { revoke: false },
      { who: reliefAdmin(['Grant']) },
      'You can give them more to review, but not take anything away. Ask the Super Admin for that.',
      [false, true, false],
    ],
    [
      'someone who may only take away',
      { grant: false },
      { who: reliefAdmin(['Revoke']) },
      'You can take away what they review, but not give them more. Ask the Super Admin for that.',
      [true, false, true],
    ],
    [
      'someone who may only look',
      { grant: false, revoke: false },
      { who: reliefAdmin([]) },
      'You can look only. Ask the Super Admin if you need to change this.',
      [true, true, true],
    ],
    [
      'their own account',
      { grant: false, revoke: false },
      { who: { ...reliefAdmin(), id: THEM } },
      'Nobody changes their own relief reviews. Ask the Super Admin.',
      [true, true, true],
    ],
    [
      'another Super Admin',
      { grant: false, revoke: false },
      { person: { super_admin: true, role: 'Super Admin', scope: 'lgu' } },
      'Only they themselves can change this, because they are a Super Admin.',
      [true, true, true],
    ],
  ])('gives the true reason for %s', async (_who, state, opts, reason, fixed) => {
    const x = await open(Object.assign(new Reviews([given('tulong_food')]), state), opts);
    await x.settle(() => x.rows().length === 3 && x.text().includes(reason));
    expect(x.rows().map((r) => r.fixed)).toEqual(fixed);
    // The server's one general reason is worded for another page.
    expect(x.text()).not.toContain('You need the relief permission');
  });

  it('says what they still need for it, with a way to give it only where it is missing', async () => {
    const x = await open(new Reviews(), { person: { scope: [], person: { tabs: {} } } });
    const needs = (y: typeof x) => [...y.el.querySelectorAll('.needs li')].map((li) => y.words(li));
    await x.settle(() => needs(x).length === 2);
    expect(needs(x)).toEqual(["Can't open Relief & logistics yet Change", 'Barangays: none yet Change']);
    expect([...x.el.querySelectorAll('.needs a')].map((a) => a.getAttribute('href'))).toEqual([
      '/access/permissions?person=' + THEM,
      '/access/admin-users?person=' + THEM + '&change=barangays',
    ]);
    expect(x.text()).toContain('MSWDO staff · No barangay yet');
    TestBed.resetTestingModule();
    const y = await open();
    await y.settle(() => needs(y).length === 2);
    expect(needs(y)).toEqual(['Can open Relief & logistics', 'Barangays: Tawad']);
    expect(y.el.querySelector('.needs a')).toBeNull();
  });

  it('never writes over a colleague: the tick stays, and the next save goes over what is there now', async () => {
    const server = new Reviews([given('tulong_food')]);
    const x = await open(server);
    await x.settle(() => x.rows().length === 3);
    x.tick(LABELS['tulong_food']);
    server.rows = [given('tulong_food', { version: 3 })];
    x.press(x.button('Save'));
    await x.settle(() => x.words(x.bar()).includes('Someone else changed this just now.'));
    expect(x.words(x.bar())).toContain('Not saved: 1 to take away.');
    x.press(x.button('Save'));
    await x.settle(() => !x.bar());
    expect(server.sent.map((b) => b.expected_version)).toEqual([1, 3]);
    expect(server.rows[0].active).toBe(false);
  });

  it('looks up what became of a lost answer before anything is sent again', async () => {
    const server = new Reviews();
    const x = await open(server);
    await x.settle(() => x.rows().length === 3);
    const away = () => new ApiError(0, 'NETWORK', 'Network error');
    // It was saved, only the answer got lost.
    server.update.mockImplementationOnce(async (_person, body) => {
      server.save(body);
      throw away();
    });
    x.tick('Hygiene kits');
    x.press(x.button('Save'));
    await x.settle(() => !x.bar());
    expect(x.text()).toContain('Saved. They review the relief requests for Hygiene kits.');
    // It never arrived, and there is no connection to look it up either.
    server.update.mockRejectedValueOnce(away());
    server.control.mockRejectedValueOnce(away());
    x.tick(LABELS['tulong_food']);
    x.press(x.button('Save'));
    await x.settle(() => x.words(x.bar()).includes("We don't know if it was saved"));
    expect(x.button('Save')!.disabled).toBe(true);
    expect(x.button('Discard')!.disabled).toBe(true);
    expect(x.rows().every((r) => r.fixed)).toBe(true);
    x.press(x.button('Check now'));
    await x.settle(() => x.words(x.bar()).includes("It wasn't saved. Try again."));
    expect(server.sent.length).toBe(1);
    x.press(x.button('Save'));
    await x.settle(() => !x.bar());
    expect(server.sent.length).toBe(2);
    expect(x.rows()[1].on).toBe(true);
  });

  it('keeps the rows when they cannot be read again, and says so when the account is gone', async () => {
    const server = new Reviews([given(null)]);
    const x = await open(server);
    await x.settle(() => x.rows().length === 3);
    const again = () => x.press(x.el.querySelector<HTMLElement>('[aria-label="Read their relief reviews again"]'));
    server.control.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Network error'));
    again();
    await x.settle(() => !!x.el.querySelector('app-list-state .bad'));
    expect(x.words(x.el.querySelector('app-list-state .bad'))).toContain('What you see is from');
    expect(x.rows()[0].on).toBe(true);
    server.control.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'x'));
    again();
    await x.settle(() => x.text().includes("This staff account isn't there any more."));
    expect(x.rows()).toEqual([]);
    expect(x.el.querySelector('.lone a')!.getAttribute('href')).toBe('/access/admin-users');
  });

  it('reads nothing for someone without these pages, or while the portal is seen as somebody else', async () => {
    for (const opts of [{ who: admin(['Grant'], ['admin-users']) }, { who: admin(['Grant'], ['permissions']) }, { viewingAs: 'other' }]) {
      const server = new Reviews();
      const x = await open(server, opts);
      const said = opts.viewingAs ? "You're seeing the portal as somebody else." : "You can't open this page.";
      await x.settle(() => x.text().includes(said));
      expect(server.control).not.toHaveBeenCalled();
      expect(x.rows()).toEqual([]);
      TestBed.resetTestingModule();
    }
  });

  it('offers only relief programs, and asks only about the programs this person may open (live test, 19 Dec 2026)', async () => {
    const operations = rules(ALL);
    const x = await open(new Reviews([given('tulong_pension')]), { operations });
    await x.settle(() => x.rows().length === 4);
    expect(operations.rules.mock.calls.map(([key]) => key).sort()).toEqual(['tulong_food', 'tulong_hygiene', 'tulong_pension']);
    // Social Pension gives no relief. It stands here only because they have it, so that it can be taken away.
    expect(x.rows().map((r) => r.label)).toEqual(['Every relief request', LABELS['tulong_food'], 'Hygiene kits', 'Social Pension']);
    expect(x.text()).not.toContain('only every relief request can be chosen');
  });

  it('names a program they still have after it was archived, and says when a program could not be read', async () => {
    const x = await open(new Reviews([given('tulong_old')]), { operations: rules({ tulong_food: 'relief', tulong_hygiene: 'fails' }) });
    await x.settle(() => x.text().includes("Some relief programs couldn't be read"));
    expect(x.rows().map((r) => [r.label, r.note])).toEqual([
      ['Every relief request', 'New ones too, whatever the program'],
      [LABELS['tulong_food'], ''],
      ['tulong_old', 'Archived or not published any more'],
    ]);
  });

  it("says why only every relief request is offered to someone who can't open Relief & logistics (live test, 19 Dec 2026)", async () => {
    const operations = rules(ALL);
    const said = "Your account can't open Relief & logistics, so it can't see which programs give relief.";
    const x = await open(new Reviews(), { who: admin(), operations });
    await x.settle(() => x.text().includes(said));
    // The relief rules are not asked for: the server refuses them without Relief & logistics.
    expect(operations.programs).not.toHaveBeenCalled();
    expect(x.rows().map((r) => r.label)).toEqual(['Every relief request']);
    TestBed.resetTestingModule();
    const refused = { programs: vi.fn().mockRejectedValue(new ApiError(403, 'NO_ACCESS', 'denied')), rules: vi.fn() };
    const y = await open(new Reviews(), { operations: refused });
    await y.settle(() => y.text().includes(said));
    expect(refused.rules).not.toHaveBeenCalled();
  });
});
