import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { canImportResidents } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { statusTone } from '../../core/residents-api';
import {
  AGE_OPTIONS,
  RegistryApi,
  SECTOR_OPTIONS,
  SECTOR_SHORT,
  canAddResident,
  canExportRegistry,
  type RegistryPerson,
  type RegistryQuery,
} from '../../core/registry-api';
import { Icon, initials } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { exportError, fileNameOf, saveBlob } from './export-buttons';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';

/**
 * Residents › Resident registry (API mode), as Esperanza keeps its registry (Kim, 24 Nov 2026): everyone, resident
 * records (with an MM-RES number) and household members alike, with Esperanza's filters (record, status, sector, sex,
 * age, deceased or moved out, imported) and its list exports (CSV, PDF). The server limits it to the person's barangays.
 */
@Component({
  selector: 'app-live-resident-registry',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="resident-registry" title="Resident registry" [desc]="desc" [live]="true">
      @if (canAdd()) { <a inBanner class="btn light" routerLink="/residents/resident-registry/new">Add resident</a> }
      @if (canImport()) { <a inBanner class="btn light" routerLink="/residents/imports">Import residents</a> }
      @if (canExport()) { <a inBanner class="btn light" routerLink="/residents/resident-registry/reports">Reports</a> }
    </app-page-frame>
    @if (!allowed()) { <p class="card" role="status">Your current access does not include the resident registry. No resident details are displayed.</p> } @else {
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search the registry</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Name or resident number" />
      </label>
      <label class="sel"><span class="sr-only">Record</span>
        <select [value]="kind()" (change)="kind.set($any($event.target).value)">
          <option value="">Everyone</option><option value="resident">Registered residents</option><option value="member">Household members</option>
        </select></label>
      <label class="sel"><span class="sr-only">Status</span>
        <select [value]="status()" (change)="status.set($any($event.target).value)">
          <option value="">Any status</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }
        </select></label>
      <label class="sel"><span class="sr-only">Sector</span>
        <select [value]="sector()" (change)="sector.set($any($event.target).value)">
          <option value="">All sectors</option>@for (s of sectors; track s.key) { <option [value]="s.key">{{ s.label }}</option> }
        </select></label>
      <label class="sel"><span class="sr-only">Sex</span>
        <select [value]="sex()" (change)="sex.set($any($event.target).value)">
          <option value="">Any sex</option><option value="Male">Male</option><option value="Female">Female</option><option value="not_recorded">Sex not recorded</option>
        </select></label>
      <label class="sel"><span class="sr-only">Age</span>
        <select [value]="age()" (change)="age.set($any($event.target).value)">
          <option value="">All ages</option>@for (a of ages; track a.key) { <option [value]="a.key">{{ a.label }}</option> }
        </select></label>
      <label class="sel"><span class="sr-only">Living, deceased or moved out</span>
        <select [value]="life()" (change)="life.set($any($event.target).value)">
          <option value="living">Living here</option><option value="deceased">Deceased</option><option value="moved_out">Moved out</option><option value="all">Everyone on record</option>
        </select></label>
      <button type="button" class="filter" [class.on]="imported()" [attr.aria-pressed]="imported()" (click)="imported.set(!imported())">Imported</button>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="rr-h" [attr.aria-busy]="list.loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <div class="stack" style="gap: var(--s-0)"><h2 id="rr-h">Everyone in the registry</h2><span class="muted">{{ shown() }}</span></div>
        @if (canExport()) {
          <div class="wrap" style="gap: var(--s-1); align-items: center">
            <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('csv')"><app-icon name="download" [size]="14" />{{ busy() === 'csv' ? 'Preparing…' : 'Export CSV' }}</button>
            <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('pdf')"><app-icon name="download" [size]="14" />{{ busy() === 'pdf' ? 'Preparing…' : 'Export PDF' }}</button>
          </div>
        }
      </div>
      @if (note()) { <p class="note" [class.err]="noteErr()" role="status">{{ note() }}</p> }
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="people" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 860px"><caption class="sr-only">Everyone in the registry</caption>
            <thead><tr><th>Name</th><th>Record</th><th>Barangay</th><th>Sex · age</th><th>Household</th><th>Sectors</th><th>Status</th></tr></thead>
            <tbody>
              @for (p of list.items(); track p.key) {
                <tr>
                  <td><span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar" [class]="'avatar ' + (p.kind === 'resident' ? 'tone-blue' : 'tone-slate')">{{ initialsOf(p.name) }}</span>
                    @if (link(p); as l) { <a class="link" [routerLink]="l">{{ p.name }}</a> } @else { <span>{{ p.name }}</span> }</span></td>
                  <td class="nowrap">@if (p.resident_no) { {{ p.resident_no }} } @else { <span class="muted">Household member</span> }</td>
                  <td>{{ p.barangay }}@if (p.purok) { <span class="muted"> · {{ p.purok }}</span> }</td>
                  <td>{{ p.sex ?? 'Not recorded' }} · {{ p.age === null ? 'age not recorded' : p.age }}</td>
                  <td>@if (p.household) { {{ p.household }}@if (p.relationship) { <span class="muted"> · {{ p.relationship }}</span> } } @else { <span class="muted">None yet</span> }</td>
                  <td><span class="wrap" style="gap: var(--s-1)">@for (s of p.sectors; track s) { <span class="pill plain tone-green">{{ short(s) }}</span> }</span></td>
                  <td><span class="wrap" style="gap: var(--s-1); align-items: center">
                    @if (p.kind === 'resident') { <span [class]="'pill tone-' + tone(label(p))">{{ label(p) }}</span> }
                    @if (p.has_open_duplicate) { <span class="pill tone-rose dup" title="Flagged in Duplicate accounts">Possible duplicate</span> }
                    @if (p.life === 'deceased') { <span class="pill plain tone-slate">Deceased</span> }
                    @if (p.life === 'moved_out') { <span class="pill plain tone-slate">Moved out</span> }
                    @if (p.imported) { <span class="pill plain tone-slate" title="Brought in from a file">Imported</span> }
                  </span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of the registry" (prev)="list.prev()" (next)="list.next()" />
    </section>
    }
  `,
  styles: [
    LIST_STYLES,
    `.sel select { min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-sm); font: inherit; background: var(--white); font: inherit; }
     .note { margin: 0; color: var(--ink); } .nowrap { white-space: nowrap; } .note.err { color: var(--rose); }`,
  ],
})
export class LiveResidentRegistry {
  private readonly access = inject(AccessService);
  private readonly api = inject(RegistryApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc =
    'Everyone in the registry: residents with a resident number and the members of their households. Filter by sector, sex or age, and export the list.';
  protected readonly allowed = computed(
    () => !!this.access.signedIn() && canOpenSub(this.access.current(), 'residents', 'resident-registry'),
  );
  protected readonly statuses = ['Verified', 'Unverified', 'Rejected', 'Blocked'];
  protected readonly sectors = SECTOR_OPTIONS;
  protected readonly ages = AGE_OPTIONS;
  protected readonly kind = signal('');
  protected readonly status = signal('');
  protected readonly sector = signal('');
  protected readonly sex = signal('');
  protected readonly age = signal('');
  protected readonly life = signal('living');
  /** Historical imports: only what staff imported from a file (`?imported=true` from an import's summary). */
  protected readonly imported = signal(inject(ActivatedRoute, { optional: true })?.snapshot?.queryParamMap?.get('imported') === 'true');
  protected readonly canImport = computed(() => canImportResidents(this.access.current()));
  protected readonly canExport = computed(() => canExportRegistry(this.access.current()));
  protected readonly canAdd = computed(() => canAddResident(this.access.current()));
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  protected readonly counts = signal<{ residents: number; members: number } | null>(null);
  protected readonly busy = signal<'' | 'csv' | 'pdf'>('');
  protected readonly note = signal('');
  protected readonly noteErr = signal(false);

  private filters(): RegistryQuery {
    return {
      q: this.query() || undefined,
      kind: (this.kind() || undefined) as RegistryQuery['kind'],
      status: this.status() || undefined,
      sector: this.sector() || undefined,
      sex: this.sex() || undefined,
      age: this.age() || undefined,
      life: this.life(),
      imported: this.imported() ? 'true' : undefined,
      // The top bar's barangay filter is sent to the server; the server refuses a barangay outside the person's scope.
      barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
    };
  }

  protected readonly list = new RemoteList<RegistryPerson>(async (cursor) => {
    const actor = this.access.signedIn(),
      person = this.access.current();
    if (!actor || !canOpenSub(person, 'residents', 'resident-registry')) return { items: [], total: 0 };
    const page = Number(cursor ?? '1');
    const r = await this.api.people({ ...this.filters(), page, limit: 25 });
    if (actor !== this.access.signedIn() || person !== this.access.current()) return { items: [], total: 0 };
    this.counts.set(r.counts);
    return { items: r.items, total: r.total, next_cursor: page * 25 < r.total ? String(page + 1) : null };
  }, 25);

  private owner: ReturnType<AccessService['current']> | null = null;
  private actor: ReturnType<AccessService['signedIn']> | null = null;

  constructor() {
    effect(() => {
      this.query();
      this.kind();
      this.status();
      this.sector();
      this.sex();
      this.age();
      this.life();
      this.imported();
      this.access.scopeFilter();
      const person = this.access.current(),
        actor = this.access.signedIn();
      untracked(() => {
        if (this.owner !== person || this.actor !== actor) {
          this.owner = person;
          this.actor = actor;
          clearTimeout(this.timer);
          this.typed.set('');
          this.query.set('');
          this.list.items.set([]);
          this.list.total.set(null);
          this.list.error.set('');
          this.list.hasNext.set(false);
        }
        this.note.set('');
        void this.list.reload();
      });
    });
  }

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }

  protected async exportList(format: 'csv' | 'pdf') {
    this.busy.set(format);
    this.note.set('');
    try {
      const r = await this.api.exportList('people', format, this.filters());
      const name = fileNameOf(r.headers, `resident-registry.${format}`);
      saveBlob(r.blob, name);
      const rows = r.headers.get('x-export-rows');
      this.noteErr.set(false);
      this.note.set(`Downloaded ${name}${rows ? ` (${rows} ${rows === '1' ? 'person' : 'people'})` : ''}.`);
    } catch (e) {
      this.noteErr.set(true);
      this.note.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }

  protected readonly shown = computed(() => {
    const t = this.list.total(),
      c = this.counts();
    const f = this.access.scopeFilter();
    if (t === null) return '';
    const parts = [t + (t === 1 ? ' person' : ' people')];
    if (c)
      parts.push(
        `${c.residents} registered ${c.residents === 1 ? 'resident' : 'residents'}`,
        `${c.members} household ${c.members === 1 ? 'member' : 'members'}`,
      );
    return parts.join(' · ') + (f === 'ALL' ? '' : ' in Brgy. ' + f);
  });
  protected readonly emptyText = computed(() =>
    this.query() ||
    this.kind() ||
    this.status() ||
    this.sector() ||
    this.sex() ||
    this.age() ||
    this.life() !== 'living' ||
    this.imported() ||
    this.access.scopeFilter() !== 'ALL'
      ? 'No one matches these filters.'
      : 'No one is in the registry for your barangays yet.',
  );
  protected initialsOf = initials;
  protected short = (s: string) => SECTOR_SHORT[s] ?? s;
  protected tone = (s: string) => statusTone(s);
  /** As the old list: Blocked, Verified, Info requested, else the stored label (Pending Review, Resubmitted …). */
  protected label(p: RegistryPerson) {
    return p.status === 'Blocked'
      ? 'Blocked'
      : p.status === 'Verified'
        ? 'Verified'
        : p.info_requested
          ? 'Info requested'
          : p.stored_status || p.status;
  }
  protected link(p: RegistryPerson): string[] | null {
    if (p.kind === 'resident' && p.account_id) return ['/residents/resident', p.account_id];
    if (p.household_id) return ['/residents/household', p.household_id];
    return null;
  }
}
