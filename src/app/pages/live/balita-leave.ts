import { CanDeactivateFn } from '@angular/router';
import { signedOut } from '../../core/typed-work';

/** Leaving the compose page with unsaved changes asks first (BALITA-SPEC §4.6). Kept apart so the page stays lazy. */
export const leaveBalitaCompose: CanDeactivateFn<{ leave: () => boolean | Promise<boolean> }> = (c) => signedOut() || c.leave();
