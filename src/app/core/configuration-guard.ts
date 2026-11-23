import { CanDeactivateFn } from '@angular/router';
/** A guard remains separate so lazy configuration screens stay out of the initial bundle. */
export const leaveConfiguration: CanDeactivateFn<{ dirty: () => boolean }> = (c) =>
  !c.dirty() || confirm('Leave configuration and discard unsaved inputs?');
