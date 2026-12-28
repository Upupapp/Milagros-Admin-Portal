import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReliefPhysicalEditor } from './relief-physical-editor';
import { physicalClone, physicalFixture, physicalFixtureTime, physicalId, physicalStockFixture } from '../core/relief-physical-fixtures';
import { keepWarehouse } from '../core/handout-desk';
import { reliefLocalTime } from '../core/relief-time';
import { By } from '@angular/platform-browser';
import { ReliefStockSelector } from './relief-stock-selector';

async function setup(c = physicalFixture()) {
  TestBed.configureTestingModule({ imports: [ReliefPhysicalEditor], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ReliefPhysicalEditor);
  fixture.componentRef.setInput('context', c);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, page: fixture.componentInstance };
}
// The proof and the warehouse of the last hand-out are kept for the next one; each test starts without them.
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
function receiptFields(page: ReliefPhysicalEditor) {
  page.choose('receive');
  page.update('source', 'SYNTHETIC observed recipient receipt');
  page.update('occurredAt', reliefLocalTime(physicalFixtureTime));
  page.update('recipient', physicalId(30));
}
describe('normal physical action presentation boundaries', () => {
  for (const expired of ['context', 'options'] as const) {
    it(`Final-QA F-3b: still sends a reviewed reservation after the ${expired} window passed, and keeps the choice when only bindings renew`, async () => {
      const c = physicalFixture(),
        p = physicalStockFixture(c),
        until = Date.now() + 60000;
      c.valid_until = new Date(until + 60000).toISOString();
      p.valid_until = new Date(until + 60000).toISOString();
      if (expired === 'context') c.valid_until = new Date(until).toISOString();
      else p.valid_until = new Date(until).toISOString();
      const { fixture, page } = await setup(c);
      fixture.componentRef.setInput('options', p);
      fixture.detectChanges();
      await fixture.whenStable();
      const child = fixture.debugElement.query(By.directive(ReliefStockSelector)).componentInstance as ReliefStockSelector;
      child.chooseWarehouse(p.items[0].warehouse.id);
      child.chooseLot(p.items[0].lot_id);
      child.updateReference('SYNTHETIC reviewed stock source');
      child.reviewed.set(true);
      fixture.detectChanges();
      const fresh = physicalClone(c),
        freshStock = physicalClone(p);
      fresh.binding += ' fresh read';
      freshStock.binding += ' fresh read';
      freshStock.items.forEach((r) => (r.selection_binding += ' renewed'));
      fresh.valid_until = new Date(until + 120000).toISOString();
      freshStock.valid_until = fresh.valid_until;
      fresh.server_time = new Date(until).toISOString();
      fixture.componentRef.setInput('context', fresh);
      fixture.componentRef.setInput('options', freshStock);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(child.changed()).toBe(false);
      expect(page.changed()).toBe(false);
      expect(child.reviewed()).toBe(true);
      expect(child.reference()).toBe('SYNTHETIC reviewed stock source');
      const button = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(
        (x) => x.textContent?.trim() === 'Hold the approved amount',
      )!;
      const emit = vi.spyOn(page.action, 'emit'),
        now = vi.spyOn(Date, 'now').mockReturnValue(until + 180000);
      try {
        expect(button.disabled).toBe(false);
        button.click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(emit).toHaveBeenCalledOnce();
        const intent = emit.mock.calls[0][0];
        expect(intent.kind).toBe('reserve');
        expect('fields' in intent && intent.kind === 'reserve' && intent.fields.selection_binding).toBe(
          freshStock.items[0].selection_binding,
        );
        expect(fixture.nativeElement.textContent).not.toContain('Stock evidence expired');
      } finally {
        now.mockRestore();
      }
    });
  }
  it('N2 (25 Dec 2026): names the box the grey button still waits for, in the form’s order', async () => {
    const { fixture, page } = await setup();
    page.choose('cancel');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Not ready to save: Write the staff reason for cancelling.');
    page.update('reason', 'SYNTHETIC reviewed cancellation');
    expect(page.stepBlocker()).toBe('Write the reason the resident will see.');
    page.update('citizenReason', 'SYNTHETIC safe cancellation reason');
    expect(page.stepBlocker()).toBe('Tick the box to say you checked the records.');
    page.reviewed.set(true);
    fixture.detectChanges();
    expect(page.canSubmit()).toBe(true);
    expect(fixture.nativeElement.textContent).not.toContain('Not ready to save');
  });
  it('cancels the whole entitlement explicitly without manufacturing a stock return or new approval', async () => {
    const { page } = await setup(),
      emit = vi.spyOn(page.action, 'emit');
    page.choose('cancel');
    page.reviewed.set(true);
    page.submit();
    expect(emit).not.toHaveBeenCalled();
    page.update('reason', 'SYNTHETIC reviewed cancellation');
    page.update('citizenReason', 'SYNTHETIC safe cancellation reason');
    page.reviewed.set(true);
    page.submit();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'cancel',
      fields: {
        expected_intake_version: 5,
        expected_operation_version: 2,
        expected_claim_id: physicalId(21),
        expected_claim_version: 1,
        expected_physical_version: 0,
        expected_decision_id: physicalId(20),
        expected_decision_version: 1,
        expected_binding: 'SYNTHETIC physical binding 0',
        expected_reservation: null,
        expected_lot_version: null,
        reason: 'SYNTHETIC reviewed cancellation',
        citizen_reason: 'SYNTHETIC safe cancellation reason',
      },
    });
    expect(page.context().current_claim.state).toBe('approved');
    expect(page.context().physical.id).toBeNull();
  });
  it('keeps due-hold expiry separate from entitlement cancellation and physical issue', async () => {
    const c = physicalFixture('due'),
      { page } = await setup(c),
      emit = vi.spyOn(page.action, 'emit');
    page.choose('expire');
    page.update('source', 'SYNTHETIC due hold review');
    page.reviewed.set(true);
    page.submit();
    expect(emit).toHaveBeenCalledOnce();
    const intent = emit.mock.calls[0][0];
    expect(intent.kind).toBe('expire');
    if (intent.kind === 'expire') {
      expect(intent.fields.expected_reservation).toEqual({ id: c.reservation!.id, version: c.reservation!.version });
      expect(intent.fields.source).toBe('SYNTHETIC due hold review');
      expect(intent.fields).not.toHaveProperty('physical_confirmed');
      expect(intent.fields).not.toHaveProperty('citizen_reason');
    }
    expect(page.context().current_claim.state).toBe('reserved');
    expect(page.context().reservation?.lot.balance?.on_hand).toBe('5.000');
  });
  it('says why held stock that has expired can’t be released, and what frees it (25 Dec 2026)', async () => {
    const c = physicalFixture('reserved');
    c.reservation!.lot = { ...c.reservation!.lot, expiry_kind: 'known', expires_on: '2026-12-25' };
    c.server_time = '2026-12-25T22:30:00.000Z';
    const { fixture, page } = await setup(c),
      host = fixture.nativeElement as HTMLElement,
      release = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Record the release')!;
    // An older server would still take the release at 6:30 in the morning; the page doesn't offer it.
    expect(c.capabilities.release.allowed).toBe(true);
    expect(release().disabled).toBe(true);
    expect(host.querySelector('#handout-progress')?.textContent).toContain(
      "The batch held for this family has expired, so it can't be released. Don't hand it out. Cancel this relief, then make a new request for the family.",
    );
    // On its last day it can still be given out.
    fixture.componentRef.setInput('context', { ...c, server_time: '2026-12-25T15:59:00.000Z' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.heldExpired()).toBe(false);
    expect(release().disabled).toBe(false);
    expect(host.textContent).not.toContain('has expired');
  });
  it('names the next step’s reason under its grey button, inside the request page too (25 Dec 2026)', async () => {
    const mine = physicalFixture('reserved');
    mine.manual_decision.actor = physicalClone(mine.actor);
    // Both servers close the release to the approver with their one general reason.
    mine.capabilities.release = { allowed: false, reasons: [{ code: 'PHYSICAL_RELEASE_UNAVAILABLE', detail: 'SYNTHETIC' }] };
    const { fixture, page } = await setup(mine),
      host = fixture.nativeElement as HTMLElement,
      show = async (c: typeof mine) => {
        fixture.componentRef.setInput('embedded', true);
        fixture.componentRef.setInput('context', c);
        fixture.detectChanges();
        await fixture.whenStable();
        return host.querySelector('#handout-progress')!.textContent!;
      };
    expect(await show(mine)).toContain(
      'You approved this relief, and this program needs a different person to release it. Ask another staff member to open this request and record the release.',
    );
    // Someone else, without the permission.
    const other = physicalFixture('reserved');
    other.capabilities.release = { allowed: false, reasons: [{ code: 'MISSING_ACTION', detail: 'SYNTHETIC' }] };
    expect(await show(other)).toContain('You need the Release relief permission for this step. Ask the Super Admin.');
    // The person who released it, where someone else records the receipt.
    const issued = physicalFixture('released');
    issued.release!.actor = physicalClone(issued.actor);
    issued.capabilities.receive = { allowed: false, reasons: [{ code: 'PHYSICAL_RECEIVE_UNAVAILABLE', detail: 'SYNTHETIC' }] };
    expect(await show(issued)).toContain('You released this relief, and this program needs a different person to record the receipt.');
    expect(await show(physicalFixture('due'))).toContain('This hold has ended. Free the stock, or cancel the relief.');
    // Nothing to explain while the next step is open.
    await show(physicalFixture('reserved'));
    expect(page.nextWhy()).toBe('');
  });
  it('look check (25 Dec 2026): a finished request no longer says that its approval must be checked again', async () => {
    const changed = (stage: 'approved' | 'reserved' | 'released' | 'received' | 'cancelled') => {
      const c = physicalFixture(stage);
      c.approved.reasons = [{ code: 'APPROVED_SOURCE_CHANGED', detail: 'SYNTHETIC' }];
      return c;
    };
    const { fixture } = await setup(changed('approved')),
      host = fixture.nativeElement as HTMLElement,
      show = async (c: ReturnType<typeof changed>, embedded: boolean) => {
        fixture.componentRef.setInput('embedded', embedded);
        fixture.componentRef.setInput('context', c);
        fixture.detectChanges();
        await fixture.whenStable();
        return host.textContent;
      };
    for (const embedded of [true, false]) {
      expect(await show(changed('approved'), embedded)).toContain('The approval must be checked again.');
      expect(await show(changed('reserved'), embedded)).toContain('The approval must be checked again.');
      // 26 Dec 2026: it left the warehouse, so it is given and its receipt recorded.
      expect(await show(changed('released'), embedded)).not.toContain('The approval must be checked again.');
      expect(await show(changed('received'), embedded)).not.toContain('The approval must be checked again.');
      expect(await show(changed('cancelled'), embedded)).not.toContain('The approval must be checked again.');
    }
  });
  it('offers to hold stock again once an ended hold was freed', async () => {
    const c = physicalFixture();
    c.reservation = { ...physicalFixture('reserved').reservation!, state: 'expired' };
    const { fixture, page } = await setup(c),
      step = (fixture.nativeElement as HTMLElement).querySelector('#handout-progress li')!;
    expect(page.nextKind()).toBe('reserve');
    expect(step.classList.contains('ok')).toBe(false);
    expect(step.textContent).toContain('The hold ended and the stock was freed');
    expect(step.querySelector('button')?.textContent?.trim()).toBe('Hold stock');
  });
  it('does not infer a due hold from browser time when the server has not reported it', async () => {
    const c = physicalFixture('reserved');
    c.reservation!.expires_at = new Date(Date.now() - 60000).toISOString();
    c.reservation!.due = false;
    c.capabilities.expire.allowed = true;
    const { page } = await setup(c),
      emit = vi.spyOn(page.action, 'emit');
    page.choose('expire');
    page.update('source', 'SYNTHETIC attempted cleanup');
    page.reviewed.set(true);
    page.submit();
    expect(emit).not.toHaveBeenCalled();
  });
  it('starts a receipt as everything released, usable, and still needs exact usable/damaged/missing conservation', async () => {
    const { page } = await setup(physicalFixture('released'));
    receiptFields(page);
    // Owner (17 Dec 2026, "fill in what can be"): the released amount, usable, with zero damaged and missing.
    expect([page.usable(), page.damaged(), page.missing()]).toEqual(['1.000', '0', '0']);
    expect(page.receiptValid()).toBe(true);
    page.update('damaged', '');
    expect(page.receiptValid()).toBe(false);
    page.update('damaged', '0.000');
    page.update('missing', '0.001');
    expect(page.receiptValid()).toBe(false);
    page.update('missing', '0.000');
    expect(page.receiptValid()).toBe(true);
    page.update('usable', '1.0001');
    expect(page.receiptValid()).toBe(false);
  });
  it('records verified recipient and exact variance facts only after physical attestation, without local stock changes', async () => {
    const c = physicalFixture('released'),
      { page } = await setup(c),
      emit = vi.spyOn(page.action, 'emit');
    receiptFields(page);
    page.update('usable', '0.750');
    page.update('damaged', '0.050');
    page.update('missing', '0.200');
    page.reviewed.set(true);
    page.submit();
    expect(emit).not.toHaveBeenCalled();
    page.physical.set(true);
    page.submit();
    expect(emit).toHaveBeenCalledOnce();
    const intent = emit.mock.calls[0][0];
    expect(intent.kind).toBe('receive');
    if (intent.kind === 'receive') {
      expect(intent.fields.recipient).toEqual({ member_id: physicalId(30), identity_fingerprint: c.recipients[0].identity_fingerprint });
      expect(intent.fields.issued_quantity).toBe('1.000');
      expect(intent.fields.usable_received_quantity).toBe('0.750');
      expect(intent.fields.damaged_received_quantity).toBe('0.050');
      expect(intent.fields.missing_quantity).toBe('0.200');
      expect(intent.fields.physical_confirmed).toBe(true);
    }
    expect(page.context().receipt).toBeNull();
    expect(page.context().reservation?.lot.balance?.on_hand).toBe('4.000');
  });
  it('edge matrix J26 (24 Dec 2026): says why the receipt amounts can’t be saved, not only that they don’t add up', async () => {
    const c = physicalFixture('released');
    c.approved.unit.precision = 0;
    c.release!.quantity = '2';
    const { page, fixture } = await setup(c);
    const el = fixture.nativeElement as HTMLElement,
      amounts = () => {
        fixture.detectChanges();
        return Array.from(el.querySelectorAll('label.field'))
          .filter((l) => /^(Usable|Damaged|Missing) items/.test(l.textContent!.trim()))
          .map((l) => l.querySelector('input')!);
      };
    receiptFields(page);
    // S8 (25 Dec 2026): the reason is tied to the three boxes; they are marked wrong only once all three are typed.
    expect(amounts()).toHaveLength(3);
    page.update('usable', '');
    for (const box of amounts()) {
      expect(el.querySelector('#' + box.getAttribute('aria-describedby'))!.textContent).toContain('Fill in all three amounts');
      expect(box.getAttribute('aria-invalid')).toBeNull();
    }
    page.update('usable', '2.5');
    expect(page.receiptProblem()).toMatch(/^Enter whole numbers of .+, like 2 or 0, with no spaces\.$/);
    page.update('usable', '2 ');
    expect(page.receiptProblem()).toContain('with no spaces');
    page.update('usable', '');
    expect(page.receiptProblem()).toBe('Fill in all three amounts, using 0 where there are none.');
    page.update('usable', '1');
    expect(page.receiptProblem()).toBe('The three amounts do not add up to the quantity released yet.');
    for (const box of amounts()) {
      expect(box.getAttribute('aria-invalid')).toBe('true');
      expect(el.querySelector('#' + box.getAttribute('aria-describedby'))!.textContent).toContain('do not add up');
    }
    page.update('usable', '2');
    expect(page.receiptProblem()).toBe('');
    for (const box of amounts()) expect(box.hasAttribute('aria-invalid') || box.hasAttribute('aria-describedby')).toBe(false);
  });
  it('edge matrix J27 and I34 (24 Dec 2026): a time in the future or before the step it follows is said, and nothing can be sent', async () => {
    const { page, fixture } = await setup(physicalFixture('released'));
    receiptFields(page);
    page.physical.set(true);
    page.reviewed.set(true);
    expect(page.timeProblem()).toBe('');
    expect(page.canSubmit()).toBe(true);
    page.update('occurredAt', reliefLocalTime(new Date(Date.now() + 3_600_000).toISOString()));
    page.physical.set(true);
    page.reviewed.set(true);
    expect(page.timeProblem()).toBe("When it happened can't be in the future. Press Now if it happened just now.");
    expect(page.canSubmit()).toBe(false);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain("When it happened can't be in the future.");
    const when = (fixture.nativeElement as HTMLElement).querySelector('input[type="datetime-local"]')!;
    expect(when.getAttribute('aria-invalid')).toBe('true');
    expect((fixture.nativeElement as HTMLElement).querySelector('#' + when.getAttribute('aria-describedby'))!.textContent).toContain(
      "can't be in the future",
    );
    page.update('occurredAt', reliefLocalTime(new Date(Date.parse(physicalFixtureTime) - 3_600_000).toISOString()));
    page.physical.set(true);
    page.reviewed.set(true);
    expect(page.timeProblem()).toMatch(/^When it happened can't be before the step it follows, .+\. Check the time\.$/);
    expect(page.canSubmit()).toBe(false);
  });
  it('honors the explicitly approved full-usable-only receipt policy', async () => {
    const c = physicalFixture('released');
    c.approved.policy.receipt.mode = 'full_usable_only';
    const { page } = await setup(c);
    receiptFields(page);
    page.update('usable', '0.750');
    page.update('damaged', '0.250');
    page.update('missing', '0.000');
    expect(page.receiptValid()).toBe(false);
    page.update('usable', '1.000');
    page.update('damaged', '0.000');
    expect(page.receiptValid()).toBe(true);
  });
  it('retains unsent observations when versions change and requires explicit adoption', async () => {
    const c = physicalFixture('released'),
      { fixture, page } = await setup(c);
    receiptFields(page);
    page.update('source', 'SYNTHETIC retained observation');
    page.physical.set(true);
    page.reviewed.set(true);
    const next = physicalClone(c);
    next.operation.version++;
    next.binding += ' changed';
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.source()).toBe('SYNTHETIC retained observation');
    expect(page.changed()).toBe(true);
    expect(page.reviewed()).toBe(false);
    expect(page.physical()).toBe(false);
    expect(page.changes()).toEqual(['the relief operation']);
    expect(fixture.nativeElement.textContent).toContain('Changed: the relief operation.');
    page.adopt();
    expect(page.changed()).toBe(false);
    expect(page.source()).toBe('SYNTHETIC retained observation');
    expect(page.kind()).toBe('receive');
    expect(page.reviewed()).toBe(false);
    expect(page.physical()).toBe(false);
  });
  it('Final-QA F-3b: keeps the entries and both checks when only the binding, its window and the read time renewed', async () => {
    const c = physicalFixture('released'),
      { fixture, page } = await setup(c);
    receiptFields(page);
    page.update('usable', c.release!.quantity);
    page.update('damaged', '0');
    page.update('missing', '0');
    page.physical.set(true);
    page.reviewed.set(true);
    expect(page.canSubmit()).toBe(true);
    const next = physicalClone(c);
    next.binding += ' renewed';
    next.valid_until = new Date(Date.now() + 120000).toISOString();
    next.server_time = new Date().toISOString();
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(false);
    expect(page.physical()).toBe(true);
    expect(page.reviewed()).toBe(true);
    const emit = vi.spyOn(page.action, 'emit'),
      now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(next.valid_until) + 90000);
    try {
      expect(page.canSubmit()).toBe(true);
      page.submit();
      expect(emit).toHaveBeenCalledOnce();
      expect(emit.mock.calls[0][0]).toMatchObject({ kind: 'receive', fields: { expected_binding: next.binding } });
    } finally {
      now.mockRestore();
    }
  });
  it('A1 (25 Dec 2026): keeps the entries and both checks when another desk only moved the held batch', async () => {
    const c = physicalFixture('reserved'),
      { fixture, page } = await setup(c);
    page.choose('release');
    page.update('source', 'SYNTHETIC logbook page 4');
    page.physical.set(true);
    page.reviewed.set(true);
    expect(page.canSubmit()).toBe(true);
    const next = physicalClone(c),
      lot = next.reservation!.lot;
    lot.lot_version += 2;
    lot.balance = { ...lot.balance!, on_hand: '4.000', available: '3.000' };
    next.binding += ' moved';
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(false);
    expect([page.physical(), page.reviewed()]).toEqual([true, true]);
    const emit = vi.spyOn(page.action, 'emit');
    page.submit();
    expect(emit).toHaveBeenCalledOnce();
    expect(emit.mock.calls[0][0]).toMatchObject({ kind: 'release', fields: { expected_lot_version: lot.lot_version } });
  });
  it('clears the previous actor private form and stock options on an actual actor change', async () => {
    const c = physicalFixture('released'),
      { fixture, page } = await setup(c);
    receiptFields(page);
    fixture.componentRef.setInput('options', physicalStockFixture(c));
    fixture.detectChanges();
    const next = physicalClone(c);
    next.actor = { user_id: physicalId(99), person_id: 'other-staff' };
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.source()).toBe('');
    expect(page.recipient()).toBe('');
    expect(page.stock()).toBeNull();
  });
  it('blocks another physical action while an original outcome is uncertain', async () => {
    const { fixture, page } = await setup(),
      emit = vi.spyOn(page.action, 'emit');
    page.choose('cancel');
    page.update('reason', 'SYNTHETIC unsent reason');
    page.update('citizenReason', 'SYNTHETIC safe reason');
    fixture.componentRef.setInput('uncertain', physicalId(90));
    fixture.detectChanges();
    await fixture.whenStable();
    page.reviewed.set(true);
    page.submit();
    expect(emit).not.toHaveBeenCalled();
    expect(page.reason()).toBe('SYNTHETIC unsent reason');
  });
  it('acknowledges variance without emitting a stock return, replacement or implicit physical receipt', async () => {
    const c = physicalFixture('received'),
      { page } = await setup(c),
      emit = vi.spyOn(page.action, 'emit');
    page.choose('resolve_variance');
    page.update('source', 'SYNTHETIC accountable follow-up');
    page.update('citizenReason', 'SYNTHETIC safe follow-up');
    page.reviewed.set(true);
    page.submit();
    expect(emit).toHaveBeenCalledOnce();
    const intent = emit.mock.calls[0][0];
    expect(intent.kind).toBe('resolve_variance');
    if (intent.kind === 'resolve_variance') {
      expect(intent.fields.resolution).toEqual({
        kind: 'acknowledged_no_stock_change',
        source: 'SYNTHETIC accountable follow-up',
        citizen_reason: 'SYNTHETIC safe follow-up',
      });
      expect(intent.fields).not.toHaveProperty('quantity');
    }
    expect(page.context().variance?.state).toBe('follow_up_pending');
  });
});

