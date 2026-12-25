import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { isVersionConflict } from '../../core/content-api';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { timeOfDay } from '../../core/dates';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export interface HoursDay {
  day: string;
  open: string | null;
  close: string | null;
  closed?: boolean;
  label?: string;
}
export type Schedule = 'standard' | 'five_day';
/** `GET /staff/directory/hours`; v1.1.5 adds each week's `versions` (sent back as `expected_version`). */
export type Hours = Record<Schedule, HoursDay[]> & { versions?: Partial<Record<Schedule, number>> };
const SCHEDULES: { key: Schedule; name: string; hint: string }[] = [
  { key: 'standard', name: '4-day work week', hint: 'Used by every office that is not open five days a week.' },
  { key: 'five_day', name: '5-day work week', hint: 'Used by the offices marked "Open five days a week" in Offices & heads.' },
];
const sameDays = (a: HoursDay[] | undefined, b: HoursDay[] | undefined) =>
  JSON.stringify((a ?? []).map((d) => [d.day, d.open, d.close])) === JSON.stringify((b ?? []).map((d) => [d.day, d.open, d.close]));

/**
 * Directory › Office hours (API mode): `GET /staff/directory/hours`, `PUT /staff/directory/hours/:schedule {days}`.
 * There is no version on hours, so the page reads them again just before saving and stops with the yellow warning
 * (and Updated tags on the days that changed) when someone else saved first.
 */
