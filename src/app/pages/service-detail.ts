import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { download } from '../core/csv';
import { tabByKey } from '../core/nav';
import { QUEUE_SLUG, RequestStore } from '../core/request-store';
import { STATUS_IN_CATALOGUE, closedReason, todayIso } from '../core/service-def';
import { ServiceStore } from '../core/service-store';
import { Icon, toneOf } from '../core/ui';
import { FormPreview } from './form-preview';

type View = 'overview' | 'form' | 'requests' | 'staff' | 'history';

/** A service made in the portal: what it is, its form, its requests, who works on it, and its versions. */
@Component({
  selector: 'app-service-detail',
  imports: [RouterLink, Icon, FormPreview],
  template: `
    @if (def(); as d) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="tab()!.icon" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ d.name }}</h1>
          <p>{{ tab()!.label }} · {{ d.group }} · version {{ d.version }}{{ d.description ? ' · ' + d.description : '' }}</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(shown())">{{ shown() }}</span>
        @if (canFile() && !closed()) { <a class="btn gold" [routerLink]="['/services', d.key, 'new-request']">New walk-in request</a> }
      </section>

      <div class="tabs" role="tablist">
        @for (v of views(); track v.key) { <button type="button" role="tab" [attr.aria-selected]="view() === v.key" [class.on]="view() === v.key" (click)="view.set(v.key)">{{ v.label }}</button> }
      </div>

      @if (closed()) { <p class="note warn" role="status">Not taking new requests: {{ closed() }}</p> }

      @switch (view()) {
        @case ('overview') {
          <section class="card stack" style="gap: var(--s-3)">
            <dl class="facts">
              <div><dt>Office</dt><dd>{{ d.office }} · {{ d.handledBy === 'barangay' ? "handled by the resident's barangay" : 'handled for the whole LGU' }}</dd></div>
              <div><dt>{{ d.kind === 'dokyu' ? 'Resident receives' : 'Help given' }}</dt><dd>{{ gets() }}</dd></div>
              <div><dt>Documents to attach</dt><dd>{{ d.requirements.length ? d.requirements.join('; ') : 'None' }}</dd></div>
              <div><dt>Processing time</dt><dd>{{ d.days }}</dd></div>
              <div><dt>Who can apply</dt><dd>{{ who() }}</dd></div>
              <div><dt>When</dt><dd>{{ when() }}</dd></div>
              <div><dt>Steps the resident sees</dt><dd>{{ d.process.join(' → ') }}</dd></div>
              <div><dt>Built from</dt><dd>{{ d.source ? d.source.fileName + ' (' + d.source.readAs + ')' : 'Typed in by hand' }} · added by {{ d.createdBy }}</dd></div>
            </dl>
            @if (canManage()) {
              <div class="wrap" style="gap: var(--s-2)">
                <a class="btn primary" [routerLink]="['/', d.kind, d.kind === 'dokyu' ? 'add-service' : 'add-program']" [queryParams]="{ edit: d.key }">{{ d.status === 'Draft' ? 'Continue the draft' : 'Change it' }}</a>
                @if (d.status === 'Published') { <button type="button" class="btn" (click)="set('Paused')">Pause new requests</button> }
                @if (d.status === 'Paused') { <button type="button" class="btn" (click)="set('Published')">Resume</button> }
                @if (d.status === 'Archived') { <button type="button" class="btn" (click)="set('Published')">Restore</button> }
                <button type="button" class="btn" (click)="duplicate()">Make a copy</button>
                <button type="button" class="btn" (click)="exportJson()">Download definition (JSON)</button>
                @if (d.status !== 'Archived' && d.status !== 'Draft') { <button type="button" class="btn danger" (click)="set('Archived')">Archive</button> }
                @if (d.status === 'Draft' || (d.status === 'Archived' && !hasRequests())) { <button type="button" class="btn danger" (click)="remove()">Delete</button> }
              </div>
              <p class="muted">Pausing keeps it listed but closed; requests already filed carry on. Archiving takes it out of the app. A service with requests cannot be deleted, only archived.</p>
            }
            @if (d.status === 'Published') { <p class="muted">In the mobile app once the app reads services from the server; until then, the definition file is for the app team.</p> }
          </section>
        }
        @case ('form') {
          <div class="wrap" style="gap: var(--s-4); align-items: flex-start">
            <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)">
              @for (s of d.formSpec.steps; track $index; let i = $index) {
                <div class="stack" style="gap: var(--s-1)">
                  <h2>{{ i + 1 }}. {{ s.label }}</h2>
                  @for (f of s.fields; track f.key) {
                    <div class="q"><span>{{ f.label }}@if (f.required) { <span class="must"> *</span> }</span><span class="muted">{{ typeLabel(f.type) }}{{ f.options ? ': ' + f.options.join(', ') : '' }}{{ f.visibleWhenKey ? ' · only when ' + labelOf(f.visibleWhenKey) + ' is ' + f.visibleWhenValueIn?.join(' or ') : '' }}</span></div>
                  }
                </div>
              }
              @if (!d.formSpec.steps.length) { <p class="muted">No questions: this service only asks for documents.</p> }
            </section>
            <app-form-preview [def]="d" />
          </div>
        }
        @case ('requests') {
          <section class="card stack" style="gap: var(--s-2)">
            <div class="wrap" style="justify-content: space-between; align-items: center"><h2>Requests for this {{ d.kind === 'dokyu' ? 'service' : 'program' }}</h2><span class="muted">{{ requests().length }} filed</span></div>
            @for (r of requests(); track r.id) {
              <a class="row" [routerLink]="['/requests', r.tab, r.id]"><span><b>{{ r.resident }}</b><small>{{ r.id }} · Brgy. {{ r.barangay }} · {{ r.filedAt }} · version {{ r.version }}</small></span><span class="pill" [class]="'pill tone-' + tone(reqs.statusOf(r))">{{ reqs.statusOf(r) }}</span></a>
            }
            @if (!requests().length) { <p class="muted">None yet. Requests from the app will appear here once the app is connected; a walk-in request can be filed now.</p> }
          </section>
        }
        @case ('staff') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>Who can work on it</h2>
            @for (p of staff(); track p.name) { <div class="q"><span><b style="font-weight: 500">{{ p.name }}</b> · {{ p.scope }}</span><span class="muted">{{ p.actions }}</span></div> }
            @if (!staff().length) { <p class="muted">Only the Super Admin. Add staff under Access control › Permissions, or change the service and tick them in the staff step.</p> }
            <a class="btn small" routerLink="/access/permissions" style="align-self: flex-start">Open Permissions</a>
          </section>
        }
        @case ('history') {
          <section class="card stack" style="gap: var(--s-2)">
            <h2>Versions and changes</h2>
            @for (h of d.history.slice().reverse(); track $index) { <div class="q"><span>Version {{ h.version }} · {{ h.note }}</span><span class="muted">{{ h.by }}</span></div> }
          </section>
        }
      }
    } @else {
      <section class="card stack" style="gap: var(--s-2); max-width: 560px">
        <h1 style="font-size: var(--fs-xl); font-weight: 600">That service is not here</h1>
        <p class="muted">It may have been removed, or you may not have access to it.</p>
        <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .tabs button { min-height: var(--ctl); padding: 0 var(--s-4); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-md); cursor: pointer; } .tabs button.on { background: var(--navy); border-color: var(--navy); color: var(--white); font-weight: 500; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--s-3); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); overflow-wrap: anywhere; }
    .q { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-2); padding: var(--s-1) 0; border-top: 1px solid var(--slate-50); font-size: var(--fs-md); } .must { color: var(--rose); }
    .row { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); min-height: var(--ctl-lg); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); text-decoration: none; color: var(--ink); } .row:hover { background: var(--paper); } .row b { display: block; font-weight: 500; } .row small { font-size: var(--fs-xs); color: var(--muted); }
  `,
})
export class ServiceDetail {
  private readonly store = inject(ServiceStore);
  protected readonly reqs = inject(RequestStore);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });
  protected readonly view = signal<View>('overview');

  /** Only people who can view the item see it. */
  protected readonly def = computed(() => {
    const d = this.store.all().find((s) => s.key === this.key());
    return d && can(this.access.current(), d.kind, d.name, 'View') ? d : null;
  });
  protected readonly tab = computed(() => tabByKey(this.def()?.kind ?? 'dokyu'));
  /** A published service outside its window or out of slots reads as closed, the same as the note below it. */
  protected readonly shown = computed(() => (this.def()?.status === 'Published' && this.closed() ? 'Closed' : STATUS_IN_CATALOGUE[this.def()?.status ?? 'Draft']));
  /** Only the requests this person could open from the queue: their barangays, and the queue in their access. */
  protected readonly requests = computed(() => {
    const d = this.def();
    if (!d || !canOpenSub(this.access.current(), d.kind, QUEUE_SLUG[d.kind])) return [];
    const allowed = this.access.barangaysFor(tabByKey(d.kind));
    return this.reqs.all().filter((r) => r.serviceKey === d.key && (!allowed || allowed.includes(r.barangay)));
  });
  /** Whether any request exists at all, seen or not: a service with requests is archived, never deleted. */
  protected readonly hasRequests = computed(() => this.reqs.all().some((r) => r.serviceKey === this.def()?.key));
  protected readonly closed = computed(() => (this.def() ? closedReason(this.def()!, todayIso(), this.reqs.countFor(this.def()!.key, undefined, this.def()!.window.mode === 'dates' ? this.def()!.window.from : '')) : ''));
  protected readonly canManage = computed(() => this.access.current().superAdmin || (!!this.def() && can(this.access.current(), this.def()!.kind, this.def()!.name, 'Approve')));
  protected readonly canFile = computed(() => !!this.def() && can(this.access.current(), this.def()!.kind, this.def()!.name, 'Process'));
  protected readonly views = computed<{ key: View; label: string }[]>(() => [
    { key: 'overview', label: 'Overview' }, { key: 'form', label: 'Form' }, { key: 'requests', label: 'Requests (' + this.requests().length + ')' }, { key: 'staff', label: 'Staff (' + this.staff().length + ')' }, { key: 'history', label: 'History' },
  ]);

  /** Read from the live access settings, so it shows grants made after publishing too. */
  protected readonly staff = computed(() => {
    const d = this.def();
    if (!d) return [];
    return this.access.all().filter((p) => !p.superAdmin && p.tabs[d.kind]?.items[d.name]?.length).map((p) => ({ name: p.name, scope: p.scope === 'lgu' ? 'Whole LGU' : 'Brgy. ' + p.scope.join(', '), actions: p.tabs[d.kind].items[d.name].join(', ') }));
  });

  protected readonly gets = computed(() => {
    const d = this.def()!;
    if (d.kind === 'tulong') return (d.assistance.form === 'Cash' ? 'Cash' : d.assistance.form) + (d.assistance.amount ? ': ' + d.assistance.amount : '') + ' · no payment';
    return (d.output.what || d.name) + (d.output.validity ? ', valid ' + d.output.validity : '') + ' · pick up at ' + d.output.pickup.toLowerCase() + ' · ' + d.fee + (d.payment.required ? ' by ' + d.payment.methods.join(', ') : '');
  });
  protected readonly who = computed(() => {
    const e = this.def()!.eligibility;
    const parts = ['Verified residents'];
    if (e.barangays.length) parts.push('of ' + e.barangays.join(', '));
    if (e.minAge !== null || e.maxAge !== null) parts.push('aged ' + (e.minAge ?? 0) + (e.maxAge !== null ? ' to ' + e.maxAge : ' and above'));
    if (e.oncePer !== 'none') parts.push(e.oncePer === 'year' ? 'once a year' : 'once only');
    return parts.join(', ');
  });
  protected readonly when = computed(() => {
    const w = this.def()!.window;
    return (w.mode === 'always' ? 'Always open' : w.from + ' to ' + w.to) + (w.slots !== null ? ' · up to ' + w.slots + ' applicants' : '');
  });

  protected typeLabel(t: string) {
    return ({ text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', select: 'Choose one', multiselect: 'Choose several', checkbox: 'Tick box', derivedAge: 'Age, worked out' } as Record<string, string>)[t] ?? t;
  }
  protected labelOf(key: string) {
    return this.def()!.formSpec.steps.flatMap((s) => s.fields).find((f) => f.key === key)?.label ?? key;
  }
  protected set(status: 'Published' | 'Paused' | 'Archived') {
    if (!this.canManage()) return;
    this.store.setStatus(this.def()!.key, status, this.access.actor());
  }
  protected duplicate() {
    const d = this.def()!;
    if (!this.canManage()) return;
    // The builder opens on a copy; nothing is saved until it is saved there.
    void this.router.navigate(['/', d.kind, d.kind === 'dokyu' ? 'add-service' : 'add-program'], { queryParams: { copy: d.key } });
  }
  protected exportJson() {
    const d = this.def()!;
    download(d.key + '.json', JSON.stringify(d, null, 2) + '\n');
  }
  protected remove() {
    const d = this.def()!;
    if (!this.canManage() || !(d.status === 'Draft' || (d.status === 'Archived' && !this.hasRequests()))) return;
    this.store.remove(d.key);
    void this.router.navigate(['/', d.kind, d.kind === 'tulong' ? 'programs' : 'services-catalogue']);
  }
  protected tone = toneOf;
}
