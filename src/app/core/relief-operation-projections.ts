import type * as T from './relief-operations-types';
import { HOLD_HOURS, type RuleEditorContext } from './relief-rule-editor';
import type { ReliefAssessmentContext } from '../pages/relief-assessment-editor';
import { ruleFormToDraft } from './relief-rule-form';
import { reasonTexts } from './relief-reason-text';
import { operationChoices } from './relief-operation-choice';
import { daysAgo, fmtDate } from './dates';
import { qtyUnit } from './relief-qty';
type Reasons = { reasons: readonly { code: string }[] };
/**
 * Why mapping or the eligibility check is unavailable, in plain words. Before a program is saved the server marks the
 * check unavailable with a generic permission code; that only means "not yet" (the page's next step says to save the
 * program first), so the check's reasons show once a program is saved.
 */
export const capabilityReasons = (caps: { map: Reasons; evaluate: Reasons }, mapped: boolean) =>
  reasonTexts([...caps.map.reasons, ...(mapped ? caps.evaluate.reasons : [])]);
function assignmentLabel(a: T.RuleContext['applicable_assignment']) {
  return !a
    ? 'No applicable assignment'
    : a.scope.kind === 'tulong_overall'
      ? 'Overall Tulong assignment'
      : a.scope.program.label + ' program assignment';
}
/**
 * Owner (17 Dec 2026, live check): the server's rule messages in plain words. A message not listed here is shown as
 * the server wrote it.
 */
const PLAIN_RULE_WORDS: Record<string, string> = {
  'Complete current reviewed saved material required': 'Fill in every part and save it before publishing.',
  'Select a current scoped active cycle': 'Choose a relief operation that is open.',
  'Select a current scoped active item': 'Choose an item that is in use.',
  'Select the current same-program eligibility source': 'Choose this program under What families get.',
  'Cycle and item offices must match': 'The relief operation and the item must belong to the same office.',
  'Enter an explicit positive quantity': 'Enter how much each family gets.',
  'Choose quantity selection mode explicitly': 'Choose whether residents can choose how much.',
  'Supply 1–20 complete comma/newline separated quantities': 'Enter 1 to 20 amounts residents can choose, separated by commas.',
  'Duplicate quantity': 'An amount residents can choose is listed twice.',
  'Choice exceeds the published quantity': 'An amount residents can choose is more than the maximum.',
  'Choice must equal the exact quantity': 'With a fixed amount, residents can only choose that amount.',
  'No rule draft has been saved.': 'Nothing is saved yet.',
  // N3 (25 Dec 2026): sent when the item (or the operation) is past its day; choosing it again never helped.
  'Where this reference came from cannot be confirmed. Reload the page and choose it again.':
    'The item or the relief operation is past its “Check again by” day. Ask whoever manages the relief catalogue to check it again.',
  // Matrix G J30.2 (24 Dec 2026): never the developer words; the box asks for hours.
  'Enter positive safe-integer seconds': HOLD_HOURS,
};
export const plainRuleWords = (detail: string) => PLAIN_RULE_WORDS[detail] ?? detail;
export function projectRules(c: T.RuleContext, actorLabel: string): RuleEditorContext {
  const h = c.head,
    d = h?.draft,
    a = h?.active,
    line = a?.material.items[0],
    // By its id only: after any edit of the item, the published allowance read "1 pack of the item" (R2, 25 Dec 2026).
    label = line ? c.options.items.find((x) => x.id === line.item_id)?.label : null;
  return {
    program: c.program,
    actor: { person_id: c.actor.person_id, label: actorLabel },
    assignment: c.applicable_assignment
      ? { id: c.applicable_assignment.id, version: c.applicable_assignment.version, label: assignmentLabel(c.applicable_assignment) }
      : null,
    eligibility: c.options.eligibility,
    cycles: c.options.cycles,
    items: c.options.items,
    record: h
      ? {
          id: h.id,
          version: h.version,
          material_version: d?.version ?? 0,
          state: a ? 'published' : h.last_revocation ? 'revoked' : 'draft',
          reviewed_material_hash: d?.preview.material_hash ?? null,
          draft: d ? ruleFormToDraft(d.form) : null,
          missing: (d ? d.preview.issues.filter((x) => x.severity === 'error').map((x) => x.detail) : ['No rule draft has been saved.'])
            .map(plainRuleWords)
            .filter((x, i, all) => all.indexOf(x) === i),
          published_at: a?.published_at ?? null,
          active:
            a && line
              ? {
                  revision: a.revision,
                  material_hash: a.material_hash,
                  published_at: a.published_at,
                  item_label: label ?? null,
                  quantity: line.quantity_rule.amount,
                  unit_code: line.unit.unit_code,
                  quantity_kind: line.quantity_rule.kind,
                  // A published rule on a closed cycle is no longer offered when staff choose a request's program.
                  cycle_label: c.options.cycles.find((x) => x.id === a.material.cycle_id)?.label ?? null,
                  cycle_open: c.options.cycles.some((x) => x.id === a.material.cycle_id && x.active),
                }
              : null,
        }
      : null,
    capabilities: {
      save: c.capabilities.save_draft.allowed,
      publish: c.capabilities.publish.allowed,
      revoke: c.capabilities.revoke.allowed,
      // Only what stops saving shows at the top; why Publish is grey is said in the Publish part.
      reasons: [...c.capabilities.save_draft.reasons].map((x) => plainRuleWords(x.detail)).filter((x, i, a) => a.indexOf(x) === i),
    },
    history: c.history.map((x) => ({
      id: x.id,
      actor_label: x.actor_label,
      action: { save_draft: 'Allowance draft saved', publish: 'Allowance published', revoke: 'Allowance stopped' }[x.action],
      recorded_at: x.recorded_at,
      rule_version: x.record_version,
      outcome:
        x.publication_revision !== null
          ? 'Published, version ' + x.publication_revision
          : x.draft_version !== null
            ? 'Draft saved, version ' + x.draft_version
            : 'Recorded allowance change',
    })),
    server_time: c.server_time,
  };
}
/** The items a rule gives, with the amount it sets for each, to fill in the quantity. */
function itemsOf(publication: T.PublishedRule, items: T.ItemOption[]) {
  return items.map((i) => ({
    id: i.id,
    label: i.label,
    unit: i.unit,
    rule: publication.material.items.find((x) => x.item_id === i.id)?.quantity_rule ?? null,
  }));
}
function packOf(p: T.FamilyPack | null | undefined) {
  return p ? { date: p.date, quantity: p.quantity, unit_code: p.unit_code, received: p.stage === 'received' } : null;
}
/**
 * Whether a program's allowance was published for the program as it is now, its details and dates: the server takes no new
 * choice from one that wasn't, and every try only said that something had changed (reader's round of 26 Dec 2026). An older
 * server doesn't send the program as it is now: then nothing is said, and its refusal is shown as before.
 */
