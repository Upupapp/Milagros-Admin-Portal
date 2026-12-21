const reasons: Record<string, string> = {
  RELIEF_QR_NOT_GENERATED: 'This request does not have a code yet.',
  RELIEF_QR_APPROVAL_REQUIRED: 'This request is not approved yet. Staff must approve it first.',
  RELIEF_QR_MAPPING_REQUIRED: 'Staff have not chosen the program for this request yet.',
  RELIEF_QR_ACCOUNT_VERIFICATION_REQUIRED: "The resident's account is not verified yet.",
  RELIEF_QR_RECIPIENT_UNRESOLVED: "We could not match the account owner to an approved family member. Check the resident's record.",
  RELIEF_QR_STALE: 'This code is out of date. Ask the resident to open the request again for a new code.',
  RELIEF_QR_REVOKED: 'This code was replaced. Ask the resident for the new code.',
  RELIEF_QR_SOURCE_UNAVAILABLE: 'The family’s records couldn’t be checked just now. Try the lookup again in a moment.',
  RELIEF_QR_ALREADY_RELEASED: 'The relief already left the warehouse. Check if the family received it before you go on.',
  RELIEF_QR_ALREADY_RECEIVED: 'The family already received this relief. Do not hand it out again.',
  RELIEF_QR_REQUEST_CANCELLED: 'This relief was cancelled. The code cannot open it again.',
  RELIEF_QR_STAFF_VERIFICATION_REQUIRED: 'Check the ID of the person collecting before you hand anything over.',
  RELIEF_QR_PROGRAM_CYCLE_MISMATCH:
    'This family’s request is for another program. Open the request under Requests and hand out from its last step.',
  RELIEF_QR_VERSION_CONFLICT: 'This code just changed. Look it up again.',
  RELIEF_QR_NOT_AVAILABLE: 'This code was not found, or it is outside your access. Check the code under the QR with the family.',
};
export const reliefQrReason = (code: string) =>
  Object.hasOwn(reasons, code)
    ? reasons[code]
    : 'Something needs checking before this relief can be handed out. Open the request to see more.';
