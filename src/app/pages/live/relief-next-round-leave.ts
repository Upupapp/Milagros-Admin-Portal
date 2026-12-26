import { CanDeactivateFn } from '@angular/router';
import { signedOut } from '../../core/typed-work';

/**
 * Leaving New operation while it starts (or with an operation typed and not started) asks first, as Add resident does
 * (matrix S S7.11). Kept apart so the page stays lazy.
 */
export const leaveNextRound: CanDeactivateFn<{ leavePage: () => boolean | Promise<boolean> }> = (c) => signedOut() || c.leavePage();
