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
import { until } from '../../../testing/until';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
/** A program's relief rule as the server sends it: published, saved but not published, or none. */
const ruleCtx = (kind: 'published' | 'draft' | 'none') => ({
  head:
    kind === 'none'
      ? null
      : {
          active:
            kind === 'published'
              ? {
                  material: {
                    cycle_id: 'c1',
                    items: [{ item_id: 'i1', quantity_rule: { kind: 'exact', amount: '1' }, unit: { unit_code: 'pack' } }],
                    coverage: { unit: 'family', allowance: { period: 'rolling_days', days: 7 } },
                  },
                }
              : null,
          draft: kind === 'draft' ? { id: 'd1' } : null,
          last_revocation: null,
        },
  options: {
    items: [{ id: 'i1', label: 'Family food pack' }],
    cycles: [{ id: 'c1', label: 'Sample operation', opens_at: '', closes_at: '', active: true, office: { id: 'o1' } }],
  },
  capabilities: { save_draft: { allowed: true } },
});
async function setup(
  opts: {
    who?: Person;
    viewingAs?: string | null;
    mode?: 'api' | 'local';
    url?: string;
    rules?: Record<string, 'published' | 'draft' | 'none'>;
  } = {},
) {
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
      {
        provide: ReliefOperationsApi,
        useValue: {
          rules: async (key: string) => {
            const kind = opts.rules?.[key];
            if (!kind) throw new Error('Not readable in this test');
            return ruleCtx(kind);
          },
        },
      },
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
    expect(list.render()).toContain('Programs & allowances');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    const one = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    expect(one.init).toHaveBeenCalledWith('staff-person', 'sample-program');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('Programs & allowances need Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('lists only relief programs (owner, 19 Dec 2026); other programs it may open are behind Give relief from another program', async () => {
    const x = await setup({ rules: { food: 'published', hygiene: 'draft', medical: 'none' } });
    x.page.model.programs.set({
      items: [
        { program: { key: 'hygiene', label: 'Sample hygiene kits' }, can_open: { allowed: true, reasons: [] } },
        { program: { key: 'medical', label: 'Medical Assistance (AICS)' }, can_open: { allowed: true, reasons: [] } },
        {
          program: { key: 'pension', label: 'Social Pension (Indigent Senior Citizen)' },
          can_open: { allowed: false, reasons: [{ code: 'RULE_OFFICE_SOURCE_UNAVAILABLE', detail: 'office missing' }] },
        },
        { program: { key: 'food', label: 'Food / Relief Assistance' }, can_open: { allowed: true, reasons: [] } },
      ],
      next_cursor: 'next',
      server_time: '2026-11-10T02:00:00Z',
    } as never);
    await until(
      () => x.page.givesReady(),
      () => x.render(),
    );
    const text = x.render();
    const rows = [...x.el().querySelectorAll('tbody tr')];
    // Relief programs only, the one that gives relief first; no Tulong column.
    expect(rows.map((r) => r.querySelector('th')!.textContent!.trim())).toEqual(['Food / Relief Assistance', 'Sample hygiene kits']);
    expect(rows[0]!.textContent).toContain('1 pack of Family food pack per family, every 7 days');
    expect(rows[1]!.textContent).toContain('Not published');
    expect(x.el().querySelector('a[href="/sakuna/relief-and-logistics/program-rules/food"]')).not.toBeNull();
    expect(x.el().querySelector('thead')!.textContent).not.toContain('You change it through');
    expect(text).not.toContain('All of Tulong');
    // A Tulong program with no relief rule is only behind the closed "Give relief from another program"; one it can't open is not shown.
    const other = x.el().querySelector('details.other')!;
    expect(other.querySelector('summary')!.textContent).toContain('Give relief from another program');
    expect(other.hasAttribute('open')).toBe(false);
    expect(other.querySelector('a[href="/sakuna/relief-and-logistics/program-rules/medical"]')).not.toBeNull();
    expect(text).not.toContain('Social Pension');
    expect(text).toContain('Show more programs');
    expect(text).toContain('Checked');
  });

  it('shows the empty state with its reason and Refresh programs', async () => {
    const x = await setup();
    x.page.model.programs.set({ items: [], next_cursor: null, server_time: '2026-11-10T02:00:00Z' } as never);
    await until(
      () => x.page.givesReady(),
      () => x.render(),
    );
    const text = x.render();
    expect(text).toContain('No relief program is open to you yet');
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
