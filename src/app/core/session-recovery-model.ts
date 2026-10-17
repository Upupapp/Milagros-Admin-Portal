/** Disconnected design fixture. No HTTP, storage, raw payload import or command UUID creation. */
export const RECOVERY_REFERENCE = Object.freeze({
  root: '5c33149b-63f9-4250-a858-bc71324df43e',
  fence: '9c19cab5-9e86-48b2-bd5b-e6c883ee83dc',
  rawSha: '2c09d08e28a42916a019c21d973af64c8235c95fe98ef3c23f1f24a76129eeaf',
  origin: 'http://127.0.0.1:3018/api/v1',
  cohort: '92fb8f50-e575-44b7-bf2b-3649a12a3612',
  actor: '014b00a1-8fa1-4b25-ba6e-9dd58300731c',
  artifact: 'S06-C2-Recovery2F1Capture.native-command.json',
});
export type Scenario =
  | 'ready'
  | 'read_only'
  | 'denied'
  | 'no_private'
  | 'wrong_actor'
  | 'wrong_origin'
  | 'integrity_error'
  | 'invalid_artifact'
  | 'other_pending'
  | 'root_only'
  | 'fence_only'
  | 'wrong_target'
  | 'root_executed'
  | 'read_error'
  | 'lost_response';
export type RootStatus = 'not_read' | 'unknown' | 'terminal' | 'executed' | 'error';
export type FenceStatus = 'not_read' | 'unknown' | 'recorded' | 'wrong_target' | 'error';
export interface RecoveryState {
  scenario: Scenario;
  epoch: number;
  online: boolean;
  accessChecked: boolean;
  environmentChecked: boolean;
  fresh: 'not_observed' | 'empty' | 'other_pending';
  artifact: 'not_reviewed' | 'reviewed' | 'invalid';
  stageReviewed: boolean;
  root: RootStatus;
  fence: FenceStatus;
  attempts: number;
  pending: boolean;
  delivery: 'not_sent' | 'waiting' | 'acknowledged' | 'unknown';
  fixtureServer: 'unknown' | 'reconciled';
  notice: string;
}
export type RecoveryEvent =
  | { type: 'scenario'; value: Scenario }
  | {
      type:
        | 'access'
        | 'environment'
        | 'fresh'
        | 'artifact'
        | 'root'
        | 'fence'
        | 'start'
        | 'blur'
        | 'offline'
        | 'online';
    }
  | { type: 'stage'; value: boolean }
  | { type: 'delivery'; epoch: number; lost: boolean };
