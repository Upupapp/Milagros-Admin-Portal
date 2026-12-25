import { can, canOpenSub, type AccessService } from './access';

/** What the Receiving inbox needs in Evacuee monitoring, named when the server refuses without naming one (live test D5.9). */
export const RECEIVING_NEEDS = ['View', 'Receive evacuation', 'View evacuee needs'] as const;
/** Whether the Receiving inbox opens for the person using the portal: families on their way to a center. */
export function canReceive(access: Pick<AccessService, 'current' | 'viewingAs'>): boolean {
  const p = access.current();
  return (
    !access.viewingAs?.() &&
    canOpenSub(p, 'sakuna', 'evacuee-monitoring') &&
    RECEIVING_NEEDS.every((action) => can(p, 'sakuna', 'Evacuee monitoring', action))
  );
}

/** What recording an arrival takes on Evacuee monitoring, on the page and on the server. */
const RECORDS_ARRIVALS = ['View', 'View evacuee needs', 'Manage evacuation'] as const;

/**
 * Where checking in a family starts for the person using the portal: the family search, or the list of evacuees for someone
 * who records arrivals but may not search for families. '' when they can't check anyone in, so no button is shown.
 *
 * 26 Dec 2026: the buttons went by the tick "Check in", which nothing else asks for. Someone with that tick alone got the
 * button and a page they couldn't use; someone who could check families in, without the tick, got no button.
 */
export function checkInStart(access: Pick<AccessService, 'current' | 'viewingAs'>): string {
  const p = access.current(),
    may = (action: string) => can(p, 'sakuna', 'Evacuee monitoring', action);
  // Nobody records an arrival for someone else: the check-in page opens only from one's own account.
  if (access.viewingAs?.() || !canOpenSub(p, 'sakuna', 'evacuee-monitoring') || !RECORDS_ARRIVALS.every(may)) return '';
  return '/sakuna/evacuee-monitoring' + (may('Register evacuees') ? '/checkin' : '');
}
