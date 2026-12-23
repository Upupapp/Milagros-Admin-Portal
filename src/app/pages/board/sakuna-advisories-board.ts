import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { AlertsApi, CanonicalAlert } from '../../core/alerts-api';
import { tabByKey } from '../../core/nav';
import { dateTime } from '../../core/dates';
import { printSheet } from '../../core/print';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { OfficeAssignmentHint } from '../live/office-access';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES } from './sakuna-chips';
import { num } from '../../core/money';

const LEVEL: Record<string, string> = { danger: 'Danger', warning: 'Warning', info: 'Information' };
const LEVEL_TONE: Record<string, string> = { danger: 'rose', warning: 'gold', info: 'blue' };
const BASE = '/sakuna/advisories-and-alerts';

/**
 * FE-01 Sakuna › Advisories & alerts board (API builds). The advisories are the canonical ones the advisory page
 * already reads (`GET /staff/alert-advisories`); the selected one is read whole (`GET /staff/alert-advisories/:id`) for
 * its audience and reach. Writing, review, approval, publishing, withdrawing and replacing stay on the advisory's own
 * page (`/review/:id`) and the composer; this board links there. Delivery shows only what the server proves.
 */
@Component({
  selector: 'app-sakuna-advisories-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, OfficeAssignmentHint],
  template: `
    <app-page-frame [tab]="tab" active="advisories-and-alerts" title="Advisories & alerts" [board]="true" [live]="true" icon="megaphone" [figures]="figures()" [desc]="desc">
      @if (canCompose()) { <a inBanner class="btn light" [routerLink]="base + '/compose'"><app-icon name="plus" [size]="16" />New advisory</a> }
      <!-- Connected modules (23 Dec 2026): Print only when something is live; with nothing live it printed an empty sheet. -->
      <!-- Test matrix B5.7: Print shows on every view only while something is live; it prints the live advisories. -->
      @if (canView() && !loading() && !error() && !noOffice() && lists().live.length) { <button inBanner type="button" class="btn light" (click)="print()"><app-icon name="doc" [size]="16" />Print live advisories</button> }
    </app-page-frame>
    <app-board-tabs label="Advisories views" [tabs]="chips()" [(selected)]="view" />
    @if (!canView()) {
      <p class="bempty" role="status">Your access does not include advisories.</p>
    } @else {
      @if (noOffice()) { <app-office-assignment-hint domain="alert" /> }
      @if (quiet()) {
        <!-- Owner's pick (board Adv-B, 10 Dec 2026): nothing live reads as a quiet board with its next steps, not one plain line. -->
        <div class="quiet">
          <section class="qhero" aria-labelledby="q-h" role="status">
            <span class="qart" aria-hidden="true"><app-icon name="megaphone" [size]="56" /></span>
            <span class="qtext"><span class="qkick">Live now</span><h2 id="q-h">All quiet · 0 advisories live</h2><span class="qsub">No advisory is in effect, so residents see none in the app. Danger, Warning and Information are all at 0.</span></span>
          </section>
          <nav class="qacts" aria-label="Quick actions">
            @if (canCompose()) {
              <a class="qact" [routerLink]="base + '/compose'"><span class="qi" aria-hidden="true"><app-icon name="edit" [size]="16" /></span><b>Write an advisory</b><small>Start a draft for review</small></a>
            }
            <button type="button" class="qact" (click)="view.set('approvals')"><span class="qi" aria-hidden="true"><app-icon name="check" [size]="16" /></span><b>Approvals</b><small>{{ lists().approvals.length }} waiting</small></button>
            <button type="button" class="qact" (click)="view.set('history')"><span class="qi" aria-hidden="true"><app-icon name="clock" [size]="16" /></span><b>History</b><small>{{ lists().history.length }} past {{ lists().history.length === 1 ? 'advisory' : 'advisories' }}</small></button>
            @if (canTarget()) {
              <!-- In place of "Print live advisories · Nothing to print now": who advisories go to, which a first advisory needs. -->
              <a class="qact" [routerLink]="base + '/audiences'"><span class="qi" aria-hidden="true"><app-icon name="users" [size]="16" /></span><b>Audiences</b><small>Who receives advisories</small></a>
            }
          </nav>
        </div>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="list().length" what="advisories" [empty]="emptyText()" (retry)="load()" />
      }
      <!-- Owner (14 Dec 2026, canvas "Advisory section prototype"): one list for every advisory, in the tab it belongs to, in
           place of the small cards, the big card and the phone preview (the phone is on the advisory's own page now), and
           in place of the separate Advisory operations page. A row opens the advisory. -->
      @if (list().length) {
        <section class="bcard alist" aria-label="Advisories">
          <div class="tscroll">
            <table>
              <thead><tr><th scope="col">Advisory</th><th scope="col">Level</th><th scope="col">Status</th><th scope="col">Area</th><th scope="col">{{ whenHead() }}</th><th scope="col">Did it get through?</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
              <tbody>
                @for (a of list(); track a.id) {
                  <tr (click)="open(a)">
                    <td><b class="at">{{ a.content.title }}</b>@if (a.content.authority) { <small>from {{ a.content.authority }}</small> }</td>
                    <!-- E2E (11 Dec 2026): a withdrawn or replaced advisory shows no level, as the app shows none for it. -->
                    <td>@if (!ended(a)) { <span [class]="'tag tone-' + tone(a)">{{ level(a) }}</span> } @else { <span class="none">–</span> }</td>
                    <td><span [class]="'tag ' + stateTone(a)">{{ stateWord(a) }}</span></td>
                    <td class="muted">{{ area(a) }}</td>
                    <td class="muted">{{ whenWord(a) }}</td>
                    <td class="muted">{{ reachWord(a) }}</td>
                    <td class="go"><a class="btn small" [routerLink]="[base, 'review', a.id]" (click)="$event.stopPropagation()" [attr.aria-label]="'Open ' + a.content.title">Open</a></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }
    }
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .quiet { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 22.5rem); gap: var(--s-3); align-items: stretch; }
    @media (max-width: 900px) { .quiet { grid-template-columns: minmax(0, 1fr); } }
    .qhero { display: flex; align-items: center; gap: var(--s-5); padding: var(--s-6); border-radius: var(--r-xl); border: 1px solid var(--line); background: linear-gradient(135deg, var(--brand-wash), var(--white)); box-shadow: var(--shadow-sm); min-width: 0; }
    .qart { flex: none; width: 6rem; height: 6rem; border-radius: var(--r-xl); display: grid; place-items: center; background: var(--brand-100); color: var(--brand); }
    .qtext { display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .qkick { font-size: var(--fs-xs); font-weight: 500; color: var(--brand-700); text-transform: uppercase; letter-spacing: .06em; }
    .qtext h2 { font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); }
    .qsub { font-size: var(--fs-md); color: var(--muted); }
    .qacts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    .qact { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-xl); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; min-width: 0; }
    .qact:hover { border-color: var(--brand); }
    .qact b { font-size: var(--fs-md); font-weight: 500; }
    .qact small { font-size: var(--fs-xs); color: var(--muted); }
    .qi { width: var(--ctl-sm); height: var(--ctl-sm); border-radius: var(--r-tile); display: grid; place-items: center; background: var(--brand-50); color: var(--brand); }
    @media (max-width: 560px) { .qhero { flex-direction: column; align-items: flex-start; } }
    /* The list sits in a white card on the page's own background: nothing grey touches the background. */
    .bempty { background: var(--white); border: 1px solid var(--line); }
    .alist { padding: 0; overflow: hidden; }
    .tscroll { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    th { text-align: left; padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); font-weight: 500; color: var(--muted); border-bottom: 1px solid var(--line); white-space: nowrap; }
    td { padding: var(--s-3); border-bottom: 1px solid var(--line); color: var(--ink); vertical-align: middle; }
    tbody tr:last-child td { border-bottom: 0; }
    tbody tr { cursor: pointer; }
    tbody tr:hover td { background: var(--brand-wash); }
    td small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .at { font-weight: 500; }
    td.muted { color: var(--text); }
    .none { color: var(--muted); }
    td.go { text-align: right; white-space: nowrap; }
  `,
})
export class SakunaAdvisoriesBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(AlertsApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly when = dateTime;

  protected readonly rows = signal<CanonicalAlert[]>([]);
  /**
   * QA-04 H2: whether the person has an advisory office. Without one the server lists no advisory, so the board says
   * that, and never that nothing is reaching residents. The Super Admin sees every office (null: not asked).
   */
  private readonly offices = signal<number | null>(null);
  protected readonly noOffice = computed(() => this.offices() === 0);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly view = signal('live');
  private readonly router = inject(Router);
  private readonly names = signal(new Map<string, string>());
  protected readonly now = signal(Date.now());
  /**
   * E2E (11 Dec 2026): when each withdrawn or replaced advisory ended, by id, from its history (the server keeps no such
   * time on the advisory, and its `updated_at` moves with later changes). Read for the History view's rows only.
   */
  private readonly endedAt = signal(new Map<string, string>());
  private readonly endedAsked = new Set<string>();
  private epoch = 0;
  private abort: AbortController | null = null;

  private may(action: string) {
    const me = this.access.current();
    return canOpenSub(me, 'sakuna', 'advisories-and-alerts') && can(me, 'sakuna', 'Advisories & alerts', action);
  }
  protected readonly canView = computed(() => this.may('View'));
  /** The composer saves with Edit advisory; publishing and withdrawing need Publish (as on the advisory's page). */
  protected readonly canCompose = computed(() => this.may('Edit advisory'));
  protected readonly canTarget = computed(() => this.may('Manage advisory targeting'));
  protected readonly canPublish = computed(() => this.may('Publish'));
  protected readonly canCoverage = computed(() => this.may('View'));
  /** Final run (11 Dec 2026): Follow-up opens Coverage & outreach at its Follow-up step, for people who manage follow-ups. */
  protected readonly canFollowup = computed(() => this.may('View') && this.may('Manage advisory followup'));
  /** FE-24: Audiences writes communities and memberships, which the server checks with Manage advisory targeting. */
  protected readonly canAudiences = computed(() => this.may('View') && this.may('Manage advisory targeting'));

  protected live(a: CanonicalAlert) {
    return a.state === 'Published' && Date.parse(a.content.expires_at) > this.now() && Date.parse(a.content.issued_at) <= this.now();
  }
  /** An advisory a follow-up still applies to: not withdrawn or replaced, and not expired. */
  protected followable(a: CanonicalAlert) {
    return !this.ended(a) && Date.parse(a.content.expires_at) > this.now();
  }
  /** Withdrawn or replaced: over whatever its expiry time says, as the server tells residents (withdrawn before expired). */
  protected ended(a: CanonicalAlert) {
    return a.state === 'Withdrawn' || a.state === 'Superseded';
  }
  protected readonly lists = computed(() => {
    const all = this.rows();
    return {
      live: all.filter((a) => this.live(a)),
      approvals: all.filter((a) => a.state === 'In_review' || a.state === 'Approved' || a.state === 'Draft'),
      history: all.filter((a) => this.ended(a) || (a.state === 'Published' && !this.live(a))),
    };
  });
  protected readonly list = computed(() => {
    const l = this.lists(),
      v = this.view();
    const rows = v === 'approvals' ? l.approvals : v === 'history' ? l.history : l.live;
    const rank: Record<string, number> = { danger: 0, warning: 1, info: 2 };
    return [...rows].sort(
      (a, b) =>
        (rank[a.content.level] ?? 3) - (rank[b.content.level] ?? 3) || Date.parse(a.content.expires_at) - Date.parse(b.content.expires_at),
    );
  });

  protected readonly chips = computed<BoardTab[]>(() => {
    const l = this.lists(),
      n = (x: unknown[]) => (this.loading() ? null : x.length);
    return [
      { label: 'Live now', value: 'live', count: this.noOffice() ? null : n(l.live) },
      ...(this.canCompose() ? [{ label: 'Compose', link: BASE + '/compose' }] : []),
      ...(this.canAudiences() ? [{ label: 'Audiences', link: BASE + '/audiences' }] : []),
      { label: 'Approvals', value: 'approvals', count: this.noOffice() ? null : n(l.approvals) },
      { label: 'History', value: 'history', count: this.noOffice() ? null : n(l.history) },
    ];
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    if (this.loading() || this.error() || !this.canView() || this.noOffice()) return [];
    const l = this.lists().live,
      c = (lv: string) => String(l.filter((a) => a.content.level === lv).length);
    return [
      { value: c('danger'), label: 'Danger', tone: 'danger' },
      { value: c('warning'), label: 'Warning', tone: 'warning' },
      { value: c('info'), label: 'Information', tone: 'info' },
    ];
  });
  protected readonly desc = 'Advisories and alerts that reach residents.';
  protected readonly emptyText = computed(() =>
    this.noOffice()
      ? 'No advisory office is assigned to you.'
      : this.view() === 'approvals'
        ? 'Nothing is waiting for review or approval.'
        : this.view() === 'history'
          ? 'No advisory has ended, been withdrawn or been replaced yet.'
          : 'No advisory is in effect.',
  );

  /** Live now with nothing in effect, read without error, for someone with an advisory office: the quiet board. */
  protected readonly quiet = computed(
    () => this.view() === 'live' && !this.loading() && !this.error() && !this.noOffice() && !this.list().length,
  );

  constructor() {
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.viewingAs();
      untracked(() => void this.load());
    });
    // History: when each withdrawn or replaced advisory ended, for its row, in the order the rows show.
    effect(() => {
      const ended = this.view() === 'history' ? this.list().filter((a) => this.ended(a)) : [];
      untracked(() => void this.loadEndedTimes(ended));
    });
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.epoch++;
      this.abort?.abort();
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.rows.set([]);
    this.error.set('');
    this.offices.set(null);
    this.endedAt.set(new Map());
    this.endedAsked.clear();
    if (!this.canView()) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    if (!this.access.current().superAdmin) {
      this.api.context(abort.signal).then(
        (c) => {
          if (epoch === this.epoch) this.offices.set(c.offices.length);
        },
        () => {
          /* unknown: the board says nothing about offices */
        },
      );
    }
    try {
      const out: CanonicalAlert[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.api.list({ cursor }, abort.signal);
        out.push(...r.items);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch !== this.epoch) return;
      this.rows.set(out);
      this.now.set(Date.now());
      if (out.some((a) => a.content.audience === 'communities')) void this.loadNames(epoch, abort.signal);
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return;
      this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include advisories.' : describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  private async loadNames(epoch: number, signal: AbortSignal) {
    try {
      const map = new Map<string, string>();
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const r = await this.api.communities(cursor, signal);
        r.items.forEach((c) => map.set(c.id, c.name));
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (epoch === this.epoch) this.names.set(map);
    } catch {
      /* names stay unknown; the advisory's page lists them */
    }
  }

  /** The withdrawal or replacement entry of each advisory not read yet, one after another; one that fails stays without a time. */
  private async loadEndedTimes(rows: CanonicalAlert[]) {
    const epoch = this.epoch,
      signal = this.abort?.signal;
    for (const a of rows) {
      if (this.endedAsked.has(a.id)) continue;
      this.endedAsked.add(a.id);
      const key = a.state === 'Withdrawn' ? /withdr/i : /supersed|replac/i;
      try {
        let cursor: string | undefined;
        for (let page = 0; page < 5; page++) {
          const r = await this.api.history(a.id, cursor, signal);
          if (epoch !== this.epoch) return;
          const h = r.items.find((x) => key.test(x.action));
          if (h) {
            this.endedAt.update((m) => new Map(m).set(a.id, h.recorded_at));
            break;
          }
          if (!r.next_cursor) break;
          cursor = r.next_cursor;
        }
      } catch {
        if (epoch !== this.epoch) return;
        /* its card says "Withdrawn" (or "Replaced") without the time */
      }
    }
  }

  /** FE-27: the advisories in effect now (whichever view is open), most urgent first, as an A4 list. */
  protected print() {
    const rank: Record<string, number> = { danger: 0, warning: 1, info: 2 };
    const live = [...this.lists().live].sort(
      (a, b) =>
        (rank[a.content.level] ?? 3) - (rank[b.content.level] ?? 3) || Date.parse(a.content.expires_at) - Date.parse(b.content.expires_at),
    );
    const area = (a: CanonicalAlert) =>
      a.content.audience === 'municipality_public'
        ? 'Whole municipality'
        : a.content.community_ids.map((id) => this.communityName(id)).join(', ') || 'No barangay chosen';
    printSheet({
      title: 'Advisories in effect',
      by: this.access.current().role,
      empty: 'No advisory is in effect.',
      lines: [live.length + (live.length === 1 ? ' advisory' : ' advisories') + ' in effect'],
      heads: ['Level', 'Advisory', 'Where', 'Issued', 'Ends', 'Getting help'],
      rows: live.map((a) => [
        this.level(a),
        a.content.title + '\n' + a.content.body,
        area(a),
        dateTime(a.content.issued_at),
        dateTime(a.content.expires_at),
        a.content.assistance || 'Not recorded',
      ]),
    });
  }

  protected communityName(id: string) {
    return this.names().get(id) ?? 'A listed community';
  }
  protected level(a: CanonicalAlert) {
    return LEVEL[a.content.level] ?? a.content.level;
  }
  protected tone(a: CanonicalAlert) {
    return LEVEL_TONE[a.content.level] ?? 'slate';
  }
  protected stage(a: CanonicalAlert) {
    return a.state === 'In_review' ? 'In review' : a.state === 'Published' ? 'Ended' : a.state === 'Superseded' ? 'Replaced' : a.state;
  }
  /**
   * E2E (11 Dec 2026): a withdrawn or replaced advisory reads "Withdrawn 11 Dec 2026, 2:05 PM" (or "Replaced …"), never a
   * countdown or "ended" at its expiry time: the server and the resident app treat it as withdrawn first.
   */
  protected ends(a: CanonicalAlert) {
    if (this.ended(a)) {
      const at = this.endedAt().get(a.id);
      return (a.state === 'Withdrawn' ? 'Withdrawn' : 'Replaced') + (at ? ' ' + dateTime(at) : '');
    }
    const left = Date.parse(a.content.expires_at) - this.now();
    if (!Number.isFinite(left)) return 'No end time';
    if (left <= 0) return 'ended ' + dateTime(a.content.expires_at);
    const m = Math.round(left / 60_000),
      h = Math.floor(m / 60);
    return 'ends in ' + (h ? h + ' h ' + (m % 60) + ' m' : m + ' m');
  }
  /** Owner (14 Dec 2026): a row opens the advisory's own page. */
  protected open(a: CanonicalAlert) {
    void this.router.navigate([BASE, 'review', a.id]);
  }
  protected area(a: CanonicalAlert) {
    if (a.content.audience === 'municipality_public') return 'Whole municipality';
    return a.content.community_ids.map((id) => this.communityName(id)).join(', ') || 'No barangay chosen';
  }
  /** The status in words, with its tone: in effect, waiting, or over. */
  protected stateWord(a: CanonicalAlert) {
    if (this.live(a)) return 'In effect';
    if (a.state === 'Published') return Date.parse(a.content.issued_at) > this.now() ? 'Published, starts later' : 'Ended';
    if (a.state === 'Approved') return 'Approved, not published';
    return this.stage(a);
  }
  protected stateTone(a: CanonicalAlert) {
    if (this.live(a)) return 'tone-green';
    if (a.state === 'In_review' || a.state === 'Approved' || (a.state === 'Published' && Date.parse(a.content.issued_at) > this.now()))
      return 'tone-gold';
    return 'tone-slate';
  }
  protected readonly whenHead = computed(() => (this.view() === 'history' ? 'Ended' : this.view() === 'approvals' ? 'Starts' : 'Ends'));
  protected whenWord(a: CanonicalAlert) {
    if (this.view() === 'approvals') return dateTime(a.content.issued_at);
    const e = this.ends(a);
    return e.charAt(0).toUpperCase() + e.slice(1);
  }
  /** Only what the server proves: how many residents it was sent to at publication, or that it was not sent yet. */
  protected reachWord(a: CanonicalAlert) {
    const pub = a.publication;
    if (!pub) return 'Not sent yet';
    return 'Sent to ' + this.fmt(pub.recipient_count) + (pub.recipient_count === 1 ? ' resident' : ' residents');
  }
  protected fmt(n: number) {
    return num(n);
  }
}
