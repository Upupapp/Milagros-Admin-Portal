import { CanDeactivateFn } from '@angular/router';
import { signedOut } from './typed-work';
/** A guard remains separate so lazy configuration screens stay out of the initial bundle. */
export const leaveConfiguration: CanDeactivateFn<{ dirty: () => boolean }> = (c) =>
  signedOut() || !c.dirty() || confirm('Leave configuration and discard unsaved inputs?');
