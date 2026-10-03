import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { resetAll } from '../core/persist';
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
        <div class="stack" style="gap: var(--s-1)">
          <h2>Sign in</h2>
          <p class="muted" style="font-size: var(--fs-md); line-height: 1.5">This is a demo with sample accounts and no passwords. Choose one to see the portal as that person.</p>
        </div>
        <ul>
          @for (p of people(); track p.id) {
            <li>
              <button type="button" class="acct lift" (click)="enter(p.id)">
                <span class="avatar" [class]="'avatar tone-' + (p.superAdmin ? 'navy' : 'blue')" style="width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-md)">{{ p.initials }}</span>
                <span class="stack" style="gap: var(--s-0); flex: 1; text-align: left"><b>{{ p.name }}</b><small>{{ p.role }} · {{ p.scope }}</small></span>
                <small>{{ p.tabs }} of 14 tabs</small>
              </button>
            </li>
          }
        </ul>
        <p class="muted" style="line-height: 1.5">Real sign-in, with passwords and a server that enforces each person's access, is still to be built. Do not enter real resident data here.</p>
        <div class="wrap" style="align-items: center; gap: var(--s-2)">
          <button type="button" class="btn small" [class.danger]="sure" (click)="reset()">{{ sure ? 'Click again to clear every change' : 'Reset sample data' }}</button>
          <span class="muted">Everything changed in this browser is kept here until it is reset.</span>
        </div>
      </main>
    </div>
  `,
  styles: `
    .page { min-height: 100vh; display: flex; flex-wrap: wrap; }
    .brand { position: relative; flex: 1 1 380px; min-height: 280px; background: var(--navy); color: var(--white); display: flex; align-items: flex-end; overflow: hidden; }
    .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; } .veil { position: absolute; inset: 0; background: rgba(11, 23, 48, .72); }
    .brand-in { position: relative; padding: var(--s-6); display: flex; flex-direction: column; gap: var(--s-2); max-width: 460px; }
    .brand-in > img { border-radius: 50%; background: var(--white); padding: var(--s-0); }
    .hello { font-size: var(--fs-md); color: var(--gold); } h1 { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.8px; } .brand-in p:last-child { font-size: var(--fs-md); line-height: 1.55; color: var(--blue-100); }
    .panel { flex: 1 1 420px; padding: var(--s-6); display: flex; flex-direction: column; justify-content: center; gap: var(--s-4); max-width: 640px; }
    h2 { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .acct { width: 100%; min-height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); color: var(--ink); cursor: pointer; display: flex; align-items: center; gap: var(--s-3); }
    .acct b { font-size: var(--fs-md); font-weight: 500; } .acct small { font-size: var(--fs-xs); color: var(--muted); }
    @media (max-width: 760px) { .brand-in, .panel { padding: var(--s-4); } }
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

  protected sure = false;
  /** Clears every saved change and starts again from the sample data. */
  protected reset() {
    if (!this.sure) { this.sure = true; return; }
    resetAll();
    location.reload();
  }

  protected enter(id: string) {
    this.access.signIn(id);
    void this.router.navigateByUrl('/');
  }
}
