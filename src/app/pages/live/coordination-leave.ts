import { CanDeactivateFn } from '@angular/router';

/** Leaving a contact edit with unsaved changes asks first (test matrix E6.3), as Add resident does. Kept apart so the page stays lazy. */
export const leaveContactEdit: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => c.leave();