describe('Improvements (14 Dec 2026): Hand over now card', () => {
  it('appears for a family at the counter and emits one hand-over with the batch, the person and the proof', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const p = physicalStockFixture(c);
    const { fixture, page } = await setup(c);
    const card = () => fixture.nativeElement.querySelector('section.handover') as HTMLElement | null;
    expect(card()?.querySelector('h2')?.textContent).toBe('Family here? Hand out now');
    fixture.componentRef.setInput('options', p);
    fixture.detectChanges();
    await fixture.whenStable();
    const emitted: unknown[] = [];
    page.action.subscribe((x) => emitted.push(x));
    const button = () =>
      Array.from(card()!.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(
        (b) => b.textContent?.trim() === 'Hand over now',
      )!;
    expect(button().disabled).toBe(true);
    page.setHand('lot', p.items[0].lot_id + '|' + p.items[0].warehouse.id);
    page.setHand('recipient', c.recipients[0].member_id);
    page.setHand('source', 'SYNTHETIC counter logbook page 4');
    page.handSeen.set(true);
    fixture.detectChanges();
    expect(button().disabled).toBe(false);
    button().click();
    expect(emitted).toHaveLength(1);
    const intent = emitted[0] as { kind: string; reserve: Record<string, unknown>; at: Record<string, unknown> };
    expect(intent.kind).toBe('handover');
    expect(intent.reserve['lot_id']).toBe(p.items[0].lot_id);
    expect(intent.reserve['quantity']).toBe(c.approved.quantity);
    expect(intent.reserve['selection_binding']).toBe(p.items[0].selection_binding);
    expect(intent.at['source']).toBe('SYNTHETIC counter logbook page 4');
    expect(intent.at['recipient']).toEqual({
      member_id: c.recipients[0].member_id,
      identity_fingerprint: c.recipients[0].identity_fingerprint,
    });
  });

  it('names what the grey Hand over now still waits for, in the order of the card (26 Dec 2026)', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const { fixture, page } = await setup(c);
    fixture.componentRef.setInput('options', physicalStockFixture(c));
    const waits = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      return (fixture.nativeElement as HTMLElement).querySelector('section.handover p[role="status"]')?.textContent ?? '';
    };
    await waits();
    page.setHand('lot', '');
    expect(await waits()).toBe('Not ready to save: Choose the batch you are handing out.');
    page.setHand('lot', page.handRows()[0].lot_id + '|' + page.handRows()[0].warehouse.id);
    page.setHand('recipient', '');
    expect(await waits()).toBe('Not ready to save: Choose the family member who receives it.');
    page.setHand('recipient', c.recipients[0].member_id);
    expect(await waits()).toBe('Not ready to save: Write the proof, such as a logbook page or form.');
    page.setHand('source', 'SYNTHETIC counter logbook page 4');
    expect(await waits()).toBe('Not ready to save: Tick the box to say the family is here and you checked who receives it.');
    page.handSeen.set(true);
    expect(await waits()).toBe('');
    expect(page.canHandOver()).toBe(true);
  });

  it('starts with the batch that expires first, lists batches that do not expire last, and comes first in the step', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const p = physicalStockFixture(c);
    const base = p.items[0];
    const dated = (n: number, expires_on: string) => ({
      ...physicalClone(base),
      lot_id: physicalId(n),
      lot_label: 'SYNTHETIC lot ' + n,
      expiry_kind: 'known' as const,
      expires_on,
      selection_binding: 'SYNTHETIC selection ' + n,
    });
    p.items = [base, dated(20, '2099-03-01'), dated(21, '2099-01-15')];
    const { fixture, page } = await setup(c);
    fixture.componentRef.setInput('options', p);
    fixture.detectChanges();
    await fixture.whenStable();
    const key = (id: string) => id + '|' + base.warehouse.id;
    expect(page.handRows().map((r) => r.lot_id)).toEqual([physicalId(21), physicalId(20), base.lot_id]);
    expect(page.handLot()).toBe(key(physicalId(21)));
    const options = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('select[name=handLot] option')).map(
      (o) => o.textContent,
    );
    expect(options[1]).toContain('expires 15 Jan 2099');
    expect(options[3]).toContain('does not expire');
    // 28 Dec 2026: the card stands alone; the step-by-step list is behind its link.
    expect((fixture.nativeElement as HTMLElement).querySelector('section.handover')).not.toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('#handout-progress')).toBeNull();
    page.setHand('lot', key(physicalId(20)));
    expect(page.handLot()).toBe(key(physicalId(20)));
  });

  it('starts from the warehouse the operation plan names for the barangay, when it has a batch (relief stage C)', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const p = physicalStockFixture(c);
    const base = p.items[0];
    const planned = {
      ...physicalClone(base),
      lot_id: physicalId(30),
      lot_label: 'SYNTHETIC lot 30',
      expiry_kind: 'known' as const,
      expires_on: '2099-06-01',
      selection_binding: 'SYNTHETIC selection 30',
      warehouse: { ...base.warehouse, id: physicalId(31) },
    };
    const sooner = {
      ...physicalClone(base),
      lot_id: physicalId(32),
      lot_label: 'SYNTHETIC lot 32',
      expiry_kind: 'known' as const,
      expires_on: '2099-01-15',
      selection_binding: 'SYNTHETIC selection 32',
    };
    p.items = [sooner, planned];
    const { fixture, page } = await setup(c);
    fixture.componentRef.setInput('options', { ...p, site_warehouse_id: physicalId(31) });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.handRows()[0]!.lot_id).toBe(physicalId(32));
    expect(page.handLot()).toBe(physicalId(30) + '|' + physicalId(31));
  });

  it('never starts on a batch that expired yesterday, on a server that still goes by the day in UTC (25 Dec 2026)', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const p = physicalStockFixture(c),
      base = p.items[0],
      dated = (n: number, expires_on: string) => ({
        ...physicalClone(base),
        lot_id: physicalId(n),
        expiry_kind: 'known' as const,
        expires_on,
      });
    // 6:30 in the morning of 26 December in Milagros: still 25 December in UTC, so this server allows both.
    p.server_time = '2026-12-25T22:30:00.000Z';
    p.items = [dated(20, '2026-12-25'), dated(21, '2026-12-26')];
    const { fixture, page } = await setup(c);
    fixture.componentRef.setInput('options', p);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.handRows().map((r) => r.lot_id)).toEqual([physicalId(21)]);
    expect(page.handLot()).toBe(physicalId(21) + '|' + base.warehouse.id);
    // Only the expired one left: nothing is chosen, and the card doesn't say the packs ran out.
    fixture.componentRef.setInput('options', { ...p, items: [p.items[0]] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.handRows()).toEqual([]);
    expect(page.canHandOver()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('section.handover')?.textContent).toContain(
      'None of your warehouses has 1 kg free in a batch that can be given out. Check Inventory. If no warehouse is assigned to you, ask the Super Admin.',
    );
  });

  it('is not offered where the program needs a different staff member to record the receipt, and the page says so', async () => {
    const { fixture } = await setup(physicalFixture()),
      host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('section.handover')).toBeNull();
    expect(host.textContent).toContain('This program needs a different staff member to record the receipt, so use the steps below.');
  });

  it('tells the approver, before the hold, that another person must hand it out (25 Dec 2026)', async () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    c.manual_decision.actor = physicalClone(c.actor);
    const { fixture } = await setup(c),
      host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('section.handover')).toBeNull();
    expect(host.textContent).toContain('You approved this relief, and this program needs a different person to hand it out.');
  });
});

