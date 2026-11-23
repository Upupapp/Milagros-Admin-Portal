import type * as T from './relief-operations-types';
import type { RuleEditorContext } from './relief-rule-editor';
import type { ReliefAssessmentContext } from '../pages/relief-assessment-editor';
import { ruleFormToDraft } from './relief-rule-form';
function assignmentLabel(a: T.RuleContext['applicable_assignment']) {
  return !a
    ? 'No applicable assignment'
    : a.scope.kind === 'tulong_overall'
      ? 'Overall Tulong assignment'
      : a.scope.program.label + ' program assignment';
}
export function projectRules(c: T.RuleContext, actorLabel: string): RuleEditorContext {
  const h = c.head,
    d = h?.draft,
    a = h?.active,
    line = a?.material.items[0],
    label = line ? c.options.items.find((x) => x.id === line.item_id && x.unit.item_version === line.unit.item_version)?.label : null;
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
          missing: d ? d.preview.issues.filter((x) => x.severity === 'error').map((x) => x.detail) : ['No rule draft has been saved.'],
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
                }
              : null,
        }
      : null,
    capabilities: {
      save: c.capabilities.save_draft.allowed,
      publish: c.capabilities.publish.allowed,
      revoke: c.capabilities.revoke.allowed,
      reasons: [...c.capabilities.save_draft.reasons, ...c.capabilities.publish.reasons, ...c.capabilities.revoke.reasons]
        .map((x) => x.detail)
        .filter((x, i, a) => a.indexOf(x) === i),
    },
    history: c.history.map((x) => ({
      id: x.id,
      actor_label: x.actor_label,
      action: { save_draft: 'Rule draft saved', publish: 'Rule published', revoke: 'Publication revoked' }[x.action],
      recorded_at: x.recorded_at,
      rule_version: x.record_version,
      outcome:
        x.publication_revision !== null
          ? 'Publication revision ' + x.publication_revision
          : x.draft_version !== null
            ? 'Draft version ' + x.draft_version
            : 'Recorded rule action',
    })),
    server_time: c.server_time,
  };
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
      items: p.items.map((i) => ({ id: i.id, label: i.label, unit: i.unit })),
    })),
    mapped: m
      ? {
          program_key: m.program.key,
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
      reasons: c.identity.reasons.map((x) => x.detail),
    },
    coverage: {
      status: c.coverage.status,
      includes_family_and_centre: c.coverage.complete_family_and_centre,
      binding: c.coverage.generation,
      checked_at: c.coverage.checked_at,
      reasons: c.coverage.reasons.map((x) => x.detail),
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
      reasons: [...c.capabilities.map.reasons, ...c.capabilities.evaluate.reasons]
        .map((x) => x.detail)
        .filter((x, i, a) => a.indexOf(x) === i),
    },
    server_time: c.server_time,
  };
}
