import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { ComposeStash, SampleAudiences } from '../core/audiences';
import {
  AlertDraft,
  AlertResult,
  AlertReviewStore,
  alertCurrent,
  alertPermission,
  alertTime,
  blankAlert,
  canReadAlert,
  communitiesFor,
} from '../core/alert-review';
import { Toasts } from '../core/toast';
import { textHas } from '../core/text-match';
@Component({
  selector: 'app-alerts',
  imports: [FormsModule, RouterLink],
  templateUrl: './alerts.html',
  styleUrls: ['./vulnerability.css', './alerts.css'],
})
export class AlertsPage {
  readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly store = inject(AlertReviewStore);
  readonly audiences = inject(SampleAudiences);
  private stash = inject(ComposeStash);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly local = this.access.mode === 'local';
  readonly state = signal('ready');
  readonly errors = signal<string[]>([]);
  readonly notice = signal('');
  readonly query = signal('');
  readonly status = signal('All');
  readonly draft = signal<AlertDraft>(blankAlert());
  readonly saved = signal<AlertDraft | null>(null);
  readonly latest = signal<AlertDraft | null>(null);
  readonly conflict = signal(false);
  readonly checks = signal({ audience: false, action: false, equivalence: false });
  readonly reviewSource = signal('');
  readonly outreachCommunity = signal('');
  readonly outreachSource = signal('');
  readonly now = signal(Date.now());
  readonly canView = computed(() => alertPermission(this.access.current()));
  readonly canWrite = computed(() => alertPermission(this.access.current(), 'Publish'));
  readonly communities = computed(() => communitiesFor(this.access.current(), this.audiences.affected()).filter((c) => c.active));
  readonly rows = computed(() =>
    this.store
      .all()
      .filter((a) => canReadAlert(this.access.current(), a, this.audiences.affected()))
      .filter(
        (a) =>
          (this.status() === 'All' ||
            a.state === this.status() ||
            (this.status() === 'Expired' && alertCurrent(a, this.now()) === 'Expired')) &&
          textHas(`${a.title} ${a.authority} ${this.audience(a)}`, this.query()),
      ),
  );
  readonly time = alertTime;
  readonly current = alertCurrent;
  readonly fields = ['title', 'authority', 'body', 'action', 'help', 'issued_at', 'expires_at', 'push', 'sms'] as const;
  constructor() {
    this.store.known = () => this.audiences.affected();
    effect(() => {
      this.id();
      this.access.current();
      untracked(() => this.load());
    });
  }
  link(view: string, id?: string) {
    return ['/sakuna/advisories-and-alerts', view, ...(id ? [id] : [])];
  }
  audience(a: AlertDraft) {
    return a.communities
      .map((id) => {
        const c = this.audiences.affected().find((c) => c.id === id);
        return c ? `${c.barangay} · ${c.name}` : 'Unresolved community';
      })
      .join('; ');
  }
  communityName(id: string) {
    const c = this.audiences.affected().find((c) => c.id === id);
    return c ? `${c.barangay} · ${c.name}` : 'Unknown community';
  }
  /** FE-24: "Manage audiences" keeps this draft for the way back. */
  keepDraft() {
    this.stash.keep('local:' + (this.id() ?? ''), this.draft());
  }
  load() {
    const a = this.id() ? this.store.byId(this.id()!) : undefined;
    this.errors.set([]);
    this.notice.set('');
    this.conflict.set(false);
    this.latest.set(null);
    this.saved.set(a && canReadAlert(this.access.current(), a, this.audiences.affected()) ? structuredClone(a) : null);
    const kept = this.view === 'compose' ? this.stash.take<AlertDraft>('local:' + (this.id() ?? '')) : null;
    this.draft.set(kept ? kept.draft : this.saved() ? structuredClone(this.saved()!) : blankAlert());
    this.checks.set({ audience: false, action: false, equivalence: false });
    this.reviewSource.set('');
    this.outreachCommunity.set('');
    this.outreachSource.set('');
    this.now.set(Date.now());
  }
  choose(id: string, checked: boolean) {
    this.draft.update((d) => ({
      ...d,
      communities: checked ? [...new Set([...d.communities, id])] : d.communities.filter((c) => c !== id),
    }));
  }
  localTime(iso: string) {
    const date = new Date(iso);
    return Number.isFinite(date.getTime()) ? new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
  }
  changeTime(key: 'issued_at' | 'expires_at', value: string) {
    this.draft.update((d) => ({ ...d, [key]: value ? new Date(value + ':00+08:00').toISOString() : '' }));
  }
  private allowed() {
    if (!this.local || !this.canWrite() || !this.canView() || this.state() === 'denied') {
      this.errors.set(['Scoped advisory Publish permission is required.']);
      return false;
    }
    if (this.state() === 'unavailable' || this.state() === 'loading') {
      this.errors.set(['Exercise adapter unavailable; draft retained and no action applied.']);
      return false;
    }
    return true;
  }
  private result(r: AlertResult) {
    if (!r.ok) {
      this.errors.set(r.errors);
      this.conflict.set(r.code === 'conflict');
      return false;
    }
    this.saved.set(structuredClone(r.alert));
    this.draft.set(structuredClone(r.alert));
    this.errors.set([]);
    this.latest.set(null);
    this.conflict.set(false);
    return true;
  }
  async save() {
    if (!this.allowed()) return;
    const r = this.store.save(this.access.current(), this.draft(), this.saved()?.version ?? 0);
    if (this.result(r)) {
      this.notice.set('Exercise draft saved in this browser session only. No resident message was published.');
      this.toasts.success('Exercise draft saved.');
      await this.router.navigate(this.link('review', this.saved()!.id));
    }
  }
  approve() {
    if (!this.allowed() || !this.saved()) return;
    if (this.result(this.store.review(this.access.current(), this.saved()!.id, this.saved()!.version, this.checks(), this.reviewSource())))
      this.notice.set('Current exercise revision approved. No real publication or send occurred.');
    this.toasts.success('Exercise revision approved.');
  }
  queue() {
    if (!this.allowed() || !this.saved()) return;
    if (this.result(this.store.queue(this.access.current(), this.saved()!.id, this.saved()!.version)))
      this.notice.set('Exercise queue only. No recipients resolved and no provider called.');
  }
  outreach() {
    if (!this.allowed() || !this.saved()) return;
    if (
      this.result(
        this.store.outreach(
          this.access.current(),
          this.saved()!.id,
          this.saved()!.version,
          this.outreachCommunity(),
          this.outreachSource(),
        ),
      )
    )
      this.notice.set('Exercise focal confirmation recorded separately; provider delivery remains unknown.');
  }
  compare() {
    const a = this.saved() ? this.store.byId(this.saved()!.id) : undefined;
    if (a && canReadAlert(this.access.current(), a, this.audiences.affected())) this.latest.set(structuredClone(a));
    else {
      this.saved.set(null);
      this.errors.set(['Current advisory is unavailable or outside scope.']);
    }
  }
  discard() {
    const a = this.latest();
    if (a) {
      this.saved.set(structuredClone(a));
      this.draft.set(structuredClone(a));
      this.latest.set(null);
      this.conflict.set(false);
      this.errors.set([]);
      this.checks.set({ audience: false, action: false, equivalence: false });
      this.reviewSource.set('');
      this.notice.set('Latest exercise revision loaded; draft replaced deliberately.');
    }
  }
  compete() {
    if (!this.allowed() || !this.saved()) return;
    const a = this.store.byId(this.saved()!.id);
    if (a) this.store.save(this.access.current(), { ...structuredClone(a), title: a.title + ' · concurrent exercise edit' }, a.version);
  }
}
