import { TestBed } from '@angular/core/testing';
import { describe, it, expect } from 'vitest';
import { CheckoutReceipt } from './checkout-receipt';
import type { CheckoutOutcome } from '../../core/synthetic-checkout-api';
function render(result: unknown) {
  TestBed.configureTestingModule({ imports: [CheckoutReceipt] });
  const f = TestBed.createComponent(CheckoutReceipt);
  f.componentRef.setInput('members', [{ member_id: 'm', label: 'Canonical fixture member' }]);
  f.componentRef.setInput('outcome', {
    original: {
      kind: 'checkout',
      state: 'recorded',
      client_uuid: 'uuid',
      recorded_at: 'original-time',
      result,
    },
    current: { draft: { consumed_at: 'later-time' } },
  } as unknown as CheckoutOutcome);
  f.detectChanges();
  return f;
}
describe('own original receipt presentation', () => {
  it('shows committed selected people and original counts, not a claim of arrival elsewhere', () => {
    const f = render({
      kind: 'checkout',
      member_ids: ['m'],
      source_placement: { centre_id: 'c', room_id: 'r' },
      counter: { present: 1, present_families: 1, reserved: 0, version: 4 },
      aggregate_version: 4,
    });
    expect(f.nativeElement.textContent).toContain('Canonical fixture member');
    expect(f.nativeElement.textContent).toContain('At this commit: 1 people / 1 distinct families');
    expect(f.nativeElement.textContent).toContain('does not verify arrival elsewhere');
    f.destroy();
  });
  it('shows original issuance/unconsumed independently of a later consumed current draft', () => {
    const f = render({
      kind: 'checkout_draft',
      draft: {
        version: 2,
        selection_revision: 1,
        policy_trust_revision: 1,
        consumed_at: null,
        member_ids: ['m'],
        source_placement: { centre_id: 'c', room_id: 'r' },
        destination: { status: 'unknown', detail: 'Explicit reason' },
        follow_up: { status: 'refused', detail: 'Explicit refusal reason' },
        observation: { expires_at: 'old-expiry', manual_source: 'Private explicit source' },
      },
    });
    expect(f.nativeElement.textContent).toContain('Unconsumed in this original');
    expect(f.nativeElement.textContent).toContain('Private explicit source');
    expect(f.nativeElement.textContent).toContain(
      'does not prove that this observation remains current',
    );
    f.destroy();
  });
  it('a fence names only its own exact target without claiming the root graph settled', () => {
    const f = render({
      kind: 'checkout_fence',
      target_kind: 'checkout_fence',
      target_uuid: 'f1',
      settlement: 'closed_without_execution',
    });
    expect(f.nativeElement.textContent).toContain('Named target: Checkout fence');
    expect(f.nativeElement.textContent).not.toContain('f1');
    expect(f.nativeElement.textContent).toContain('other root/fence references remain independent');
    f.destroy();
  });
});
