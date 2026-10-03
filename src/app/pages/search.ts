import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { TABS } from '../core/nav';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { Icon } from '../core/ui';

/** Finds pages and records by text, only among what the person can open. */
@Component({
  selector: 'app-search',
  imports: [RouterLink, Icon],
  template: `
    <section class="card stack rise" style="gap: 6px">
      <h1 style="font-size: 22px; font-weight: 600">Search results for "{{ q() }}"</h1>
      <p class="muted">{{ pages().length }} pages and {{ records().length }} records, from the tabs you can open.</p>
    </section>
    @if (pages().length) {
      <section class="card stack rise d1" style="gap: 6px" aria-labelledby="p-h">
        <h2 id="p-h">Pages</h2>
        @for (p of pages(); track p.link.join('/')) {
          <a class="hit" [routerLink]="p.link"><app-icon [name]="p.icon" /><span><b>{{ p.sub }}</b><small>{{ p.cluster }} › {{ p.tab }}</small></span></a>
        }
      </section>
    }
    @if (records().length) {
      <section class="card stack rise d2" style="gap: 6px" aria-labelledby="r-h">
        <h2 id="r-h">Records</h2>
        @for (r of records(); track $index) {
          <a class="hit" [routerLink]="r.link" [queryParams]="r.params"><app-icon [name]="r.icon" /><span><b>{{ r.title }}</b><small>{{ r.where }} · {{ r.line }}</small></span></a>
        }
      </section>
    }
    @if (!pages().length && !records().length) {
      <p class="card muted">Nothing matches. Try a name, a reference such as DOK-1188, a barangay, or a page name.</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 18px; }
    .hit { min-height: 52px; display: flex; align-items: center; gap: 14px; padding: 6px 10px; border-radius: 12px; text-decoration: none; color: var(--ink); transition: background .15s ease; } .hit:hover { background: var(--paper); }
    .hit app-icon { color: var(--blue); } .hit b { display: block; font-size: 14px; font-weight: 500; } .hit small { font-size: 12px; color: var(--muted); }
  `,
})
export class Search {
  private readonly access = inject(AccessService);
  private readonly data = inject(PageData);
  protected readonly q = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => (p.get('q') ?? '').trim())), { initialValue: '' });

  private readonly open = computed(() => {
    const me = this.access.current();
    return TABS.flatMap((t) => t.subs.filter((s) => canOpenSub(me, t.key, s.slug)).map((s) => ({ t, s })));
  });

  protected readonly pages = computed(() => {
    const q = this.q().toLowerCase();
    if (!q) return [];
    return this.open().filter(({ t, s }) => (s.label + ' ' + t.label).toLowerCase().includes(q)).map(({ t, s }) => ({ sub: s.label, tab: t.label, cluster: t.cluster, icon: t.icon, link: ['/', t.key, s.slug] }));
  });

  protected readonly records = computed(() => {
    const q = this.q().toLowerCase();
    if (q.length < 2) return [];
    const out: { title: string; where: string; line: string; icon: string; link: string[]; params: Record<string, string> }[] = [];
    for (const { t, s } of this.open()) {
      const p = pageFor(t.key, s.slug);
      if (!p?.cols) continue;
      const width = p.cols.length;
      const idCol = p.queue ? p.cols.findIndex((c) => c.key === p.queue!.id) : -1;
      for (const { cells } of this.data.rows(t.key, s.slug)) {
        if (!cells.slice(0, width).some((c) => String(c).toLowerCase().includes(q))) continue;
        out.push({
          title: String(cells[0]), where: t.label + ' › ' + s.label, line: cells.slice(1, Math.min(width, 4)).join(' · '), icon: t.icon,
          link: ['/', t.key, s.slug], params: idCol >= 0 ? { open: String(cells[idCol]) } : { q: this.q() },
        });
        if (out.length >= 40) return out;
      }
    }
    return out;
  });
}
