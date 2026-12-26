import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { until } from '../../../testing/until';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError } from '../../core/api-client';
import { ReliefQrApi } from '../../core/relief-qr';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { ReliefQrModel } from '../../core/relief-qr-model';
import { ReliefQrLookupPage } from './relief-qr-lookup';
import { ReliefQrCapture } from '../relief-qr-capture';
import { ReliefApi } from '../../core/relief-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefOperationsApi } from '../../core/relief-operations-api';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
const cycle = '00000000-0000-4000-8000-0000000000c1';
const row = (key: string, label: string) => ({
  program: { key, label },
  applicable_assignment: null,
  can_open: { allowed: true, reasons: [] },
});
const programPage = {
  items: [row('tulong_medical', 'Medical Assistance (AICS)')],
  next_cursor: null as string | null,
  server_time: '2026-11-10T02:00:00Z',
};
/** Two programs that can be handed out: staff choose the one they are handing out. */
const twoPrograms = {
  ...programPage,
  items: [row('tulong_medical', 'Medical Assistance (AICS)'), row('tulong_food', 'Food / Relief Assistance')],
};
const reference = 'MLG-RD1.00000000-0000-4000-8000-0000000000a1';
async function setup(
  opts: {
    who?: Person;
    viewingAs?: string | null;
    mode?: 'api' | 'local';
    query?: string;
    listsFail?: boolean;
    page?: typeof programPage;
    rules?: (key: string) => Promise<unknown>;
    waiting?: unknown[];
    queueFails?: unknown;
  } = {},
) {
  const programs = opts.listsFail ? vi.fn().mockRejectedValue(new Error('refused')) : vi.fn().mockResolvedValue(opts.page ?? programPage),
    cycles = vi.fn().mockResolvedValue({ items: [], next_cursor: null, server_time: '2026-11-10T02:00:00Z' }),
    queue = opts.queueFails
      ? vi.fn().mockRejectedValue(opts.queueFails)
      : vi.fn().mockResolvedValue({ items: opts.waiting ?? [], next_cursor: null });
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const lookup = vi.spyOn(ReliefQrModel.prototype, 'lookup').mockResolvedValue(undefined as never);
  const open = vi.spyOn(ReliefQrModel.prototype, 'open');
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/distribution-lookup', component: ReliefQrLookupPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefQrApi, useValue: {} },
      { provide: ReliefPhysicalApi, useValue: {} },
      { provide: ReliefOperationsApi, useValue: { programs, ...(opts.rules ? { rules: vi.fn(opts.rules) } : {}) } },
      { provide: ReliefApi, useValue: { cycles } },
      { provide: ReliefIntakeApi, useValue: { queue } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/distribution-lookup' + (opts.query ?? ''), ReliefQrLookupPage);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el().textContent ?? '';
  };
  render();
  return { harness, page, lookup, open, current, signedIn, render, el, programs, cycles, queue };
}

const listed = async (x: Awaited<ReturnType<typeof setup>>) =>
  until(
    () => x.page.listsRead(),
    () => x.render(),
  );

