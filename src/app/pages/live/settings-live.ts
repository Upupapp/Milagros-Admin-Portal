import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { isVersionConflict } from '../../core/content-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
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
              <dl class="kv week">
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
    .cards { display: flex; flex-wrap: wrap; gap: var(--s-3); } .cards > * { flex: 1 1 min(100%, 22rem); min-width: 0; }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    /* No dead space (Ella, 27 Dec 2026): the days as small boxes that share the card's width. */
    .week { margin: 0; flex: 1 1 auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); gap: var(--s-2); }
    .week > div { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); font-size: var(--fs-sm); }
    .week dt { color: var(--muted); } .week dd { margin: 0; color: var(--ink); }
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

/**
 * What the app and this portal look like, and where each part shows (B1, 26 Dec 2026). Every value is built into the app
 * (Upupapp/Milagros-Mobile) and into this portal: the app reads none of them from the server, so nothing can be saved here.
 * When one changes in the app or in styles.css, it changes here too; scripts/style-check.test.mjs compares the colors.
 */
const BRAND_NAMES = [
  { what: 'Seal', value: 'The official seal of the municipality', where: 'The app, the ID card, this portal and the reports' },
  { what: 'App name', value: 'Milagros', where: 'Under the app’s icon on the phone' },
  { what: 'Full name', value: 'Milagros, Masbate Mobile', where: 'The help pages in the app' },
  { what: 'Line under it', value: 'Municipality of Milagros, Masbate', where: 'The app’s opening and sign-in screens, the ID card' },
  { what: 'Greeting', value: 'Hamos sa Milagros!', where: 'The posters in the app, the sign-in page here' },
  { what: 'This portal', value: 'Milagros Admin', where: 'Above the menu and in the browser tab' },
] as const;
const BRAND_COLORS = [
  { name: 'Seal green', code: '#347800', token: '--brand', where: 'Main buttons and the open part of the menu' },
  { name: 'Deep green', code: '#245500', token: '--brand-700', where: 'The green top of each page, and headings in the app' },
  { name: 'Gold', code: '#FF9F16', token: '--gold', where: 'Highlights, such as the count on the bell' },
  { name: 'Light gray', code: '#F4F6FA', token: '--paper', where: 'The page behind the white cards' },
] as const;

/**
 * System settings › Branding (API mode): the brand sheet. It only says how things are, so it has no button, asks the server
 * for nothing and can't fail or be out of date. The two pictures are drawn with the portal's own colors and seal, after the
 * app's Home (screens/home/home_screen.dart) and the portal's top bar (layout/shell.ts).
 */
