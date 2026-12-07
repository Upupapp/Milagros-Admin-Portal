import { TestBed } from '@angular/core/testing';
import { ReliefDistributionView } from './relief-distribution-view';
import { distributionFixture } from './relief-distribution-preview';
import { authorizationReady, quantityLabel, stockValue } from '../core/relief-distribution-view';
describe('distribution presentation boundaries', () => {
  it('requires a citizen-safe decline reason and emits no allocation or stock mutation', async () => {
    const { page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    page.reviewed.set(true);
    page.send('decline');
    expect(emit).not.toHaveBeenCalled();
    page.citizenReason.set('SYNTHETIC reason for this decision');
    page.send('decline');
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'decline', citizen_reason: 'SYNTHETIC reason for this decision' });
    expect(page.record().authorized).toBeNull();
  });
  it('requires explicit usable/damaged/missing quantities and exact issue reconciliation before receipt', async () => {
    const { page } = await setup('in-transit');
    const emit = vi.spyOn(page.action, 'emit');
    expect(page.usableReceived()).toBe('');
    expect(page.receiptValid()).toBe(false);
    page.usableReceived.set('0.700');
    page.damagedReceived.set('0.050');
    page.missingReceived.set('0.250');
    expect(page.receiptValid()).toBe(true);
    page.reviewed.set(true);
    page.physical.set(true);
    page.send('receive');
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'receive',
      usable_received: '0.700',
      damaged_received: '0.050',
      missing: '0.250',
      physical_confirmed: true,
    });
    expect(page.record().stock.on_hand).toBe('19.000');
    expect(page.record().receipt?.received).toBeNull();
  });
  it('does not treat blank damage/missing as zero or accept overcounted physical receipt', async () => {
    const { page } = await setup('in-transit');
    page.usableReceived.set('1.000');
    expect(page.receiptValid()).toBe(false);
    page.damagedReceived.set('0.000');
    page.missingReceived.set('0.001');
    expect(page.receiptValid()).toBe(false);
    page.missingReceived.set('0.000');
    expect(page.receiptValid()).toBe(true);
  });
  it('never interprets computed eligibility as manual approval', () => {
    const view = distributionFixture('eligible-review');
    expect(view.evaluation.status).toBe('eligible');
    expect(authorizationReady(view)).toBe(false);
    expect(quantityLabel(view.authorized)).toBe('Not established');
  });
  it('does not require an external written reference for a configured assigned manual approval', () => {
    const view = distributionFixture('reserved');
    expect(view.authorization.reference).toBeNull();
    expect(authorizationReady(view)).toBe(true);
  });
  it('keeps unknown quantity/stock separate from a recorded exact zero', () => {
    const view = distributionFixture('policy-required');
    expect(view.requested.precision).toBeNull();
    expect(quantityLabel(view.requested)).toBe('Not established');
    expect(stockValue(null)).toBe('Unknown');
    expect(stockValue('0.000')).toBe('0.000');
  });
  it('does not treat unverified shared center coverage as a complete approval basis', () => {
    const view = distributionFixture('reserved');
    view.coverage.includes_family_and_centre = false;
    expect(authorizationReady(view)).toBe(false);
  });
  async function setup(scenario: Parameters<typeof distributionFixture>[0] = 'eligible-review') {
    TestBed.configureTestingModule({ imports: [ReliefDistributionView] });
    const fixture = TestBed.createComponent(ReliefDistributionView);
    fixture.componentRef.setInput('record', distributionFixture(scenario));
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance };
  }
  it('emits an approval intent with exact entered quantity and optional note, without creating an approval itself', async () => {
    const { page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    page.open('approval');
    page.proposedQuantity.set('1.000');
    page.reviewed.set(true);
    page.send('approve');
    expect(emit).toHaveBeenCalledExactlyOnceWith({ kind: 'approve', approved_quantity: '1.000' });
    expect(page.record().authorized).toBeNull();
    expect(page.record().phase).toBe('submitted');
  });
  it('rejects a technically over-precision quantity without rounding it', async () => {
    const { page } = await setup();
    const emit = vi.spyOn(page.action, 'emit');
    page.proposedQuantity.set('1.0001');
    page.reviewed.set(true);
    page.send('approve');
    expect(emit).not.toHaveBeenCalled();
    expect(page.proposedQuantity()).toBe('1.0001');
  });
  it('clears review and physical observation on current record revision change', async () => {
    const { fixture, page } = await setup('reserved');
    page.source.set('Previous observation');
    page.physical.set(true);
    page.reviewed.set(true);
    const latest = distributionFixture('reserved');
    latest.version++;
    fixture.componentRef.setInput('record', latest);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.reviewed()).toBe(false);
    expect(page.physical()).toBe(false);
    expect(page.source()).toBe('');
  });
  it('cannot emit a new action while original-command uncertainty remains', async () => {
    const { fixture, page } = await setup('reserved');
    fixture.componentRef.setInput('uncertain', 'generated-reference');
    fixture.detectChanges();
    await fixture.whenStable();
    const emit = vi.spyOn(page.action, 'emit');
    page.physical.set(true);
    page.reviewed.set(true);
    page.send('release');
    expect(emit).not.toHaveBeenCalled();
  });
});
