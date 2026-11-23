import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { tabByKey } from '../core/nav';
import { PageData } from '../core/page-data';
import { Icon, toneOf } from '../core/ui';

const fmt = (n: number) => n.toLocaleString('en-PH');
/** Sample activity derived from a barangay's population, so the layout has plausible numbers. */
const sample = (pop: number) => ({
  residents: Math.round(pop * 0.18),
  verif: Math.round(pop * 0.004) + 1,
  dokyu: Math.round(pop * 0.006) + 1,
  tulong: Math.round(pop * 0.003),
  release: Math.round(pop * 0.002),
  incidents: pop > 3500 ? 1 : 0,
});

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, Icon],
  template: `
    <section class="hero rise">
      <svg class="rings" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle class="halo" cx="560" cy="10" r="190" />
        <circle class="halo" cx="560" cy="10" r="120" />
        <path class="arc" d="M445 250 C 478 160, 532 104, 606 82" />
        <path class="wave" d="M0 214 C 120 176, 230 240, 350 204 S 520 192, 600 218 L 600 240 L 0 240 Z" />
      </svg>
      <div class="stack" style="flex: 1 1 360px; gap: var(--s-3)">
        <span class="pill plain note">Counts are samples. Barangay names and populations are real.</span>
        <div class="stack" style="gap: var(--s-1)">
          <span style="font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.8px; line-height: 1.15; color: var(--gold-300)">Hamos sa Milagros!</span>
          <h1>{{ title() }}</h1>
          <span style="font-size: var(--fs-md); color: var(--brand-100)">{{ subtitle() }}</span>
        </div>
        <div class="wrap" style="gap: var(--s-2)">
          @for (a of actions(); track a.label) {
            <a class="btn" [class.gold]="$first" [class.ghost]="!$first" [routerLink]="a.link"><app-icon [name]="a.icon" [size]="16" />{{ a.label }}</a>
          }
        </div>
      </div>
      <div class="photo">
        <!-- Original photos are not shown (Paul's rule): the GPT-made hero replaces this. -->
        <figure class="none" role="img" aria-label="No image yet"><span>No image yet</span></figure>
        <div class="float rise d3">
          <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
            <circle cx="23" cy="23" r="18" fill="none" stroke="#E2E8F0" stroke-width="6" />
            <circle cx="23" cy="23" r="18" fill="none" stroke="#347800" stroke-width="6" stroke-linecap="round" [attr.stroke-dasharray]="ring()" transform="rotate(-90 23 23)" />
          </svg>
          <div><b>{{ share() }}%</b><span class="muted">of residents use the app</span></div>
        </div>
      </div>
    </section>

    <div class="views" role="tablist" aria-label="Dashboard views">
      <button type="button" role="tab" [attr.aria-selected]="view() === 'summary'" [class.on]="view() === 'summary'" (click)="view.set('summary')">Summary</button>
      <button type="button" role="tab" [attr.aria-selected]="view() === 'barangays'" [class.on]="view() === 'barangays'" (click)="view.set('barangays')">By barangay</button>
      @if (access.scopeFilter() !== 'ALL') { <button type="button" class="clear" (click)="access.scopeFilter.set('ALL')">Showing Brgy. {{ access.scopeFilter() }} · show all</button> }
    </div>

    @if (view() === 'summary') {
    <section class="stats" aria-label="Key figures">
      @for (k of kpis(); track k.label) {
        <a class="kpi rise lift d1" [routerLink]="k.link" [class.plain]="!k.link" [attr.aria-label]="k.label + ': ' + k.value + '. Open ' + k.where">
          <div class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap">
            <span class="chip" [class]="'chip tone-' + k.tone"><app-icon [name]="k.icon" /></span>
            <span style="font-size: var(--fs-sm); color: var(--muted); line-height: 1.3">{{ k.label }}</span>
          </div>
          <b>{{ k.value }}</b>
          <span class="muted">{{ k.note }}</span>
        </a>
      }
    </section>

    <div class="wrap" style="gap: var(--s-3)">
      <section class="card stack rise d2" style="flex: 999 1 460px; min-width: 0; gap: var(--s-2)" aria-labelledby="trend-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
          <h2 id="trend-h">Requests this week</h2>
          <span class="wrap muted" style="gap: var(--s-3)"><span class="key" style="--c: var(--brand)">Dokyu</span><span class="key" style="--c: var(--gold-600)">Tulong</span></span>
        </div>
        <svg viewBox="0 0 700 180" preserveAspectRatio="none" role="img" aria-label="Line chart of Dokyu and Tulong requests per day this week, sample data" style="width: 100%; height: 180px; display: block">
          <path d="M0 45H700M0 90H700M0 135H700" stroke="#F1F5F9" fill="none" />
          <path [attr.d]="trend().area" fill="#EFF5E9" />
          <path class="draw" [attr.d]="trend().dokyu" fill="none" stroke="#347800" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
          <path class="draw" [attr.d]="trend().tulong" fill="none" stroke="#B48414" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
        </svg>
        <div class="days muted"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
      </section>

      <section class="card stack rise d3" style="flex: 1 1 300px; gap: var(--s-3)" aria-labelledby="mix-h">
        <h2 id="mix-h">Open work by section</h2>
        <div class="wrap" style="align-items: center; gap: var(--s-3); flex-wrap: nowrap">
          <svg width="120" height="120" viewBox="0 0 120 120" role="img" [attr.aria-label]="mixLabel()" style="flex: none">
            <circle cx="60" cy="60" r="44" fill="none" stroke="#F1F5F9" stroke-width="14" />
            @for (m of mix(); track m.label) {
              <circle cx="60" cy="60" r="44" fill="none" [attr.stroke]="m.color" stroke-width="14" [attr.stroke-dasharray]="m.dash" [attr.stroke-dashoffset]="m.offset" transform="rotate(-90 60 60)" />
            }
          </svg>
          <div class="stack" style="gap: var(--s-2); flex: 1">
            @for (m of mix(); track m.label) {
              <a class="legend" [routerLink]="m.link" [class.plain]="!m.link"><span class="sq" [style.background]="m.color"></span><span style="flex: 1">{{ m.label }}</span><b>{{ m.value }}</b></a>
            }
          </div>
        </div>
      </section>
    </div>

    <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
      <section class="card stack rise d3" style="flex: 999 1 460px; min-width: 0; gap: var(--s-1)" aria-labelledby="q-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; padding-bottom: var(--s-2)"><h2 id="q-h">Needs action</h2>@if (canQueue()) { <a class="more" routerLink="/dashboard/my-work-queue">{{ mine() }} for me, {{ waiting() }} open in my work queue</a> }</div>
        <div class="scroll-x">
          <table style="min-width: 500px"><caption class="sr-only">Needs action</caption>
            <thead class="sr-only"><tr><th>Record</th><th>Barangay</th><th>Status</th></tr></thead>
            <tbody>
              @for (q of queue(); track q.tab + q.id) {
                <tr>
                  <td><a class="rec" [routerLink]="q.page" [queryParams]="q.query"><span class="chip" [class]="'chip tone-' + tone(q.status)" style="width: var(--ctl-sm); height: var(--ctl-sm)"><app-icon [name]="q.icon" [size]="16" /></span><span class="stack" style="gap: var(--s-0)"><span style="font-weight: 500">{{ q.what }}</span><span class="muted">{{ q.id }} · {{ q.tabLabel }}</span></span></a></td>
                  <td style="color: var(--slate)">{{ q.barangay }}</td>
                  <td style="text-align: right"><span class="pill" [class]="'pill tone-' + tone(q.status)">{{ q.status }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (!queue().length) { <p class="ok"><app-icon name="check" /> Nothing waiting here right now.</p> }
      </section>

      <section class="card stack rise d4" style="flex: 1 1 320px; gap: var(--s-3)" aria-labelledby="p-h">
        <div class="wrap" style="justify-content: space-between; align-items: center"><h2 id="p-h">Request pipeline</h2><span class="muted">Dokyu and Tulong</span></div>
        @for (p of pipeline(); track p.label) {
          <a class="stage" [routerLink]="p.link" [queryParams]="p.link ? p.params : null" [class.plain]="!p.link">
            <div class="wrap" style="justify-content: space-between; font-size: var(--fs-sm)"><span>{{ p.label }}</span><b>{{ p.value }}</b></div>
            <div class="track"><span class="grow" [style.width.%]="p.pct" [style.background]="p.color"></span></div>
          </a>
        }
      </section>
    </div>

    }

    @if (view() === 'barangays') {
      <section class="card stack rise" style="gap: var(--s-3)" aria-labelledby="b-h">
        <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)"><h2 id="b-h">By barangay</h2><span class="muted">Choose one to see the whole portal for that barangay</span></div>
        <div class="brgys">
          @for (b of rows(); track b.name) {
            <button type="button" class="brgy lift" [class.on]="b.name === access.scopeFilter()" (click)="choose(b.name)">
              <span class="wrap" style="align-items: center; gap: var(--s-1); flex-wrap: nowrap"><app-icon name="pin" [size]="14" /><b>{{ b.name }}</b></span>
              <span class="track"><span class="grow" [style.width.%]="b.pct" style="background: var(--brand-300)"></span></span>
              <span class="muted">{{ b.pop }} people · {{ b.residents }} on the app · {{ b.open }} open</span>
            </button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-4); }
    .hero { position: relative; overflow: hidden; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-4); padding: var(--s-5); border-radius: var(--r-xl); background: var(--banner); color: var(--white); box-shadow: var(--shadow-feature); }
    .hero > *:not(.rings) { position: relative; } .rings { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .hero h1 { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; line-height: 1.2; }
    .note { align-self: flex-start; background: var(--on-brand-soft); color: var(--white); font-weight: 400; white-space: normal; }
    .hero > div { min-width: 0; }
    @media (max-width: 760px) { .hero { padding: var(--s-4); } .hero h1 { font-size: var(--fs-2xl); } .float { left: 8px; bottom: -10px; } }
    .hero .btn.gold { border-color: var(--white); background: var(--white); color: var(--brand-700); } .hero .btn.gold:hover { background: var(--brand-50); }
    .btn.ghost { border-color: var(--on-brand-line); background: var(--on-brand-soft); color: var(--white); } .btn.ghost:hover { background: var(--on-brand-line); border-color: var(--on-brand-line); } .btn.ghost app-icon { color: var(--brand-200); }
    .photo { flex: 1 1 320px; max-width: 440px; } .photo figure { margin: 0; border-radius: var(--r-lg); height: 168px; border: 3px solid var(--on-brand-line); } .photo .none { display: flex; align-items: center; justify-content: center; background: var(--on-brand-soft); border-style: dashed; } .photo .none span { font-size: var(--fs-xs); color: var(--brand-100); } .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .float { position: absolute; left: -14px; bottom: -14px; display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--white); color: var(--ink); box-shadow: var(--shadow-feature); } .float b { display: block; font-size: var(--fs-lg); font-weight: 600; }
    .views { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1); }
    .views button { min-height: var(--ctl); padding: 0 var(--s-4); border-radius: var(--r-pill); border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-md); cursor: pointer; }
    .views button.on { background: var(--brand); border-color: var(--brand); color: var(--white); font-weight: 500; box-shadow: var(--shadow-brand); } .views .clear { border-color: var(--brand-100); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); }
    a.kpi { text-decoration: none; color: var(--ink); } a.kpi.plain, .legend.plain, .stage.plain { pointer-events: none; }
    .legend, .stage, .rec { text-decoration: none; color: var(--ink); } .legend { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); min-height: var(--ctl-sm); padding: 0 var(--s-1); border-radius: var(--r-md); } .legend b { font-weight: 500; }
    .legend:hover, .stage:hover, .rec:hover { background: var(--paper); }
    .stage { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-1); border-radius: var(--r-md); } .stage b { font-weight: 500; }
    .rec { display: flex; align-items: center; gap: var(--s-2); border-radius: var(--r-md); }
    .more { font-size: var(--fs-sm); text-decoration: none; }
    .brgys { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: var(--s-2); }
    .brgy { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); text-align: left; cursor: pointer; } .brgy b { font-size: var(--fs-md); font-weight: 500; } .brgy app-icon { color: var(--brand); } .brgy.on { border-color: var(--brand); background: var(--brand-50); }
    .kpi { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border-radius: var(--radius); background: var(--white); border: 1px solid var(--line); } .kpi b { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.8px; line-height: 1; }
    .key { display: flex; align-items: center; gap: var(--s-1); } .key::before { content: ''; width: 10px; height: 3px; border-radius: 2px; background: var(--c); }
    .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); text-align: center; }
    .sq { width: 10px; height: 10px; border-radius: 3px; flex: none; }
    .ok { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green); font-size: var(--fs-sm); }
    .pick { min-height: var(--ctl); padding: 0 var(--s-1); border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; display: flex; align-items: center; gap: var(--s-2); } .pick app-icon { color: var(--brand); }
    tr.on { background: var(--brand-50); }
  `,
})
export class Dashboard {
  protected readonly access = inject(AccessService);
  private readonly data = inject(PageData);
  private readonly tab = tabByKey('dashboard')!;
  protected readonly view = signal<'summary' | 'barangays'>('summary');
  protected readonly canQueue = computed(() => canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  private readonly work = computed(() => this.data.workQueue());
  protected readonly waiting = computed(() => this.work().length);
  /** The same number the bell shows: what this person can act on. */
  protected readonly mine = computed(() => this.work().filter((r) => r.canAct).length);

  /** A link only where the person can open the page. */
  private link(tab: string, sub: string): string[] | null {
    return canOpenSub(this.access.current(), tab, sub) ? ['/', tab, sub] : null;
  }
  protected choose(name: string) {
    this.access.scopeFilter.set(name);
    this.view.set('summary');
  }

  private readonly inScope = computed(() => {
    const allowed = this.access.barangaysFor(this.tab);
    return BARANGAYS.filter((b) => !allowed || allowed.includes(b.name)).map((b) => ({ ...b, s: sample(b.population) }));
  });
  private readonly totals = computed(() => {
    const sum = (k: keyof ReturnType<typeof sample>) => this.inScope().reduce((t, b) => t + b.s[k], 0);
    return {
      pop: this.inScope().reduce((t, b) => t + b.population, 0),
      residents: sum('residents'),
      verif: sum('verif'),
      dokyu: sum('dokyu'),
      tulong: sum('tulong'),
      release: sum('release'),
      incidents: sum('incidents'),
    };
  });

  protected readonly title = computed(() => {
    const names = this.inScope().map((b) => b.name);
    if (names.length === BARANGAYS.length) return 'Whole LGU';
    return names.length === 1 ? 'Barangay ' + names[0] : names.length + ' barangays';
  });
  protected readonly subtitle = computed(
    () =>
      this.inScope().length +
      (this.inScope().length === 1 ? ' barangay · ' : ' barangays · ') +
      fmt(this.totals().pop) +
      ' people (PSA 2020)',
  );
  protected readonly share = computed(() => (this.totals().pop ? Math.round((this.totals().residents / this.totals().pop) * 100) : 0));
  protected readonly ring = computed(() => {
    const c = 2 * Math.PI * 18;
    return ((this.share() / 100) * c).toFixed(1) + ' ' + c.toFixed(1);
  });

  /** Quick actions, limited to the tabs this person can open. */
  protected readonly actions = computed(() => {
    const me = this.access.current();
    return [
      { label: 'Post Balita', icon: 'news', link: ['/', 'balita', 'balita-posts'], tab: 'balita' },
      { label: 'Send a broadcast', icon: 'send', link: ['/', 'notifications', 'broadcasts'], tab: 'notifications' },
      { label: 'Send advisory', icon: 'alert', link: ['/', 'sakuna', 'advisories-and-alerts'], tab: 'sakuna' },
      { label: 'Add admin user', icon: 'users', link: ['/', 'access', 'admin-users'], tab: 'access' },
    ].filter((a) => canOpenSub(me, a.tab, a.link[2]));
  });

  protected readonly kpis = computed(() => {
    const t = this.totals();
    return [
      {
        label: 'Residents on the app',
        value: fmt(t.residents),
        note: this.share() + '% of ' + fmt(t.pop) + ' people',
        icon: 'users',
        tone: 'blue',
        link: this.link('residents', 'resident-registry'),
        where: 'the resident registry',
      },
      {
        label: 'Awaiting verification',
        value: fmt(t.verif),
        note: 'Oldest waiting 2 days',
        icon: 'check',
        tone: 'gold',
        link: this.link('residents', 'verification-queue'),
        where: 'the verification queue',
      },
      {
        label: 'Open Dokyu requests',
        value: fmt(t.dokyu),
        note: 'Live Birth and Death Certificate copies',
        icon: 'doc',
        tone: 'blue',
        link: this.link('dokyu', 'request-queue'),
        where: 'the Dokyu request queue',
      },
      {
        label: 'Open Tulong applications',
        value: fmt(t.tulong),
        note: 'All assistance programs',
        icon: 'heart',
        tone: 'blue',
        link: this.link('tulong', 'applications'),
        where: 'Tulong applications',
      },
      {
        label: 'Mark to Release',
        value: fmt(t.release),
        note: 'Waiting for pickup',
        icon: 'box',
        tone: 'green',
        link: this.link('dokyu', 'release-and-pickup'),
        where: 'release and pickup',
      },
      {
        label: 'Open incident reports',
        value: fmt(t.incidents),
        note: t.incidents ? 'Needs MDRRMO' : 'None open',
        icon: 'alert',
        tone: t.incidents ? 'rose' : 'slate',
        link: this.link('sakuna', 'incident-reports'),
        where: 'incident reports',
      },
    ];
  });

  /** The five records waiting longest, from the live queues, each linking to its record. */
  protected readonly queue = computed(() => {
    const icon: Record<string, string> = { residents: 'users', dokyu: 'doc', tulong: 'heart', sakuna: 'alert' };
    return this.work()
      .slice(0, 5)
      .map((r) => ({ ...r, icon: icon[r.tab] ?? 'doc' }));
  });

  protected readonly pipeline = computed(() => {
    const base = this.totals().dokyu + this.totals().tulong;
    const stages: [string, number, string][] = [
      ['Submitted', 0.22, '#8AB0FF'],
      ['Under Verification', 0.34, '#2F62F5'],
      ['Under Review', 0.12, '#B48414'],
      ['Approved', 0.1, '#1836A8'],
      ['Mark to Release', 0.14, '#047857'],
      ['Released this week', 0.3, '#047857'],
    ];
    const values = stages.map(([, f]) => Math.round(base * f));
    const max = Math.max(1, ...values);
    const queue = this.link('dokyu', 'request-queue');
    const pickup = this.link('dokyu', 'release-and-pickup');
    return stages.map(([label, , color], i) => ({
      label,
      color,
      value: fmt(values[i]),
      pct: Math.round((values[i] / max) * 100),
      // The Dokyu queue's first status is Pending Review; approved work waits under Tulong applications.
      link: label === 'Released this week' ? pickup : label === 'Approved' ? (this.link('tulong', 'applications') ?? queue) : queue,
      params:
        label === 'Released this week'
          ? { status: 'Released' }
          : label === 'Submitted'
            ? { status: 'Pending Review' }
            : label === 'Approved' && !this.link('tulong', 'applications')
              ? {}
              : { status: label },
    }));
  });

  protected readonly trend = computed(() => {
    const w = [0.13, 0.17, 0.15, 0.19, 0.18, 0.11, 0.07];
    const dk = w.map((x, i) => this.totals().dokyu * x * (1 + (i % 2 ? 0.08 : -0.05)));
    const tl = w.map((x, i) => this.totals().tulong * x * (1 + (i % 3 ? -0.06 : 0.12)));
    const top = Math.max(1, ...dk, ...tl) * 1.15;
    const line = (arr: number[]) =>
      arr.map((v, i) => (i ? 'L' : 'M') + (50 + i * 100) + ' ' + (170 - (v / top) * 160).toFixed(1)).join(' ');
    return { dokyu: line(dk), tulong: line(tl), area: line(dk) + ' L650 180 L50 180 Z' };
  });

  private readonly parts = computed<[string, number, string][]>(() => [
    ['Dokyu', this.totals().dokyu, '#347800'],
    ['Tulong', this.totals().tulong, '#B48414'],
    ['Verification', this.totals().verif, '#A1C879'],
  ]);
  protected readonly mix = computed(() => {
    const c = 2 * Math.PI * 44;
    const whole = Math.max(
      1,
      this.parts().reduce((t, p) => t + p[1], 0),
    );
    let acc = 0;
    return this.parts().map(([label, v, color]) => {
      const len = (v / whole) * c;
      const to: Record<string, string[] | null> = {
        Dokyu: this.link('dokyu', 'request-queue'),
        Tulong: this.link('tulong', 'applications'),
        Verification: this.link('residents', 'verification-queue'),
      };
      const m = {
        label,
        color,
        link: to[label],
        value: fmt(v),
        dash: len.toFixed(1) + ' ' + (c - len).toFixed(1),
        offset: (-acc).toFixed(1),
      };
      acc += len;
      return m;
    });
  });
  protected readonly mixLabel = computed(
    () =>
      'Open work: ' +
      this.parts()
        .map((p) => p[0] + ' ' + p[1])
        .join(', '),
  );

  protected readonly rows = computed(() => {
    const max = Math.max(...BARANGAYS.map((b) => b.population));
    return this.inScope().map((b) => ({
      name: b.name,
      pop: fmt(b.population),
      pct: Math.round((b.population / max) * 100),
      residents: fmt(b.s.residents),
      verif: fmt(b.s.verif),
      open: fmt(b.s.dokyu + b.s.tulong),
    }));
  });

  protected tone = toneOf;
}
