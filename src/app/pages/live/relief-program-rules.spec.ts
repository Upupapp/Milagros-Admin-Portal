import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel } from '../../core/relief-rule-model';
import type { RuleEditorIntent } from '../relief-rule-editor';
import { ReliefProgramRulesPage } from './relief-program-rules';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local'; url?: string } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefRuleModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        ['sakuna/relief-and-logistics/program-rules', 'sakuna/relief-and-logistics/program-rules/:programKey'].map((path) => ({
          path,
          component: ReliefProgramRulesPage,
        })),
      ),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefOperationsApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/relief-and-logistics/program-rules', ReliefProgramRulesPage);
  const el = () => harness.routeNativeElement as HTMLElement;
  const render = () => {
    harness.fixture.detectChanges();
    return el().textContent ?? '';
  };
  return { harness, page, init, render, el };
}

describe('ReliefProgramRulesPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('loads the program list, or one routed program, for the actual staff member', async () => {
    const list = await setup();
    expect(list.init).toHaveBeenCalledWith('staff-person', undefined);
    expect(list.render()).toContain('Relief program rules');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const one = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    expect(one.init).toHaveBeenCalledWith('staff-person', 'sample-program');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Program rules need Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('links each program it may open and explains the ones it may not', async () => {
    const x = await setup();
    x.page.model.programs.set({
      items: [
        { program: { key: 'open-program', label: 'Sample open program' }, can_open: { allowed: true, reasons: [] } },
        {
          program: { key: 'closed-program', label: 'Sample closed program' },
          can_open: { allowed: false, reasons: [{ code: 'RULE_ASSIGNMENT_REQUIRED', detail: 'An assignment is required.' }] },
        },
      ],
      next_cursor: null,
      server_time: '2026-11-09T02:00:00Z',
    } as never);
    const text = x.render();
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/program-rules/open-program"]')).not.toBeNull();
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/program-rules/closed-program"]')).toBeNull();
    // Relief plan B11: the reason in plain words by its code, never the server's own text.
    expect(text).toContain('You need an assignment to this program.');
  });

  it('names the office of a program whose office is not in the directory, and keeps the others working (E2E1-04)', async () => {
    const x = await setup();
    const detail =
      'The programme\'s office "Office for Senior Citizens Affairs" is not in the office directory; ask the LGU to name it as the directory does, or add it';
    x.page.model.programs.set({
      items: [
        { program: { key: 'tulong_medical', label: 'Medical Assistance (AICS)' }, can_open: { allowed: true, reasons: [] } },
        {
          program: { key: 'tulong_social_pension', label: 'Social Pension (Indigent Senior Citizen)' },
          can_open: { allowed: false, reasons: [{ code: 'RULE_OFFICE_SOURCE_UNAVAILABLE', detail }] },
        },
      ],
      next_cursor: null,
      server_time: '2026-11-10T02:00:00Z',
    } as never);
    x.render();
    const rows = [...x.el().querySelectorAll('tbody tr')];
    const pension = rows.find((c) => c.textContent!.includes('Social Pension'))!;
    expect(pension.querySelector('.why')?.textContent).toContain('Office for Senior Citizens Affairs');
    expect(pension.textContent).toContain('Not open');
    expect(pension.querySelector('a')).toBeNull();
    const medical = rows.find((c) => c.textContent!.includes('Medical Assistance'))!;
    expect(medical.querySelector('a[href="/sakuna/relief-and-logistics/program-rules/tulong_medical"]')).not.toBeNull();
    expect(medical.textContent).toContain('Yes');
    expect(medical.querySelector('.why')).toBeNull();
  });

  it('shows each program as a row with its assignment, and a closed one shows its full reason (board 37 A)', async () => {
    const x = await setup();
    x.page.model.programs.set({
      items: [
        {
          program: { key: 'tulong_medical', label: 'Medical Assistance (AICS)' },
          applicable_assignment: {
            id: 'a1',
            version: 1,
            scope: { kind: 'program', program: { key: 'tulong_medical', label: 'Medical Assistance (AICS)' } },
          },
          can_open: { allowed: true, reasons: [] },
        },
        {
          program: { key: 'tulong_burial', label: 'Burial Assistance (AICS)' },
          applicable_assignment: { id: 'a2', version: 1, scope: { kind: 'tulong_overall' } },
          can_open: { allowed: true, reasons: [] },
        },
        {
          program: { key: 'closed-program', label: 'Sample closed program' },
          applicable_assignment: null,
          can_open: { allowed: false, reasons: [{ code: 'RULE_ASSIGNMENT_REQUIRED', detail: 'An assignment is required.' }] },
        },
      ],
      next_cursor: 'next',
      server_time: '2026-11-10T02:00:00Z',
    } as never);
    x.render();
    const rows = [...x.el().querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelector('td.asg')!.textContent!.trim())).toEqual(['This program', 'All of Tulong', 'None']);
    const closed = rows[2]!;
    expect(closed.querySelector('.why')?.textContent).toContain('You need an assignment to this program.');
    expect(closed.querySelector('a.btn')).toBeNull();
    expect(rows[0]!.querySelector('a.btn')?.textContent).toContain('Open');
    expect(x.render()).toContain('Next program page');
    expect(x.render()).toContain('Checked');
  });

  it('shows the empty state with its reason and Refresh programs', async () => {
    const x = await setup();
    x.page.model.programs.set({ items: [], next_cursor: null, server_time: '2026-11-10T02:00:00Z' } as never);
    const text = x.render();
    expect(text).toContain('No programs are open to you yet');
    expect(text).toContain('Programs show here once you hold a program or Tulong assignment.');
    const refresh = [...x.el().querySelectorAll('button')].filter((b) => b.textContent!.includes('Refresh programs'));
    expect(refresh.length).toBeGreaterThan(0);
  });
  it('sends save, publish and revoke with the reviewed versions', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    const m = x.page.model;
    const save = vi.spyOn(m, 'save').mockResolvedValue(false),
      publish = vi.spyOn(m, 'publish').mockResolvedValue(undefined as never),
      revoke = vi.spyOn(m, 'revoke').mockResolvedValue(undefined as never),
      recover = vi.spyOn(m, 'recover').mockResolvedValue(undefined as never);
    await x.page.dispatch({ kind: 'save', draft: {}, expected_version: 3, expected_material_version: 4 } as unknown as RuleEditorIntent);
    await x.page.dispatch({
      kind: 'publish',
      expected_version: 3,
      expected_material_version: 4,
      reviewed_material_hash: 'sample-hash',
    } as unknown as RuleEditorIntent);
    await x.page.dispatch({ kind: 'revoke', reason: 'Sample reason', expected_version: 5 } as unknown as RuleEditorIntent);
    await x.page.dispatch({ kind: 'recover' } as RuleEditorIntent);
    expect(save).toHaveBeenCalledWith(expect.any(Object), 3, 4);
    expect(publish).toHaveBeenCalledWith(3, 4, 'sample-hash');
    expect(revoke).toHaveBeenCalledWith('Sample reason', 5);
    expect(recover).toHaveBeenCalledOnce();
  });

  it('blocks rule changes while another program has an unconfirmed command, and links to it', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    const publish = vi.spyOn(x.page.model, 'publish').mockResolvedValue(undefined as never);
    x.page.model.pending.set({ program_key: 'other-program', uuid: '00000000-0000-4000-8000-000000000008' } as never);
    await x.page.dispatch({
      kind: 'publish',
      expected_version: 1,
      expected_material_version: 1,
      reviewed_material_hash: 'h',
    } as unknown as RuleEditorIntent);
    expect(publish).not.toHaveBeenCalled();
    expect(x.render()).toContain('Your change to another program isn’t confirmed yet');
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/program-rules/other-program"]')).not.toBeNull();
  });
});
