import { CanDeactivateFn } from '@angular/router';
import { signedOut } from '../../core/typed-work';

/** Leaving Add resident with unsaved input asks first, as Balita compose does. Kept apart so the page stays lazy. */
export const leaveAddResident: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => signedOut() || c.leave();
