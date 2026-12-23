import { TestBed } from '@angular/core/testing';
import type { ReliefQrResolution } from '../core/relief-qr';
import { ReliefQrResult } from './relief-qr-result';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const result = (): ReliefQrResolution => ({
  contract: 'S07-RELIEF-QR-1',
  reference: { id: id(2), version: 1 },
  result: 'matched',
  intake: { id: id(3), version: 4, stage: 'approved' },
  program: { key: 'synthetic-rice', label: 'Synthetic rice assistance' },
  cycle: { id: id(4), version: 1, label: 'Synthetic cycle' },
  recipient: { member_id: id(5), label: 'Synthetic account owner', identity_fingerprint: 'f'.repeat(64) },
  claim: { id: id(6), version: 1, state: 'approved' },
  approval_source: 'current',
  requires_staff_recipient_verification: true,
  capabilities: { open_physical: true, release: true, receive: true },
  reasons: ['RELIEF_QR_STAFF_VERIFICATION_REQUIRED'],
  stock_effect: 'none_on_lookup',
  server_time: '2026-10-22T10:00:00Z',
});

describe('ReliefQrResult', () => {
  it('follows the hand-out records once the relief is handed over (19 Dec 2026)', () => {
    const fixture = TestBed.createComponent(ReliefQrResult);
    fixture.componentRef.setInput('result', result());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent).toBe('Ready to hand over');
    expect(el.textContent).toContain('Approved');
    expect(el.textContent).toContain('then hand over below');
    // Live test, 21 Dec 2026: released is not yet handed over; it waits for the receipt.
    fixture.componentRef.setInput('handedStage', 'released');
    fixture.detectChanges();
    expect(el.querySelector('h2')?.textContent).toBe('Released: record the receipt');
    fixture.componentRef.setInput('handedStage', 'received');
    fixture.detectChanges();
    expect(el.querySelector('h2')?.textContent).toBe('Handed over');
    expect(el.textContent).toContain('Collected');
    expect(el.textContent).not.toContain('Status' + 'Approved');
    expect(el.textContent).not.toContain('then hand over below');
  });
  it('End-to-end run (22 Dec 2026): a held request reads Held, not Reserved', () => {
    const fixture = TestBed.createComponent(ReliefQrResult);
    fixture.componentRef.setInput('result', { ...result(), claim: { ...result().claim, state: 'reserved' } });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Held, ready to hand out');
    expect(el.textContent).not.toContain('Reserved');
  });
  it('edge matrix L19 (24 Dec 2026): a request that waits reads in plain words and says what the desk does next', () => {
    const fixture = TestBed.createComponent(ReliefQrResult);
    const el = fixture.nativeElement as HTMLElement;
    const show = (stage: string) => {
      fixture.componentRef.setInput('result', {
        ...result(),
        result: 'blocked',
        intake: { ...result().intake, stage },
        capabilities: { open_physical: false, release: false, receive: false },
        reasons: [],
      });
      fixture.detectChanges();
      return el.textContent ?? '';
    };
    const cases: [string, string, string][] = [
      ['waiting', 'Waiting for its next pack date', 'on the waiting list for its next pack date'],
      ['make_up_pending', 'Make-up pack, waiting for a second approval', 'needs a second staff member to approve it'],
      ['appeal_under_review', 'Under Review', 'The family appealed a declined request'],
    ];
    for (const [stage, word, next] of cases) {
      const text = show(stage);
      expect(el.querySelector('h2')?.textContent).toBe('Not ready to hand out yet');
      expect(text).toContain('Status' + word);
      expect(text).toContain(next);
      expect(text).toContain('Do not hand anything over yet.');
      expect(text).not.toContain('Check the ID of the person collecting');
      expect(text).not.toMatch(/make up pending|appeal under review|_/);
    }
    expect(show('declined')).toContain('The request was declined');
    expect(el.querySelector('h2')?.textContent).toBe('This relief cannot be handed out');
  });
  it('edge matrix L19: a stage it does not know is never shown raw', () => {
    const fixture = TestBed.createComponent(ReliefQrResult);
    fixture.componentRef.setInput('result', { ...result(), claim: { ...result().claim, state: 'future_stage' as never } });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Not known here. Open the request under Requests to check it.');
    expect(text).not.toContain('future');
  });
});