@Component({
  selector: 'app-live-branding',
  imports: [PageFrame, Icon],
  template: `
    <app-page-frame [tab]="tab" active="branding" title="Branding" [desc]="desc" [live]="true" pill="Look only" />
    <p class="did-note info">These are part of the app and the portal, so they can't be changed here. To change one, ask the system administrator.</p>
    <div class="two">
      <section class="card" aria-labelledby="bs-names">
        <h2 id="bs-names">The names and the seal</h2>
        <div class="names">
          <img class="seal" src="img/seal.png" alt="Seal of the Municipality of Milagros" width="120" height="120" />
          <dl>
            @for (n of names; track n.what) {
              <div><dt>{{ n.what }}</dt><dd><b>{{ n.value }}</b><small><span class="sr-only">Where it shows: </span>{{ n.where }}</small></dd></div>
            }
          </dl>
        </div>
      </section>
      <section class="card" aria-labelledby="bs-colors">
        <h2 id="bs-colors">The colors</h2>
        <ul class="colors">
          @for (c of colors; track c.code) {
            <li><span class="sq" [style.background]="'var(' + c.token + ')'" aria-hidden="true"></span><span class="ctext"><b>{{ c.name }}</b><span class="code">{{ c.code }}</span><small><span class="sr-only">Where it shows: </span>{{ c.where }}</small></span></li>
          }
        </ul>
      </section>
    </div>
    <section class="card" aria-labelledby="bs-look">
      <h2 id="bs-look">How it looks</h2>
      <div class="looks">
        <figure>
          <div class="app" role="img" aria-label="The top of the app’s home screen: the seal, the name Milagros, a bell, the words Hello, Milagros!, and a search field.">
            <div class="arow"><img src="img/seal.png" alt="" width="42" height="42" /><b>MILAGROS</b><app-icon name="bell" [size]="20" /></div>
            <span class="hello">Hello, Milagros!</span>
            <span class="ask">How can we help you today?</span>
            <span class="afind"><app-icon name="search" [size]="18" />Search services or offices</span>
          </div>
          <figcaption class="muted">The top of the app</figcaption>
        </figure>
        <figure>
          <div class="portal" role="img" aria-label="The top of this portal: the seal, the name Milagros Admin, the search, a bell with a gold count, and the green top of a page.">
            <div class="bar">
              <img src="img/seal.png" alt="" width="40" height="40" /><span class="pname"><b>Milagros Admin</b><small>Milagros, Masbate</small></span>
              <span class="pfind"><app-icon name="search" [size]="16" />Search (Ctrl K)</span>
              <span class="pbell"><app-icon name="bell" /><i>2</i></span>
            </div>
            <div class="under"><div class="green"><span class="pchip"><app-icon [name]="tab.icon" [size]="24" /></span><span><b>Branding</b><small>{{ desc }}</small></span></div></div>
          </div>
          <figcaption class="muted">The top of this portal</figcaption>
        </figure>
      </div>
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .card { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; } h2 { margin: 0; }
    b { font-weight: 500; } small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
    /* The seal stands beside the names, and above them in the middle where both don't fit. */
    .names { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-5); }
    .seal { flex: none; width: 120px; height: 120px; margin: 0 auto; }
    dl { flex: 1 1 280px; min-width: 0; margin: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    dl > div { display: grid; grid-template-columns: 88px minmax(0, 1fr); gap: 0 var(--s-3); }
    dl > div + div { padding-top: var(--s-2); border-top: 1px solid var(--line); }
    dt { font-size: var(--fs-sm); color: var(--muted); } dd { margin: 0; font-size: var(--fs-md); color: var(--ink); overflow-wrap: anywhere; } dd b { display: block; }
    /* The colors fill their card: one height each, two in a row or one below the other, never three and one. */
    .colors { flex: 1; margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(210px, (100% - var(--s-3)) / 2)), 1fr)); grid-auto-rows: 1fr; gap: var(--s-2); }
    .colors li { display: grid; grid-template-columns: 64px minmax(0, 1fr); border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
    .sq { border-right: 1px solid var(--line); print-color-adjust: exact; }
    .ctext { align-self: center; padding: var(--s-2) var(--s-3); font-size: var(--fs-md); color: var(--ink); } .ctext b { display: block; }
    .code { font-size: var(--fs-sm); color: var(--slate); font-variant-numeric: tabular-nums; }
    .looks { display: grid; grid-template-columns: minmax(0, 320px) minmax(0, 1fr); gap: var(--s-3) var(--s-5); }
    figure { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; } figcaption { text-align: center; }
    /* The app's Home: white, with its pale green light at the upper right. Cut below, as the screen goes on. */
    .app { flex: 1; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-4); border: var(--s-1) solid var(--ink); border-bottom: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; background: radial-gradient(circle at 100% 0, var(--glow) 0, var(--glow-clear) 65%), var(--white); color: var(--ink); }
    .arow { display: flex; align-items: center; gap: var(--s-2); margin-bottom: var(--s-3); } .arow b { flex: 1; font-size: var(--fs-md); letter-spacing: 2px; }
    .hello { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.6px; line-height: 1.15; } .ask { font-size: var(--fs-md); color: var(--muted); }
    .afind { display: flex; align-items: center; gap: var(--s-2); margin-top: var(--s-3); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); color: var(--muted); font-size: var(--fs-md); }
    .portal { flex: 1; display: flex; flex-direction: column; border: 1px solid var(--line); border-bottom: 0; border-radius: var(--r-lg) var(--r-lg) 0 0; overflow: hidden; background: var(--paper); color: var(--ink); }
    .bar { display: flex; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); background: var(--white); border-bottom: 1px solid var(--line); } .bar img { border-radius: 50%; box-shadow: var(--shadow-sm); }
    .pname { flex: 1; min-width: 0; } .pname b { display: block; font-size: var(--fs-md); font-weight: 600; }
    .pfind { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--paper); color: var(--muted); font-size: var(--fs-sm); white-space: nowrap; }
    .pbell { position: relative; flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border: 1px solid var(--line); border-radius: 50%; background: var(--white); box-shadow: var(--shadow-sm); }
    .pbell i { position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; display: grid; place-items: center; border-radius: var(--r-pill); background: var(--gold); font-size: var(--fs-xs); font-style: normal; font-weight: 600; }
    .under { flex: 1; display: flex; padding: var(--s-3); }
    .green { flex: 1; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); background: var(--banner); color: var(--white); } .green b { display: block; font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; } .green small { font-size: var(--fs-sm); color: var(--brand-100); }
    .pchip { flex: none; display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: 50%; background: var(--on-brand-soft); }
    @media (max-width: 1000px) { .two { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 900px) { .pfind { display: none; } }
    @media (max-width: 700px) { .looks { grid-template-columns: minmax(0, 1fr); } .app { width: min(100%, 320px); align-self: center; } }
  `,
})
export class LiveBranding {
  protected readonly tab = tabByKey('settings')!;
  protected readonly desc = 'The names, the seal and the colors of the app and this portal.';
  protected readonly names = BRAND_NAMES;
  protected readonly colors = BRAND_COLORS;
}