@Component({
  selector: 'app-live-hours',
  imports: [PageFrame, ListState],
  template: `
    <app-page-frame [tab]="tab" active="office-hours" title="Office hours" desc="When offices are open." [live]="true" />
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="hours() ? 2 : 0" what="schedules" empty="No office hours are set." (retry)="load()" />
    @if (hours(); as h) {
      <div class="cards">
        @for (s of schedules; track s.key) {
          <section class="card stack rise" style="gap: var(--s-2)" [attr.aria-label]="s.name">
            <h2>{{ s.name }}</h2>
            <p class="muted">{{ s.hint }}</p>
            @if (editing() === s.key) {
              <fieldset class="edit"><legend class="sr-only">Hours for each day</legend>
                <div class="day head" aria-hidden="true"><span>Day</span><span>Opens</span><span>Closes</span></div>
                @for (d of draft(); track d.day; let i = $index) {
                  <div class="day">
                    <label class="opt"><input type="checkbox" [checked]="d.open !== null" (change)="toggle(i, $any($event.target).checked)" /> {{ d.day }}</label>
                    @if (d.open !== null) {
                      <input type="time" class="time" [value]="d.open" [attr.aria-label]="d.day + ' opens'" (input)="setTime(i, 'open', $any($event.target).value)" />
                      <input type="time" class="time" [value]="d.close" [attr.aria-label]="d.day + ' closes'" (input)="setTime(i, 'close', $any($event.target).value)" />
                    } @else { <span class="muted closed">Closed</span> }
                  </div>
                }
              </fieldset>
              @if (draftProblem()) { <p class="muted" role="status">{{ draftProblem() }}</p> }
              <div class="wrap" style="gap: var(--s-2)">
                <button type="button" class="btn primary" [disabled]="busy() || !!draftProblem()" (click)="save(s.key)">{{ busy() ? 'Saving…' : 'Save hours' }}</button>
                <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
              </div>
            } @else {
              <dl class="kv">
                @for (d of h[s.key]; track d.day) { <div><dt>{{ d.day }}</dt><dd>{{ label(d) }}@if (updated().has(s.key + ':' + d.day)) { <span class="pill tone-gold upd">Updated</span> }</dd></div> }
              </dl>
              @if (canEdit()) { <button type="button" class="btn small" style="align-self: flex-start" [disabled]="busy()" (click)="open(s.key)">Change hours</button> }
              @else { <p class="muted">Changing hours needs the Edit action on Office hours.</p> }
            }
          </section>
        }
      </div>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: var(--s-3); }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .upd { margin-left: var(--s-1); }
    .edit { display: flex; flex-direction: column; gap: var(--s-2); border: 0; padding: 0; margin: 0; }
    .day { display: grid; grid-template-columns: 116px minmax(0, 1fr) minmax(0, 1fr); gap: var(--s-2); align-items: center; }
    .day.head span { font-size: var(--fs-xs); color: var(--slate); } .day .closed { grid-column: 2 / span 2; font-size: var(--fs-sm); }
    .time { width: 100%; min-width: 0; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); min-height: var(--ctl); } input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--brand); }
  `,
})
export class LiveHours {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('directory')!;
  protected readonly schedules = SCHEDULES;
  protected readonly hours = signal<Hours | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly updated = signal<ReadonlySet<string>>(new Set());
  protected readonly busy = signal(false);
  protected readonly editing = signal<Schedule | null>(null);
  protected readonly draft = signal<HoursDay[]>([]);
  protected readonly canEdit = computed(() => {
    const me = this.access.current();
    return !!me && (me.superAdmin || can(me, 'directory', 'Office hours', 'Edit'));
  });
  protected readonly draftProblem = computed(() => {
    const bad = this.draft().find((d) => d.open !== null && !(d.open && d.close && d.open < d.close));
    return bad ? `${bad.day}: the closing time must be after the opening time.` : '';
  });

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      this.hours.set(await this.api.get<Hours>('/staff/directory/hours'));
    } catch (e) {
      this.hours.set(null);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected label(d: HoursDay) {
    return (
      d.label ?? (d.open && d.close ? timeOfDay('2000-01-01T' + d.open) + ' – ' + timeOfDay('2000-01-01T' + d.close) : 'No office hours')
    );
  }
  protected open(key: Schedule) {
    this.clear();
    this.draft.set(
      DAYS.map((day) => {
        const d = this.hours()?.[key].find((x) => x.day === day);
        return { day, open: d?.open ?? null, close: d?.close ?? null };
      }),
    );
    this.editing.set(key);
  }
  protected toggle(i: number, on: boolean) {
    this.draft.update((all) => all.map((d, j) => (j === i ? { ...d, open: on ? '08:00' : null, close: on ? '17:00' : null } : d)));
  }
  protected setTime(i: number, which: 'open' | 'close', v: string) {
    this.draft.update((all) => all.map((d, j) => (j === i ? { ...d, [which]: v } : d)));
  }
  private clear() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    this.updated.set(new Set());
  }

  protected async save(key: Schedule) {
    const seen = this.hours()?.[key];
    const version = this.hours()?.versions?.[key];
    this.busy.set(true);
    this.clear();
    try {
      // v1.1.5: the week's version goes with the PUT; a 409 VERSION_CONFLICT means someone else saved first.
      const body = {
        days: this.draft().map((d) => ({ day: d.day, open: d.open, close: d.open === null ? null : d.close })),
        ...(typeof version === 'number' ? { expected_version: version } : {}),
      };
      const r = await this.api.put<Week>('/staff/directory/hours/' + key, body);
      this.hours.update((h) => (h ? { ...h, [key]: r.days, versions: { ...h.versions, [key]: r.version } } : h));
      this.editing.set(null);
      this.notice.set('Office hours saved. The app shows them straight away.');
      this.toasts.success('Office hours saved.');
    } catch (e) {
      if (isVersionConflict(e)) {
        const now = await this.api.get<Week>('/staff/directory/hours/' + key).catch(() => null);
        if (now) this.hours.update((h) => (h ? { ...h, [key]: now.days, versions: { ...h.versions, [key]: now.version } } : h));
        this.editing.set(null);
        this.updated.set(
          new Set(
            (now?.days ?? [])
              .filter(
                (d) =>
                  !sameDays(
                    [d],
                    seen?.filter((x) => x.day === d.day),
                  ),
              )
              .map((d) => key + ':' + d.day),
          ),
        );
        this.conflict.set(
          'Someone else changed these hours while you had them open. Their hours are shown with the changed days tagged Updated; check them and try again.',
        );
      } else this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}

/** One schedule from `GET`/`PUT /staff/directory/hours/:schedule` (v1.1.5), with its week version. */
interface Week {
  schedule: string;
  days: HoursDay[];
  version: number;
}

export interface Branding {
  app_name: string;
  brand_line: string;
  primary_color: string;
  seal_file_id: string | null;
  seal_approved: boolean;
}
/** The official Milagros seal shipped with the portal (downscaled only); used while no seal file is set. */
const DEFAULT_SEAL = 'img/seal.png';

/**
 * System settings › Branding (API mode): `GET`/`PUT /staff/settings/branding`. The seal is locked to the LGU's
 * official file (Paul): no picker, no upload, `seal_file_id` is never sent. No version on settings: the page re-reads
 * before saving.
 */
@Component({
  selector: 'app-live-branding',
  imports: [PageFrame, ListState],
  template: `
    <app-page-frame [tab]="tab" active="branding" title="Branding" desc="The app name, color and seal residents see." [live]="true" />
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="b() ? 1 : 0" what="settings" empty="Branding is not set." (retry)="load()" />
    @if (b(); as v) {
      <section class="card stack rise brand" aria-label="Branding">
        <div class="seal">
          <img [src]="defaultSeal" alt="Official seal of the Municipality of Milagros" width="120" height="120" />
          <span class="muted">The official seal of the Municipality of Milagros.</span>
        </div>
        <!-- Full width, seal on the left and the details on the right (owner, 11 Dec 2026: 5A). -->
        <div class="bbody stack">
        @if (!editing()) {
          <dl class="kv">
            <div><dt>App name</dt><dd>{{ v.app_name }}@if (updated().has('app_name')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Line under the name</dt><dd>{{ v.brand_line || 'None' }}@if (updated().has('brand_line')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Main color</dt><dd><span class="swatch" [style.background]="v.primary_color"></span>{{ v.primary_color }}@if (updated().has('primary_color')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Seal</dt><dd>Official seal (locked)</dd></div>
          </dl>
          @if (canEdit()) { <button type="button" class="btn small" style="align-self: flex-start" (click)="open()">Edit branding</button> }
          @else { <p class="muted">Changing branding needs the Edit action on Branding.</p> }
        } @else {
          <label class="field">App name<span class="req-mark" aria-hidden="true">*</span><input type="text" aria-required="true" maxlength="40" [value]="name()" (input)="name.set($any($event.target).value)" /></label>
          <label class="field">Line under the name<input type="text" maxlength="120" [value]="line()" (input)="line.set($any($event.target).value)" /></label>
          <div class="field">
            <label for="brand-colour">Main color<span class="req-mark" aria-hidden="true">*</span></label>
            <div class="colour">
              <input type="color" [value]="validColor()" (input)="color.set($any($event.target).value.toUpperCase())" aria-label="Pick the main color" />
              <input id="brand-colour" type="text" aria-required="true" maxlength="7" [value]="color()" (input)="color.set($any($event.target).value)" placeholder="#1D4ED8" />
            </div>
          </div>
          <dl class="kv"><div><dt>Seal</dt><dd>Official seal (locked)<span class="muted note1">Only the LGU's official seal file is used; it cannot be changed here.</span></dd></div></dl>
          @if (formProblem()) { <p class="muted" role="status">{{ formProblem() }}</p> }
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" [disabled]="busy() || !!formProblem()" (click)="save()">{{ busy() ? 'Saving…' : 'Save branding' }}</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(false)">Cancel</button>
          </div>
        }
        </div>
      </section>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .brand { flex-direction: row; flex-wrap: wrap; align-items: flex-start; gap: var(--s-3) var(--s-5); }
    .seal { display: flex; flex-direction: column; align-items: center; gap: var(--s-2); flex: 0 0 auto; max-width: 12rem; text-align: center; } .seal app-content-thumb, .seal img { width: 120px; flex: none; }
    .bbody { flex: 1 1 20rem; min-width: 0; gap: var(--s-3); }
    .colour { display: flex; gap: var(--s-2); align-items: center; } .colour input[type=color] { flex: none; width: var(--ctl); height: var(--ctl); padding: 0; border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); cursor: pointer; }
    .note1 { display: block; font-size: var(--fs-xs); }
    .swatch { display: inline-block; width: 14px; height: 14px; border-radius: var(--r-sm); border: 1px solid var(--line); margin-right: var(--s-1); vertical-align: -2px; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .upd { margin-left: var(--s-1); }
  `,
})
export class LiveBranding {
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('settings')!;
  protected readonly defaultSeal = DEFAULT_SEAL;
  protected readonly b = signal<Branding | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly updated = signal<ReadonlySet<string>>(new Set());
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly name = signal('');
  protected readonly line = signal('');
  protected readonly color = signal('');
  protected readonly canEdit = computed(() => {
    const me = this.access.current();
    return !!me && (me.superAdmin || can(me, 'settings', 'Branding', 'Edit'));
  });
  protected readonly validColor = computed(() => (/^#[0-9a-fA-F]{6}$/.test(this.color().trim()) ? this.color().trim() : '#1D4ED8'));
  protected readonly formProblem = computed(() => {
    if (this.name().trim().length < 2) return 'The app name needs at least 2 characters.';
    if (!/^#[0-9a-fA-F]{6}$/.test(this.color().trim())) return 'Write the color as # and six letters or digits, for example #1D4ED8.';
    return '';
  });

  constructor() {
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      this.b.set(await this.api.get<Branding>('/staff/settings/branding'));
    } catch (e) {
      this.b.set(null);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected open() {
    const v = this.b()!;
    this.clear();
    this.name.set(v.app_name);
    this.line.set(v.brand_line);
    this.color.set(v.primary_color);
    this.editing.set(true);
  }
  private clear() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    this.updated.set(new Set());
  }

  protected async save() {
    const seen = this.b()!;
    this.busy.set(true);
    this.clear();
    try {
      const now = await this.api.get<Branding>('/staff/settings/branding');
      const keys = (['app_name', 'brand_line', 'primary_color'] as const).filter((k) => now[k] !== seen[k]);
      if (keys.length) {
        this.b.set(now);
        this.editing.set(false);
        this.updated.set(new Set(keys));
        this.conflict.set(
          'Someone else changed the branding while you had it open. Their version is shown with the changes tagged Updated; check it and try again.',
        );
        return;
      }
      const body: Record<string, unknown> = {
        app_name: this.name().trim(),
        brand_line: this.line().trim(),
        primary_color: this.color().trim().toUpperCase(),
      };
      // The seal is locked to the LGU's official file: seal_file_id is never sent and nothing is uploaded.
      this.b.set(await this.api.put<Branding>('/staff/settings/branding', body));
      this.editing.set(false);
      this.notice.set('Branding saved.');
      this.toasts.success('Branding saved.');
    } catch (e) {
      this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
