import { bootstrapApplication } from '@angular/platform-browser';
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { PreservedFenceCommand } from './app/pages/preserved-fence-command';
bootstrapApplication(PreservedFenceCommand, {
  providers: [provideBrowserGlobalErrorListeners()],
}).catch(() => {
  document.body.textContent = 'Recovery action could not start.';
});
