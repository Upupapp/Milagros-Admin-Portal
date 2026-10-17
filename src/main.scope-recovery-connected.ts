import { bootstrapApplication } from '@angular/platform-browser';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { ScopeRecoveryConnected } from './app/pages/scope-recovery-connected';
bootstrapApplication(ScopeRecoveryConnected, {
  providers: [provideBrowserGlobalErrorListeners()],
}).catch(() => {
  document.body.textContent = 'Scope review could not start.';
});
