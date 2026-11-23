import { describe, it, expect } from 'vitest';
import { OriginalEvidenceExercise } from './original-evidence';
const uuid = '11111111-1111-4111-8111-111111111111';
function uploaded() {
  const m = new OriginalEvidenceExercise();
  m.choose('valid');
  m.start(uuid);
  m.claim();
  m.advance();
  m.validate();
  return m;
}
describe('synthetic original evidence state boundaries', () => {
  it('keeps original attach receipt distinct from current unlink and forbids retained-file reuse', () => {
    const m = uploaded();
    m.attach(uuid, 12, 2);
    m.confirmAttach();
    m.unlink('Synthetic correction');
    expect(m.receipt).toEqual({ kind: 'attach', configurationVersion: 13, evidenceVersion: 3 });
    expect(m.configurationVersion).toBe(14);
    m.attach('replacement', 14, 4);
    m.choose('valid');
    expect(m.pending).toBeNull();
    expect(m.selected).toBeNull();
    m.setContext('revoked');
    expect(m.receipt).toBeNull();
  });
  it('requires a saved evidence target before selecting or reserving', () => {
    const m = new OriginalEvidenceExercise();
    m.parentSaved = false;
    m.choose('valid');
    m.start(uuid);
    expect(m.selected).toBeNull();
    expect(m.pending).toBeNull();
  });
  it('only explicit terminal fenced-cancel fixture unblocks a cancelled intent', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.start(uuid);
    m.claim();
    m.cancel();
    expect(m.stage).toBe('cancelling');
    m.recover('404');
    expect(m.blocked).toBe(true);
    m.recover('cancelled');
    expect(m.pending).toBeNull();
    expect(m.stage).toBe('empty');
    expect(m.message).toContain('cannot be published later');
  });
  it('cancellation can lose to commit; recovery shows original without retransfer', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.start(uuid);
    m.claim();
    m.cancel();
    m.recover('found');
    expect(m.stage).toBe('uploaded');
    expect(m.original?.id).toBe('synthetic-original-01');
    expect(m.pending).toBeNull();
  });
  it('profile drift conflicts and missing bytes block attachment', () => {
    const m = uploaded();
    m.attach(uuid, 12, 2, 0);
    expect(m.stage).toBe('conflict');
    m.adopt();
    m.original!.available = false;
    m.attach(uuid, 12, 2, 1);
    expect(m.pending).toBeNull();
  });
  it('unknown attach recovers its own receipt without another command', () => {
    const m = uploaded();
    m.attach(uuid, 12, 2);
    m.loseResponse();
    m.recover('found');
    expect(m.linked).toBe(true);
    expect(m.historical?.evidenceVersion).toBe(3);
    expect(m.configurationVersion).toBe(13);
    expect(m.pending).toBeNull();
  });
  it('rejects empty, oversized and spoofed metadata before upload', () => {
    for (const k of ['empty', 'oversize', 'spoof'] as const) {
      const m = new OriginalEvidenceExercise();
      m.choose(k);
      m.start(uuid);
      expect(m.pending).toBeNull();
      expect(m.selected).toBeNull();
      expect(m.message).toBeTruthy();
    }
  });
  it('separates transfer, validation, upload and attachment', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.start(uuid);
    expect(m.stage).toBe('reserved');
    m.claim();
    expect(m.stage).toBe('transferring');
    m.advance();
    expect(m.original).toBeNull();
    expect(m.stage).toBe('validating');
    m.validate();
    expect(m.stage).toBe('uploaded');
    expect(m.linked).toBe(false);
    m.attach(uuid, 12, 2);
    expect(m.pending?.kind).toBe('attach');
    expect(m.linked).toBe(false);
    m.confirmAttach();
    expect(m.stage).toBe('attached');
    expect(m.configurationVersion).toBe(13);
    expect(m.evidenceVersion).toBe(3);
  });
  it('cancel before send creates no UUID, abort in flight stays unresolved', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.cancel();
    expect(m.pending).toBeNull();
    m.choose('valid');
    m.start(uuid);
    m.cancel();
    expect(m.pending?.uuid).toBe(uuid);
    expect(m.stage).toBe('cancelling');
    m.choose('valid');
    expect(m.selected).toBeNull();
  });
  it('404 and unavailable do not authorize replacement', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.start(uuid);
    m.loseResponse();
    for (const r of ['404', 'unavailable'] as const) {
      m.recover(r);
      m.choose('valid');
      m.start('replacement');
      expect(m.pending?.uuid).toBe(uuid);
      expect(m.selected).toBeNull();
    }
    m.recover('found');
    expect(m.stage).toBe('uploaded');
    expect(m.pending).toBeNull();
  });
  it('clears all private cached original/history data on every context failure', () => {
    for (const kind of ['revoked', 'offline', 'failed', 'centre'] as const) {
      const m = uploaded();
      m.attach(uuid, 12, 2);
      m.confirmAttach();
      m.setContext(kind);
      expect(m.original).toBeNull();
      expect(m.historical).toBeNull();
      expect(m.selected).toBeNull();
      expect(m.authorized).toBe(false);
      m.restore();
      expect(m.original).toBeNull();
    }
  });
  it('retains only minimal pending intent on authority loss and reload', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('valid');
    m.start(uuid);
    m.setContext('revoked');
    expect(Object.keys(m.pending!).sort()).toEqual(['centre', 'kind', 'uuid']);
    m.recover('found');
    expect(m.pending?.uuid).toBe(uuid);
    const next = new OriginalEvidenceExercise();
    next.hydrate(m.pending);
    expect(next.original).toBeNull();
    expect(next.selected).toBeNull();
    expect(next.stage).toBe('unknown');
  });
  it('requires both expected versions and explicit review after conflict', () => {
    const m = uploaded();
    m.attach(uuid, 11, 2);
    expect(m.stage).toBe('conflict');
    expect(m.pending).toBeNull();
    m.adopt();
    m.attach(uuid, 12, 1);
    expect(m.stage).toBe('conflict');
    m.adopt();
    m.attach(uuid, 12, 2);
    expect(m.pending?.kind).toBe('attach');
  });
  it('unlink preserves exact historical original and requires reason', () => {
    const m = uploaded();
    m.attach(uuid, 12, 2);
    m.confirmAttach();
    const h = structuredClone(m.historical);
    m.unlink('');
    expect(m.linked).toBe(true);
    m.unlink('Synthetic administrative correction');
    expect(m.linked).toBe(false);
    expect(m.historical).toEqual(h);
    expect(m.configurationVersion).toBe(14);
  });
  it('explicit invalid-PDF rejection differs from ambiguous outcome', () => {
    const m = new OriginalEvidenceExercise();
    m.choose('malformed');
    m.start(uuid);
    m.claim();
    m.advance();
    m.validate(true);
    expect(m.stage).toBe('empty');
    expect(m.pending).toBeNull();
    expect(m.original).toBeNull();
  });
});
