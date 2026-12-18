import { ApiError } from './api-client';
import { ReliefQrModel } from './relief-qr-model';
import { reliefReferenceValid } from './relief-qr';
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
      expect(model.error()).toContain('could not be verified');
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
    expect(reliefQrReason('RELIEF_QR_ALREADY_RECEIVED')).toContain('Do not issue');
    for (const reason of ['constructor', '__proto__', 'FUTURE_CODE']) expect(reliefQrReason(reason)).toBe(reliefQrReason('unknown'));
  });
});
