import { CanDeactivateFn } from '@angular/router';
import { signedOut } from './typed-work';
/** A guard remains separate so lazy configuration screens stay out of the initial bundle. */
export const leaveConfiguration: CanDeactivateFn<{ dirty: () => boolean; unsaved?: () => boolean }> = (c) =>
  signedOut() || !(c.unsaved ? c.unsaved() : c.dirty()) || confirm('What you typed isn’t saved. Leave this page and discard it?');
