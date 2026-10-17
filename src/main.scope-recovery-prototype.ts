import { bootstrapApplication } from '@angular/platform-browser';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { ScopeRecoveryPrototype } from './app/pages/scope-recovery-prototype';
bootstrapApplication(ScopeRecoveryPrototype, {
  providers: [provideBrowserGlobalErrorListeners()],
}).catch(() => {
  document.body.textContent = 'Mock scope review could not start.';
});
