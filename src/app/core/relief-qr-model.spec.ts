import { ApiError } from './api-client';
import { ReliefQrModel } from './relief-qr-model';
import { reliefReferenceFromTyped, reliefReferenceValid } from './relief-qr';
import type { ReliefQrResolution } from './relief-qr';
import { reliefQrReason } from './relief-qr-copy';
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const code = 'MLG-RD1.' + id(1);
function result(): ReliefQrResolution {
  return {
    contract: 'S07-RELIEF-QR-1',
    reference: { id: id(2), version: 1 },
    result: 'matched',
    intake: { id: id(3), version: 4, stage: 'reserved' },
    program: { key: 'synthetic-rice', label: 'Synthetic rice assistance' },
    cycle: { id: id(4), version: 1, label: 'Synthetic cycle' },
    recipient: { member_id: id(5), label: 'Synthetic account owner', identity_fingerprint: 'f'.repeat(64) },
    claim: { id: id(6), version: 1, state: 'reserved' },
    approval_source: 'current',
    requires_staff_recipient_verification: true,
    capabilities: { open_physical: true, release: true, receive: false },
    reasons: ['RELIEF_QR_STAFF_VERIFICATION_REQUIRED'],
    stock_effect: 'none_on_lookup',
    server_time: '2026-10-22T10:00:00Z',
  };
}
function setup() {
  const api = { resolve: vi.fn().mockResolvedValue(result()) },
    model = new ReliefQrModel(api);
  model.update('reference', code);
  model.update('program', 'synthetic-rice');
  return { api, model };
}
describe('QR-assisted authenticated request lookup', () => {
  it('keeps the opaque code distinct from audit IDs and never opens physical actions automatically', async () => {
    const { api, model } = setup();
    await model.lookup();
    expect(api.resolve.mock.calls[0][0]).toEqual({
      contract: 'S07-RELIEF-QR-1',
      reference: code,
      expected_program_key: 'synthetic-rice',
    });
    expect(model.result()?.reference.id).not.toBe(id(1));
    expect(model.physicalOpen()).toBe(false);
    model.open();
    expect(model.physicalOpen()).toBe(true);
    expect(model.binding()).toEqual({ reference: code, reference_version: 1 });
  });
  it('takes the code as the app writes it under the QR, in blocks of four, and sends its whole form (19 Dec 2026)', async () => {
    const whole = 'MLG-RD1.0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    for (const typed of [
      'MLG-RD1 0A1B 2C3D 4E5F 4A6B 8C7D 9E0F 1A2B 3C4D',
      ' mlg-rd1 0a1b-2c3d-4e5f-4a6b-8c7d-9e0f-1a2b-3c4d ',
      'MLGRD1 0A1B2C3D4E5F4A6B8C7D9E0F1A2B3C4D',
      whole,
    ]) {
      expect(reliefReferenceFromTyped(typed)).toBe(whole);
      const { api, model } = setup();
      model.update('reference', typed);
      expect(model.ready()).toBe(true);
      await model.lookup();
      expect(api.resolve.mock.calls[0][0].reference).toBe(whole);
      model.open();
      expect(model.binding()).toEqual({ reference: whole, reference_version: 1 });
    }
    // Too short, a wrong prefix or not a version 4 code: still refused before any lookup.
    for (const typed of [
      'MLG-RD1 0A1B 2C3D',
      'MLG-RD2 0A1B 2C3D 4E5F 4A6B 8C7D 9E0F 1A2B 3C4D',
      'MLG-RD1 0A1B 2C3D 4E5F 1A6B 8C7D 9E0F 1A2B 3C4D',
    ]) {
      const { api, model } = setup();
      model.update('reference', typed);
      expect(model.ready()).toBe(false);
      await model.lookup();
      expect(api.resolve).not.toHaveBeenCalled();
    }
    expect(reliefReferenceFromTyped('  Name: Synthetic citizen ')).toBe('Name: Synthetic citizen');
  });
  it('rejects demo ID payloads, URLs and malformed references before dispatch', async () => {
    for (const reference of [
      'Name: Synthetic citizen',
      'https://example.test/' + code,
      'MLG-RD1.' + id(3).replace('4000', '1000'),
      'x'.repeat(2049),
    ]) {
      const { api, model } = setup();
      model.update('reference', reference);
      await model.lookup();
      expect(api.resolve).not.toHaveBeenCalled();
      expect(model.result()).toBeNull();
    }
    expect(reliefReferenceValid(code)).toBe(true);
  });
  it('sends no relief operation: a request from any operation of the chosen program is found (relief plan 5.5)', async () => {
    const { api, model } = setup();
    api.resolve.mockResolvedValue({ ...result(), cycle: { id: id(7), version: 3, label: 'Synthetic earlier operation' } });
    await model.lookup();
    expect(api.resolve.mock.calls[0][0]).not.toHaveProperty('expected_cycle_id');
    expect(model.result()?.cycle.id).toBe(id(7));
    expect(model.ready()).toBe(true);
    model.update('program', '');
    expect(model.ready()).toBe(false);
  });
  it('clears earlier matches immediately when the code or the chosen program changes', async () => {
    const { model } = setup();
    await model.lookup();
    model.open();
    model.update('program', 'other');
    expect(model.result()).toBeNull();
    expect(model.binding()).toBeNull();
    expect(model.physicalOpen()).toBe(false);
  });
  it('drops late successful results after authority loss or changed input', async () => {
    const { api, model } = setup();
    let resolve!: (r: ReliefQrResolution) => void;
    api.resolve.mockReturnValue(new Promise<ReliefQrResolution>((r) => (resolve = r)));
    const pending = model.lookup();
    model.clear();
    resolve(result());
    await pending;
    expect(model.result()).toBeNull();
    expect(model.reference()).toBe('');
  });
  it('clears successful old results before a lost lookup and requires explicit new read', async () => {
    const { api, model } = setup();
    await model.lookup();
    api.resolve.mockRejectedValue(new ApiError(0, 'NETWORK', 'unavailable'));
    await model.lookup();
    expect(model.result()).toBeNull();
    expect(model.error()).toContain('connection');
    expect(model.binding()).toBeNull();
    expect(api.resolve).toHaveBeenCalledTimes(2);
  });
  it('never fabricates a recipient or physical capability from malformed or mismatched data', async () => {
    for (const patch of [
      { program: { key: 'wrong', label: 'Other' } },
      { recipient: null },
      { capabilities: { open_physical: true } },
      { stock_effect: 'release' },
      { reference: null },
      { reasons: [null] },
    ]) {
      const { api, model } = setup();
      api.resolve.mockResolvedValue({ ...result(), ...patch });
      await model.lookup();
      model.open();
      expect(model.result()).toBeNull();
      expect(model.physicalOpen()).toBe(false);
      expect(model.error()).toContain('could not be checked, so nothing can be handed out');
    }
  });
  it('shows duplicate receipt truthfully without enabling physical workflow when server denies it', async () => {
    const { api, model } = setup();
    api.resolve.mockResolvedValue({
      ...result(),
      result: 'already_received',
      claim: { ...result().claim, state: 'received' },
      capabilities: { open_physical: false, release: false, receive: false },
    });
    await model.lookup();
    model.open();
    expect(model.result()?.result).toBe('already_received');
    expect(model.physicalOpen()).toBe(false);
  });
  it('edge matrix L19 (24 Dec 2026): a request on the waiting list, waiting for a second approval or under appeal opens its card', async () => {
    for (const stage of ['waiting', 'make_up_pending', 'appeal_under_review']) {
      const { api, model } = setup();
      const blocked = {
        ...result(),
        result: 'blocked',
        intake: { ...result().intake, stage },
        claim: { ...result().claim, state: 'approved' },
        capabilities: { open_physical: false, release: false, receive: false },
      };
      api.resolve.mockResolvedValue(blocked);
      await model.lookup();
      expect(model.error()).toBe('');
      expect(model.result()?.intake.stage).toBe(stage);
      model.open();
      expect(model.physicalOpen()).toBe(false);
      // One that says it could be released while it waits is not believed.
      api.resolve.mockResolvedValue({
        ...blocked,
        result: 'matched',
        capabilities: { open_physical: true, release: true, receive: false },
      });
      await model.lookup();
      expect(model.result()).toBeNull();
      expect(model.error()).toContain('could not be checked, so nothing can be handed out');
    }
  });
  it('reports wrong program, revoked and unknown errors without echoing server private text', async () => {
    for (const error of [
      new ApiError(409, 'RELIEF_QR_PROGRAM_CYCLE_MISMATCH', 'secret'),
      new ApiError(409, 'RELIEF_QR_REVOKED', 'secret'),
      new ApiError(404, 'constructor', 'secret'),
    ]) {
      const { api, model } = setup();
      api.resolve.mockRejectedValue(error);
      await model.lookup();
      expect(model.result()).toBeNull();
      expect(model.error()).not.toContain('secret');
      expect(model.error()).not.toContain('constructor');
    }
  });
  it('uses actionable whitelisted reasons and safe fallback for unknown/prototype names', () => {
    expect(reliefQrReason('RELIEF_QR_ALREADY_RECEIVED')).toContain('Do not hand it out again');
    for (const reason of ['constructor', '__proto__', 'FUTURE_CODE']) expect(reliefQrReason(reason)).toBe(reliefQrReason('unknown'));
  });
});