function ruleHolds(rule: T.PublishedRule, now: T.EligibilityOption | undefined) {
  const then = rule.material?.eligibility;
  return !then || !now || (then.service_version === now.service_version && then.window_version === now.window_version);
}
export function projectAssessment(c: T.OperationContext, actorLabel: string): ReliefAssessmentContext {
  const m = c.mapping,
    e = c.evaluation;
  return {
    request: {
      id: c.intake.id,
      version: c.intake.version,
      family_label: c.intake.family_label,
      need: c.intake.need,
      stage: c.intake.stage,
    },
    actor_label: actorLabel,
    assignment: c.applicable_assignment
      ? { id: c.applicable_assignment.id, version: c.applicable_assignment.version, label: assignmentLabel(c.applicable_assignment) }
      : null,
    programs: c.programs.map((p) => ({
      key: p.program.key,
      label: p.program.label,
      rule_id: p.publication.id,
      rule_version: p.publication.revision,
      cycle: { id: p.cycle.id, label: p.cycle.label },
      items: itemsOf(p.publication, p.items),
      // Ella (20 Dec 2026): staff choose the relief operation, the newest picked; each says the family's last pack.
      operations: operationChoices(p).map((o) => ({
        // Past its closing day an operation is still listed until someone closes it. Nothing can be approved from it, but a
        // request with no choice yet goes into it to be declined; a server from before 26 Dec refuses that.
        ...(Date.parse(o.cycle.closes_at) < Date.parse(c.server_time)
          ? { ended_on: o.cycle.closes_at, ...(p.eligibility ? {} : { shut: true }) }
          : ruleHolds(o.publication, p.eligibility)
            ? {}
            : { renew: true }),
        id: o.cycle.id,
        label: o.cycle.label,
        latest: o.latest,
        opens_at: o.cycle.opens_at,
        rule_id: o.publication.id,
        rule_version: o.publication.revision,
        items: itemsOf(o.publication, o.items),
        last_pack: packOf(o.family_last_pack),
      })),
      last_pack: p.family_last_pack ? { ...packOf(p.family_last_pack)!, operation: p.family_last_pack.operation_label } : null,
    })),
    mapped: m
      ? {
          program_key: m.program.key,
          program_label: m.program.label,
          cycle_label: m.cycle.label,
          item_label: m.line.item.label,
          rule_version: m.publication.revision,
          cycle_id: m.cycle.id,
          item_id: m.line.item.id,
          unit: m.line.item.unit,
          quantity: m.line.quantity,
        }
      : null,
    identity: {
      status: c.identity.status,
      source_label: c.identity.source_label,
      checked_at: c.identity.checked_at,
      // Relief plan B11 (19 Dec 2026): each server reason in plain words, chosen by its code, never the server's text.
      reasons: reasonTexts(c.identity.reasons),
    },
    coverage: {
      status: c.coverage.status,
      includes_family_and_centre: c.coverage.complete_family_and_centre,
      binding: c.coverage.generation,
      checked_at: c.coverage.checked_at,
      reasons: reasonTexts(c.coverage.reasons),
      entries: c.coverage.entries,
    },
    evaluation: e
      ? {
          status: e.status,
          program_key: m?.program.key ?? '',
          rule_id: e.publication_id,
          rule_version: e.publication_revision,
          request_version: e.intake_version,
          identity_fingerprint: e.identity_fingerprint,
          coverage_binding: e.coverage_generation,
          reasons: e.reasons,
          evaluated_at: e.evaluated_at,
          binding: e.binding ?? '',
          valid_until: e.valid_until,
        }
      : null,
    capabilities: {
      map: c.capabilities.map.allowed,
      evaluate: c.capabilities.evaluate.allowed,
      reasons: capabilityReasons(c.capabilities, !!m),
    },
    server_time: c.server_time,
  };
}

