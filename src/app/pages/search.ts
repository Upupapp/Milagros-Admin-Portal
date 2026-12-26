import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService } from '../core/access';
import { Hit, ResultType, highlight } from '../core/search';
import { SearchService, TYPE_LABEL, TYPE_ORDER } from '../core/search-service';
import { Icon } from '../core/ui';

/** The full results: grouped by kind, filterable, highlighted, and only what the person can open. */
@Component({
  selector: 'app-search',
  imports: [RouterLink, Icon],
  template: `
    <section class="card stack rise" style="gap: var(--s-3)">
      <h1 style="font-size: var(--fs-xl); font-weight: 600">Search</h1>
      <form class="big" role="search" (submit)="$event.preventDefault(); go(box.value)">
        <label class="sr-only" for="big">Search the portal</label>
        <app-icon name="search" />
        <input #box id="big" type="search" [value]="q()" (input)="go(box.value)" [placeholder]="'A name, a reference like DOK-2026-1188, a barangay, a service, a page'" autocomplete="off" />
      </form>
      @if (q()) {
        <p class="muted" role="status">{{ hits().length }} {{ hits().length === 1 ? 'result' : 'results' }} for "{{ q() }}"{{ api ? '.' : ', from the ' + size() + ' things you can open.' }}{{ svc.asking() ? ' Looking for records…' : '' }}</p>
        @if (svc.recordsFailed()) { <p class="muted" role="status">Records could not be searched just now. The pages found are listed. Try again in a moment.</p> }
        @if (hits().length) {
          <!-- Picker B (owner, 11 Dec 2026): one segmented bar; past six options, five show and the rest are under More. -->
          <div class="segbar kinds" role="group" aria-label="Filter results by kind">
            <button type="button" class="chipb" [class.on]="!only()" [attr.aria-pressed]="!only()" (click)="only.set(null)">All <span class="n">{{ hits().length }}</span></button>
            @for (g of kindsShown(); track g.type) {
              <button type="button" class="chipb" [class.on]="only() === g.type" [attr.aria-pressed]="only() === g.type" (click)="only.set(g.type)">{{ g.label }} <span class="n">{{ g.n }}</span></button>
            }
            @if (kindsRest().length) {
              <details class="segmore" #more [class.on]="restOn()">
                <summary>{{ restLabel() }}</summary>
                <div class="segmenu">
                  @for (g of kindsRest(); track g.type) {
                    <button type="button" class="chipb" [class.on]="only() === g.type" [attr.aria-pressed]="only() === g.type" (click)="only.set(g.type); more.open = false">{{ g.label }} <span class="n">{{ g.n }}</span></button>
                  }
                </div>
              </details>
            }
          </div>
        }
      } @else {
        <p class="muted">Search everything you can open: pages, {{ api ? 'residents, requests, payments' : 'records' }}, services and programs, people and barangays. Spelling slips and Filipino or English words both work, for example "ayuda", "docs" or "clearnace".</p>
      }
    </section>

    @for (g of groups(); track g.type) {
      <section class="card stack rise d1" style="gap: var(--s-1)" [attr.aria-labelledby]="'g-' + g.type">
        <div class="wrap" style="justify-content: space-between; align-items: center; padding-bottom: var(--s-1)"><h2 [id]="'g-' + g.type">{{ g.label }}</h2><span class="muted">{{ g.hits.length }}</span></div>
        @for (h of g.shown; track $index) {
          @if (h.scope) {
            <button type="button" class="hit" (click)="choose(h)"><app-icon [name]="h.icon" /><span><b>@for (p of mark(h.title); track $index) {<span [class.m]="p.hit">{{ p.text }}</span>}</b><small>{{ h.subtitle }}</small></span></button>
          } @else {
            <a class="hit" [routerLink]="h.link" [queryParams]="h.params" (click)="svc.remember(q())"><app-icon [name]="h.icon" /><span><b>@for (p of mark(h.title); track $index) {<span [class.m]="p.hit">{{ p.text }}</span>}</b><small>@for (p of mark(line(h)); track $index) {<span [class.m]="p.hit">{{ p.text }}</span>}</small></span></a>
          }
        }
        @if (g.hits.length > g.shown.length) {
          <button type="button" class="btn small" style="align-self: flex-start; margin-top: var(--s-1)" (click)="expand(g.type)">Show all {{ g.hits.length }}</button>
        }
      </section>
    }

    @if (q() && !hits().length && !svc.asking()) {
      <section class="card stack rise" style="gap: var(--s-2)">
        <h2>Nothing matches "{{ q() }}"</h2>
        @if (suggestion()) { <p style="font-size: var(--fs-md)">Did you mean <a [routerLink]="['/search']" [queryParams]="{ q: suggestion() }">{{ suggestion() }}</a>?</p> }
        <p class="muted" style="line-height: 1.6">Search only covers the tabs, items and barangays in your access. Try fewer words, a reference number, or a barangay name.</p>
      </section>
    }

    @if (!q() && svc.recent().length) {
      <section class="card stack rise d1" style="gap: var(--s-2)" aria-labelledby="rec-h">
        <div class="wrap" style="justify-content: space-between; align-items: center"><h2 id="rec-h">Recent searches</h2><button type="button" class="btn small" (click)="svc.clearRecent()">Clear</button></div>
        <div class="wrap" style="gap: var(--s-1)">
          @for (r of svc.recent(); track r) { <a class="chipb" [routerLink]="['/search']" [queryParams]="{ q: r }">{{ r }}</a> }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .big { position: relative; display: flex; align-items: center; color: var(--muted); } .big app-icon { position: absolute; left: 14px; }
    .big input { width: 100%; min-height: var(--ctl-lg); padding: 0 var(--s-3) 0 var(--s-8); border-radius: var(--r-lg); border: 1px solid var(--muted); background: var(--paper); color: var(--ink); font-size: var(--fs-lg); }
    /* The recent-search links keep their chip look; the kind filter is the global segmented bar. */
    .kinds { align-self: flex-start; }
    a.chipb { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
    .hit { width: 100%; min-height: var(--ctl-lg); display: flex; align-items: center; gap: var(--s-3); padding: var(--s-1) var(--s-2); border: 0; border-radius: var(--r-md); background: transparent; text-align: left; text-decoration: none; color: var(--ink); cursor: pointer; transition: background .15s ease; } .hit:hover { background: var(--paper); }
    .hit app-icon { color: var(--brand); } .hit b { display: block; font-size: var(--fs-md); font-weight: 500; } .hit small { display: block; font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; }
    .m { background: var(--gold-50); color: var(--gold-800); border-radius: 3px; }
  `,
})
export class Search {
  protected readonly svc = inject(SearchService);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  /** API builds find records through the server's own search; the sample-data build has them in the browser. */
  protected readonly api = this.access.mode === 'api';
  protected readonly q = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => (p.get('q') ?? '').trim())), { initialValue: '' });
  protected readonly only = signal<ResultType | null>(null);
  private readonly expanded = signal<Record<string, boolean>>({});

  constructor() {
    effect(() => {
      const q = this.q();
      untracked(() => this.svc.askRecords(q));
      this.only.set(null);
      this.expanded.set({});
    });
  }

  protected readonly hits = computed(() => this.svc.search(this.q()));
  protected readonly size = computed(() => this.svc.size());
  protected readonly suggestion = computed(() => (this.hits().length ? '' : this.svc.suggestion(this.q())));
  protected readonly counts = computed(() =>
    TYPE_ORDER.map((type) => ({ type, label: TYPE_LABEL[type], n: this.hits().filter((h) => h.type === type).length })).filter((g) => g.n),
  );
  /** "All" and the kinds make the bar's options; past six, the first five show and the rest fold under "More". */
  private readonly fold = computed(() => (this.counts().length + 1 > 6 ? 4 : this.counts().length));
  protected readonly kindsShown = computed(() => this.counts().slice(0, this.fold()));
  protected readonly kindsRest = computed(() => this.counts().slice(this.fold()));
  protected readonly restOn = computed(() => this.kindsRest().some((g) => g.type === this.only()));
  protected readonly restLabel = computed(() => this.kindsRest().find((g) => g.type === this.only())?.label ?? 'More');
  protected readonly groups = computed(() =>
    TYPE_ORDER.filter((t) => !this.only() || this.only() === t)
      .map((type) => {
        const hits = this.hits().filter((h) => h.type === type);
        return { type, label: TYPE_LABEL[type], hits, shown: this.only() === type || this.expanded()[type] ? hits : hits.slice(0, 6) };
      })
      .filter((g) => g.hits.length),
  );

  protected go(value: string) {
    void this.router.navigate(['/search'], { queryParams: { q: value.trim() || null }, replaceUrl: true });
  }
  protected expand(type: string) {
    this.expanded.update((e) => ({ ...e, [type]: true }));
  }
  /** A barangay result filters the portal to it and goes to the person's first page. */
  protected choose(h: Hit) {
    this.svc.remember(this.q());
    this.access.scopeFilter.set(h.scope!);
    void this.router.navigateByUrl('/');
  }
  protected line(h: Hit) {
    const more = h.type === 'record' && h.text.trim() ? ' · ' + h.text.trim().slice(0, 110) : '';
    return h.subtitle + more;
  }
  protected mark(text: string) {
    return highlight(text, this.q());
  }
}
