import { CanDeactivateFn } from '@angular/router';

/** Leaving Center teams with an unsaved team asks first, as Add resident does (D8.10). Kept apart so the page stays lazy. */
export const leaveCentreTeams: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => c.leave();
