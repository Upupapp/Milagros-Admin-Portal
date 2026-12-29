import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import type { PhysicalFields } from '../../core/relief-physical-api';
import { ReliefPhysicalModel } from '../../core/relief-physical-model';
import { Toasts } from '../../core/toast';
import type { PhysicalEditorIntent } from '../relief-physical-editor';
import { ReliefPhysicalPage } from './relief-physical';

const person = (actions = ['View'], id = 'staff-person'): Person => ({
  id,
  name: 'Synthetic relief staff',
  role: 'Test',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': actions } } },
});
async function setup(opts: { who?: Person; viewingAs?: string | null; mode?: 'api' | 'local' } = {}) {
  const who = opts.who ?? person(),
    current = signal(who),
    signedIn = signal<{ id: string } | null>({ id: who.id }),
    viewingAs = signal<string | null>(opts.viewingAs ?? null),
    scopeFilter = signal(null);
  const init = vi.spyOn(ReliefPhysicalModel.prototype, 'initialize').mockResolvedValue(undefined as never);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'sakuna/relief-and-logistics/needs/:id/physical', component: ReliefPhysicalPage }]),
      { provide: AccessService, useValue: { current, signedIn, viewingAs, scopeFilter } },
      {
        provide: API_CONFIG,
        useValue: opts.mode === 'local' ? { mode: 'local', baseUrl: null } : { mode: 'api', baseUrl: 'https://api.test/api/v1' },
      },
      { provide: ReliefPhysicalApi, useValue: {} },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl('/sakuna/relief-and-logistics/needs/intake-1/physical', ReliefPhysicalPage);
  const render = () => {
    harness.fixture.detectChanges();
    return (harness.routeNativeElement as HTMLElement).textContent ?? '';
  };
  return { harness, page, init, render };
}

describe('ReliefPhysicalPage', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('initializes the physical records for the actual staff member and the routed need', async () => {
    const x = await setup();
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    expect(x.render()).toContain('Hand out');
  });

  it('reads nothing without relief View, while viewing as someone else, or without an API connection', async () => {
    for (const opts of [{ who: person([]) }, { viewingAs: 'other-person' }, { mode: 'local' as const }]) {
      const x = await setup(opts);
      expect(x.init).not.toHaveBeenCalled();
      expect(x.render()).toContain('This page needs Relief & logistics access. Ask the Super Admin for it.');
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
    }
  });

  it('sends a manual physical action unchanged, and routes the read intents', async () => {
    const x = await setup();
    const m = x.page.model;
    const command = vi.spyOn(m, 'command').mockResolvedValue(false);
    const stock = vi.spyOn(m, 'refreshStock').mockResolvedValue(undefined as never),
      more = vi.spyOn(m, 'loadStock').mockResolvedValue(undefined as never),
      history = vi.spyOn(m, 'loadHistory').mockResolvedValue(undefined as never),
      recover = vi.spyOn(m, 'recover').mockResolvedValue(undefined as never);
    const fields = { lot_id: 'lot-1' } as unknown as PhysicalFields<'reserve'>;
    await x.page.dispatch({ kind: 'reserve', fields } as PhysicalEditorIntent);
    expect(command).toHaveBeenCalledExactlyOnceWith('reserve', fields);
    await x.page.dispatch({ kind: 'stock' } as PhysicalEditorIntent);
    await x.page.dispatch({ kind: 'stock_more' } as PhysicalEditorIntent);
    await x.page.dispatch({ kind: 'history' } as PhysicalEditorIntent);
    await x.page.dispatch({ kind: 'recover' } as PhysicalEditorIntent);
    expect(stock).toHaveBeenCalledOnce();
    expect(more).toHaveBeenCalledWith(true);
    expect(history).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledOnce();
  });

  it('29 Dec 2026: a saved step says so in the corner; one that stopped half way does not', async () => {
    const x = await setup(),
      m = x.page.model,
      said = () =>
        TestBed.inject(Toasts)
          .list()
          .map((t) => t.text);
    vi.spyOn(m, 'command').mockResolvedValue(true);
    await x.page.dispatch({ kind: 'release', fields: {} } as unknown as PhysicalEditorIntent);
    expect(said()).toEqual(['Released from the warehouse.']);
    TestBed.inject(Toasts).clear();
    // Damaged or missing items: the family has not received everything, and somebody has to settle it.
    const seen = m.context();
    m.context.set({ ...seen, variance: { state: 'follow_up_pending' } } as never);
    await x.page.dispatch({ kind: 'receive', fields: {} } as unknown as PhysicalEditorIntent);
    expect(said()).toEqual(['Receipt recorded. Next: settle the damaged or missing items.']);
    m.context.set(seen);
    TestBed.inject(Toasts).clear();
    const give = { kind: 'handover', reserve: { warehouse_id: 'w' }, at: {} } as unknown as PhysicalEditorIntent;
    vi.spyOn(m, 'handOver').mockResolvedValueOnce({ saved: ['reserve'], stopped: 'release' });
    await x.page.dispatch(give);
    expect(said()).toEqual([]);
    vi.spyOn(m, 'handOver').mockResolvedValueOnce({ saved: ['reserve', 'release', 'receive'], stopped: null });
    await x.page.dispatch(give);
    expect(said()).toEqual(['Handed out. The family has received it.']);
  });
  it('uses the QR lookup need when it is embedded there', async () => {
    const x = await setup();
    x.init.mockClear();
    // The QR lookup page embeds this page and passes the need it found as an input.
    const embedded = TestBed.createComponent(ReliefPhysicalPage);
    embedded.componentRef.setInput('lookupIntakeId', 'intake-qr');
    embedded.detectChanges();
    expect(embedded.componentInstance.id()).toBe('intake-qr');
    expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-qr');
  });

  it('blocks physical actions while another need has an unconfirmed physical command, and links to it', async () => {
    const x = await setup();
    const command = vi.spyOn(x.page.model, 'command').mockResolvedValue(true);
    x.page.model.pending.set({ intake_id: 'intake-6', uuid: '00000000-0000-4000-8000-000000000007' } as never);
    await x.page.dispatch({ kind: 'release', fields: {} } as unknown as PhysicalEditorIntent);
    expect(command).not.toHaveBeenCalled();
    expect(x.render()).toContain('Another hand-out step is not confirmed yet');
    expect(
      (x.harness.routeNativeElement as HTMLElement).querySelector('a[href="/sakuna/relief-and-logistics/needs/intake-6/physical"]'),
    ).not.toBeNull();
  });

  it('26 Dec 2026: with another request’s step waiting, the history and a new reading still open', async () => {
    const x = await setup(),
      history = vi.spyOn(x.page.model, 'loadHistory').mockResolvedValue(undefined as never);
    x.page.model.pending.set({ intake_id: 'intake-6', uuid: '00000000-0000-4000-8000-000000000007' } as never);
    await x.page.dispatch({ kind: 'history' } as PhysicalEditorIntent);
    expect(history).toHaveBeenCalledOnce();
    for (const kind of ['refresh', 'compare'] as const) {
      x.init.mockClear();
      await x.page.dispatch({ kind } as PhysicalEditorIntent);
      expect(x.init).toHaveBeenCalledWith('staff-person', 'intake-1');
    }
  });

  it('names an unconfirmed earlier workflow command before any physical action', async () => {
    const x = await setup();
    x.page.model.blockingEarlier.set(true as never);
    expect(x.render()).toContain('An earlier step is not confirmed yet');
  });
});
