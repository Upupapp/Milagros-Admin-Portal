import { CanDeactivateFn } from '@angular/router';

/**
 * Leaving the team page (Teams & assets › a resource) with unsaved changes asks first (test matrix E1.17), as Center
 * teams and Add resident do. Kept apart so the page stays lazy.
 */
export const leaveCommandResource: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => c.leave();
