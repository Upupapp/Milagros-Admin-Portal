// SOURCE AGREEMENT ONLY; no implemented endpoint. All paths under /api/v1.
export const CONTRACT = 'S07-RELIEF-QR-1' as const;
export type Ref = { id: string; version: number };
export type IntakeStage =
  | 'draft'
  | 'requested'
  | 'under_review'
  | 'approved'
  | 'declined'
  | 'reserved'
  | 'released'
  | 'delivery_recorded'
  | 'received'
  | 'cancelled';
export type OwnPresentation = {
  contract: typeof CONTRACT;
  intake: { id: string; version: number; stage: IntakeStage };
  program: { key: string; label: string } | null;
  state: 'available' | 'unavailable' | 'stale' | 'revoked';
  // Stale/revoked metadata permits exact replacement; code is null then.
  // Available code is MLG-RD1.<new random UUIDv4>, not the intake ID.
  reference: (Ref & { code: string | null }) | null;
  account_binding: 'verified_account_owner' | 'unresolved';
  requires_staff_recipient_verification: true;
  capabilities: { generate: boolean; replace: boolean };
  reasons: string[];
  server_time: string;
};
// GET /citizen/own-relief-intakes/:id/distribution-reference
// query {contract:CONTRACT}; response OwnPresentation. GET never generates.
export type GenerateBody = {
  contract: typeof CONTRACT;
  client_uuid: string;
  expected_intake_version: number;
  replace_reference: Ref | null;
};
// POST same own path, response GenerationOutcome.
export type GenerationOutcome = {
  original: { client_uuid: string; reference_id: string; reference_version: number; recorded_at: string };
  current: OwnPresentation;
};
// GET /citizen/relief-distribution-reference-commands/:uuid?contract=CONTRACT
// exact own command recovery -> GenerationOutcome. Missing is not nonexecution proof.
export type ResolveBody = {
  contract: typeof CONTRACT;
  reference: string;
  expected_program_key: string;
  /** Optional since relief plan 4.2: without it the server uses the request's own relief operation. */
  expected_cycle_id?: string | null;
};
// POST /staff/relief-distribution-references/resolve -> StaffResolution.
export type StaffResolution = {
  contract: typeof CONTRACT;
  reference: Ref;
  result: 'matched' | 'recipient_unresolved' | 'already_released' | 'already_received' | 'blocked';
  intake: { id: string; version: number; stage: IntakeStage };
  program: { key: string; label: string };
  cycle: { id: string; version: number; label: string };
  recipient: { member_id: string; label: string; identity_fingerprint: string } | null;
  claim: { id: string; version: number; state: 'approved' | 'reserved' | 'released' | 'received' | 'cancelled' };
  approval_source: 'current' | 'changed' | 'unavailable';
  requires_staff_recipient_verification: true;
  capabilities: { open_physical: boolean; release: boolean; receive: boolean };
  reasons: string[];
  stock_effect: 'none_on_lookup';
  server_time: string;
};
// Optional new member of EXISTING release/receive bodies for QR client path:
export type DistributionGuard = { reference: string; reference_version: number };
// distribution_reference?:DistributionGuard. No other existing body changed.
// Ref checked on NEW execution in same UoW, after exact-original replay branch;
// existing expected_binding/versions/actions/recipient/physical attestations stay.

// Stable proposed QR reason codes. Existing physical/source codes may also occur;
// unknown reason => display safe fallback and trust server capabilities only.
export type QrReason =
  | 'RELIEF_QR_NOT_GENERATED'
  | 'RELIEF_QR_APPROVAL_REQUIRED'
  | 'RELIEF_QR_MAPPING_REQUIRED'
  | 'RELIEF_QR_ACCOUNT_VERIFICATION_REQUIRED'
  | 'RELIEF_QR_RECIPIENT_UNRESOLVED'
  | 'RELIEF_QR_STALE'
  | 'RELIEF_QR_REVOKED'
  | 'RELIEF_QR_SOURCE_UNAVAILABLE'
  | 'RELIEF_QR_ALREADY_RELEASED'
  | 'RELIEF_QR_ALREADY_RECEIVED'
  | 'RELIEF_QR_REQUEST_CANCELLED'
  | 'RELIEF_QR_STAFF_VERIFICATION_REQUIRED';
