import { bootstrapApplication } from '@angular/platform-browser';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { ReloadRecoveryRead } from './app/pages/reload-recovery-read';
bootstrapApplication(ReloadRecoveryRead, {
  providers: [provideBrowserGlobalErrorListeners()],
}).catch(() => {
  document.body.textContent = 'Read-only recovery review could not start.';
});
