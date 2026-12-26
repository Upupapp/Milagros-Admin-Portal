import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefPhysicalApi } from '../../core/relief-physical-api';
import { physicalFixture, physicalFixtureActor, physicalId } from '../../core/relief-physical-fixtures';
import type { PhysicalFields } from '../../core/relief-physical-api';
import type { PhysicalEditorIntent } from '../relief-physical-editor';
import { ReliefPhysicalPage } from './relief-physical';
const ref = { reference: 'MLG-RD1.00000000-0000-4000-8000-000000000099', reference_version: 1 };
function setup() {
  const current = signal({
    id: physicalFixtureActor.person_id,
    name: 'Synthetic staff',
    role: 'Test',
    superAdmin: false,
    scope: 'lgu',
    tabs: { sakuna: { subs: ['relief-and-logistics'], items: { 'Relief & logistics': ['View'] } } },
  } as Person);
  TestBed.configureTestingModule({
    imports: [ReliefPhysicalPage],
    providers: [
      {
        provide: AccessService,
        useValue: { current, signedIn: signal({ id: physicalFixtureActor.person_id }), viewingAs: signal(null), scopeFilter: signal(null) },
      },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://synthetic.test/api/v1' } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: physicalId(1) })) } },
      { provide: ReliefPhysicalApi, useValue: {} },
    ],
  }).overrideComponent(ReliefPhysicalPage, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(ReliefPhysicalPage),
    page = fixture.componentInstance,
    context = physicalFixture('reserved');
  page.model.context.set(context);
  const command = vi.spyOn(page.model, 'command').mockResolvedValue(true);
  fixture.componentRef.setInput('lookupIntakeId', context.intake.id);
  fixture.componentRef.setInput('distributionReference', ref);
  fixture.componentRef.setInput('lookupRecipient', context.recipients[0]);
  return { fixture, page, command, context };
}
describe('QR path around existing physical commands', () => {
  // The unit-test runner shares one jsdom (and its sessionStorage) across spec files in a worker. Start and end every
  // test with empty storage, so a key left by another file can neither fail nor hide the no-persistence check below.
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });
  it('requires QR binding in the QR path, attaches it to deliberate release and does not persist raw code', async () => {
    const x = setup();
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(x.command).toHaveBeenCalledExactlyOnceWith('release', { distribution_reference: ref });
    expect(sessionStorage.length).toBe(0);
  });
  it('blocks a QR receipt for a different selected household recipient without sending a command', async () => {
    const x = setup();
    await x.page.dispatch({
      kind: 'receive',
      fields: { recipient: { member_id: physicalId(99), identity_fingerprint: 'different' } } as PhysicalFields<'receive'>,
    });
    expect(x.command).not.toHaveBeenCalled();
    expect(x.page.lookupError()).toContain('recipient does not match');
  });
  it('requires a current canonical recipient match and a non-null guard for QR release', async () => {
    const x = setup();
    x.fixture.componentRef.setInput('distributionReference', null);
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(x.command).not.toHaveBeenCalled();
    x.fixture.componentRef.setInput('distributionReference', ref);
    x.fixture.componentRef.setInput('lookupRecipient', { ...x.context.recipients[0], identity_fingerprint: 'stale' });
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(x.command).not.toHaveBeenCalled();
  });
  it('FI-13: a QR release or receipt that saved tells the desk, so it can move to the next family', async () => {
    const x = setup();
    let told = 0;
    x.page.changed.subscribe(() => told++);
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(told).toBe(1);
    x.command.mockResolvedValue(false);
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(told).toBe(1);
  });
  it('A6 (25 Dec 2026): a hand-over that stopped half way tells nobody, so its message stays; a finished one does', async () => {
    const x = setup();
    let told = 0;
    x.page.changed.subscribe(() => told++);
    const handOver = vi.spyOn(x.page.model, 'handOver').mockResolvedValue({ saved: ['reserve'], stopped: 'release' }),
      press = {
        kind: 'handover',
        reserve: {},
        at: { source: 'SYNTHETIC desk', recipient: x.context.recipients[0] },
      } as unknown as PhysicalEditorIntent;
    await x.page.dispatch(press);
    expect(handOver).toHaveBeenCalledOnce();
    expect(told).toBe(0);
    handOver.mockResolvedValue({ saved: ['reserve', 'release', 'receive'], stopped: null });
    await x.page.dispatch(press);
    expect(told).toBe(1);
  });
  it('A6: once Check if it was saved finds the last step saved, the page around is told', async () => {
    const x = setup();
    let told = 0;
    x.page.changed.subscribe(() => told++);
    const pending = { intake_id: x.context.intake.id, uuid: physicalId(77) } as never,
      recover = vi.spyOn(x.page.model, 'recover').mockResolvedValue(false);
    // Still not known.
    x.page.model.pending.set(pending);
    await x.page.dispatch({ kind: 'recover' });
    expect(told).toBe(0);
    // The release was saved: the receipt comes next, and it tells the page around as usual.
    recover.mockImplementation(async () => {
      x.page.model.pending.set(null);
      return true;
    });
    await x.page.dispatch({ kind: 'recover' });
    expect(told).toBe(0);
    // The receipt was saved: nothing comes after it.
    x.page.model.pending.set(pending);
    x.page.model.context.set({ ...physicalFixture('received'), intake: x.context.intake });
    await x.page.dispatch({ kind: 'recover' });
    expect(told).toBe(1);
    // So is a cancellation: the page around said "The resident sees: Approved" until someone pressed Reload.
    x.page.model.pending.set(pending);
    x.page.model.context.set({ ...physicalFixture('cancelled'), intake: x.context.intake });
    await x.page.dispatch({ kind: 'recover' });
    expect(told).toBe(2);
    // One that was never saved tells nobody: the step is still to do here.
    recover.mockImplementation(async () => {
      x.page.model.pending.set(null);
      return false;
    });
    x.page.model.pending.set(pending);
    await x.page.dispatch({ kind: 'recover' });
    expect(told).toBe(2);
  });
  it('FI-13: reads the batches for the record on screen without reading the record again', async () => {
    const x = setup();
    const load = vi.spyOn(x.page.model, 'loadStock').mockResolvedValue(undefined as never),
      again = vi.spyOn(x.page.model, 'refreshStock').mockResolvedValue(undefined as never);
    await x.page.dispatch({ kind: 'stock_load' });
    expect(load).toHaveBeenCalledExactlyOnceWith();
    expect(again).not.toHaveBeenCalled();
  });
  it('leaves existing deliberate manual actions without a QR field', async () => {
    const x = setup();
    x.fixture.componentRef.setInput('lookupIntakeId', '');
    await x.page.dispatch({ kind: 'release', fields: {} as PhysicalFields<'release'> });
    expect(x.command).toHaveBeenCalledExactlyOnceWith('release', {});
  });
});
