import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { ContentImages } from '../../core/content-image';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { ContentThumb } from './content-thumb';
import { FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export interface HoursDay { day: string; open: string | null; close: string | null; closed?: boolean; label?: string }
export type Hours = Record<'standard' | 'five_day', HoursDay[]>;
export const SCHEDULES: { key: keyof Hours; name: string; hint: string }[] = [
  { key: 'standard', name: '4-day work week', hint: 'The schedule offices use now (Monday to Thursday).' },
  { key: 'five_day', name: '5-day work week', hint: 'Used when the LGU goes back to five days.' },
];
const sameDays = (a: HoursDay[] | undefined, b: HoursDay[] | undefined) => JSON.stringify((a ?? []).map((d) => [d.day, d.open, d.close])) === JSON.stringify((b ?? []).map((d) => [d.day, d.open, d.close]));

/**
 * Directory › Office hours (API mode): `GET /staff/directory/hours`, `PUT /staff/directory/hours/:schedule {days}`.
 * There is no version on hours, so the page reads them again just before saving and stops with the yellow warning
 * (and Updated tags on the days that changed) when someone else saved first.
 */
@Component({
  selector: 'app-live-hours',
  imports: [PageFrame, ListState],
  template: `
    <app-page-frame [tab]="tab" active="office-hours" title="Office hours" desc="When offices are open, as residents see it in the app directory." [live]="true" />
    @if (notice()) { <div class="notice ok" role="status">{{ notice() }}</div> }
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
                @for (d of draft(); track d.day; let i = $index) {
                  <div class="day">
                    <label class="opt"><input type="checkbox" [checked]="d.open !== null" (change)="toggle(i, $any($event.target).checked)" /> {{ d.day }}</label>
                    @if (d.open !== null) {
                      <label class="field">Opens<input type="time" [value]="d.open" (input)="setTime(i, 'open', $any($event.target).value)" /></label>
                      <label class="field">Closes<input type="time" [value]="d.close" (input)="setTime(i, 'close', $any($event.target).value)" /></label>
                    } @else { <span class="muted">Closed</span> }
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
  styles: LIST_STYLES + FIELD_STYLES + `
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: var(--s-3); }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .upd { margin-left: var(--s-1); }
    .edit { display: flex; flex-direction: column; gap: var(--s-2); border: 0; padding: 0; margin: 0; }
    .day { display: grid; grid-template-columns: 130px 1fr 1fr; gap: var(--s-2); align-items: end; }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); min-height: var(--ctl); } input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--blue); }
  `,
})
export class LiveHours {
  private readonly api = inject(ApiClient);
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
  protected readonly editing = signal<keyof Hours | null>(null);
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
    return d.label ?? (d.open && d.close ? d.open + ' – ' + d.close : 'No office hours');
  }
  protected open(key: keyof Hours) {
    this.clear();
    this.draft.set(DAYS.map((day) => {
      const d = this.hours()?.[key].find((x) => x.day === day);
      return { day, open: d?.open ?? null, close: d?.close ?? null };
    }));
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

  protected async save(key: keyof Hours) {
    const seen = this.hours()?.[key];
    this.busy.set(true);
    this.clear();
    try {
      const now = await this.api.get<Hours>('/staff/directory/hours');
      if (!sameDays(seen, now[key])) {
        this.hours.set(now);
        this.editing.set(null);
        this.updated.set(new Set(now[key].filter((d) => !sameDays([d], seen?.filter((x) => x.day === d.day))).map((d) => key + ':' + d.day)));
        this.conflict.set('Someone else changed these hours while you had them open. Their hours are shown with the changed days tagged Updated; check them and try again.');
        return;
      }
      const r = await this.api.put<{ schedule: string; days: HoursDay[] }>('/staff/directory/hours/' + key, { days: this.draft().map((d) => ({ day: d.day, open: d.open, close: d.open === null ? null : d.close })) });
      this.hours.set({ ...now, [key]: r.days });
      this.editing.set(null);
      this.notice.set('Office hours saved. The app shows them straight away.');
    } catch (e) {
      this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}

export interface Branding { app_name: string; brand_line: string; primary_color: string; seal_file_id: string | null; seal_approved: boolean }
/** The official Milagros seal shipped with the portal (downscaled only); used while no seal file is set. */
export const DEFAULT_SEAL = 'img/seal.png';

/**
 * System settings › Branding (API mode): `GET`/`PUT /staff/settings/branding`. The seal uploads with purpose
 * `portrait` (v1.1.4: no ratio check, unlike `banner`). No version on settings: the page re-reads before saving.
 */
@Component({
  selector: 'app-live-branding',
  imports: [PageFrame, ListState, ContentThumb],
  template: `
    <app-page-frame [tab]="tab" active="branding" title="Branding" desc="The app name, the line under it, the main colour and the seal residents see." [live]="true" />
    @if (notice()) { <div class="notice ok" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="b() ? 1 : 0" what="settings" empty="Branding is not set." (retry)="load()" />
    @if (b(); as v) {
      <section class="card stack rise brand" aria-label="Branding">
        <div class="seal">
          @if (shownSeal(); as id) { <app-content-thumb [fileId]="id" ratio="1 / 1" [big]="true" alt="Seal" /> }
          @else { <img [src]="defaultSeal" alt="Official seal of the Municipality of Milagros" width="120" height="120" /> }
          <span class="muted">{{ sealText() }}</span>
        </div>
        @if (!editing()) {
          <dl class="kv">
            <div><dt>App name</dt><dd>{{ v.app_name }}@if (updated().has('app_name')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Line under the name</dt><dd>{{ v.brand_line || 'None' }}@if (updated().has('brand_line')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Main colour</dt><dd><span class="swatch" [style.background]="v.primary_color"></span>{{ v.primary_color }}@if (updated().has('primary_color')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
            <div><dt>Seal</dt><dd>{{ v.seal_file_id ? 'Uploaded seal' : 'Official seal (default)' }}@if (updated().has('seal_file_id')) { <span class="pill tone-gold upd">Updated</span> }</dd></div>
          </dl>
          @if (canEdit()) { <button type="button" class="btn small" style="align-self: flex-start" (click)="open()">Edit branding</button> }
          @else { <p class="muted">Changing branding needs the Edit action on Branding.</p> }
        } @else {
          <label class="field">App name<input type="text" maxlength="40" [value]="name()" (input)="name.set($any($event.target).value)" /></label>
          <label class="field">Line under the name<input type="text" maxlength="120" [value]="line()" (input)="line.set($any($event.target).value)" /></label>
          <label class="field">Main colour<input type="text" maxlength="7" [value]="color()" (input)="color.set($any($event.target).value)" placeholder="#1D4ED8" /></label>
          <label class="field">Seal (PNG with a clear background works best)
            <input type="file" accept="image/png,image/jpeg,image/webp" [disabled]="uploading() || busy()" (change)="pickSeal($any($event.target))" />
          </label>
          @if (uploading()) { <span class="muted" role="status">Uploading…</span> }
          @if (newSeal()) { <span class="muted">New seal ready; it is used once you save.</span> }
          @if (v.seal_file_id || newSeal()) { <button type="button" class="btn small" style="align-self: flex-start" (click)="newSeal.set(null); useDefault.set(true)">Use the official seal</button> }
          @if (formProblem()) { <p class="muted" role="status">{{ formProblem() }}</p> }
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" [disabled]="busy() || uploading() || !!formProblem()" (click)="save()">{{ busy() ? 'Saving…' : 'Save branding' }}</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(false)">Cancel</button>
          </div>
        }
      </section>
    }
  `,
  styles: LIST_STYLES + FIELD_STYLES + `
    .brand { max-width: 640px; gap: var(--s-3); }
    .seal { display: flex; align-items: center; gap: var(--s-3); } .seal app-content-thumb, .seal img { width: 120px; flex: none; }
    .swatch { display: inline-block; width: 14px; height: 14px; border-radius: var(--r-sm); border: 1px solid var(--line); margin-right: var(--s-1); vertical-align: -2px; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .upd { margin-left: var(--s-1); }
  `,
})
export class LiveBranding {
  private readonly api = inject(ApiClient);
  private readonly images = inject(ContentImages);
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
  protected readonly uploading = signal(false);
  protected readonly editing = signal(false);
  protected readonly name = signal('');
  protected readonly line = signal('');
  protected readonly color = signal('');
  protected readonly newSeal = signal<string | null>(null);
  protected readonly useDefault = signal(false);
  protected readonly canEdit = computed(() => {
    const me = this.access.current();
    return !!me && (me.superAdmin || can(me, 'settings', 'Branding', 'Edit'));
  });
  protected readonly shownSeal = computed(() => (this.editing() ? (this.newSeal() ?? (this.useDefault() ? null : this.b()?.seal_file_id ?? null)) : (this.b()?.seal_file_id ?? null)));
  protected readonly sealText = computed(() => {
    const v = this.b();
    if (!this.shownSeal()) return 'The official seal of the Municipality of Milagros.';
    return v?.seal_approved ? 'Uploaded seal, shown in the app.' : 'Uploaded seal. The app keeps showing the official seal until this one is approved.';
  });
  protected readonly formProblem = computed(() => {
    if (this.name().trim().length < 2) return 'The app name needs at least 2 characters.';
    if (!/^#[0-9a-fA-F]{6}$/.test(this.color().trim())) return 'Write the colour as # and six letters or digits, for example #1D4ED8.';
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
    this.newSeal.set(null);
    this.useDefault.set(false);
    this.editing.set(true);
  }
  private clear() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    this.updated.set(new Set());
  }

  protected async pickSeal(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    this.problem.set('');
    if (file.size > 10 * 1024 * 1024) {
      this.problem.set('That picture is over 10 MB. Choose a smaller one.');
      input.value = '';
      return;
    }
    this.uploading.set(true);
    try {
      // v1.1.4: `portrait` has no ratio check (a seal uploaded as `banner` would have to be 16:9).
      const up = await this.images.upload(file, 'portrait');
      this.newSeal.set(up.id);
      this.useDefault.set(false);
    } catch (e) {
      this.problem.set(e instanceof ApiError && e.code === 'FILE_TYPE_NOT_ALLOWED' ? 'Use a PNG, JPG or WebP picture.' : describeError(e));
    } finally {
      this.uploading.set(false);
    }
  }

  protected async save() {
    const seen = this.b()!;
    this.busy.set(true);
    this.clear();
    try {
      const now = await this.api.get<Branding>('/staff/settings/branding');
      const keys = (['app_name', 'brand_line', 'primary_color', 'seal_file_id'] as const).filter((k) => now[k] !== seen[k]);
      if (keys.length) {
        this.b.set(now);
        this.editing.set(false);
        this.updated.set(new Set(keys));
        this.conflict.set('Someone else changed the branding while you had it open. Their version is shown with the changes tagged Updated; check it and try again.');
        return;
      }
      const body: Record<string, unknown> = { app_name: this.name().trim(), brand_line: this.line().trim(), primary_color: this.color().trim().toUpperCase() };
      if (this.newSeal()) body['seal_file_id'] = this.newSeal();
      else if (this.useDefault()) body['seal_file_id'] = null;
      this.b.set(await this.api.put<Branding>('/staff/settings/branding', body));
      this.editing.set(false);
      this.notice.set('Branding saved.');
    } catch (e) {
      this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
