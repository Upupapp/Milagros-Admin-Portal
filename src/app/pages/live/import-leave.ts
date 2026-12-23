import { CanDeactivateFn } from '@angular/router';

/** Test matrix F6.13 (24 Dec 2026): leaving the import wizard after the file was read asks first. Kept apart so the page stays lazy. */
export const leaveImport: CanDeactivateFn<{ leave: () => boolean }> = (c) => c.leave();
