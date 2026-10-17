import { bootstrapApplication } from '@angular/platform-browser';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { SessionRecoveryRead } from './app/pages/session-recovery-read';

// Dedicated entrypoint: no router, historical command screens, shell, stored-auth service or prefetch.
bootstrapApplication(SessionRecoveryRead, {
  providers: [provideBrowserGlobalErrorListeners()],
}).catch(() => {
  document.body.textContent = 'Recovery review could not start.';
});