describe('FI-13 (24 Dec 2026): the hand-out counter keeps moving', () => {
  const counter = () => {
    const c = physicalFixture();
    c.approved.policy.actors.separate_issuer_receiver = false;
    const second = {
      ...physicalClone(c.recipients[0]),
      member_id: physicalId(40),
      label: 'SYNTHETIC second member',
      identity_fingerprint: 'second',
    };
    c.recipients = [c.recipients[0], second];
    return c;
  };

  it('reads the batches as soon as the card shows, once, without reading the record again', async () => {
    TestBed.configureTestingModule({ imports: [ReliefPhysicalEditor], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ReliefPhysicalEditor),
      emitted: { kind: string }[] = [];
    fixture.componentInstance.action.subscribe((x) => emitted.push(x));
    fixture.componentRef.setInput('context', counter());
    fixture.detectChanges();
    await fixture.whenStable();
    expect(emitted.map((x) => x.kind)).toEqual(['stock_load']);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    fixture.componentRef.setInput('busy', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(emitted.map((x) => x.kind)).toEqual(['stock_load']);
  });

  it('chooses the family member the relief QR names, in the card and in the receipt step', async () => {
    const c = counter();
    TestBed.configureTestingModule({ imports: [ReliefPhysicalEditor], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ReliefPhysicalEditor),
      page = fixture.componentInstance;
    fixture.componentRef.setInput('context', c);
    fixture.componentRef.setInput('preferRecipient', physicalId(40));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.handRecipient()).toBe(physicalId(40));
  });

  it('28 Dec 2026: one form at a time; holding it for later or recording damage is behind one link, and back', async () => {
    const c = counter();
    c.recipients = [c.recipients[0]];
    const { fixture, page } = await setup(c),
      host = fixture.nativeElement as HTMLElement,
      show = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
      },
      press = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!;
    fixture.componentRef.setInput('options', physicalStockFixture(c));
    fixture.componentRef.setInput('embedded', true);
    page.setHand('source', 'SYNTHETIC logbook page 12');
    await show();
    // Everything is filled in: what is left is one tick and one press.
    expect(host.querySelectorAll('input[type=checkbox]')).toHaveLength(1);
    expect(host.querySelectorAll('select')).toHaveLength(2);
    expect(page.handWaits()).toBe('Tick the box to say the family is here and you checked who receives it.');
    for (const id of ['handout-progress', 'handout-stock', 'handout-form']) expect(host.querySelector('#' + id)).toBeNull();
    expect(host.textContent).not.toContain('Show history');
    press('Hold it for later, or record damaged items').click();
    await show();
    expect(host.querySelector('section.handover')).toBeNull();
    expect(host.querySelector('#handout-progress')).not.toBeNull();
    expect(press('Cancel approved relief')).toBeTruthy();
    // The hold starts with the same batch and the same proof.
    const hold = fixture.debugElement.query(By.directive(ReliefStockSelector)).componentInstance as ReliefStockSelector;
    expect([hold.lot(), hold.reference()]).toEqual([page.handRows()[0].lot_id, 'SYNTHETIC logbook page 12']);
    press('Back to Hand out now, in one press').click();
    await show();
    expect(host.querySelector('section.handover')).not.toBeNull();
    expect(page.canHandOver()).toBe(false);
  });

  it('28 Dec 2026: a step that happened needs one tick, which names all that was checked', async () => {
    const { fixture, page } = await setup(physicalFixture('released')),
      host = fixture.nativeElement as HTMLElement;
    receiptFields(page);
    fixture.detectChanges();
    await fixture.whenStable();
    const ticks = host.querySelectorAll<HTMLInputElement>('#handout-form input[type=checkbox]');
    expect(ticks).toHaveLength(1);
    expect(page.stepBlocker()).toBe('Tick the box to say you saw it happen and checked the records.');
    ticks[0].click();
    fixture.detectChanges();
    expect([page.physical(), page.reviewed(), page.canSubmit()]).toEqual([true, true, true]);
    ticks[0].click();
    expect([page.physical(), page.reviewed(), page.canSubmit()]).toEqual([false, false, false]);
  });

  it('28 Dec 2026: starts from the warehouse this person used last, and says when it has nothing left', async () => {
    const c = counter(),
      p = physicalStockFixture(c),
      base = p.items[0],
      other = {
        ...physicalClone(base),
        lot_id: physicalId(50),
        lot_label: 'SYNTHETIC lot 50',
        expiry_kind: 'known' as const,
        expires_on: '2099-01-15',
        selection_binding: 'SYNTHETIC selection 50',
        warehouse: { ...base.warehouse, id: physicalId(51), label: 'SYNTHETIC store 51' },
      };
    p.items = [other, base];
    keepWarehouse(c.actor.person_id, base.warehouse.id, null);
    const { fixture, page } = await setup(c),
      show = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
      };
    fixture.componentRef.setInput('options', p);
    await show();
    // Another warehouse's batch expires first, but the packs on this table are the ones to hand out.
    expect(page.handLot()).toBe(base.lot_id + '|' + base.warehouse.id);
    expect(page.handNote()).toBe('');
    page.setHand('recipient', c.recipients[0].member_id);
    page.setHand('source', 'SYNTHETIC logbook page 12');
    page.handSeen.set(true);
    await show();
    expect(page.canHandOver()).toBe(true);
    // Another desk took the last of it: the next batch is chosen, said, and has to be ticked again.
    fixture.componentRef.setInput('options', { ...p, items: [other, { ...base, recorded_available: '0.000' }] });
    await show();
    expect(page.handLot()).toBe(physicalId(50) + '|' + physicalId(51));
    expect(page.handSeen()).toBe(false);
    expect(page.canHandOver()).toBe(false);
    const said = (fixture.nativeElement as HTMLElement).querySelector('section.handover')!.textContent!;
    expect(said).toContain('The stock changed:');
    expect(said).toContain('can’t be given to this family any more. Chosen now: SYNTHETIC lot 50 from SYNTHETIC store 51.');
    // The person's own choice stays while it can be given, and the message goes with it.
    fixture.componentRef.setInput('options', p);
    page.setHand('lot', physicalId(50) + '|' + physicalId(51));
    await show();
    expect([page.handLot(), page.handNote()]).toEqual([physicalId(50) + '|' + physicalId(51), '']);
  });

  it('28 Dec 2026: reads every page of batches by itself, so the first to expire is not missed', async () => {
    const c = counter(),
      p = physicalStockFixture(c),
      sooner = {
        ...physicalClone(p.items[0]),
        lot_id: physicalId(50),
        lot_label: 'SYNTHETIC lot 50',
        expiry_kind: 'known' as const,
        expires_on: '2099-01-15',
      },
      { fixture, page } = await setup(c),
      emitted: string[] = [];
    page.action.subscribe((x) => emitted.push(x.kind));
    fixture.componentRef.setInput('options', { ...p, next_cursor: 'SYNTHETIC cursor' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(emitted).toEqual(['stock_more']);
    fixture.componentRef.setInput('options', { ...p, items: [p.items[0], sooner] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(emitted).toEqual(['stock_more']);
    expect(page.handLot()).toBe(physicalId(50) + '|' + sooner.warehouse.id);
  });

  it('28 Dec 2026: when the further batches can’t be read, the ones listed can be given and a press reads the rest', async () => {
    const c = counter();
    c.recipients = [c.recipients[0]];
    const { fixture, page } = await setup(c),
      host = fixture.nativeElement as HTMLElement,
      emitted: string[] = [];
    page.action.subscribe((x) => emitted.push(x.kind));
    fixture.componentRef.setInput('stockStopped', true);
    fixture.componentRef.setInput('options', { ...physicalStockFixture(c), next_cursor: 'SYNTHETIC cursor' });
    page.setHand('source', 'SYNTHETIC logbook page 12');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    // Not asked for again by itself, or it would never stop.
    expect(emitted).toEqual([]);
    const card = host.querySelector('section.handover')!;
    expect(card.textContent).toContain(
      'More batches couldn’t be read, so one that expires sooner may be missing. You can give from the ones listed.',
    );
    page.handSeen.set(true);
    expect(page.canHandOver()).toBe(true);
    [...card.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Read the rest')!.click();
    expect(emitted).toEqual(['stock_more']);
  });

  it('28 Dec 2026: says why the start warehouse has no batch to give today, once all its batches are read', async () => {
    const c = counter(),
      p = physicalStockFixture(c),
      base = p.items[0],
      other = {
        ...physicalClone(base),
        lot_id: physicalId(50),
        lot_label: 'SYNTHETIC lot 50',
        selection_binding: 'SYNTHETIC selection 50',
        warehouse: { ...base.warehouse, id: physicalId(51), label: 'SYNTHETIC store 51' },
      },
      expired = { ...physicalClone(base), recorded_available: '500.000', expiry_kind: 'known' as const, expires_on: '2020-01-15' },
      held = { ...physicalClone(base), lot_id: physicalId(52), recorded_available: '0.000' },
      odd = { ...physicalClone(base), lot_id: physicalId(53), physical_operation: { allowed: false, reasons: [] } };
    keepWarehouse(c.actor.person_id, base.warehouse.id, null);
    const { fixture, page } = await setup(c),
      note = async (items: (typeof base)[], next_cursor: string | null = null, stopped = false) => {
        // Another desk's choice is not this test: each list starts with nothing chosen.
        page.handLot.set('');
        page.handNote.set('');
        fixture.componentRef.setInput('stockStopped', stopped);
        fixture.componentRef.setInput('options', { ...p, items, next_cursor });
        fixture.detectChanges();
        await fixture.whenStable();
        return page.handNote();
      };
    const chosen = ' Chosen now: SYNTHETIC lot 50 from SYNTHETIC store 51.';
    // 500 are there, all past their date: "not enough left" was untrue.
    expect(await note([other, expired])).toBe('SYNTHETIC warehouse has no batch that can be given today (expired).' + chosen);
    expect(await note([other, expired, held])).toBe(
      'SYNTHETIC warehouse has no batch that can be given today (expired; too little is free, not counting what is on hold).' + chosen,
    );
    // A reason the page can't name: none is named, rather than half of them.
    expect(await note([other, expired, odd])).toBe('SYNTHETIC warehouse has no batch that can be given today.' + chosen);
    expect(await note([other, expired], 'SYNTHETIC cursor', true)).toBe(
      'None of the batches read so far from SYNTHETIC warehouse can be given today (expired).' + chosen,
    );
    // Its good batch may be on the next page: nothing is said until that is known, then it is, with the same batch chosen.
    expect(await note([other, expired], 'SYNTHETIC cursor')).toBe('');
    fixture.componentRef.setInput('options', { ...p, items: [other, expired] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.handNote()).toBe('SYNTHETIC warehouse has no batch that can be given today (expired).' + chosen);
  });

  it('without a scan, two family members are left for staff to choose', async () => {
    const { page } = await setup(counter());
    expect(page.handRecipient()).toBe('');
  });

  it('keeps the proof for the next family in this session, and after a hand-over', async () => {
    const c = counter();
    const first = await setup(c);
    expect(first.page.handSource()).toBe('');
    first.page.setHand('source', 'SYNTHETIC logbook page 12');
    first.page.acknowledgeRecorded();
    expect(first.page.handSource()).toBe('SYNTHETIC logbook page 12');
    expect(first.page.handSeen()).toBe(false);
    TestBed.resetTestingModule();
    const next = await setup(counter());
    expect(next.page.handSource()).toBe('SYNTHETIC logbook page 12');
    next.page.setHand('source', '');
    TestBed.resetTestingModule();
    const after = await setup(counter());
    expect(after.page.handSource()).toBe('');
  });
});

describe('Flow 3 (14 Dec 2026): the hand-out page reads as steps', () => {
  it('shows only the steps open now as buttons, and lists the others once with why', async () => {
    const c = physicalFixture();
    c.capabilities.release = { allowed: false, reasons: [{ code: 'RELIEF_RESERVATION_REQUIRED' } as never] };
    const { fixture, page } = await setup(c);
    expect(page.openKinds()).toEqual(['cancel']);
    expect(page.closedKinds()).toEqual(['expire', 'release', 'deliver', 'receive', 'resolve_variance']);
    const el = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(buttons).toContain('Cancel approved relief');
    expect(buttons).not.toContain('Record release from the warehouse');
    const why = el.querySelector('details.unavailable') as HTMLElement;
    expect(why.querySelector('summary')?.textContent).toContain('(5)');
    expect(why.textContent).toContain('Record release from the warehouse:');
  });

  it.each([
    ['right', 0],
    ['a minute ahead', 60_000],
    ['a minute behind', -60_000],
  ])('dates a step by the server’s clock, in Philippine time, to the second, on a computer whose clock is %s', async (_, off) => {
    const c = physicalFixture('released'),
      server = Date.parse('2026-12-25T01:00:00.000Z'),
      clock = vi.spyOn(Date, 'now').mockReturnValue(server + off);
    try {
      c.server_time = new Date(server).toISOString();
      c.release!.occurred_at = c.release!.recorded_at = '2026-12-25T00:50:00.000Z';
      c.reservation!.created_at = '2026-12-25T00:40:00.000Z';
      const { page } = await setup(c);
      // The form is opened ten seconds after the record came, and Now is pressed five seconds later.
      clock.mockReturnValue(server + off + 10_000);
      page.choose('receive');
      expect(page.occurredAt()).toBe('2026-12-25T09:00:09');
      clock.mockReturnValue(server + off + 15_000);
      page.useNow();
      expect(page.occurredAt()).toBe('2026-12-25T09:00:15');
      expect(page.timeProblem()).toBe('');
      page.update('occurredAt', '2026-12-25T09:01:00');
      expect(page.timeProblem()).toContain("can't be in the future");
    } finally {
      clock.mockRestore();
    }
  });

  it('names the reserved batch by its warehouse and tells the two proofs apart', async () => {
    const { fixture } = await setup(physicalFixture('released'));
    const el = fixture.nativeElement as HTMLElement,
      c = physicalFixture('released');
    expect(el.querySelector('article.entry h3')?.textContent).toBe('Batch from ' + c.reservation!.lot.warehouse.label);
    expect(el.textContent).toContain('Proof of the hold');
    expect(Array.from(el.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Approval');
    expect(el.querySelectorAll('ol.checklist li.ok').length).toBe(2);
  });
});

describe('Owner (14–15 Dec 2026): under the stepper the hand-out shows its title alone', () => {
  it('shows the title without its buttons under the stepper, and with them inside the QR lookup', async () => {
    const { fixture } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('header h1')?.textContent).toBe('Hand out relief');
    fixture.componentRef.setInput('headless', true);
    fixture.detectChanges();
    expect(el.querySelector('header')).toBeNull();
    const h1 = el.querySelector('h1');
    expect(h1?.textContent).toBe('Hand out relief');
    expect(h1?.classList.contains('sr-only')).toBe(false);
    expect(el.querySelector('h1 + p')).toBeNull();
  });
});

describe('Flow 3 (16 Dec 2026): hand-out progress comes first and names the one next step', () => {
  it('practice run NP2 (26 Dec 2026): an approval whose program was archived offers no stock step, only its cancellation', async () => {
    const c = physicalFixture(),
      shut = { allowed: false, reasons: [{ code: 'PHYSICAL_RESERVE_UNAVAILABLE', detail: 'SYNTHETIC' }] };
    c.approved.source_status = 'changed';
    c.approved.reasons = [{ code: 'APPROVED_PROGRAM_ARCHIVED', detail: 'SYNTHETIC' }];
    c.capabilities.reserve = shut;
    c.capabilities.cancel = { allowed: true, reasons: [] };
    const { fixture } = await setup(c);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement,
      words = () => el.textContent!.replace(/\s+/g, ' '),
      buttons = () => [...el.querySelectorAll('button')].map((b) => b.textContent!.trim());
    expect(words()).toContain('This program was archived, so nothing can be handed out from it. Cancel the approved relief');
    expect(words()).toContain('No stock held yet.');
    expect(words()).not.toContain('Next: choose the batch');
    expect(words()).not.toContain('Hold stock only for a current approval');
    expect(buttons()).toContain('Cancel approved relief');
    for (const gone of ['Hold stock', 'Choose the stock batch', 'Hand over now']) expect(buttons()).not.toContain(gone);
  });

  it('lists reserve, release and receipt with the app word for each, and offers only the next one', async () => {
    const { fixture, page } = await setup(physicalFixture('released'));
    const el = fixture.nativeElement as HTMLElement;
    const progress = el.querySelector('#handout-progress') as HTMLElement;
    expect(el.querySelector('section.card:nth-of-type(2)')?.id).toBe('handout-progress');
    expect(Array.from(progress.querySelectorAll('.appw')).map((a) => a.textContent)).toEqual([
      'app: Ready to collect',
      'app: Being handed out',
      'app: Collected',
    ]);
    expect(page.nextKind()).toBe('receive');
    expect(Array.from(progress.querySelectorAll('button')).map((b) => b.textContent?.trim())).toEqual(['Record the receipt']);
  });

  it('shows amounts without trailing zeros', async () => {
    const c = physicalFixture();
    c.approved.quantity = '1.250';
    const { fixture } = await setup(c);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('1.25 ');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('1.250');
  });
});
describe('E2E 22 Dec 2026: no "could not confirm" box while a hand-out step is being saved', () => {
  it('hides the box while busy and shows it once the step stopped without an answer', async () => {
    const { fixture } = await setup();
    fixture.componentRef.setInput('uncertain', physicalId(91));
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('We could not confirm your last step');
    fixture.componentRef.setInput('busy', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('We could not confirm your last step');
  });

  it('a lost answer shows that card alone, and a dropped line never says that the records changed (25 Dec 2026)', async () => {
    const { fixture } = await setup(),
      cards = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('section h2')].map((h) => h.textContent);
    fixture.componentRef.setInput('conflict', true);
    fixture.componentRef.setInput('uncertain', physicalId(91));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(cards()).toContain('We could not confirm your last step');
    expect(cards()).not.toContain('The records need to be loaded again');
    // The line dropped before anything was sent: nothing to check, the records are read again.
    fixture.componentRef.setInput('uncertain', '');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(cards()).toContain('The records need to be loaded again');
    expect(fixture.nativeElement.textContent).not.toContain('The records changed');
  });
});
describe('Walkthrough 23 Dec 2026: the form does not jump while it works', () => {
  it('shows no visible "Loading the records" line above records already on screen', async () => {
    const { fixture } = await setup();
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Loading the records');
    const status = el.querySelector('p[role="status"].sr-only');
    expect(status?.textContent).toBe('Working…');
  });
});