export function initialRecoveryState(scenario: Scenario = 'ready', epoch = 0): RecoveryState {
  return {
    scenario,
    epoch,
    online: true,
    accessChecked: false,
    environmentChecked: false,
    fresh: 'not_observed',
    artifact: 'not_reviewed',
    stageReviewed: false,
    root: 'not_read',
    fence: 'not_read',
    attempts: 0,
    pending: false,
    delivery: 'not_sent',
    fixtureServer: 'unknown',
    notice:
      'Read fresh access and check this fixture environment before looking up either reference.',
  };
}
export function privateAccess(s: RecoveryState): boolean {
  return (
    s.online && s.accessChecked && !['denied', 'no_private', 'wrong_actor'].includes(s.scenario)
  );
}
export function verifiedEnvironment(s: RecoveryState): boolean {
  return s.environmentChecked && !['wrong_origin', 'integrity_error'].includes(s.scenario);
}
export function canReadReferences(s: RecoveryState): boolean {
  return privateAccess(s) && verifiedEnvironment(s) && !s.pending;
}
export function serverGraphReconciled(s: RecoveryState): boolean {
  return s.root === 'terminal' && s.fence === 'recorded';
}
export function canSubmitCapturedFence(s: RecoveryState): boolean {
  return (
    canReadReferences(s) &&
    s.scenario !== 'read_only' &&
    s.fresh === 'empty' &&
    s.artifact === 'reviewed' &&
    s.stageReviewed &&
    s.attempts === 0 &&
    s.root === 'unknown' &&
    s.fence === 'unknown'
  );
}
export function oldStorageStatus(): string {
  return 'Unavailable — not certified clean';
}
function clearPrivate(s: RecoveryState, online: boolean, notice: string): RecoveryState {
  return {
    ...s,
    epoch: s.epoch + 1,
    online,
    accessChecked: false,
    environmentChecked: false,
    fresh: 'not_observed',
    artifact: 'not_reviewed',
    stageReviewed: false,
    root: 'not_read',
    fence: 'not_read',
    pending: false,
    delivery: s.pending ? 'unknown' : s.delivery,
    notice,
  };
}
export function recoveryTransition(s: RecoveryState, e: RecoveryEvent): RecoveryState {
  if (e.type === 'scenario') return initialRecoveryState(e.value, s.epoch + 1);
  if (e.type === 'offline')
    return clearPrivate(
      s,
      false,
      'Offline. Private results and controls cleared; preserved references are not erased.',
    );
  if (e.type === 'blur')
    return clearPrivate(
      s,
      s.online,
      'Window context left. Read fresh access again; no request is automatically replayed.',
    );
  if (e.type === 'online')
    return {
      ...s,
      online: true,
      notice: 'Connection available. Access and environment must still be checked explicitly.',
    };
  if (e.type === 'access')
    return {
      ...clearPrivate(
        s,
        s.online,
        'Fresh fixture access read. Verify environment and each original independently.',
      ),
      accessChecked: s.online,
    };
  if (!s.online) return s;
  if (e.type === 'environment')
    return {
      ...s,
      environmentChecked: true,
      stageReviewed: false,
      notice: ['wrong_origin', 'integrity_error'].includes(s.scenario)
        ? 'Environment verification failed. Do not retarget the captured request or start recovery.'
        : 'Fixture environment checked. This is not a restored runtime or a command permission.',
    };
  if (e.type === 'fresh' && privateAccess(s))
    return {
      ...s,
      fresh: s.scenario === 'other_pending' ? 'other_pending' : 'empty',
      stageReviewed: false,
      notice:
        'Only this fixture’s fresh storage was observed. The old browser storage remains unavailable.',
    };
  if (e.type === 'artifact' && canReadReferences(s))
    return {
      ...s,
      artifact: s.scenario === 'invalid_artifact' ? 'invalid' : 'reviewed',
      stageReviewed: false,
      notice:
        s.scenario === 'invalid_artifact'
          ? 'Captured record does not match approved provenance. Recovery blocked.'
          : 'Historical fence provenance reviewed in this fixture. No arbitrary JSON or missing checkout payload is accepted.',
    };
  if (e.type === 'root' && canReadReferences(s))
    return {
      ...s,
      root:
        s.scenario === 'read_error'
          ? 'error'
          : s.scenario === 'root_executed'
            ? 'executed'
            : s.fixtureServer === 'reconciled' ||
                s.scenario === 'root_only' ||
                s.scenario === 'wrong_target'
              ? 'terminal'
              : 'unknown',
      stageReviewed: false,
      notice:
        'Root read independently. Unknown never means no execution; no other reference is inferred.',
    };
  if (e.type === 'fence' && canReadReferences(s))
    return {
      ...s,
      fence:
        s.scenario === 'read_error'
          ? 'error'
          : s.scenario === 'wrong_target'
            ? 'wrong_target'
            : s.fixtureServer === 'reconciled' || s.scenario === 'fence_only'
              ? 'recorded'
              : 'unknown',
      stageReviewed: false,
      notice:
        'Fence read independently. A recorded fence must name this root and still needs its own terminal root proof.',
    };
  if (e.type === 'stage')
    return {
      ...s,
      stageReviewed:
        e.value && canReadReferences(s) && s.scenario !== 'read_only' && s.attempts === 0,
    };
  if (e.type === 'start') {
    if (!canSubmitCapturedFence(s))
      return {
        ...s,
        notice:
          'Recovery controls remain blocked. Complete every current check; no attempt was made.',
      };
    return {
      ...s,
      attempts: 1,
      pending: true,
      delivery: 'waiting',
      stageReviewed: false,
      root: 'not_read',
      fence: 'not_read',
      fixtureServer: 'reconciled',
      notice:
        'One fixture fence attempt started. No checkout request or new positive command is created.',
    };
  }
  if (e.type === 'delivery') {
    if (e.epoch !== s.epoch || !s.pending || s.attempts !== 1) return s;
    return {
      ...s,
      pending: false,
      delivery: e.lost ? 'unknown' : 'acknowledged',
      notice: e.lost
        ? 'Response unavailable. Do not retry. Read both own outcomes independently.'
        : 'Fixture response received. Read both own outcomes; a response does not certify old-storage cleanup.',
    };
  }
  return s;
}
