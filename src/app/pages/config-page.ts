import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../core/access';
import { TAB_ITEMS, tabByKey } from '../core/nav';
import { pageFor } from '../core/pages';
import { initials, toneOf } from '../core/ui';
import { PageFrame } from './page-frame';

/** Renders any sub function from its PageConfig, narrowed to what the current person may see. */
@Component({
  selector: 'app-config-page',
  imports: [PageFrame],
  template: `
    @if (tab(); as t) {
      @if (page(); as p) {
        <app-page-frame [tab]="t" [active]="slug()" [title]="p.sub" [desc]="p.desc" [stats]="p.stats" [action]="canWrite() ? (p.action ?? '') : ''" />

        @if (narrowed()) {
          <p class="notice rise">{{ narrowed() }}</p>
        }

        @if (p.cols) {
          <div class="wrap" style="gap: 16px; align-items: flex-start">
            <section class="card stack rise d2" style="flex: 999 1 520px; min-width: 0; gap: 8px" aria-labelledby="t-h">
              <div class="wrap" style="justify-content: space-between; align-items: center; gap: 8px">
                <h2 id="t-h">{{ p.title }}</h2>
                <span class="muted">{{ p.hint }}</span>
              </div>
              <div class="scroll-x">
                <table style="min-width: 640px">
                  <thead>
                    <tr>
                      @for (c of p.cols; track c.key) { <th>{{ c.head }}</th> }
                      @if (p.rowAction && canWrite()) { <th><span class="sr-only">Actions</span></th> }
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of rows(); track $index) {
                      <tr>
                        @for (c of p.cols; track c.key; let i = $index) {
                          <td>
                            @switch (c.type) {
                              @case ('name') {
                                <span class="wrap" style="align-items: center; gap: 12px; flex-wrap: nowrap"><span class="avatar tone-blue">{{ initialsOf(r[i]) }}</span><span style="font-weight: 500">{{ r[i] }}</span></span>
                              }
                              @case ('bold') { <span style="font-weight: 500">{{ r[i] }}</span> }
                              @case ('muted') { <span style="color: var(--muted)">{{ r[i] }}</span> }
                              @case ('pill') { <span class="pill" [class]="'pill tone-' + tone(r[i])">{{ r[i] }}</span> }
                              @case ('bar') {
                                <span class="wrap" style="align-items: center; gap: 10px; flex-wrap: nowrap"><span class="track" style="width: 90px"><span class="grow" [style.width.%]="r[r.length - 1]" style="background: var(--blue-300)"></span></span><span style="color: var(--slate)">{{ r[i] }}</span></span>
                              }
                              @default { <span style="color: var(--slate)">{{ r[i] }}</span> }
                            }
                          </td>
                        }
                        @if (p.rowAction && canWrite()) {
                          <td style="text-align: right"><button type="button" class="btn small">{{ p.rowAction }}</button></td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (!rows().length) {
                <p class="empty">Nothing here for your barangays and items.</p>
              }
              @if (p.note) { <p class="muted" style="line-height: 1.5; margin-top: 6px">{{ p.note }}</p> }
            </section>

            @if (p.side; as side) {
              <section class="card stack rise d3" style="flex: 1 1 280px; gap: 12px" aria-labelledby="s-h">
                <h2 id="s-h">{{ side.title }}</h2>
                @for (x of side.items; track x[0]) {
                  <div class="stack" style="gap: 6px">
                    <div class="wrap" style="justify-content: space-between; gap: 10px; font-size: 13px; flex-wrap: nowrap">
                      <span style="color: var(--text)">{{ x[0] }}</span><span style="font-weight: 500; text-align: right">{{ x[1] }}</span>
                    </div>
                    @if (x.length > 2) { <div class="track"><span class="grow" [style.width.%]="x[2]"></span></div> }
                  </div>
                }
                @if (side.note) { <span class="muted" style="line-height: 1.5">{{ side.note }}</span> }
              </section>
            }
          </div>
        }

        @if (p.cards) {
          <section class="cards" [attr.aria-label]="p.sub">
            @for (c of p.cards; track c.title) {
              <article class="tile rise lift d2">
                @if (c.img) {
                  <div class="zoom" [class.round]="!c.tag || c.lines"><img [src]="c.img" [alt]="c.alt ?? ''" loading="lazy" /></div>
                }
                <div class="stack" style="gap: 8px; padding: 16px">
                  <div class="wrap" style="justify-content: space-between; align-items: center; gap: 8px">
                    @if (c.tag) { <span class="pill plain tone-blue" style="font-weight: 400">{{ c.tag }}</span> }
                    @if (c.status) { <span class="pill" [class]="'pill tone-' + tone(c.status)">{{ c.status }}</span> }
                  </div>
                  <h2 style="font-size: 15px; font-weight: 500; line-height: 1.4">{{ c.title }}</h2>
                  @if (c.sub) { <span style="font-size: 13px; color: var(--slate)">{{ c.sub }}</span> }
                  @for (line of c.lines ?? []; track line; let first = $first) {
                    <span [style.font-weight]="first ? 500 : 400" [style.color]="first ? 'var(--ink)' : 'var(--slate)'" style="font-size: 13px">{{ line }}</span>
                  }
                  @if (p.rowAction && canWrite()) { <button type="button" class="btn small" style="align-self: flex-start">{{ p.rowAction }}</button> }
                </div>
              </article>
            }
          </section>
          @if (p.note) { <p class="muted">{{ p.note }}</p> }
        }
      } @else {
        <p class="empty">This page has no content yet.</p>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 18px; }
    .notice { padding: 10px 14px; border-radius: 12px; background: var(--blue-50); color: var(--blue-800); font-size: 13px; }
    .empty { padding: 14px; border-radius: 12px; background: var(--paper); color: var(--muted); font-size: 13px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
    .tile { display: flex; flex-direction: column; border-radius: var(--radius); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .tile .zoom { aspect-ratio: 16 / 9; }
    .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  `,
})
export class ConfigPage {
  private readonly route = inject(ActivatedRoute);
  private readonly access = inject(AccessService);
  private readonly params = toSignal(this.route.paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', sub: p.get('sub') ?? '' }))), { initialValue: { tab: '', sub: '' } });

  protected readonly tab = computed(() => tabByKey(this.params().tab));
  protected readonly slug = computed(() => this.params().sub);
  protected readonly page = computed(() => pageFor(this.params().tab, this.params().sub));

  /** True when the person has any action beyond View on this tab. */
  protected readonly canWrite = computed(() => {
    const p = this.access.current();
    if (p.superAdmin) return true;
    return Object.values(p.tabs[this.params().tab]?.items ?? {}).some((a) => a.some((x) => x !== 'View'));
  });

  /** Rows the person may see: their barangays, and the items they were granted. */
  protected readonly rows = computed(() => {
    const p = this.page();
    const tab = this.tab();
    if (!p?.cols || !tab) return [];
    const person = this.access.current();
    const brgyCol = p.cols.findIndex((c) => c.key === 'barangay');
    const itemCol = p.cols.findIndex((c) => c.key === 'item');
    const allowed = this.access.barangaysFor(tab);
    const hasItems = !!TAB_ITEMS[tab.key];
    return (p.rows ?? []).filter((r) => {
      if (allowed && brgyCol >= 0 && !allowed.includes(String(r[brgyCol]))) return false;
      if (hasItems && itemCol >= 0 && !can(person, tab.key, String(r[itemCol]), 'View')) return false;
      return true;
    });
  });

  protected readonly narrowed = computed(() => {
    const tab = this.tab();
    const p = this.page();
    if (!tab || !p?.cols) return '';
    const allowed = this.access.barangaysFor(tab);
    const hasBrgy = p.cols.some((c) => c.key === 'barangay');
    if (allowed && hasBrgy) return allowed.length ? 'Showing only Brgy. ' + allowed.join(', ') + '.' : 'This barangay is outside your scope.';
    return '';
  });

  protected tone = (v: string | number) => toneOf(String(v));
  protected initialsOf = (v: string | number) => initials(String(v));
}
