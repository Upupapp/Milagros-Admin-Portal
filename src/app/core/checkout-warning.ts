/** Product copy for frozen server warning keys. Unknown values never imply eligibility. */
export function checkoutWarning(value: string, roomLabel = 'A recorded room') {
  const key = value.split(':')[0];
  const copy: Record<string, string> = {
    admission_capacity_not_current:
      'Admission capacity qualification is not current. This alone does not block recording exit.',
    admission_eligibility_not_current:
      'Admission eligibility qualification is not current. The independent exit policy still applies.',
    admission_baseline_not_current:
      'Prior admission baseline qualification is not current. The signed occupancy baseline still requires verification.',
    admission_configuration_changed:
      'Admission configuration has changed. Exact current recorded mappings must still be verified.',
    admission_shared_capacity_not_available:
      'Admission capacity is unavailable or already reached. Remaining occupancy may exceed the limit; this alone does not block exit.',
    admission_room_capacity_not_available:
      roomLabel +
      ': admission capacity is unavailable or already reached. This alone does not block exit.',
    admission_support_not_fully_available:
      roomLabel +
      ': admission support is not fully available. Exit does not require positive admission support.',
    recorded_room_archived:
      roomLabel + ': archived but still recorded. Exact canonical mapping must remain resolvable.',
    recorded_room_mapping_unresolved:
      roomLabel + ': recorded mapping cannot be resolved. Stop and reconcile before checkout.',
    needs_missing_or_unknown:
      'Needs information is missing or partly unknown. No absence of needs is inferred; current snapshot revision remains bound.',
    exit_policy_unavailable:
      'The independent exit policy is unavailable for new checkout actions. Current authorized recovery is separate.',
  };
  return (
    copy[key] ?? 'A current source warning needs staff review. No execution authority is inferred.'
  );
}
