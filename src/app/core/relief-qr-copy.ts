const reasons: Record<string, string> = {
  RELIEF_QR_NOT_GENERATED: 'No request reference has been generated yet.',
  RELIEF_QR_APPROVAL_REQUIRED: 'A current assigned staff approval is required.',
  RELIEF_QR_MAPPING_REQUIRED: 'Staff must complete the current request mapping.',
  RELIEF_QR_ACCOUNT_VERIFICATION_REQUIRED: 'The own account identity needs verification.',
  RELIEF_QR_RECIPIENT_UNRESOLVED:
    'The account owner could not be matched to a current approved recipient. Review the resident identity record.',
  RELIEF_QR_STALE: 'The reference no longer matches the current request or identity. Ask for a refreshed reference.',
  RELIEF_QR_REVOKED: 'This reference has been replaced or revoked. Ask for the current reference.',
  RELIEF_QR_SOURCE_UNAVAILABLE: 'Required source records could not be verified. Review the current source records.',
  RELIEF_QR_ALREADY_RELEASED: 'Physical release is already recorded. Check the current receipt status before continuing.',
  RELIEF_QR_ALREADY_RECEIVED: 'Receipt is already recorded. Do not issue this assistance again.',
  RELIEF_QR_REQUEST_CANCELLED: 'This assistance was cancelled. A reference cannot reopen it.',
  RELIEF_QR_STAFF_VERIFICATION_REQUIRED: 'Verify the actual recipient before recording a physical handover.',
  RELIEF_QR_PROGRAM_CYCLE_MISMATCH: 'The request does not match the selected program and cycle. Check the current selection.',
  RELIEF_QR_VERSION_CONFLICT: 'The reference changed. Check the current reference again.',
  RELIEF_QR_NOT_AVAILABLE: 'The reference is unavailable or outside your current access. Check the readable code with the resident.',
};
export const reliefQrReason = (code: string) =>
  Object.hasOwn(reasons, code)
    ? reasons[code]
    : 'A current source or permission check requires attention. Review the authorized physical record before proceeding.';
