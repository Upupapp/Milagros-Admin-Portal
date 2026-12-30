import { Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import { CasualtyListKept, CentreTeams, DisastersApi, MAX_TEAM, TeamChange, TeamMember } from '../../core/disasters-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { BannerFigure, PageFrame } from '../page-frame';
import { disasterViews, wholeMunicipality } from './disasters';
import { fileNameOf, saveBlob } from './export-buttons';
import { ListState } from './live-bits';
import { dayTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { exportFileName } from '../../core/file-names';
import { WhoCanNote } from './who-can';

type Row = CentreTeams['centres'][number];
const empty = (): string[] => Array.from({ length: MAX_TEAM }, () => '');
/** A center's saved team as the form's slots: the leader first, then the members. */
function savedSlots(c: Row | null | undefined): string[] {
  const d = empty(),
    t = c?.team;
  if (!t) return d;
  d[0] = t.members.find((m) => m.role === 'leader')?.person_id ?? '';
  t.members.filter((m) => m.role !== 'leader').forEach((m, i) => (d[i + 1] = m.person_id));
  return d;
}

/**
 * Sakuna step 4 (Kim, 19 Nov 2026; Sakuna restructure Option A, mockup A5): a disaster's evacuation centre teams
 * (`/sakuna/disasters/:id/teams`). Each centre gets a team fresh for this disaster: one team leader and up to four
 * members, chosen from the staff accounts (barangay volunteers may come later). An officer is on one centre at a time.
 * Every change is kept in the team's history. The personnel report lists every centre with its leader and members.
 * Staff who manage disasters assign; everyone who can open the page reads and exports.
 */
@Component({
  selector: 'app-centre-teams',
  imports: [WhoCanNote, PageFrame, BoardTabs, Icon, ListState],
  template: `
    <app-page-frame [tab]="tab" active="disasters" title="Center teams" [board]="true" [live]="true" icon="users" [figures]="figures()" [desc]="desc()">
      @if (data()) { <button inBanner type="button" class="btn light" [disabled]="exporting()" (click)="exportReport()"><app-icon name="download" [size]="16" />Export personnel report</button> }
    </app-page-frame>
    <app-board-tabs label="Disaster views" [tabs]="views()" selected="teams" />
    @if (note()) { <p class="note" role="status">{{ note() }}</p> }
    <app-list-state [loading]="busy()" [error]="error()" [count]="data()?.centres?.length ?? 0" what="centers" empty="No evacuation centers in your barangays." (retry)="load()" />
    @if (data(); as d) {
      @if (d.centres.length) {
        <div class="bsplit" [class.few]="d.centres.length < (d.can_assign ? 5 : 10)">
          <section class="bcard rise d1" aria-labelledby="ct-list-h">
            <div class="bhead"><h2 id="ct-list-h">Centers</h2><span class="bnote">{{ withTeam() }} of {{ d.centres.length }} have a team</span></div>
            <ul class="clist">@for (c of d.centres; track c.centre.id) {
              <li><button type="button" [class.on]="c.centre.id === pickedId()" [attr.aria-pressed]="c.centre.id === pickedId()" (click)="pick(c.centre.id)">
                <span class="cn">{{ c.centre.name }}</span>
                <span class="cs">{{ c.centre.barangay }} · {{ c.centre.status }}@if (unsavedIds().has(c.centre.id)) { <span class="ns"> · not saved yet</span> }</span>
                <span [class]="'tag ' + tone(c)">{{ summary(c) }}</span>
              </button></li>
            }</ul>
          </section>
          <aside class="bcard bpanel rise d2" aria-labelledby="ct-team-h">
            @if (picked(); as c) {
              <div class="bhead"><div><h2 id="ct-team-h">{{ c.centre.name }}</h2><p class="bnote">{{ c.centre.barangay }} · one team leader and up to {{ max - 1 }} members</p></div></div>
              @if (d.can_assign) {
                <form class="slots" (submit)="$event.preventDefault(); save()">
                  @for (s of slots; track s) {
                    <label [class]="'slot' + (s === 0 ? ' lead' : '')"><span class="role">{{ s === 0 ? 'Team leader' : 'Member ' + s }}</span>
                      <select [id]="'ct-slot-' + s" (change)="setSlot(s, $any($event.target).value)">
                        <option value="" [selected]="!draft()[s]">{{ s === 0 ? 'Choose the team leader' : 'No one' }}</option>
                        @for (p of d.staff; track p.person_id) {
                          <option [value]="p.person_id" [selected]="draft()[s] === p.person_id" [disabled]="!!elsewhere()[p.person_id] || (draft().includes(p.person_id) && draft()[s] !== p.person_id)">{{ p.name }}{{ p.title ? ' · ' + p.title : '' }}{{ elsewhere()[p.person_id] ? ' (' + elsewhere()[p.person_id] + ')' : '' }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (problem()) { <p class="hint" role="status">{{ problem() }}</p> }
                  @if (saveError()) { <p class="note bad" role="alert">{{ saveError() }}</p> }
                  @if (othersUnsaved(); as o) { <p class="hint" role="status">Also not saved yet: {{ o }}. Open each one to save it.</p> }
                  <div class="bfoot"><button type="submit" class="btn primary" [disabled]="saving() || !changed() || blocked()">Save team</button></div>
                </form>
              } @else {
                @if (c.team?.members?.length) {
                  <ul class="members">@for (m of c.team!.members; track m.person_id) {
                    <li [class.lead]="m.role === 'leader'"><span class="role">{{ m.role === 'leader' ? 'Team leader' : 'Member' }}</span><span>{{ m.name }} @if (m.title) { <span class="t"> · {{ m.title }}</span> }</span></li>
                  }</ul>
                } @else { <p class="bempty">No team yet for this center.</p> }
                @if (d.disaster.state === 'completed') { <p class="bnote">This disaster is completed, so its teams can no longer change.</p> }
                @else { <app-who-can tab="sakuna" item="Reports & executive" action="Manage disasters" lead="You can’t choose the team yourself." verb="choose it" orElse="the MDRRMO head or a Super Admin" /> }
              }
              @if (history().length) {
                <h3 class="sub">History</h3>
                <ul class="hist">@for (h of history(); track h.id) {
                  <li><span class="when">{{ short(h.recorded_at) }}</span><span>{{ h.by }}: {{ describe(h) }}</span></li>
                }</ul>
              } @else { <p class="bnote">History: no changes yet.</p> }
            } @else { <p class="bempty">Choose a center to see its team.</p> }
          </aside>
        </div>
      }
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .clist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .few .clist { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); }
    .clist button { width: 100%; text-align: left; border: 1px solid var(--line); background: var(--white); border-radius: var(--r-md); padding: var(--s-2) var(--s-3);
      display: grid; grid-template-columns: 1fr auto; gap: var(--s-0) var(--s-2); font: inherit; color: var(--ink); cursor: pointer; }
    .clist button.on { border-color: var(--brand); background: var(--brand-wash); }
    .clist .cn { font-weight: 600; overflow-wrap: anywhere; } .clist .cs { grid-column: 1; font-size: var(--fs-xs); color: var(--muted); }
    .clist .tag { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
    .clist .ns { color: var(--gold-800); font-weight: 500; }
    .slots { display: flex; flex-direction: column; gap: var(--s-2); }
    .slot { display: grid; grid-template-columns: 7rem 1fr; gap: var(--s-2); align-items: center; border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--s-2); }
    .slot.lead { border-color: var(--brand-300); background: var(--brand-50); }
    .slot .role, .members .role { font-size: var(--fs-xs); font-weight: 600; color: var(--muted); } .slot.lead .role, .members .lead .role { color: var(--brand-700); }
    .slot select { min-height: var(--ctl); padding: 0 var(--s-2); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); font: inherit; color: var(--ink); min-width: 0; width: 100%; }
    .members, .hist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .members li { display: grid; grid-template-columns: 7rem 1fr; gap: var(--s-2); padding: var(--s-2); border: 1px solid var(--line); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .members .lead { border-color: var(--brand-300); background: var(--brand-50); } .members .t { color: var(--muted); }
    .hist li { display: grid; grid-template-columns: 7.5rem 1fr; gap: var(--s-2); font-size: var(--fs-xs); color: var(--text); } .hist .when { color: var(--muted); }
    .hint { margin: 0; font-size: var(--fs-xs); color: var(--muted); background: var(--slate-50); border-radius: var(--r-md); padding: var(--s-1) var(--s-2); }
    h3.sub { margin: var(--s-3) 0 0; font-size: var(--fs-md); }
    @media (max-width: 480px) { .slot, .members li { grid-template-columns: 1fr; } }
  `,
})
export class CentreTeamsPage {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(DisastersApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly max = MAX_TEAM;
  protected readonly slots = Array.from({ length: MAX_TEAM }, (_, i) => i);
  protected readonly short = dayTime;
  protected readonly id = signal('');
  protected readonly data = signal<CentreTeams | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly pickedId = signal('');
  /**
   * FI-52 (24 Dec 2026): the choices made on each center and not saved yet, with the team version they started from. They
   * stay while another center is open, so teams for several centers can be set before landfall without losing any.
   */
  protected readonly drafts = signal<Readonly<Record<string, { slots: string[]; version: number }>>>({});
  protected readonly history = signal<TeamChange[]>([]);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');
  protected readonly exporting = signal(false);
  protected readonly note = signal('');
  private epoch = 0;

  private readonly casualtyList = inject(CasualtyListKept);
  protected readonly views = computed(() =>
    disasterViews(
      this.id(),
      (slug) => canOpenSub(this.access.current(), 'sakuna', slug),
      null,
      undefined,
      wholeMunicipality(this.access.current()),
      this.casualtyList.here(),
    ),
  );
  protected readonly desc = computed(() => (this.data() ? this.data()!.disaster.name + ' · a team for each evacuation center' : ''));
  protected readonly picked = computed(() => this.data()?.centres.find((c) => c.centre.id === this.pickedId()) ?? null);
  protected readonly withTeam = computed(() => (this.data()?.centres ?? []).filter((c) => c.team?.members.length).length);
  protected readonly figures = computed<BannerFigure[]>(() => {
    // 30 Dec 2026: "0 of 0 centers with a team" and "0 officers" stood there when the teams could not be read.
    if (!this.data())
      return [
        { value: '…', label: 'centers with a team' },
        { value: '…', label: 'officers assigned' },
        { value: '…', label: 'centers without a team leader' },
      ];
    const cs = this.data()?.centres ?? [];
    const leaderless = cs.filter((c) => c.team?.members.length && !c.team.members.some((m) => m.role === 'leader')).length;
    return [
      { value: `${this.withTeam()} of ${cs.length}`, label: 'centers with a team' },
      { value: String(cs.reduce((n, c) => n + (c.team?.members.length ?? 0), 0)), label: 'officers assigned' },
      {
        value: String(cs.filter((c) => !c.team?.members.length).length + leaderless),
        label: 'centers without a team leader',
        ...(cs.length - this.withTeam() ? { tone: 'warning' as const } : {}),
      },
    ];
  });
  /**
   * Officers already on another centre's team for this disaster, or chosen there and not saved yet (FI-52): person →
   * "at <centre>" or "chosen for <centre>, not saved".
   */
  protected readonly elsewhere = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const c of this.data()?.centres ?? []) {
      if (c.centre.id === this.pickedId()) continue;
      const draft = this.unsavedOf(c);
      if (draft) for (const p of draft.filter(Boolean)) out[p] = 'chosen for ' + c.centre.name + ', not saved';
      else for (const m of c.team?.members ?? []) out[m.person_id] = 'at ' + c.centre.name;
    }
    return out;
  });
  private readonly current = computed(() => savedSlots(this.picked()));
  /** What the open center's slots hold: its unsaved choices, else its saved team. */
  protected readonly draft = computed(() => this.drafts()[this.pickedId()]?.slots ?? this.current());
  protected readonly changed = computed(() => JSON.stringify(this.draft()) !== JSON.stringify(this.current()));
  /** A center's unsaved choices, or null when it has none (or they match what is saved now). */
  private unsavedOf(c: Row): string[] | null {
    const d = this.drafts()[c.centre.id];
    return d && JSON.stringify(d.slots) !== JSON.stringify(savedSlots(c)) ? d.slots : null;
  }
  protected readonly unsaved = computed(() => (this.data()?.centres ?? []).filter((c) => !!this.unsavedOf(c)));
  protected readonly unsavedIds = computed(() => new Set(this.unsaved().map((c) => c.centre.id)));
  /** The other centers with unsaved choices, named under Save team so none is forgotten. */
  protected readonly othersUnsaved = computed(() =>
    this.unsaved()
      .filter((c) => c.centre.id !== this.pickedId())
      .map((c) => c.centre.name)
      .join(', '),
  );
  protected readonly problem = computed(() => {
    const d = this.draft(),
      any = d.some(Boolean);
    if (!any)
      return this.picked()?.team?.members.length ? 'Saving with no one removes this center’s team.' : 'Choose the team leader first.';
    if (!d[0]) return 'Choose a team leader. Every team needs one.';
    return '';
  });

  /** Saving is refused without a leader, or with no one when there is no team to remove. */
  protected readonly blocked = computed(() => {
    const d = this.draft();
    return d.some(Boolean) ? !d[0] : !this.picked()?.team?.members.length;
  });

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        this.id.set(p.get('id') ?? '');
        void this.load();
      });
  }

  protected tone(c: Row) {
    return !c.team?.members.length ? 'tone-slate' : c.team.members.some((m) => m.role === 'leader') ? 'tone-green' : 'tone-gold';
  }
  protected summary(c: Row) {
    const n = c.team?.members.length ?? 0;
    return !n ? 'No team yet' : `Team ${n} of ${MAX_TEAM}` + (c.team!.members.some((m) => m.role === 'leader') ? '' : ' · no leader');
  }
  protected describe(h: TeamChange) {
    const names = (ms: TeamMember[]) => ms.map((m) => (m.role === 'leader' ? m.name + ' (leader)' : m.name)).join(', ');
    if (!h.after.length) return 'removed the team (' + names(h.before) + ')';
    return (h.before.length ? 'changed the team to ' : 'set the team: ') + names(h.after);
  }

  async load() {
    const epoch = ++this.epoch;
    if (!this.id()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const d = await this.api.teams(this.id());
      if (epoch !== this.epoch) return;
      this.data.set(d);
      if (!d.centres.some((c) => c.centre.id === this.pickedId())) this.pickedId.set(d.centres[0]?.centre.id ?? '');
      void this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch) this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private async loadHistory() {
    const centre = this.pickedId();
    if (!centre) {
      this.history.set([]);
      return;
    }
    try {
      const r = await this.api.teamHistory(this.id(), centre);
      if (centre === this.pickedId()) this.history.set(r.items);
    } catch {
      this.history.set([]);
    }
  }
  /** Team choices made here and not saved yet, on any center (live test D8.3, D8.10; FI-52). */
  // A save in progress for one center doesn't hide the other centers' unsaved choices (FI-52).
  readonly dirty = () => !!this.data()?.can_assign && this.unsaved().length > 0;
  /** What the leave question says: whose teams would be lost. */
  private unsavedWords() {
    const names = this.unsaved().map((c) => c.centre.name);
    return names.length === 1
      ? 'The team you chose for ' + names[0] + ' isn’t saved. Leave this page and discard it?'
      : 'The teams you chose for ' +
          names.slice(0, -1).join(', ') +
          ' and ' +
          names.at(-1) +
          ' aren’t saved. Leave this page and discard them?';
  }
  /** Leaving with an unsaved team asks first (the route's canDeactivate, as on Add resident). */
  leave(): boolean {
    return !this.dirty() || confirm(this.unsavedWords());
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.dirty()) e.preventDefault();
  }
  protected pick(id: string) {
    if (id === this.pickedId()) return;
    // D8.3, FI-52: opening another center keeps the choices made on this one; they are there when it is opened again.
    this.pickedId.set(id);
    this.saveError.set('');
    void this.loadHistory();
  }
  protected setSlot(i: number, v: string) {
    const c = this.picked();
    if (!c) return;
    const slots = this.draft().map((x, j) => (j === i ? v : x)),
      base = this.drafts()[c.centre.id]?.version ?? c.team?.version ?? 0;
    this.drafts.update((all) => {
      const { [c.centre.id]: _old, ...rest } = all;
      return JSON.stringify(slots) === JSON.stringify(this.current()) ? rest : { ...rest, [c.centre.id]: { slots, version: base } };
    });
  }
  protected async save() {
    const c = this.picked();
    if (!c || this.saving() || this.blocked()) return;
    this.saving.set(true);
    this.saveError.set('');
    const d = this.draft(),
      // The version the choices started from: a team someone else changed meanwhile is refused, not overwritten.
      version = this.drafts()[c.centre.id]?.version ?? c.team?.version ?? 0;
    const members = d
      .map((p, i) => ({ person_id: p, role: i === 0 ? ('leader' as const) : ('member' as const) }))
      .filter((m) => m.person_id);
    try {
      await this.api.setTeam(this.id(), c.centre.id, { expected_version: version, members });
      this.drafts.update((all) => {
        const { [c.centre.id]: _saved, ...rest } = all;
        return rest;
      });
      this.note.set('Team saved for ' + c.centre.name + '.');
      this.toasts.success(this.note());
      await this.load();
    } catch (e) {
      this.saveError.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  protected async exportReport() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.note.set('');
    try {
      const r = await this.api.exportTeams(this.id());
      const name = fileNameOf(r.headers, exportFileName('center-teams', 'csv'));
      saveBlob(r.blob, name);
      this.note.set('Downloaded ' + name + '.');
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.note.set(describeError(e));
    } finally {
      this.exporting.set(false);
    }
  }
}
