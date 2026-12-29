import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefOperationsApi } from '../../core/relief-operations-api';
import { ReliefRuleModel, pendingRuleProgram } from '../../core/relief-rule-model';
import { routes } from '../../app.routes';
import type { RuleEditorIntent } from '../relief-rule-editor';
import { ReliefProgramRulesPage } from './relief-program-rules';
import { asTyped } from '../../../testing/typed';
import { Toasts } from '../../core/toast';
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
      provideRouter([{ path: 'sakuna/relief-and-logistics/program-rules/:programKey', component: ReliefProgramRulesPage }]),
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
  const page = await harness.navigateByUrl(opts.url ?? '/sakuna/relief-and-logistics/program-rules/sample-program', ReliefProgramRulesPage);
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

  it('loads the routed program’s allowance for the actual staff member', async () => {
    const one = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    expect(one.init).toHaveBeenCalledWith('staff-person', 'sample-program');
  });

  it('a changed allowance asks before the page is left; an untouched one does not (25 Dec 2026)', async () => {
    const { page, el } = await setup();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false),
      draft = signal({ amount: '1' }),
      dirty = signal(false);
    (page as unknown as { editor: object }).editor = { draft, dirty, revokeReason: signal('') };
    el().dispatchEvent(new Event('click', { bubbles: true }));
    expect(page.typed.leave()).toBe(true);
    asTyped(el(), () => {
      draft.set({ amount: '2' });
      dirty.set(true);
    });
    expect(page.typed.leave()).toBe(false);
    expect(ask).toHaveBeenCalledWith('Your changes to this allowance aren’t saved. Leave this page and discard them?');
    dirty.set(false);
    expect(page.typed.leave()).toBe(true);
  });

  it('matrix G: a program link that leads nowhere says so, with the way back to Operations instead of Try again', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/program-rules/bogus' });
    x.page.model.error.set('This relief program is not published, or it was archived. Choose a current program.');
    x.page.model.gone.set(true);
    const text = x.render();
    expect(text).toContain('That relief program is not here');
    expect(text).not.toContain('Try again');
    const back = [...x.el().querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent!.trim() === 'Back to Operations')!;
    expect(back.getAttribute('href')).toBe('/sakuna/relief-and-logistics/operations');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('This page needs Relief & logistics access.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('sits under the Operations tab, with no Programs tab, and its way back leads to Operations (owner, 22 Dec 2026)', async () => {
    const x = await setup();
    x.render();
    const tabs = [...x.el().querySelectorAll<HTMLAnchorElement>('.rtabs a')];
    expect(tabs.map((a) => a.textContent!.trim())).not.toContain('Programs');
    expect(x.el().querySelector('.rtabs a[aria-current="page"]')!.textContent!.trim()).toBe('Operations');
    const back = x.el().querySelector<HTMLAnchorElement>('.rhead a.rlink')!;
    expect(back.getAttribute('href')).toBe('/sakuna/relief-and-logistics/operations');
    expect(back.textContent!.trim()).toBe('Operations');
    expect(x.render()).not.toContain('New program');
  });

  it('opens Operations from the old Programs list address, and keeps a program’s allowance page', () => {
    const shell = routes.find((r) => r.path === '' && r.children)!;
    const list = shell.children!.find((r) => r.path === 'sakuna/relief-and-logistics/program-rules')!;
    expect(list.redirectTo).toBe('sakuna/relief-and-logistics/operations');
    const one = shell.children!.find((r) => r.path === 'sakuna/relief-and-logistics/program-rules/:programKey')!;
    expect(one.loadComponent).toBeDefined();
    expect(one.title).toBe('Program allowance · Milagros Admin');
    // The list's own route comes first, so nothing else answers that address.
    expect(shell.children!.filter((r) => r.path === 'sakuna/relief-and-logistics/program-rules')).toHaveLength(1);
  });

  it('finds this person’s unconfirmed allowance change in the browser’s backup, and no one else’s', () => {
    const env = 'https://api.test/api/v1',
      backup = (person_id: string, program_key: string) =>
        JSON.stringify({
          actor: { user_id: 'u', person_id },
          program_key,
          kind: 'publish',
          uuid: 'x',
          attempt_id: 'y',
          namespace: 'n',
          environment: env,
        });
    sessionStorage.setItem('unrelated', 'x');
    sessionStorage.setItem('milagros.relief.rules.pending.v2:' + encodeURIComponent(env) + ':other', backup('other-person', 'food'));
    expect(pendingRuleProgram(sessionStorage, env, 'staff-person')).toBeNull();
    sessionStorage.setItem('milagros.relief.rules.pending.v2:' + encodeURIComponent(env) + ':mine', backup('staff-person', 'hygiene'));
    expect(pendingRuleProgram(sessionStorage, env, 'staff-person')).toBe('hygiene');
    expect(pendingRuleProgram(sessionStorage, 'https://elsewhere.test', 'staff-person')).toBeNull();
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
    // 30 Dec 2026: a check that finds the change says so.
    recover.mockResolvedValue(true);
    await x.page.dispatch({ kind: 'recover' } as RuleEditorIntent);
    expect(TestBed.inject(Toasts).list().at(-1)!.text).toBe('It was saved. Nothing was saved twice.');
  });

  /** 30 Dec 2026: after a stop that was checked, leaving the page asked about changes that "aren't saved". */
  it('after a check, only a saved draft counts as what the form holds; a stop has the form read the allowance anew', async () => {
    const x = await setup({ url: '/sakuna/relief-and-logistics/program-rules/sample-program' });
    const saved = vi.fn();
    vi.spyOn(x.page.model, 'recover').mockResolvedValue(true);
    Object.assign(x.page, { editor: { acknowledgeSave: saved }, view: () => ({}) });
    for (const [kind, times] of [
      ['revoke', 0],
      ['publish', 0],
      ['save_draft', 1],
    ] as const) {
      x.page.model.original.set({ kind } as never);
      await x.page.dispatch({ kind: 'recover' } as RuleEditorIntent);
      expect(saved).toHaveBeenCalledTimes(times);
    }
    expect(TestBed.inject(Toasts).list().at(-1)!.text).toBe('It was saved. Nothing was saved twice.');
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
