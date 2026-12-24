import { CanDeactivateFn } from '@angular/router';
import { signedOut } from '../../core/typed-work';

/**
 * Leaving the team page (Teams & assets › a resource) with unsaved changes asks first (test matrix E1.17), as Center
 * teams and Add resident do. Kept apart so the page stays lazy.
 */
export const leaveCommandResource: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => signedOut() || c.leave();
