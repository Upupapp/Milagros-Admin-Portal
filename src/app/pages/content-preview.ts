import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../core/access';
import { fmtDate } from '../core/dates';
import { PageStore } from '../core/page-store';
import { pageFor } from '../core/pages';
import { Icon, toneOf } from '../core/ui';
import { WorkflowStore } from '../core/workflow';
import { RETIRED } from './card-grid';
import { NotHere } from './not-here';
import { SampleNotice } from './sample-notice';

/** A Balita post or an event as residents will see it in the app, with publishing beside it. */
@Component({
  selector: 'app-content-preview',
  host: { class: 'detail' },
  imports: [RouterLink, Icon, NotHere, SampleNotice],
  template: `
    <app-sample-notice />
    @if (card(); as c) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="isEvent() ? 'calendar' : 'news'" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ c.title }}</h1>
          <p>{{ isEvent() ? 'Event' : 'Balita post' }}{{ c.tag ? ' · ' + c.tag : '' }} · how residents see it in the app</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(state())">{{ state() }}</span>
        <a class="btn" [routerLink]="['/balita', sub()]">Back to {{ isEvent() ? 'events' : 'posts' }}</a>
      </section>

      <div class="wrap" style="gap: var(--s-4); align-items: flex-start">
        <div class="phone" role="img" [attr.aria-label]="'Preview of ' + c.title + ' in the app'">
          <div class="bar">{{ isEvent() ? 'Events' : 'Balita' }}</div>
          @if (c.img && !retired.test(c.img)) { <img [src]="c.img" [alt]="c.alt ?? ''" decoding="async" /> } @else if (c.img) { <div class="none" role="img" aria-label="No image yet"><span>No image yet</span></div> }
          <div class="in">
            @if (c.tag) { <span class="pill plain tone-blue" style="align-self: flex-start">{{ c.tag }}</span> }
            <h2>{{ c.title }}</h2>
            @if (isEvent()) {
              <span class="meta"><app-icon name="calendar" [size]="14" />{{ when() || 'Date to be announced' }}</span>
              @if (c.sub) { <span class="meta"><app-icon name="pin" [size]="14" />{{ c.sub }}</span> }
            }
            <p class="text">{{ body() || 'No text written yet. Add it with Edit in the list.' }}</p>
            @if (isEvent()) { <span class="cta">Interested</span> }
          </div>
        </div>

        <section class="card stack" style="flex: 1 1 320px; gap: var(--s-3)" aria-live="polite">
          <h2>{{ isEvent() ? 'This event' : 'This post' }}</h2>
          <dl class="facts" style="grid-template-columns: 1fr">
            <div><dt>Shown in the app</dt><dd>{{ live() ? 'Yes' : isEvent() ? 'Not yet: it has no date' : 'No: it is a draft' }}</dd></div>
            @if (isEvent()) { <div><dt>When · Where</dt><dd>{{ when() || 'No date set' }} · {{ c.sub || 'No place set' }}</dd></div> }
            <div><dt>Photo</dt><dd>{{ c.img ? (c.alt || 'Has a photo') : 'None' }}</dd></div>
            <div><dt>Text</dt><dd>{{ body() ? body().length + ' characters' : 'Not written yet' }}</dd></div>
          </dl>
          @if (!isEvent()) {
            <button type="button" class="btn" [class.primary]="!live()" [disabled]="!canPublish()" (click)="toggle()">{{ live() ? 'Take it back to draft' : 'Publish' }}</button>
            @if (!canPublish()) { <p class="muted">You can view this, but your access does not include: Publish.</p> }
            @if (!live() && !body()) { <p class="note warn">This post has no text yet. Residents would see only its title and photo.</p> }
          } @else {
            <p class="muted" style="line-height: 1.5">An event shows in the app once it has a date. Residents who tap Interested get a reminder before it.</p>
          }
          <a class="btn" [routerLink]="['/balita', sub()]" [queryParams]="{ q: c.title }">Find it in the list to edit</a>
          <p class="muted" style="line-height: 1.5">A drawing of the app's layout, not the app itself: fonts and spacing differ a little on a phone.</p>
        </section>
      </div>
    } @else {
      <app-not-here [what]="isEvent() ? 'event' : 'post'" why="It may have been renamed or removed." [to]="['/balita', sub()]" label="Back to the list" />
    }
  `,
  styles: [`
    .none { aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; background: var(--paper); border-bottom: 1px dashed #cbd5e1; } .none span { font-size: var(--fs-xs); color: var(--muted); }
    .phone { flex: 0 1 340px; border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); overflow: hidden; display: flex; flex-direction: column; }
    .bar { padding: var(--s-2) var(--s-3); background: var(--brand-700); color: var(--white); font-size: var(--fs-sm); font-weight: 500; }
    .phone img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; }
    .in { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); }
    .in h2 { font-size: var(--fs-lg); font-weight: 600; line-height: 1.35; }
    .meta { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .text { font-size: var(--fs-md); line-height: 1.55; color: var(--text); white-space: pre-line; }
    .cta { align-self: flex-start; padding: var(--s-1) var(--s-3); border-radius: 999px; background: var(--gold); color: var(--ink); font-size: var(--fs-sm); font-weight: 500; }
  `],
})
export class ContentPreview {
  protected readonly retired = RETIRED;
  private readonly access = inject(AccessService);
  private readonly pages = inject(PageStore);
  private readonly flow = inject(WorkflowStore);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => ({ sub: p.get('sub') ?? '', id: p.get('id') ?? '' }))), { initialValue: { sub: '', id: '' } });
  protected readonly sub = computed(() => this.params().sub);
  protected readonly isEvent = computed(() => this.sub() === 'events');
  private readonly key = computed(() => 'balita/' + this.sub());
  private readonly cards = computed(() => this.pages.cards(this.key(), pageFor('balita', this.sub())?.cards ?? []));
  protected readonly card = computed(() => this.cards().find((c) => c.title === this.params().id) ?? null);

  protected readonly body = computed(() => this.card()?.extra?.['body'] ?? '');
  protected readonly when = computed(() => {
    const e = this.card()?.extra ?? {};
    return e['date'] ? fmtDate(e['date']) + (e['time'] ? ', ' + e['time'] : '') : '';
  });
  /** A post shows when it is published; an event shows once it has a date. */
  protected readonly live = computed(() => (this.isEvent() ? !!this.when() : this.card()?.status === 'Published'));
  protected readonly state = computed(() => (this.isEvent() ? (this.when() ? 'Scheduled' : 'Draft') : (this.card()?.status ?? 'Draft')));
  protected readonly canPublish = computed(() => can(this.access.current(), 'balita', 'Balita posts', 'Publish'));

  protected toggle() {
    const c = this.card();
    if (!c || this.isEvent() || !this.canPublish()) return;
    const status = this.live() ? 'Draft' : 'Published';
    this.pages.setCards(this.key(), this.cards().map((x) => (x.title === c.title ? { ...x, status } : x)));
    this.flow.note(this.access.actor(), (status === 'Published' ? 'published' : 'took back to draft') + ' the post "' + c.title + '".');
  }
  protected tone = toneOf;
}
