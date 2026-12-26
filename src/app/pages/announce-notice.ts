import { Component, ElementRef, afterNextRender, computed, inject, Injector, signal, viewChild } from '@angular/core';
import { AccessService } from '../core/access';
import { FieldLabels, describeError } from '../core/api-client';
import { MISSING_FEED, StaffNoticesApi, isMissingFeed } from '../core/staff-notices-api';
import { Toasts } from '../core/toast';
import { Icon } from '../core/ui';

const LABELS: FieldLabels = { '/title': 'Title', '/detail': 'Details', '/link': 'Link', '/link_label': 'Link' };

/**
 * Notifications › Broadcasts (moved from System settings › Barangays in the UI audit, Kim, 21 Dec 2026; first added
 * 27 Nov 2026): the Super Admin posts a notice to every active staff person, such as planned
 * maintenance. It reaches them under System updates in the bell and on My notifications. Shown to the Super Admin only
 * (the server refuses anyone else with 403 FORBIDDEN).
 */
@Component({
  selector: 'app-announce-notice',
  imports: [Icon],
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (show()) {
      <!-- Owner (26 Dec 2026): a button beside New broadcast; the notice is written in a pop-up, not a card on the page. -->
      <button type="button" class="btn small" (click)="openForm()"><app-icon name="megaphone" [size]="14" /> Notice to all staff</button>
      @if (open()) {
        <div class="pop">
          <div class="scrim" (click)="close()"></div>
          <section class="box announce" role="dialog" aria-modal="true" aria-labelledby="announce-h">
            <div class="top"><h2 id="announce-h">Post a notice to all staff</h2><button type="button" class="btn small" [disabled]="busy()" (click)="close()">Close</button></div>
            <p class="muted">Every staff person sees it under System updates in their notifications.</p>
            <form (submit)="send($event)">
              <label class="f">Title<input #first type="text" name="title" maxlength="120" required [value]="title()" (input)="title.set($any($event.target).value)" /></label>
              <label class="f"><span>Details <span class="muted">(Optional)</span></span><textarea name="detail" rows="3" maxlength="500" [value]="detail()" (input)="detail.set($any($event.target).value)"></textarea></label>
              <label class="f"><span>Link <span class="muted">(Optional, a portal page)</span></span><input type="text" name="link" maxlength="200" placeholder="Such as /sakuna/hotlines" [value]="link()" (input)="link.set($any($event.target).value)" /></label>
              @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
              <div class="acts">
                <button type="button" class="btn" [disabled]="busy()" (click)="close()">Cancel</button>
                <button type="submit" class="btn primary" [disabled]="busy() || !title().trim()">{{ busy() ? 'Posting…' : 'Post notice' }}</button>
              </div>
            </form>
          </section>
        </div>
      }
    }
  `,
  styles: `
    :host { display: contents; }
    .pop { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); }
    .scrim { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .box { position: relative; display: flex; flex-direction: column; gap: var(--s-2); width: min(32rem, 100%); padding: var(--s-5); border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); }
    .top { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .top h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .box > p { margin: 0; }
    form { display: flex; flex-direction: column; gap: var(--s-3); margin-top: var(--s-2); }
    .f { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--text); }
    .f .muted { font-weight: 400; }
    .f input, .f textarea { min-height: var(--ctl); padding: var(--s-2) var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font-size: var(--fs-md); font-weight: 400; }
    .f textarea { resize: vertical; }
    .acts { display: flex; justify-content: flex-end; gap: var(--s-2); }
    .bad { margin: 0; color: var(--rose); }
  `,
})
export class AnnounceNotice {
  private readonly access = inject(AccessService);
  private readonly notices = inject(StaffNoticesApi);
  private readonly toasts = inject(Toasts);
  /** The Super Admin, in their own view: the server refuses a notice sent while viewing as someone else. */
  protected readonly show = computed(() => {
    const me = this.access.signedIn();
    return !!me?.superAdmin && this.access.current().id === me.id;
  });
  /** One id per notice: a retry of the same words reuses it, so the server never sends it twice. */
  private pending: { key: string; id: string } | null = null;
  protected readonly title = signal('');
  protected readonly detail = signal('');
  protected readonly link = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  /** The pop-up is open. */
  protected readonly open = signal(false);
  private readonly first = viewChild<ElementRef<HTMLInputElement>>('first');
  private readonly injector = inject(Injector);

  protected openForm() {
    this.problem.set('');
    this.open.set(true);
    afterNextRender(() => this.first()?.nativeElement.focus(), { injector: this.injector });
  }
  /** Close, Cancel, Escape or the dimmed page: closes and keeps what was typed, unless the notice is being sent. */
  protected close() {
    if (!this.busy()) this.open.set(false);
  }

  protected async send(e: Event) {
    e.preventDefault();
    const title = this.title().trim(),
      detail = this.detail().trim(),
      link = this.link().trim();
    if (!title || this.busy()) return;
    if (link && !/^\/[A-Za-z0-9]/.test(link)) {
      this.problem.set('Link: use a portal page address that starts with /, such as /sakuna/hotlines.');
      return;
    }
    this.busy.set(true);
    this.problem.set('');
    try {
      const key = JSON.stringify([title, detail, link]);
      if (this.pending?.key !== key) this.pending = { key, id: crypto.randomUUID() };
      const sent = await this.notices.announce({
        title,
        ...(detail ? { detail } : {}),
        ...(link ? { link } : {}),
        client_uuid: this.pending.id,
      });
      this.pending = null;
      this.title.set('');
      this.detail.set('');
      this.link.set('');
      this.open.set(false);
      this.toasts.success(sent === 1 ? 'Notice sent to 1 staff person.' : 'Notice sent to ' + sent + ' staff.');
    } catch (err) {
      this.problem.set(isMissingFeed(err) ? MISSING_FEED : describeError(err, LABELS));
    } finally {
      this.busy.set(false);
    }
  }
}