describe('ReliefQrLookupPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('prefills the program from the request link and asks for no relief operation', async () => {
    const x = await setup({ query: '?program=tulong_medical&cycle=' + cycle });
    expect(x.page.model.program()).toBe('tulong_medical');
    expect(x.render()).toContain('Look up a relief QR');
    await listed(x);
    const text = x.render();
    expect(x.el().querySelector('[name=cycle]')).toBeNull();
    expect(text).not.toMatch(/\bRound\b|Program key|Cycle/);
    expect(x.cycles).not.toHaveBeenCalled();
  });

  it('offers the programs that can be handed out as a picker when there are several, keeping a linked one', async () => {
    // The linked program is in the staff list but can't be handed out here now: it stays, under its own name.
    const x = await setup({
      query: '?program=tulong_pension',
      page: {
        ...programPage,
        items: [...programPage.items, { ...row('tulong_pension', 'Social Pension'), can_open: { allowed: false, reasons: [] } }],
      },
    });
    await listed(x);
    const text = x.render();
    const program = x.el().querySelector('select[name=program]') as HTMLSelectElement;
    expect(program).not.toBeNull();
    expect(text).toContain('Program you are handing out');
    expect(text).toContain('Medical Assistance (AICS)');
    expect(text).toContain('Social Pension');
    expect(x.page.model.program()).toBe('tulong_pension');
    expect(text).not.toContain('isn’t in your list');
  });

  it('N23 (25 Dec 2026): a link to an unknown program is dropped and said, never shown as the program of a request', async () => {
    const x = await setup({ query: '?program=bogus', page: twoPrograms });
    await listed(x);
    const text = x.render();
    expect(x.page.model.program()).toBe('');
    expect(text).toContain('The link names a relief program that isn’t in your list.');
    expect(text).not.toContain('The program of the request you opened');
    x.page.setProgram('tulong_food');
    expect(x.render()).not.toContain('isn’t in your list');
  });

  it('never asks for a typed program key when the list cannot be read, and reads it again on Try again', async () => {
    const x = await setup({ listsFail: true });
    await listed(x);
    const text = x.render();
    expect(x.el().querySelector('input[name=program]')).toBeNull();
    expect(text).toContain('could not be read');
    expect(text).not.toContain('Program key');
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/needs"]')).not.toBeNull();
    const again = [...x.el().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Try again') as HTMLButtonElement;
    const before = x.programs.mock.calls.length;
    again.click();
    expect(x.page.listsRead()).toBe(false);
    await listed(x);
    expect(x.programs.mock.calls.length).toBeGreaterThan(before);
  });

  it('caps the prefilled program at its field length', async () => {
    const x = await setup({ query: '?program=' + 'p'.repeat(250), listsFail: true });
    expect(x.page.model.program()).toHaveLength(200);
  });

  it('offers no lookup without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup({ ...opts, query: '?program=sample-program' });
      expect(x.render()).toContain('Sign in with your own relief staff account to look up relief QRs.');
      expect(x.el().querySelector('form')).toBeNull();
      x.page.model.update('reference', 'MLG-RD1.' + cycle);
      x.page.lookup();
      expect(x.lookup).not.toHaveBeenCalled();
      expect(x.page.model.reference()).toBe('');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('looks up only for an allowed account, and the next family clears only the code and result', async () => {
    const x = await setup({ query: '?program=tulong_medical' });
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.page.lookup();
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.next();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.result()).toBeNull();
    expect(x.page.model.program()).toBe('tulong_medical');
  });

  it('chooses the only program for staff and goes straight to the scan (relief plan 5.5)', async () => {
    const x = await setup();
    await listed(x);
    expect(x.page.model.program()).toBe('tulong_medical');
    const text = x.render();
    expect(text).toContain('Handing out');
    expect(text).toContain('Medical Assistance (AICS)');
    expect(x.el().querySelector('select')).toBeNull();
    expect(text).not.toMatch(/\bRound\b|This hand-out|Use this hand-out/);
    x.page.setReference(reference);
    expect(x.lookup).toHaveBeenCalledOnce();
  });

  it('opens the hand-out steps after a lookup with no extra click', async () => {
    const x = await setup();
    await listed(x);
    x.page.setReference(reference);
    await until(
      () => x.open.mock.calls.length > 0,
      () => x.render(),
    );
    expect(x.render()).not.toContain('ID checked: show the hand-out steps');
  });

  it('clears "Code read. Looking up the family." once the lookup ends (19 Dec 2026)', async () => {
    const x = await setup();
    await listed(x);
    let finish = () => {};
    x.lookup.mockImplementationOnce(() => new Promise<void>((done) => (finish = done)) as never);
    const capture = x.harness.fixture.debugElement.query(By.directive(ReliefQrCapture)).componentInstance as ReliefQrCapture;
    capture.message.set('Code read. Looking up the family.');
    x.page.setReference(reference);
    expect(x.render()).toContain('Looking up the family');
    finish();
    await until(
      () => capture.message() === '',
      () => x.render(),
    );
    expect(x.render()).not.toContain('Looking up the family');
  });

  it('says so when no program can be handed out, and keeps the camera off', async () => {
    const x = await setup({ page: { ...programPage, items: [] } });
    await listed(x);
    await until(
      () => x.render().includes('No program you can see is giving relief now.'),
      () => x.render(),
    );
    // Another office may be giving relief, and not everyone here can open an operation (25 Dec 2026).
    expect(x.render()).toContain('Another office’s may be: check Operations.');
    expect(x.render()).not.toContain('Open an operation first.');
    expect(x.page.noPrograms()).toBe(true);
    const start = [...x.el().querySelectorAll('button')].find((b) => b.textContent?.includes('Start camera')) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
  });

  it('D2 (25 Dec 2026): that no program is giving relief at all is said only to the Super Admin, who is sent every program', async () => {
    const x = await setup({ page: { ...programPage, items: [] }, who: { ...person(), superAdmin: true } });
    await listed(x);
    await until(
      () => x.render().includes('No program is giving relief now.'),
      () => x.render(),
    );
    expect(x.render()).toContain('Open an operation first.');
  });

  it('tells someone with no relief program only that, not that no program is giving relief (staging, 22 Dec 2026)', async () => {
    const x = await setup({
      page: { ...programPage, items: [] },
      queueFails: new ApiError(403, 'INTAKE_ASSIGNMENT_REQUIRED', 'Current assignment required'),
    });
    await listed(x);
    await until(
      () => x.page.waiting() === 'unassigned',
      () => x.render(),
    );
    const text = x.render();
    expect(text).toContain('You aren’t assigned to a relief program yet. Ask the Super Admin.');
    expect(text).not.toContain('giving relief now');
    expect(text).not.toContain('Choose a program you are assigned to');
    expect(x.el().querySelector('app-relief-handout-waiting button.btn.small')).toBeNull();
    // The scan form steps aside: nothing on the page can be used until a program is assigned.
    expect(x.el().querySelector('.qrgrid')).toBeNull();
    expect(text).not.toContain('Look up a relief QR');
  });

  it('offers only programs with a published relief rule (owner, 17 Dec 2026)', async () => {
    const published = (key: string) => ({
      head: {
        active: {
          material: {
            cycle_id: cycle,
            items: [{ item_id: 'i1', unit: { unit_code: 'pack', precision: 0 }, quantity_rule: { kind: 'exact', amount: '1' } }],
            coverage: { unit: 'canonical_family', repeat: 'once_per_cycle' },
          },
        },
      },
      options: { items: [{ id: 'i1', label: 'Family food pack' }] },
      program: { key },
    });
    const x = await setup({
      page: {
        ...programPage,
        items: [
          row('tulong_medical', 'Medical Assistance (AICS)'),
          row('tulong_food', 'Food / Relief Assistance'),
          row('tesda', 'TESDA Skills Training Registration'),
        ],
      },
      rules: async (key) => (key === 'tulong_food' ? published(key) : { head: { active: null }, options: { items: [] } }),
    });
    await listed(x);
    expect(x.page.programs()?.map((p) => p.label)).toEqual(['Food / Relief Assistance']);
    expect(x.page.model.program()).toBe('tulong_food');
  });

  it('never asks for the rules of a program the server lists but will not open (its office is not in the office directory)', async () => {
    const rules = vi.fn(async (key: string) => ({ head: { active: null }, options: { items: [] }, program: { key } }));
    const x = await setup({
      page: {
        ...programPage,
        items: [
          row('tulong_food', 'Food / Relief Assistance'),
          { ...row('tulong_pension', 'Social Pension'), can_open: { allowed: false, reasons: [] } },
        ],
      },
      rules,
    });
    await listed(x);
    expect(new Set(rules.mock.calls.map(([key]) => key))).toEqual(new Set(['tulong_food']));
    expect(x.page.programs()?.map((p) => p.label)).not.toContain('Social Pension');
  });

  it('looks a scanned family up at once, and waits for the program when there are several', async () => {
    const x = await setup({ page: twoPrograms });
    await listed(x);
    expect(x.page.model.program()).toBe('');
    x.page.setReference(reference);
    expect(x.lookup).not.toHaveBeenCalled();
    x.page.setProgram('tulong_food');
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.next();
    x.page.setReference(reference.slice(0, -1));
    expect(x.lookup).toHaveBeenCalledOnce();
    x.page.setReference(reference);
    expect(x.lookup).toHaveBeenCalledTimes(2);
  });

  it('keeps the chosen program for this account after a reload', async () => {
    const x = await setup({ page: twoPrograms });
    await listed(x);
    x.page.setProgram('tulong_food');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const y = await setup({ page: twoPrograms });
    await listed(y);
    expect(y.page.model.program()).toBe('tulong_food');
    TestBed.resetTestingModule();
    const other = await setup({ who: person(['View'], 'another-person'), page: twoPrograms });
    await listed(other);
    expect(other.page.model.program()).toBe('');
  });

  it('drops the typed reference when the signed-in account changes', async () => {
    const x = await setup({ query: '?program=tulong_medical' });
    x.page.model.update('reference', 'MLG-RD1.' + cycle);
    x.current.set(person(['View'], 'second-person'));
    x.signedIn.set({ id: 'second-person' });
    x.render();
    expect(x.page.model.reference()).toBe('');
    expect(x.page.model.program()).toBe('tulong_medical');
  });

  it('lists the approved families still waiting, each opening its hand-out step (redesign brief, 21 Dec 2026)', async () => {
    const waitingRow = {
      intake: { id: 'intake-1', decision: { kind: 'approve', recorded_at: '2026-12-20T02:00:00Z', citizen_reason: null }, history: [] },
      family: { family_id: 'f1', family_name: 'Sample family (synthetic)', members: [] },
      program: { key: 'p', label: 'Sample relief program', label_source: 'current_lookup' },
    };
    const x = await setup({ waiting: [waitingRow] });
    await until(
      () => !!x.el().querySelector('app-relief-handout-waiting tbody tr'),
      () => x.render(),
    );
    expect(x.queue).toHaveBeenCalledWith(expect.objectContaining({ stage: 'approved', limit: 10 }), expect.anything());
    const text = x.render();
    expect(text).toContain('Ready to hand out');
    expect(text).toContain('Sample family (synthetic)');
    expect(text).toContain('Sample relief program');
    const go = x.el().querySelector<HTMLAnchorElement>('app-relief-handout-waiting a.btn')!;
    expect(go.textContent!.trim()).toBe('Hand out');
    // Typhoon Ada run (21 Dec 2026): the hand-out is step 5 of the request's own page (there is no /handout page).
    // FI-13: with the Approved list and the way back, so the request page ends on the next ready family.
    expect(go.getAttribute('href')).toBe('/sakuna/relief-and-logistics/needs/intake-1?stage=approved&from=handout');
  });

  it('says what an app request gets when it names no program: the item staff chose (Typhoon Ada run, 21 Dec 2026)', async () => {
    const waitingRow = {
      intake: {
        id: 'intake-2',
        item: { label: 'Family food pack', unit_code: 'pack', precision: 0 },
        decision: { kind: 'approve', recorded_at: '2026-12-21T15:43:00Z', citizen_reason: null },
        history: [],
      },
      family: { family_id: 'f2', family_name: 'Sample family two (synthetic)', members: [] },
      program: null,
    };
    const x = await setup({ waiting: [waitingRow] });
    await until(
      () => !!x.el().querySelector('app-relief-handout-waiting tbody tr'),
      () => x.render(),
    );
    const cells = [...x.el().querySelectorAll('app-relief-handout-waiting tbody td')].map((d) => d.textContent!.trim());
    expect(cells).toContain('Family food pack');
    expect(x.render()).not.toContain('Not decided yet');
  });

  it('names the operation each family was approved in, on a server that sends it (22 Dec 2026)', async () => {
    const row = (id: string, operation: { id: string; code: string; name: string } | null) => ({
      intake: {
        id,
        item: { label: 'Family food pack', unit_code: 'pack', precision: 0 },
        decision: { kind: 'approve', recorded_at: '2026-12-21T15:43:00Z', citizen_reason: null },
        history: [],
      },
      family: { family_id: 'f-' + id, family_name: 'Sample family ' + id + ' (synthetic)', members: [] },
      program: null,
      operation,
    });
    const x = await setup({
      waiting: [row('intake-3', { id: 'op-1', code: 'SAMPLE-OP-1', name: 'Sample typhoon relief (synthetic)' }), row('intake-4', null)],
    });
    await until(
      () => !!x.el().querySelector('app-relief-handout-waiting tbody tr'),
      () => x.render(),
    );
    const heads = [...x.el().querySelectorAll('app-relief-handout-waiting thead th')].map((d) => d.textContent!.trim());
    expect(heads).toContain('Operation');
    const cells = [...x.el().querySelectorAll('app-relief-handout-waiting tbody td')].map((d) => d.textContent!.trim());
    expect(cells).toContain('Sample typhoon relief (synthetic)');
    expect(cells).toContain('Not chosen yet');
  });

  it('FI-13: after a receipt the desk confirms the family in one line, counts it for today and is ready for the next', async () => {
    const x = await setup();
    await listed(x);
    expect(x.render()).toContain('Today at this desk: 0 families');
    const handed = {
      intake: { id: 'intake-9', family_label: 'Sample Santos' },
      approved: { item_label: 'Family food pack', unit: { unit_code: 'pack' } },
      receipt: { usable_received_quantity: '1', occurred_at: '2026-12-24T07:30:00Z' },
      variance: null,
    };
    Object.defineProperty(x.page, 'physical', { value: () => ({ model: { context: () => handed } }) });
    x.page.model.reference.set(reference);
    x.page.model.result.set({ intake: { id: 'intake-9' } } as never);
    x.page.handedOut();
    expect(x.page.model.result()).toBeNull();
    expect(x.page.model.reference()).toBe('');
    const text = x.render();
    expect(text).toContain('Handed out to Sample Santos family · Family food pack: 1 pack · 3:30 PM.');
    expect(text).toContain('Today at this desk: 1 family');
    const open = [...x.el().querySelectorAll<HTMLAnchorElement>('.did-note a')].map((a) => a.getAttribute('href'));
    expect(open).toEqual(['/sakuna/relief-and-logistics/needs/intake-9']);
    const box = [...x.el().querySelectorAll('label')].find((l) => l.textContent?.includes('Relief QR code'))!.querySelector('input')!;
    await until(
      () => document.activeElement === box,
      () => x.render(),
    );
    // The same family again (a second save on its request) is not counted twice.
    x.page.model.result.set({ intake: { id: 'intake-9' } } as never);
    x.page.handedOut();
    expect(x.page.today()).toBe(1);
  });

  it('FI-13: a hand-out that stopped before the receipt keeps the family on screen', async () => {
    const x = await setup();
    await listed(x);
    const partway = { intake: { id: 'intake-8', family_label: 'Sample Reyes' }, receipt: null };
    Object.defineProperty(x.page, 'physical', { value: () => ({ model: { context: () => partway } }) });
    x.page.model.result.set({ intake: { id: 'intake-8' } } as never);
    x.page.handedOut();
    expect(x.page.model.result()).not.toBeNull();
    expect(x.page.last()).toBeNull();
    expect(x.page.today()).toBe(0);
  });

  it('says plainly when no approved family is waiting', async () => {
    const x = await setup();
    await until(
      () => x.render().includes('No family is ready yet.'),
      () => x.render(),
    );
  });

  it('P3-7 (26 Dec 2026): the families ready to hand out stay when they can’t be read again, and say from when they are', async () => {
    const ready = (id: string, family_name: string) => ({
      intake: { id, decision: { kind: 'approve', recorded_at: '2026-12-20T02:00:00Z', citizen_reason: null }, history: [] },
      family: { family_id: id, family_name, members: [] },
      program: { key: 'p', label: 'Sample relief program', label_source: 'current_lookup' },
    });
    const one = ready('intake-1', 'First sample family (synthetic)'),
      two = ready('intake-2', 'Second sample family (synthetic)'),
      network = () => new ApiError(0, 'NETWORK', 'x');
    const x = await setup({ waiting: [one] }),
      list = () => x.el().querySelector('app-relief-handout-waiting')!,
      families = () => [...list().querySelectorAll('tbody th')].map((h) => h.textContent!.trim()),
      older = () => list().textContent!.includes('What you see is from'),
      press = (name: string) =>
        [...list().querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name)!.click();
    await until(
      () => families().length === 1,
      () => x.render(),
    );
    x.queue.mockRejectedValueOnce(network());
    press('Refresh the list');
    await until(older, () => x.render());
    expect(families()).toEqual(['First sample family (synthetic)']);
    x.queue.mockResolvedValueOnce({ items: [one, two], next_cursor: 'c2' });
    press('Try again');
    await until(
      () => families().length === 2 && !older(),
      () => x.render(),
    );
    // Show more that fails: Try again asks for the same next families, and the ones shown stay.
    x.queue.mockRejectedValueOnce(network());
    press('Show more families');
    await until(older, () => x.render());
    expect(families()).toHaveLength(2);
    x.queue.mockResolvedValueOnce({ items: [ready('intake-3', 'Third sample family (synthetic)')], next_cursor: null });
    press('Try again');
    await until(
      () => families().length === 3 && !older(),
      () => x.render(),
    );
    expect(x.queue).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c2' }), expect.anything());
    // Refused: they aren't this person's to see any more.
    x.queue.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'x'));
    press('Refresh the list');
    await until(
      () => !!list().querySelector('[role="alert"]'),
      () => x.render(),
    );
    expect(families()).toEqual([]);
    expect(older()).toBe(false);
  });
});
