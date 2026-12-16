import { INTAKE_ASSIGNMENTS_CONTRACT, ReliefIntakeAssignmentApi } from './relief-intake-assignment-api';
import type { AssignmentControl, AssignmentScopeInput } from './relief-intake-assignment-types';

const same = (a: AssignmentControl['assignments'][number], scope: AssignmentScopeInput) =>
  scope.kind === 'tulong_overall'
    ? a.scope.kind === 'tulong_overall'
    : a.scope.kind === 'program' && a.scope.program.key === scope.program_key;

/**
 * Owner (17 Dec 2026, Flow 3): "Start reviewing requests" makes the person using the page a reviewer in one press, for
 * all of Tulong and for every Tulong program, so the requests show at once and each request's "Choose the program" and
 * the QR hand-out are open to them, instead of sending them to Access control to set it up. The server's rule is
 * unchanged: only staff with a review assignment see and work the requests, and only someone who may grant permissions
 * can give one. Each assignment is its own command; one already active is left alone, and a lost answer is checked by
 * reading the assignments again before it is called a failure.
 */
export async function startReviewing(api: ReliefIntakeAssignmentApi, personId: string): Promise<boolean> {
  const control = await api.control(personId);
  let changed = false;
  const scopes: AssignmentScopeInput[] = [
    { kind: 'tulong_overall' },
    ...control.programs.map((p): AssignmentScopeInput => ({ kind: 'program', program_key: p.key })),
  ];
  for (const scope of scopes) {
    const record = control.assignments.find((a) => same(a, scope));
    if (record?.active) continue;
    try {
      await api.update(personId, {
        contract: INTAKE_ASSIGNMENTS_CONTRACT,
        client_uuid: crypto.randomUUID(),
        attempt_id: crypto.randomUUID(),
        expected_version: record?.version ?? 0,
        scope,
        active: true,
      });
      changed = true;
    } catch (e) {
      const again = await api.control(personId).catch(() => null);
      if (!again?.assignments.some((a) => same(a, scope) && a.active)) throw e;
      changed = true;
    }
  }
  return changed;
}