/**
 * Ella (22 Dec 2026), "earlier it said they already got relief in another round, now it says none": the Past relief step
 * also shows the relief the family got through this system, read the way step 2 (What to give) reads it: the family's
 * last pack in the saved relief operation, else its last from any operation of the saved program. `unknown` when no
 * program is saved, the program is no longer offered, or the server is from before 20 Dec (it sends no packs).
 */
export type SystemRelief =
  | { state: 'unknown' }
  | { state: 'none' }
  | { state: 'given'; text: string; here: boolean; operation: string | null; received: boolean; counts: boolean };
export function systemRelief(c: T.OperationContext): SystemRelief {
  const m = c.mapping,
    program = m ? c.programs.find((p) => p.program.key === m.program.key) : undefined;
  if (!m || !program) return { state: 'unknown' };
  const op = operationChoices(program).find((o) => o.cycle.id === m.cycle.id),
    pack = op?.family_last_pack ? { ...op.family_last_pack, operation_label: op.cycle.label } : (program.family_last_pack ?? null);
  if (!pack) return program.family_last_pack === null ? { state: 'none' } : { state: 'unknown' };
  // End-to-end run (22 Dec 2026): under a once-per-operation allowance a pack from another operation does not count
  // against this one (step 4 says Eligible); an allowance in days, weeks or months counts it.
  const cov = program.publication?.material?.coverage,
    perOperation = cov ? (cov.allowance ? cov.allowance.period === 'once_per_operation' : cov.repeat === 'once_per_cycle') : false;
  const here = pack.cycle_id === m.cycle.id,
    operation = here ? m.cycle.label : pack.operation_label,
    received = pack.stage === 'received',
    ago = daysAgo(pack.date, c.server_time),
    when = ago ? `${ago} (${fmtDate(pack.date)})` : 'on ' + fmtDate(pack.date);
  return {
    state: 'given',
    here,
    operation,
    received,
    counts: here || !perOperation,
    text:
      `${received ? 'Given' : 'Approved'} through this system: ${qtyUnit(pack.quantity, pack.unit_code)} from ${program.program.label}, ${when}` +
      `${operation ? ', in ' + operation + (here ? ' (this operation)' : '') : ''}${received ? '' : ', not collected yet'}.`,
  };
}
