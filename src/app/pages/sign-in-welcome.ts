import { Component } from '@angular/core';

/**
 * The welcome intro's words and sweeps, laid over the sign-in page while the intro plays (sign-in.ts). Decorative: the
 * host is hidden from screen readers and takes no clicks or focus. Its animations start when it is shown.
 */
@Component({
  selector: 'app-sign-in-welcome',
  template: `
    <div class="welcome">
      <div class="welcome-in">
        <img class="wseal" src="img/seal.png" alt="" width="150" height="150" />
        <p class="whello">Hamos sa Milagros!</p>
        <svg class="stroke" viewBox="0 0 260 18"><path d="M6 12 C 70 2, 170 2, 254 9" /></svg>
        <p class="weco">Milagros Digital Ecosystem</p>
        <p class="wsub">Serving every barangay, one place for the LGU.</p>
      </div>
    </div>
    <div class="sweep"><i class="g1"></i><i class="g2"></i></div>
  `,
  styleUrl: './sign-in-welcome.css',
  host: { 'aria-hidden': 'true' },
})
export class SignInWelcome {}
