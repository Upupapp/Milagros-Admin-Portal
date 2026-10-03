import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AccessService } from '../core/access';
import { TABS } from '../core/nav';
import { initials } from '../core/ui';

/** The demo sign-in: choose a sample account. Real sign-in comes with the backend. */
@Component({
  selector: 'app-sign-in',
  template: `
    <div class="page">
      <section class="brand">
        <img class="photo" src="img/hero.jpg" alt="" />
        <div class="veil"></div>
        <div class="brand-in">
          <img src="img/seal.png" alt="Seal of the Municipality of Milagros" width="64" height="64" />
          <p class="hello">Hamos sa Milagros!</p>
          <h1>Milagros Admin</h1>
          <p>One place to manage everything residents see in the Milagros, Masbate app.</p>
        </div>
      </section>
      <main class="panel">
        <div class="stack" style="gap: 6px">
          <h2>Sign in</h2>
          <p class="muted" style="font-size: 14px; line-height: 1.5">This is a demo with sample accounts and no passwords. Choose one to see the portal as that person.</p>
        </div>
        <ul>
          @for (p of people(); track p.id) {
            <li>
              <button type="button" class="acct lift" (click)="enter(p.id)">
                <span class="avatar" [class]="'avatar tone-' + (p.superAdmin ? 'navy' : 'blue')" style="width: 44px; height: 44px; font-size: 14px">{{ p.initials }}</span>
                <span class="stack" style="gap: 2px; flex: 1; text-align: left"><b>{{ p.name }}</b><small>{{ p.role }} · {{ p.scope }}</small></span>
                <small>{{ p.tabs }} of 14 tabs</small>
              </button>
            </li>
          }
        </ul>
        <p class="muted" style="line-height: 1.5">Real sign-in, with passwords and a server that enforces each person's access, is still to be built. Do not enter real resident data here.</p>
      </main>
    </div>
  `,
  styles: `
    .page { min-height: 100vh; display: flex; flex-wrap: wrap; }
    .brand { position: relative; flex: 1 1 380px; min-height: 280px; background: var(--navy); color: var(--white); display: flex; align-items: flex-end; overflow: hidden; }
    .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; } .veil { position: absolute; inset: 0; background: rgba(11, 23, 48, .72); }
    .brand-in { position: relative; padding: 40px; display: flex; flex-direction: column; gap: 10px; max-width: 460px; }
    .brand-in > img { border-radius: 50%; background: var(--white); padding: 3px; }
    .hello { font-size: 15px; color: var(--gold); } h1 { font-size: 36px; font-weight: 600; letter-spacing: -.8px; } .brand-in p:last-child { font-size: 15px; line-height: 1.55; color: var(--blue-100); }
    .panel { flex: 1 1 420px; padding: 40px; display: flex; flex-direction: column; justify-content: center; gap: 20px; max-width: 640px; }
    h2 { font-size: 26px; font-weight: 600; letter-spacing: -.4px; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
    .acct { width: 100%; min-height: 68px; padding: 10px 16px; border-radius: 14px; border: 1px solid var(--line); background: var(--white); color: var(--ink); cursor: pointer; display: flex; align-items: center; gap: 14px; }
    .acct b { font-size: 15px; font-weight: 500; } .acct small { font-size: 12px; color: var(--muted); }
    @media (max-width: 760px) { .brand-in, .panel { padding: 24px; } }
  `,
})
export class SignIn {
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  protected readonly people = () =>
    this.access.all().map((p) => ({
      id: p.id, name: p.name, role: p.role, superAdmin: p.superAdmin, initials: initials(p.name),
      scope: p.scope === 'lgu' ? 'Whole LGU' : p.scope.length ? 'Brgy. ' + p.scope.join(', ') : 'No barangay yet',
      tabs: p.superAdmin ? TABS.length : Object.keys(p.tabs).length,
    }));

  protected enter(id: string) {
    this.access.signIn(id);
    void this.router.navigateByUrl('/');
  }
}
