import type { ReliefRequestRecord } from './relief-api';

/** Presentation contract only. Wire DTOs and operational authority remain coordinated with backend. */
export type DistributionPhase =
  | ReliefRequestRecord['phase']
  | 'requested'
  | 'under_review'
  | 'released'
  | 'delivery_recorded'
  | 'declined'
  | 'waiting'
  | 'make_up_pending'
  | 'appeal_under_review';
export type DistributionStep =
  'program' | 'request' | 'verification' | 'approval' | 'reservation' | 'handover' | 'delivery' | 'receipt' | 'history';
export interface DistributionEvidence {
  status: 'not_supplied' | 'current' | 'changed' | 'unavailable';
  reference: string | null;
  revision: string | null;
  checked_at: string | null;
  reasons: string[];
}
export interface DistributionQuantity {
  text: string | null;
  unit_code: string;
  precision: number | null;
  item_version: number | null;
}
export interface DistributionView {
  id: string;
  version: number;
  phase: DistributionPhase;
  checked_at: string;
  family_label: string;
  recipient_label: string;
  recipient_kind: 'family' | 'person' | 'centre';
  warehouse_label: string;
  item_label: string;
  cycle_label: string;
  lot_label: string | null;
  program: {
    label: string;
    status: 'draft' | 'published' | 'changed' | 'unavailable';
    rule_revision: number | null;
    assigned_manager_label: string | null;
    supporting_reference: string | null;
  };
  evaluation: {
    status: 'not_evaluated' | 'eligible' | 'ineligible' | 'needs_information' | 'unavailable' | 'changed';
    rule_revision: number | null;
    reasons: string[];
    checked_at: string | null;
  };
  requested: DistributionQuantity;
  authorized: DistributionQuantity | null;
  request_need: string;
  citizen_note: string;
  request_source: string;
  identity: DistributionEvidence;
  authorization: DistributionEvidence;
  coverage: {
    status: 'unknown' | 'current' | 'overlap' | 'changed';
    includes_family_and_centre: boolean;
    checked_at: string | null;
    source: string | null;
    entries: {
      label: string;
      target_kind: 'family' | 'centre';
      phase: DistributionPhase;
      quantity: string;
      unit_code: string;
      reference: string;
    }[];
    reasons: string[];
  };
  stock: {
    status: 'current' | 'unknown' | 'changed';
    on_hand: string | null;
    reserved: string | null;
    available: string | null;
    lot_version: number | null;
    expiry_label: string;
    source: string | null;
  };
  rules: {
    reservation_lifetime: string | null;
    cancellation: string | null;
    stock_expiry: string | null;
    actor_separation: string | null;
    variance: string | null;
  };
  actions: Record<
    'submit' | 'verify' | 'approve' | 'decline' | 'reserve' | 'release' | 'deliver' | 'receive',
    { allowed: boolean; reasons: string[]; requires_note: boolean; requires_physical: boolean }
  >;
  receipt: {
    issued: string;
    received: string | null;
    usable?: string | null;
    damaged: string | null;
    missing: string | null;
    unit_code: string;
    variance_source: string | null;
    resolution: string | null;
  } | null;
  history: {
    id: string;
    label: string;
    recorded_at: string;
    actor_label: string;
    source: string;
    quantity: string | null;
    unit_code: string | null;
  }[];
}

export const distributionSteps: { key: DistributionStep; label: string }[] = [
  { key: 'program', label: 'Program rules' },
  { key: 'request', label: 'Request' },
  { key: 'verification', label: 'Identity and coverage' },
  { key: 'approval', label: 'Authorized decision' },
  { key: 'reservation', label: 'Stock reservation' },
  { key: 'handover', label: 'Release and handover' },
  { key: 'delivery', label: 'Delivery record' },
  { key: 'receipt', label: 'Receipt and variance' },
  { key: 'history', label: 'History' },
];
/**
 * A request's status as staff read it. Beginner-clear pass (Ella, 22 Dec 2026): the same few words on every relief tab,
 * each in one colour (`reliefStageTone`): To review, Waiting, Approved, Ready to hand out, Handed out, Declined. Between
 * the release and the family's receipt it reads Being handed out (edge matrix U11, 25 Dec 2026): the app has left "Ready
 * to collect" by then. The resident's own word (Under review, Ready to collect, Collected…) is shown apart, as "The resident sees".
 */
export function distributionPhaseLabel(phase: DistributionPhase): string {
  return {
    draft: 'Draft',
    submitted: 'Submitted',
    requested: 'To review',
    under_review: 'To review',
    approved: 'Approved',
    reserved: 'Ready to hand out',
    released: 'Being handed out',
    delivery_recorded: 'Being handed out',
    declined: 'Declined',
    in_transit: 'Being handed out',
    received: 'Handed out',
    distributed: 'Handed out',
    // Relief plan 4.5, 4.6, 4.8 (18 Dec 2026).
    waiting: 'Waiting',
    make_up_pending: 'Make-up to approve',
    appeal_under_review: 'Appeal',
    cancelled: 'Cancelled',
  }[phase];
}
export const quantityLabel = (quantity: DistributionQuantity | null): string =>
  quantity?.text === null || !quantity ? 'Not established' : quantity.text + ' ' + quantity.unit_code;
export const stockValue = (value: string | null) => (value === null ? 'Unknown' : value);

/** Rendering completeness only; this never computes eligibility, entitlement or coverage authority. */
export function authorizationReady(view: DistributionView): boolean {
  return (
    view.program.status === 'published' &&
    view.program.rule_revision !== null &&
    view.evaluation.status === 'eligible' &&
    view.evaluation.rule_revision === view.program.rule_revision &&
    view.authorization.status === 'current' &&
    view.identity.status === 'current' &&
    view.coverage.status === 'current' &&
    view.coverage.includes_family_and_centre &&
    !!view.coverage.source?.trim() &&
    !!view.authorized?.text
  );
}
