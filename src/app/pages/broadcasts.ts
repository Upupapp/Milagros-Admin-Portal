import { Component, computed, inject, signal } from '@angular/core';
import { AccessService, can } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { toneOf } from '../core/ui';
import { PageFrame } from './page-frame';

/** Write a message, choose who gets it, and see it as the app shows it. */
@Component({
  selector: 'app-broadcasts',
  imports: [PageFrame],
  template: `
    <app-page-frame [tab]="tab" active="broadcasts" title="Broadcasts" [desc]="config.desc" [stats]="config.stats" />
    <div class="wrap" style="gap: 16px; align-items: flex-start">
      <section class="card stack rise d2" style="flex: 999 1 440px; min-width: 0; gap: 14px" aria-labelledby="n-h">
        <h2 id="n-h">New broadcast</h2>
        <label class="field">Title
          <input type="text" maxlength="60" [value]="title()" (input)="title.set($any($event.target).value)" placeholder="Abiso: 4-day work week" />
        </label>
        <label class="field">Message
          <textarea rows="3" maxlength="240" [value]="message()" (input)="message.set($any($event.target).value)" placeholder="The Municipal Hall is open Monday to Thursday, 7:00 AM to 6:00 PM."></textarea>
          <span class="muted">{{ message().length }} of 240</span>
        </label>
        <div class="stack" style="gap: 8px">
          <span style="font-size: 13px; color: var(--slate)">Send to</span>
          <div class="wrap" style="gap: 8px">
            <button type="button" class="opt" [class.on]="everyone()" [attr.aria-pressed]="everyone()" (click)="everyone.set(true)">{{ allLabel() }}</button>
            <button type="button" class="opt" [class.on]="!everyone()" [attr.aria-pressed]="!everyone()" (click)="everyone.set(false)">Chosen barangays</button>
          </div>
          @if (!everyone()) {
            <div class="wrap" style="gap: 6px">
              @for (b of options(); track b) {
                <button type="button" class="tag" [class.on]="picked().includes(b)" [attr.aria-pressed]="picked().includes(b)" (click)="toggle(b)">{{ b }}</button>
              }
            </div>
          }
        </div>
        <div class="wrap" style="align-items: center; gap: 10px">
          <button type="button" class="btn primary" [disabled]="!ready()" (click)="send()">Send now</button>
          <span class="muted">{{ hint() }}</span>
        </div>
      </section>

      <section class="preview rise d3" aria-labelledby="p-h">
        <h2 id="p-h">How it looks in the app</h2>
        <div class="alert">
          <img src="img/seal.png" alt="" width="36" height="36" />
          <div class="stack" style="gap: 3px; min-width: 0">
            <span style="font-size: 13px; font-weight: 500">{{ title() || 'Your title' }}</span>
            <span style="font-size: 12px; color: var(--slate); line-height: 1.45; overflow-wrap: anywhere">{{ message() || 'Your message appears here.' }}</span>
            <span style="font-size: 11px; color: var(--muted)">Milagros · now · {{ audience() }}</span>
          </div>
        </div>
        <span class="dim">Emergency advisories are sent from Sakuna and cannot be muted by residents.</span>
      </section>
    </div>

    <section class="card stack rise d4" style="gap: 8px" aria-labelledby="r-h">
      <h2 id="r-h">Recent broadcasts</h2>
      <div class="scroll-x">
        <table style="min-width: 560px">
          <thead><tr><th>Message</th><th>Audience</th><th>When</th><th>Status</th></tr></thead>
          <tbody>
            @for (r of rows(); track $index) {
              <tr><td style="font-weight: 500">{{ r[0] }}</td><td style="color: var(--slate)">{{ r[1] }}</td><td style="color: var(--muted)">{{ r[2] }}</td><td><span class="pill" [class]="'pill tone-' + tone(r[3])">{{ r[3] }}</span></td></tr>
            }
          </tbody>
        </table>
      </div>
      <p class="muted">Nothing is really sent: the app has no messaging service connected yet.</p>
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 18px; }
    .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--slate); }
    input, textarea { padding: 10px 12px; border-radius: 10px; border: 1px solid #e2e8f0; font-size: 14px; line-height: 1.5; color: var(--ink); } input { min-height: 44px; } textarea { resize: vertical; }
    .opt { min-height: 44px; padding: 0 16px; border-radius: 12px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: 14px; cursor: pointer; } .opt.on { border-color: var(--blue); background: var(--blue-50); color: var(--blue-800); font-weight: 500; }
    .tag { min-height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: 13px; cursor: pointer; } .tag.on { border-color: var(--blue); background: var(--blue); color: var(--white); }
    .preview { flex: 1 1 300px; display: flex; flex-direction: column; gap: 12px; padding: 20px; border-radius: var(--radius); background: var(--navy); color: var(--white); } .preview h2 { font-size: 16px; font-weight: 600; }
    .alert { display: flex; gap: 12px; padding: 14px; border-radius: 14px; background: var(--white); color: var(--ink); } .alert img { border-radius: 10px; flex: none; }
    .dim { font-size: 12px; color: var(--blue-200); }
  `,
})
export class Broadcasts {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('notifications')!;
  protected readonly config = pageFor('notifications', 'broadcasts')!;
  protected readonly title = signal('');
  protected readonly message = signal('');
  protected readonly everyone = signal(true);
  protected readonly picked = signal<string[]>([]);
  private readonly sent = signal<(string | number)[][]>([]);

  /** A barangay-scoped person can only reach their own barangays. */
  protected readonly options = computed(() => this.access.barangaysFor(this.tab) ?? BARANGAYS.map((b) => b.name));
  private readonly whole = computed(() => this.options().length === BARANGAYS.length);
  protected readonly allLabel = computed(() => (this.whole() ? 'Whole LGU' : 'All my barangays'));
  protected readonly audience = computed(() => {
    if (this.everyone()) return this.whole() ? 'Whole LGU' : this.options().join(', ');
    return this.picked().filter((b) => this.options().includes(b)).join(', ') || 'no barangay chosen';
  });
  protected readonly canSend = computed(() => can(this.access.current(), 'notifications', 'Broadcasts', 'Send'));
  protected readonly ready = computed(() => this.canSend() && !!this.title().trim() && !!this.message().trim() && (this.everyone() || this.picked().some((b) => this.options().includes(b))));
  protected readonly hint = computed(() => {
    if (!this.canSend()) return 'You can view this, but your access does not include: Send.';
    if (!this.title().trim() || !this.message().trim()) return 'Add a title and a message.';
    if (!this.everyone() && !this.picked().length) return 'Choose at least one barangay.';
    return 'Goes to: ' + this.audience();
  });
  protected readonly rows = computed(() => [...this.sent(), ...(this.config.rows ?? [])]);

  protected toggle(b: string) {
    this.picked.update((p) => (p.includes(b) ? p.filter((x) => x !== b) : [...p, b]));
  }
  protected send() {
    if (!this.ready()) return;
    this.sent.update((s) => [[this.title().trim(), this.audience(), 'Just now', 'Sent'], ...s]);
    this.title.set('');
    this.message.set('');
  }
  protected tone = (v: string | number) => toneOf(String(v));
}
