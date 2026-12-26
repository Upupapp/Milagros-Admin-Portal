import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels, describeError, fieldLabel, plainProblem } from '../../core/api-client';
import { ContentApi, ContentItem, StaleError } from '../../core/content-api';
import { ContentImages, Fitted, ImageCropper, aspectProblem, imageOf, photoOf, pictureChanged, withImage } from '../../core/content-image';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { isConflict } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { A5_AREAS, setRoleHolderNames } from './admin-areas';
import { DialogKeys } from '../dialog';
import { AREAS, Action, Area, Column, Field, appStatus, plural } from './content-areas';
import { ConfirmDialog, LIST_STYLES, ListState } from './live-bits';
import { LGU_SOURCE } from './balita-data';
import { ContentThumb } from './content-thumb';
import { PostComments } from './post-comments';
import { PrivacyTools } from './privacy-tools';
import { TemplateHelp } from './template-help';
import { Toasts } from '../../core/toast';
import { dateTime, fmtDate } from '../../core/dates';
import { phaseTone, toneOf } from '../../core/status';
import { searchAsYouType } from '../../core/search-as-you-type';
import { holdsAll, holdsAny, lineAround, markWords, queryWords, textHas } from '../../core/text-match';

/**
 * One A4 content page in API mode (Balita, app content, Sakuna, Resident IDs), driven by its {@link Area}.
 * The list on the left; the chosen record on the right (narrow panel: grey label left, value right), with its
 * actions and the editor. Writes re-read the record first and stop with the yellow warning and Updated tags when
 * someone else changed it.
 */
/** Rows per page (v1.1.3 paging). */
const PAGE = 50;
/** A field's label without its note in brackets: "Ends on (Optional)" → "Ends on". */
const plainLabel = (f: Field) => f.label.replace(/ \(.*\)$/, '');

@Component({
  selector: 'app-live-content-board',
  imports: [
    PageFrame,
    ListState,
    ConfirmDialog,
    DialogKeys,
    Icon,
    ContentThumb,
    PostComments,
    PrivacyTools,
    TemplateHelp,
    NgTemplateOutlet,
    RouterLink,
    Pager,
  ],
  template: `
    @if (area.master; as m) {
    <!-- Owner (17 Dec 2026, "tidy up this UI"): Roles has the same green banner as every other page, its New role
         button and count inside it, and the Access control tabs under it (drawn by the banner). -->
    <app-page-frame [tab]="tab" [active]="area.sub" [title]="area.title" [desc]="desc" [live]="true" [action]="canCreate() ? 'New ' + area.noun : ''" (act)="startNew()">
      <span inBanner class="pill plain on-brand bcount">{{ shownCount() }} {{ shownCount() === 1 ? area.noun : plural(area.noun) }}</span>
      @if (m.link; as l) { <a inBanner class="btn light" [routerLink]="l.to">{{ l.label }}</a> }
    </app-page-frame>
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    @if (conflict()) { <p class="note warn" role="status">{{ conflict() }}</p> }
    <div class="master rise d2">
      <section class="card mlist" aria-labelledby="cb-h" [attr.aria-busy]="loading()">
        <h2 id="cb-h" class="sr-only">{{ area.title }}</h2>
        <div class="mbar">
          <label class="srch msearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search {{ area.title }}</span><input type="search" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" (keyup.enter)="search.now($any($event.target).value)" [placeholder]="m.search" /></label>
          <app-pager [total]="levelRows().length" [size]="m.pageSize" [(page)]="mpage" [label]="'Pages of ' + plural(area.noun)" />
        </div>
        <div class="seg segbar fill" role="group" [attr.aria-label]="m.filter.label">
          @for (o of ['All'].concat(m.filter.options); track o) { <button type="button" [class.on]="level() === o" [attr.aria-pressed]="level() === o" (click)="setLevel(o)">{{ o }}</button> }
        </div>
        <app-list-state [loading]="loading()" [error]="error()" [count]="levelRows().length" [what]="area.title.toLowerCase()" [empty]="filtered() || level() !== 'All' ? 'Nothing matches these filters.' : area.empty" (retry)="load()" />
        @if (levelRows().length) {
          <ul class="mrows">
            @for (x of masterPage(); track x.id) {
              <li><button type="button" class="mrow" [class.on]="x.id === picked()?.id" [attr.aria-pressed]="x.id === picked()?.id" (click)="pick(x)">
                <span class="mt"><span class="mname">{{ area.name(x) || 'Untitled' }}</span><span class="msub">{{ m.sub(x) }}</span></span>
                <span class="mcount" [attr.aria-label]="m.count(x) + ' ' + (m.count(x) === 1 ? m.countLabel : plural(m.countLabel))"><app-icon name="user" [size]="14" />{{ m.count(x) }}</span>
              </button></li>
            }
          </ul>
          @if (next()) { <div class="wrap" style="justify-content: center"><button type="button" class="btn" [disabled]="loading()" (click)="more()">{{ loading() ? 'Loading…' : 'Show more' }}</button></div> }
        }
      </section>
      <div class="mside">
        @if (editing(); as ed) {
          <ng-container [ngTemplateOutlet]="editorTpl" [ngTemplateOutletContext]="{ $implicit: ed }" />
        } @else if (picked(); as x) {
          <section class="card side big" aria-labelledby="pk-h">
            <div class="dtop">
              <span class="dic" aria-hidden="true"><app-icon [name]="m.icon" [size]="20" /></span>
              <div class="dtitle">
                <h2 id="pk-h">{{ area.name(x) || 'Untitled' }}</h2>
                <div class="chips">@for (c of m.chips(x); track c.text) { <span [class]="'pill plain tone-' + c.tone">{{ c.text }}</span>@if (isUpdated(x, c.keys)) { <span class="pill tone-gold upd">Updated</span> } }</div>
              </div>
              <div class="dact">
                @if (canEdit(x)) { <button type="button" class="btn" [disabled]="busy()" (click)="startEdit(x)"><app-icon name="edit" [size]="16" />Edit</button> }
                @for (a of actionsFor(x); track a.label) {
                  <button type="button" class="btn" [class.primary]="!!a.primary?.(x) && allowed(a) && !a.danger" [class.danger]="a.danger && !a.primary?.(x)" [class.off]="!allowed(a)" [disabled]="busy() || !allowed(a)" [attr.title]="allowed(a) ? null : 'Your access does not include ' + a.need" (click)="choose(x, a)">@if (!allowed(a)) { <app-icon name="lock" [size]="14" /> } @else if (a.danger) { <app-icon name="trash" [size]="16" /> }{{ a.label }}</button>
                }
              </div>
            </div>
            <dl class="boxes">
              @for (c of m.boxes; track c.label) { <div><dt>{{ c.label }}</dt><dd [class.unset]="['Not recorded', 'Nobody yet'].includes(show(c, x))">{{ show(c, x) }}@if (isUpdated(x, c.keys)) { <span class="pill tone-gold upd">Updated</span> }</dd></div> }
            </dl>
            @if (m.tags; as t) {
              <div class="tags"><div class="thead"><h3>{{ t.label }}@if (isUpdated(x, t.keys)) { <span class="pill tone-gold upd">Updated</span> }</h3>@if (t.change && canEdit(x)) { <a class="btn small" [routerLink]="t.change(x).link" [queryParams]="t.change(x).query" [attr.aria-label]="t.change(x).label">Change</a> }</div>
                <div class="chips">@for (g of t.of(x); track g) { <span class="pill plain tone-brand-soft tag">{{ g }}</span> } @empty { <span class="muted">{{ t.none }}</span> }</div>
              </div>
            }
            @if (locked(x).length) { <p class="muted">You can view this, but your access does not include: {{ locked(x).join(', ') }}.</p> }
            @if (!canEdit(x) && !actionsFor(x).length) { <p class="muted">Nothing to do on this {{ area.noun }} right now.</p> }
            @if (m.foot) { <p class="muted mfoot">{{ m.foot }}</p> }
          </section>
        } @else if (levelRows().length) {
          <section class="card side"><p class="muted">Choose a {{ area.noun }} to see it here.</p></section>
        }
      </div>
    </div>
    } @else {
    <app-page-frame [tab]="tab" [active]="area.sub" [title]="area.title" [desc]="desc" [live]="true" [pillAfter]="!!area.bannerPill" [action]="canCreate() ? 'New ' + area.noun : privacyTools()?.canRecord() ? 'Record a request' : ''" (act)="canCreate() ? startNew() : privacyTools()?.start()">
      @if (area.bannerPill) { <span inBanner class="pill plain on-brand">{{ area.bannerPill }}</span> }
      <!-- Owner (11 Dec 2026): with no tabs or search, the count goes in the banner instead of a row of its own. -->
      @if (!area.statuses && !area.search) { <span inBanner class="pill plain on-brand bcount">{{ shownCount() }} {{ shownCount() === 1 ? area.noun : plural(area.noun) }}</span> }
    </app-page-frame>
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    @if (conflict()) { <p class="note warn" role="status">{{ conflict() }}</p> }
    @if (area.key === 'privacy') { <app-privacy-tools (opened)="showRecorded($event)" /> }

    <div class="wrap rise d2" style="gap: var(--s-3); align-items: stretch">
      <section class="card stack" style="flex: 999 1 520px; min-width: 0; gap: var(--s-2)" aria-labelledby="cb-h" [attr.aria-busy]="loading()">
        <!-- Owner (11 Dec 2026): the status tabs and the search sit on the card's own top row, the count at its right end;
             no row holds only the tabs or only the count. -->
        <h2 id="cb-h" class="sr-only">{{ area.title }}</h2>
        @if (area.statuses || area.search) {
        <div class="toolbar">
          @if (area.statuses; as sts) {
            <div class="segbar" role="group" aria-label="Filter by status">
              @for (st of sts; track st) { <button type="button" class="filter" [class.on]="status() === st" [attr.aria-pressed]="status() === st" (click)="status.set(st)">{{ st }}@if (counts()[st] !== undefined) { · {{ counts()[st] }} }</button> }
            </div>
          }
          @if (area.search) {
            <label class="search"><app-icon name="search" [size]="16" /><span class="sr-only">Search {{ area.title }}</span><input type="search" [value]="q()" (input)="search.typed($any($event.target).value)" (change)="search.now($any($event.target).value)" (keyup.enter)="search.now($any($event.target).value)" placeholder="Search" /></label>
          }
          @if (area.localSearch && filtered()) {
            <span class="muted tcount">{{ rows().length }} of {{ items().length }} {{ items().length === 1 ? area.noun : plural(area.noun) }}</span>
          } @else {
            <span class="muted tcount">{{ shownCount() }} {{ shownCount() === 1 ? area.noun : plural(area.noun) }}</span>
          }
        </div>
        }
        @if (area.note) { <p class="muted">{{ area.note }}</p> }
        <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" [what]="area.title.toLowerCase()" [empty]="filtered() ? 'Nothing matches these filters.' : area.empty" (retry)="load()" />
        @if (rows().length) {
          <div class="scroll-x"><table style="min-width: 640px"><caption class="sr-only">{{ area.title }}</caption>
            <thead><tr>@if (area.image) { <th class="pic-h">Picture</th> }@for (c of area.columns; track c.label) { <th>{{ c.label }}</th> }@if (hasStatus()) { <th>Status</th> }</tr></thead>
            <tbody>@for (r of rows(); track r.x.id) { @let x = r.x;
              <!-- QA (10 Dec 2026): the whole row opens the record; the name stays the keyboard's button. -->
              <tr class="rowpick" [class.picked]="x.id === picked()?.id" (click)="pick(x)">
                @if (area.image; as im) { <td class="pic" [style.width]="thumbWidth()"><app-content-thumb [fileId]="img(x)" [expiresAt]="exp(x)" (stale)="refetch(x)" [ratio]="im.ratio" [alt]="area.name(x)" [builtIn]="builtIn(x)" /></td> }
                @for (c of area.columns; track c.label; let first = $first) {
                  <td [class.nowrap]="c.nowrap" [class.main]="first">
                    @if (first) {
                      <button type="button" class="link" (click)="pick(x)" [attr.aria-pressed]="x.id === picked()?.id">@for (p of mark(c.value(x) || 'Untitled'); track $index) { @if (p.m) { <mark>{{ p.t }}</mark> } @else { <span>{{ p.t }}</span> } }</button>
                      @if (r.line) { <span class="hitline">{{ r.line.label }}: @for (p of mark(r.line.text); track $index) { @if (p.m) { <mark>{{ p.t }}</mark> } @else { <span>{{ p.t }}</span> } }</span> }
                    } @else if (c.pill) { <span [class]="'pill tone-' + c.pill(x)">{{ c.value(x) }}</span> } @else { {{ show(c, x) }} }
                    @if (isUpdated(x, c.keys)) { <span class="pill tone-gold upd">Updated</span> }
                  </td>
                }
                @if (hasStatus()) { <td>@if (statusOf(x)) { <span [class]="'pill tone-' + tone(x)">{{ statusOf(x) }}</span> }@if (isUpdated(x, ['status'])) { <span class="pill tone-gold upd">Updated</span> }</td> }
              </tr>
            }</tbody>
          </table></div>
          @if (next()) { <div class="wrap" style="justify-content: center"><button type="button" class="btn" [disabled]="loading()" (click)="more()">{{ loading() ? 'Loading…' : 'Show more' }}</button></div> }
        }
      </section>

      @if (!boxed() && editing(); as ed) {
        <ng-container [ngTemplateOutlet]="editorTpl" [ngTemplateOutletContext]="{ $implicit: ed }" />
      } @else if (picked(); as x) {
        <section class="card stack side" aria-labelledby="pk-h">
          @if (area.image; as im) {
            @if (changedPicture(x)) {
              <div class="pair">
                <figure><app-content-thumb [fileId]="img(x, 'live')" [expiresAt]="exp(x, 'live')" (stale)="refetch(x)" [ratio]="im.ratio" [big]="true" alt="Live in the app" [builtIn]="builtIn(x)" /><figcaption>Live in the app</figcaption></figure>
                <figure><app-content-thumb [fileId]="img(x, 'draft')" [expiresAt]="exp(x, 'draft')" (stale)="refetch(x)" [ratio]="im.ratio" [big]="true" alt="Not published yet" [builtIn]="builtIn(x)" /><figcaption><b>Not published yet</b></figcaption></figure>
              </div>
            } @else {
              <figure class="preview" [class.tall]="isTall()"><app-content-thumb [fileId]="img(x)" [expiresAt]="exp(x)" (stale)="refetch(x)" [ratio]="im.ratio" [big]="true" [alt]="area.name(x)" [builtIn]="builtIn(x)" /></figure>
            }
          }
          <div class="title"><h2 id="pk-h" tabindex="-1">{{ area.name(x) || 'Untitled' }}</h2>@if (statusOf(x)) { <span [class]="'pill tone-' + tone(x)">{{ statusOf(x) }}</span> }</div>
          <dl class="kv">
            @for (c of factsOf(x); track c.label) { <div><dt>{{ c.label }}</dt><dd>{{ show(c, x) }}@if (isUpdated(x, c.keys)) { <span class="pill tone-gold upd">Updated</span> }</dd></div> }
          </dl>
          @if (area.thread; as t) {
            <h3>{{ t.label }}@if (isUpdated(x, t.keys)) { <span class="pill tone-gold upd">Updated</span> }</h3>
            <ol class="hist">@for (m of t.of(x); track $index) { <li><span class="said">{{ m.text }}</span><span class="muted">{{ m.who }}{{ m.at ? ' · ' + at(m.at) : '' }}</span></li> } @empty { <li class="muted">None yet</li> }</ol>
          }
          @if (history(x).length) {
            <h3>History</h3>
            <ol class="hist">@for (h of history(x); track $index) { <li><span>{{ h.what }}</span><span class="muted">{{ h.by }} · {{ date(h.at) }}</span></li> }</ol>
          }
          @if (area.key === 'templates') { <app-template-help [template]="x" [title]="$any(x)['title']" [body]="$any(x)['body']" [status]="statusOf(x)" /> }
          @if (area.key === 'posts') { <app-post-comments [postId]="x.id" [canModerate]="mayPublish()" [source]="sourceOf(x)" /> }
          <div class="stack" style="gap: var(--s-2)">
            @if (canEdit(x)) { <button type="button" class="btn" [disabled]="busy()" (click)="startEdit(x)">Edit</button> }
            @else if (editLocked(x); as need) { <button type="button" class="btn off" disabled [attr.title]="'Your access does not include ' + need"><app-icon name="lock" [size]="14" />Edit</button> <p class="muted">Residents already see this {{ area.noun }}, so changing it needs {{ need }}.</p> }
            @for (a of actionsFor(x); track a.label) {
              <button type="button" class="btn" [class.primary]="!!a.primary?.(x) && allowed(a) && !a.danger" [class.danger]="a.danger && !a.primary?.(x)" [class.off]="!allowed(a)" [disabled]="busy() || !allowed(a)" [attr.title]="allowed(a) ? null : 'Your access does not include ' + a.need" (click)="choose(x, a)">@if (!allowed(a)) { <app-icon name="lock" [size]="14" /> }{{ a.label }}</button>
            }
            @if (locked(x).length) { <p class="muted">You can view this, but your access does not include: {{ locked(x).join(', ') }}.</p> }
            @if (!canEdit(x) && !actionsFor(x).length) { <p class="muted">Nothing to do on this {{ area.noun }} right now.</p> }
          </div>
        </section>
      }
    </div>
    }
    <ng-template #editorTpl let-ed>
        <section class="card stack side" aria-labelledby="ed-h">
          <h2 id="ed-h" tabindex="-1">{{ ed.id ? 'Edit ' + area.noun : 'New ' + area.noun }}</h2>
          @if (area.image; as im) {
            <div class="upload">
              <figure class="preview" [class.tall]="isTall()"><app-content-thumb [fileId]="editImage()" [ratio]="im.ratio" [big]="true" alt="Picture" [builtIn]="ed.id ? builtIn(ed) : null" /></figure>
              <label class="field">Picture
                <input type="file" accept="image/jpeg,image/png,image/webp" [disabled]="uploading() || busy()" (change)="pickFile($any($event.target))" />
              </label>
              <span class="muted hint">{{ im.guidance }}</span>
              @if (uploading()) { <span class="muted" role="status">Uploading…</span> }
              @if (uploadNote()) { <span class="note warn" role="status">{{ uploadNote() }}</span> }
              @if (uploadError()) { <span class="notice bad" role="alert">{{ uploadError() }}</span> }
              @if (editImage() && !uploading()) { <button type="button" class="btn small" [disabled]="busy()" (click)="removePicture()">Remove picture</button> }
            </div>
          }
          <div class="efields">
          @for (f of fieldsShown(); track f.key) {
            <label class="field" [class.check]="f.type === 'check'">
              @if (f.type === 'check') {
                <input type="checkbox" [checked]="!!vals()[f.key]" (change)="set(f.key, $any($event.target).checked)" /><span>{{ f.label }}</span>
              } @else {
                <span class="lbl">{{ f.label }}@if (f.required) {<span class="req-mark" aria-hidden="true">*</span>}@if (ed.id && isUpdated(ed, [f.key])) { <span class="pill tone-gold upd">Updated</span> }</span>
                @switch (f.type) {
                  @case ('textarea') { <textarea rows="4" [value]="str(f.key)" (input)="set(f.key, $any($event.target).value)" [attr.maxlength]="f.max ?? null" [attr.aria-required]="f.required ? 'true' : null" [required]="!!f.required"></textarea> }
                  @case ('lines') { <textarea rows="3" [value]="str(f.key)" (input)="set(f.key, $any($event.target).value)"></textarea> }
                  @case ('select') { <select [value]="str(f.key)" [disabled]="!!f.fixed && !!ed.id" (change)="set(f.key, $any($event.target).value)" [attr.aria-required]="f.required ? 'true' : null" [required]="!!f.required">@for (o of optionsOf(f); track o.value) { <option [value]="o.value" [selected]="str(f.key) === o.value">{{ o.label }}</option> }</select> }
                  @case ('number') { <input type="number" inputmode="numeric" [value]="str(f.key)" (input)="set(f.key, $any($event.target).value)" [attr.min]="f.min ?? null" [attr.max]="f.max ?? null" [attr.aria-required]="f.required ? 'true' : null" [required]="!!f.required" /> }
                  @case ('date') { <input type="date" [value]="str(f.key)" (input)="set(f.key, $any($event.target).value)" [attr.aria-required]="f.required ? 'true' : null" [required]="!!f.required" /> }
                  @default { <input type="text" [value]="str(f.key)" [disabled]="!!f.keptIn?.when(ed)" (input)="set(f.key, $any($event.target).value)" [attr.maxlength]="f.max ?? null" [attr.aria-required]="f.required ? 'true' : null" [required]="!!f.required" /> }
                }
                @if (f.count) { <span class="muted hint">{{ str(f.key).trim().length }} of {{ f.max }} characters</span> }
                @if (f.fixed && ed.id) { <span class="muted hint">{{ f.fixed }}</span> }
                @else if (f.keptIn?.when(ed) && f.keptIn; as k) { <span class="muted hint">{{ k.text }} @if (mayOpen(k.tab, k.sub)) { <a class="lnk" [routerLink]="['/', k.tab, k.sub]">{{ k.label }}</a> } @else {{{ k.label }}}.</span> }
                @else if (f.hint) { <span class="muted hint">{{ f.hint }}</span> }
              }
            </label>
          }
          @if (area.key === 'templates') { <app-template-help [template]="ed" [title]="str('title')" [body]="str('body')" [status]="str('status')" [editing]="true" (standard)="set('title', $event.title); set('body', $event.body)" /> }
          @if (missing().length) { <p class="muted">Still needed: {{ missing().join(', ') }}.</p> }
          @for (w of wrong(); track w) { <p class="notice bad" role="status">{{ w }}</p> }
          @if (formProblem()) { <p class="notice bad" role="alert">{{ formProblem() }}</p> }
          <div class="wrap" style="gap: var(--s-2)">
            <button type="button" class="btn primary" [disabled]="busy() || uploading() || missing().length > 0 || wrong().length > 0" (click)="save()">{{ busy() ? 'Saving…' : ed.id ? 'Save changes' : area.drafts ? 'Save as draft' : 'Save' }}</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
          </div>
          @if (saveNote(ed); as n) { <p class="muted">{{ n }}</p> }
          </div>
        </section>
    </ng-template>

    @if (boxed()) {
      <div class="veil">
        <div class="ebox" role="dialog" aria-modal="true" aria-labelledby="ed-h" appDialog (dismiss)="closeBox()">
          <ng-container [ngTemplateOutlet]="editorTpl" [ngTemplateOutletContext]="{ $implicit: editing() }" />
        </div>
      </div>
    }
    @if (allMade(); as full) {
      <app-confirm-dialog [title]="full.title" confirmLabel="" cancelLabel="OK" (cancel)="allMade.set(null)"><p>{{ full.body }}</p></app-confirm-dialog>
    }
    @if (acting(); as ac) {
      <app-confirm-dialog [title]="ac.a.label + ': ' + (area.name(ac.x) || area.noun)" [confirmLabel]="ac.a.label" [danger]="!!ac.a.danger" [busy]="busy()" [disabled]="askMissing().length > 0" (confirm)="run(ac.x, ac.a)" (cancel)="acting.set(null)">
        <p>{{ confirmText(ac.x, ac.a) }}</p>
        @for (f of ac.a.ask ?? []; track f.key) {
          <label class="field full">{{ f.label }}@if (f.required) {<span class="req-mark" aria-hidden="true">*</span>}
            @if (f.type === 'select') { <select [attr.aria-required]="f.required ? 'true' : null" [value]="askStr(f)" (change)="setAsk(f.key, $any($event.target).value)">@for (o of f.options; track o) { <option [value]="o" [selected]="askStr(f) === o">{{ o }}</option> }</select> }
            @else if (f.type === 'textarea') { <textarea rows="3" [attr.aria-required]="f.required ? 'true' : null" [value]="askStr(f)" (input)="setAsk(f.key, $any($event.target).value)" [attr.maxlength]="f.max ?? null"></textarea> }
            @else { <input type="text" [attr.aria-required]="f.required ? 'true' : null" [value]="askStr(f)" (input)="setAsk(f.key, $any($event.target).value)" [attr.maxlength]="f.max ?? null" /> }
            @if (tooShort(f)) { <span class="muted hint">Write at least {{ f.min }} characters.</span> }
          </label>
        }
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    `.notice.bad { background: var(--rose-50); color: var(--rose); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); line-height: 1.5; } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .tcount { margin-left: auto; }
    .side { flex: 1 1 320px; min-width: 0; gap: var(--s-3); }
    .title { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); } .title h2 { min-width: 0; overflow-wrap: anywhere; }
    .side .btn, .side .btn:hover { box-shadow: none; }
    td.nowrap { white-space: nowrap; } td.main { min-width: 160px; }
    th.pic-h { width: 1%; } td.pic { padding-top: var(--s-1); padding-bottom: var(--s-1); }
    figure { margin: 0; } .preview { width: 100%; } .preview.tall { width: 55%; align-self: center; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-2); } .pair figcaption { margin-top: var(--s-1); font-size: var(--fs-xs); color: var(--slate); text-align: center; }
    .upload { display: flex; flex-direction: column; gap: var(--s-1); }
    .efields { display: contents; }
    /* A pop-up is made and edited in a box over the page: its picture on the left, its words on the right. */
    .veil { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: var(--s-3); background: rgb(15 23 42 / 0.45); }
    .ebox { width: min(760px, 100%); max-height: 100%; overflow-y: auto; border-radius: var(--r-lg); background: var(--white); box-shadow: 0 20px 50px rgb(15 23 42 / 0.25); }
    .ebox:focus { outline: none; }
    .ebox .side { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: var(--s-3) var(--s-4); align-items: start; padding: var(--s-4); border: 0; box-shadow: none; }
    .ebox h2 { grid-column: 1 / -1; font-size: var(--fs-lg); font-weight: 600; }
    .ebox .efields { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .ebox .efields > .wrap { flex-direction: row-reverse; justify-content: flex-start; }
    @media (max-width: 700px) { .ebox .side { grid-template-columns: minmax(0, 1fr); } }
    h3 { font-size: var(--fs-sm); font-weight: 600; }
    .hist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); } .hist li { display: flex; flex-direction: column; gap: var(--s-0); }
    .hist .said { overflow-wrap: anywhere; white-space: pre-line; } dl.kv dd { white-space: pre-line; }
    h2[tabindex='-1']:focus { outline: none; } p.notice { margin: 0; }
    tr.picked td { background: var(--brand-50); }
    tr.rowpick { cursor: pointer; }
    @media (hover: hover) and (pointer: fine) { tr.rowpick:hover td { background: var(--slate-50); } tr.rowpick.picked:hover td { background: var(--brand-50); } }
    td.main .link { padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; text-align: left; cursor: pointer; }
    td.main .link:hover { text-decoration: underline; }
    td.main mark { padding: 0 var(--s-0); border-radius: 3px; background: var(--gold-50); color: inherit; font-weight: 600; }
    td.main .hitline { display: block; margin-top: var(--s-0); color: var(--muted); font-size: var(--fs-xs); line-height: 1.4; white-space: normal; }
    .upd { margin-left: var(--s-1); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.check { flex-direction: row; align-items: center; gap: var(--s-2); color: var(--ink); }
    .field.check input[type=radio], .field.check input[type=checkbox] { flex-shrink: 0; margin: 0; accent-color: var(--brand); }
    .field input:not([type=checkbox]):not([type=radio]), .field select, .field textarea { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; }
    .field textarea { resize: vertical; }
    .lbl { white-space: normal; } .hint { font-size: var(--fs-xs); }
    .field.full { width: 100%; }
    .btn.step, .side .btn { justify-content: center; } .btn.off { background: var(--paper); color: var(--muted); }
    /* List and detail (owner's board 27 B, 8 Dec 2026). */
    .sp { flex: 1; }
    .lnk { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--brand-700); font-weight: 500; text-decoration: none; }
    .lnk:hover { text-decoration: underline; }
    .master { display: grid; grid-template-columns: minmax(18rem, 26rem) minmax(0, 1fr); gap: var(--s-4); align-items: start; }
    .mlist { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    /* The search and, at its right end, the pager: one row (owner, 11 Dec 2026). */
    .mbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .msearch { flex: 1 1 12rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
    .msearch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .mlist .msearch input[type='search'] { flex: 1; min-width: 0; min-height: 0; padding: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); }
    .srch input:focus { outline: none; }
    .mrows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .mrow { width: 100%; display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid transparent; border-radius: var(--r-md); background: transparent; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
    .mrow:hover { background: var(--brand-50); }
    .mrow.on { background: var(--brand-50); border-color: var(--brand-200); }
    .mrow.on .mname { color: var(--brand-700); }
    .mt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .mname { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .msub { font-size: var(--fs-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mcount { flex: none; display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .mside { min-width: 0; display: flex; flex-direction: column; }
    .big { gap: var(--s-4); }
    .dtop { display: flex; align-items: flex-start; gap: var(--s-3); padding-bottom: var(--s-3); border-bottom: 1px solid var(--line); }
    .dic { flex: none; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); display: inline-flex; align-items: center; justify-content: center; background: var(--brand-50); color: var(--brand-700); }
    .dtitle { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .dtitle h2 { font-size: var(--fs-xl); font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--s-1); }
    .dact { flex: none; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .dact .btn { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl); }
    .boxes { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
    .boxes > div { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); min-width: 0; }
    /* No dead space: a lone last box takes the whole row. */
    .boxes > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .boxes dt { font-size: var(--fs-xs); color: var(--muted); }
    .boxes dd { margin: 0; font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
    .boxes dd.unset { font-weight: 400; color: var(--slate); }
    .tags { display: flex; flex-direction: column; gap: var(--s-2); }
    .tags h3 { font-size: var(--fs-sm); font-weight: 500; color: var(--slate); }
    .tags .thead { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .tag { font-size: var(--fs-sm); }
    .mfoot { margin-top: var(--s-2); font-size: var(--fs-xs); }
    @media (max-width: 960px) { .master { grid-template-columns: minmax(0, 1fr); } .dtop { flex-wrap: wrap; } }
    @media (max-width: 600px) { .boxes { grid-template-columns: minmax(0, 1fr); } }`,
})
export class LiveContentBoard {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(ContentApi);
  private readonly route = inject(ActivatedRoute);
  private readonly snap = this.route.snapshot;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly area: Area = { ...AREAS, ...A5_AREAS }[this.snap.data['area'] as string];
  /** Balita (until B2): /balita/balita-posts/:id opens that post, /new opens a new one. */
  private deepLink: { id: string | null; create: boolean } | null = {
    // Also ?id= (Roles › a role, from the role's own pages: "‹ Municipal Administrator").
    // And ?open= (My work queue and the bell: a problem report or a privacy request).
    id: this.snap.paramMap.get('id') ?? this.snap.queryParamMap?.get('id') ?? this.snap.queryParamMap?.get('open') ?? null,
    create: !!this.snap.data['create'],
  };
  protected readonly tab = tabByKey(this.area.tab)!;
  protected readonly desc = pageFor(this.area.tab, this.area.sub)?.desc ?? '';

  protected readonly status = signal('All');
  protected readonly q = signal('');
  /** Filters as you type; asks the server once typing pauses. */
  protected readonly search = searchAsYouType((v) => this.q.set(v));
  protected readonly items = signal<ContentItem[]>([]);
  /** Cursor of the next page, when the list has more (v1.1.3). */
  protected readonly next = signal<string | null>(null);
  /** The whole filtered list's size when the server counted it, else what is loaded. */
  protected readonly shownCount = computed(() => {
    const c = this.counts()[this.status()];
    return this.next() && typeof c === 'number' && !this.q().trim() ? c : this.items().length;
  });
  protected readonly counts = signal<Record<string, number>>({});
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  /** Why the form could not be saved, said beside its Save button. */
  protected readonly formProblem = signal('');
  protected readonly conflict = signal('');
  protected readonly busy = signal(false);
  /** The record open in the side panel. */
  protected readonly picked = signal<ContentItem | null>(null);
  /** The record being edited ({ id: '' } for a new one), with the copy it started from. */
  protected readonly editing = signal<ContentItem | null>(null);
  protected readonly vals = signal<Record<string, unknown>>({});
  protected readonly acting = signal<{ x: ContentItem; a: Action } | null>(null);
  /** The action's preview answer (audience count) for the open dialog; null while loading or when it failed. */
  protected readonly previewData = signal<Record<string, unknown> | null>(null);
  protected readonly askVals = signal<Record<string, unknown>>({});
  /** After a conflict: which record, and which of its fields changed. */
  private readonly updated = signal<{ id: string; keys: Set<string> } | null>(null);

  /** Privacy requests only: the officer's card and the form, whose button sits in the banner. */
  protected readonly privacyTools = viewChild(PrivacyTools);
  private readonly images = inject(ContentImages);
  private readonly cropper = inject(ImageCropper);
  /** Balita categories for the Category select (`GET /staff/categories`). */
  protected readonly categories = signal<{ value: string; label: string }[]>([]);
  protected readonly uploading = signal(false);
  protected readonly uploadNote = signal('');
  protected readonly uploadError = signal('');
  /** A picture chosen in the editor (undefined: unchanged). */
  private readonly newImage = signal<string | null | undefined>(undefined);
  protected readonly editImage = computed(() =>
    this.newImage() !== undefined ? this.newImage()! : imageOf(this.editing(), 'draft', this.area.image?.field),
  );
  protected readonly isTall = computed(() => !!this.area.image && this.area.image.shape < 1);
  protected readonly thumbWidth = computed(() =>
    !this.area.image ? null : this.area.image.shape >= 1 ? '96px' : this.area.image.shape > 0.6 ? '60px' : '44px',
  );
  protected readonly filtered = computed(() => this.status() !== 'All' || !!this.q().trim());
  /**
   * The rows the table shows. Help & FAQ (owner, 18 Dec 2026, before/after section 40): the server sends every question
   * and ignores the search and the tab, so the portal narrows the loaded list: the tab, then every word typed. Questions
   * holding the words come first; the others show the answer or section line that holds them.
   */
  protected readonly rows = computed(() => {
    const ls = this.area.localSearch;
    if (!ls) return this.items().map((x) => ({ x, line: null as { label: string; text: string } | null }));
    const st = this.status(),
      q = queryWords(this.q());
    const inTab = this.items().filter((x) => st === 'All' || String(x.status ?? '') === st);
    if (!q.length) return inTab.map((x) => ({ x, line: null }));
    const first: { x: ContentItem; line: { label: string; text: string } | null }[] = [];
    const then: typeof first = [];
    for (const x of inTab) {
      const lines = ls.lines(x);
      if (!holdsAll([this.area.name(x), ...lines.map(([, t]) => t)].join(' '), q)) continue;
      if (holdsAll(this.area.name(x), q)) first.push({ x, line: null });
      else {
        const [label, text] = lines.find(([, t]) => holdsAny(t, q)) ?? lines[0];
        then.push({ x, line: { label, text: lineAround(text, q) } });
      }
    }
    return [...first, ...then];
  });
  /** List and detail (owner's board 27 B): the level filter, and the page of the two-line list. */
  protected readonly level = signal('All');
  protected readonly mpage = signal(0);
  /** The loaded rows that match the search (name or second line; also here, as the list reads them all) and the level. */
  protected readonly levelRows = computed(() => {
    const m = this.area.master;
    if (!m) return this.items();
    return this.items().filter(
      (x) => (this.level() === 'All' || m.filter.of(x) === this.level()) && textHas(`${this.area.name(x)} ${m.sub(x)}`, this.q()),
    );
  });
  protected readonly masterPage = computed(() => pageOf(this.levelRows(), this.mpage(), this.area.master?.pageSize ?? 10).rows);
  private readonly me = computed(() => this.access.current());
  private readonly mayCreate = computed(() => !!this.area.createNeed && !!this.area.fields && this.may(this.area.createNeed));
  /** A field each record has for itself (a pop-up's app tab): its choices no record has yet. Null when the area has no such field. */
  private readonly free = computed(() => {
    const f = this.area.fields?.find((x) => x.oneEach);
    if (!f) return null;
    const taken = new Set(this.items().map((x) => f.oneEach!(x)));
    return (f.options ?? []).filter((o) => !taken.has(o));
  });
  /** Every choice is taken, so a new record could never be saved. */
  private readonly noneFree = computed(() => this.free()?.length === 0);
  /** The form is open in the box over the page. */
  protected readonly boxed = computed(() => !!this.area.formInBox && !!this.editing());
  /** Escape, as Cancel: not while the picture or the record is being sent. */
  protected closeBox() {
    if (!this.busy() && !this.uploading()) this.editing.set(null);
  }
  /** The open message that says so; null when closed. */
  protected readonly allMade = signal<Area['allMade'] | null>(null);
  /** With such a field, New waits for the list: only then is it known which choices are free. */
  protected readonly canCreate = computed(
    () => this.mayCreate() && (!this.free() || this.items().length > 0 || (!this.loading() && !this.error())),
  );
  protected readonly fieldsShown = computed(() => (this.area.fields ?? []).filter((f) => f.showWhen?.(this.vals()) ?? true));
  protected readonly missing = computed(() =>
    this.fieldsShown()
      .filter((f) => !this.ok(f, this.vals()[f.key]))
      .map(plainLabel),
  );
  /** Filled in, but the server would refuse it: "Ends on: this is before the start date." */
  protected readonly wrong = computed(() => {
    const ed = this.editing();
    if (!ed) return [];
    const c = { vals: this.vals(), items: this.items(), item: ed.id ? ed : null };
    return this.fieldsShown().flatMap((f) => {
      const v = String(this.vals()[f.key] ?? '').trim();
      if (!v || !this.ok(f, v)) return [];
      const why = f.check?.(v, c) ?? (f.count && f.max && v.length > f.max ? `use ${f.max} characters or fewer` : null);
      return why ? [`${plainLabel(f)}: ${why}.`] : [];
    });
  });
  /** Offices, officials and halls have no status: no empty column for them. */
  protected readonly hasStatus = computed(() => !!this.area.statuses || this.items().some((x) => !!this.statusOf(x)));
  protected readonly askMissing = computed(() =>
    (this.acting()?.a.ask ?? []).filter((f) => !this.ok(f, this.askVals()[f.key] ?? f.options?.[0])).map((f) => f.label),
  );

  constructor() {
    // The bell or the queue, used while this page is already open, changes only ?open=.
    this.route.queryParamMap?.pipe(takeUntilDestroyed()).subscribe((m) => {
      const id = m.get('open');
      if (id && !this.deepLink) void this.openRecord(id);
    });
    // Live run (18 Dec 2026): after a search or a level, the open role is one the list still shows (the first), never a
    // role the list has just hidden.
    effect(() => {
      if (!this.area.master) return;
      const rows = this.levelRows(),
        p = untracked(() => this.picked());
      if (untracked(() => this.editing())) return;
      if (rows.length && (!p || !rows.some((x) => x.id === p.id))) untracked(() => this.picked.set(rows[0]));
    });
    if (
      (this.area.fields ?? []).some((f) => f.optionsFrom === 'categories') ||
      [...this.area.columns, ...this.area.facts].some((c) => c.lookup === 'categories')
    )
      void this.loadCategories();
    effect(() => {
      if (!this.area.localSearch) {
        this.status();
        this.q();
      }
      this.me();
      if (this.area.scoped) this.access.scopeFilter();
      untracked(() => {
        this.mpage.set(0);
        void this.load();
      });
    });
  }

  protected setLevel(o: string) {
    this.level.set(o);
    this.mpage.set(0);
  }

  /** The next page (v1.1.3 paging). */
  protected more() {
    const c = this.next();
    if (c) void this.load(c);
  }

  private listRead = 0;

  /** Roles: the holders' names (Admin users), when this person may read them; their IDs stay otherwise. */
  private holderNamesRead = false;
  private async readHolderNames() {
    if (this.holderNamesRead || !canOpenSub(this.access.current(), 'access', 'admin-users')) return;
    this.holderNamesRead = true;
    // Every page of the staff list (up to 10 pages of 50), so no holder is left unnamed because the list was long.
    const names: (readonly [string, string])[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const r = await this.api.list('/staff/users', { limit: 50, cursor }).catch(() => null);
      if (!r) break;
      names.push(...r.items.map((u) => [String(u['person_id']), String(u['name'])] as const));
      if (!r.next_cursor) break;
      cursor = r.next_cursor;
    }
    if (!names.length) return;
    setRoleHolderNames(names);
    this.items.update((all) => [...all]);
  }
  async load(cursor: string | null = null, context?: () => boolean) {
    const read = ++this.listRead;
    const current = () => read === this.listRead && (!context || context());
    this.loading.set(true);
    this.error.set('');
    try {
      const scope = this.area.scoped && this.access.scopeFilter() !== 'ALL' ? this.access.scopeFilter() : undefined;
      const r = await this.api.list(this.area.path, {
        status: this.area.localSearch || this.status() === 'All' ? undefined : this.status(),
        q: this.area.search && !this.area.localSearch ? this.q().trim() || undefined : undefined,
        barangay: scope,
        limit: PAGE,
        cursor: cursor ?? undefined,
      });
      if (!current()) return;
      if (this.area.key === 'roles' && !cursor) void this.readHolderNames();
      const k = this.area.idKey;
      const rows = k ? r.items.map((x) => ({ ...x, id: String(x[k]) })) : r.items;
      this.items.update((all) => (cursor ? [...all, ...rows.filter((x) => !all.some((y) => y.id === x.id))] : rows));
      this.next.set(r.next_cursor ?? null);
      if (cursor) return;
      const served = r.counts ? this.countsOf(r.counts) : null;
      this.countsServed = !!served;
      // Tabs the server sends no count for (advisories, privacy requests, FAQ drafts): counted when the full list is here.
      if (this.area.statuses && (this.area.localSearch || (this.status() === 'All' && !this.q().trim())) && !r.next_cursor) {
        const c: Record<string, number> = {};
        for (const st of this.area.statuses) if (st !== 'All') c[st] = rows.filter((x) => x.status === st).length;
        this.counts.set({ ...c, ...served });
      } else if (served) this.counts.set(served);
      const p = this.picked();
      if (p) this.picked.set(rows.find((x) => x.id === p.id) ?? null);
      const dl = this.deepLink;
      this.deepLink = null;
      if (dl?.create && this.canCreate()) this.startNew();
      else if (dl?.id) {
        const hit = rows.find((x) => x.id === dl.id) ?? (await this.api.fresh(this.area.path, dl.id).catch(() => null));
        if (hit && current()) this.pick(hit);
        else if (current() && this.snap.queryParamMap?.get('open')) this.problem.set(this.goneText());
      } else if (this.area.master && !this.picked() && !this.editing() && rows.length) this.picked.set(rows[0]);
    } catch (e) {
      if (!current()) return;
      if (!cursor) this.items.set([]);
      if (context) {
        this.counts.set({});
        this.next.set(null);
      }
      this.error.set(describeError(e));
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  private countsServed = false;
  /**
   * After a change, the list again and, when it is narrowed and the server sends no counts (events), the filter buttons'
   * counts from the whole list: an event archived under Published leaves that count and joins Archived. With more than
   * one page there is no count to show.
   */
  private async reload() {
    await this.load();
    const sts = this.area.statuses;
    if (!sts || this.area.localSearch || this.countsServed || (this.status() === 'All' && !this.q().trim())) return;
    const read = this.listRead;
    const scope = this.area.scoped && this.access.scopeFilter() !== 'ALL' ? this.access.scopeFilter() : undefined;
    const r = await this.api.list(this.area.path, { barangay: scope, limit: PAGE }).catch(() => null);
    if (read !== this.listRead) return;
    const known = r && !r.next_cursor ? sts.filter((st) => st !== 'All') : [];
    this.counts.set(Object.fromEntries(known.map((st) => [st, r!.items.filter((x) => x.status === st).length])));
  }

  private goneText() {
    return `This ${this.area.noun} can't be opened. It may have been removed, or it is outside your access.`;
  }
  /** Privacy requests: the list is read again and the request just recorded (or already open) opens. */
  protected async showRecorded(id: string) {
    await this.load();
    await this.openRecord(id);
  }
  /** Opens one record by its id, from the loaded rows or the server. */
  private async openRecord(id: string) {
    const hit = this.items().find((x) => x.id === id) ?? (await this.api.fresh(this.area.path, id).catch(() => null));
    if (hit) this.pick(hit);
    else this.problem.set(this.goneText());
  }

  /** Server counts keyed by status (lower or title case) → the filter labels, with All as the sum. */
  private countsOf(c: Record<string, number>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const st of this.area.statuses ?? []) {
      const n = c[st] ?? c[st.toLowerCase()];
      if (typeof n === 'number') out[st] = n;
    }
    if (typeof c['all'] === 'number' || typeof c['All'] === 'number') out['All'] = c['all'] ?? c['All'];
    return out;
  }

  protected pick(x: ContentItem) {
    this.editing.set(null);
    this.picked.set(x);
    this.notice.set('');
    this.problem.set('');
    this.reveal();
  }

  /** On a narrow window the panel sits below the list: go to it and put the focus on its title (content-15). */
  private reveal() {
    if (this.boxed()) return;
    afterNextRender(
      () => {
        const root = this.host.nativeElement;
        const list = root.querySelector('section[aria-labelledby="cb-h"]')?.getBoundingClientRect();
        const title = root.querySelector<HTMLElement>('#ed-h, #pk-h');
        const panel = title?.closest('section');
        if (!list?.height || !panel || panel.getBoundingClientRect().top < list.bottom) return;
        panel.scrollIntoView?.({ block: 'start' });
        title!.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  /** Every category's display name, Hidden ones too, for showing existing records. */
  private readonly categoryNames = signal(new Map<string, string>());
  protected readonly plural = plural;

  /** A cell or fact value; categories by their server name, else title case. */
  protected show(c: Column, x: ContentItem): string {
    if (c.lookup !== 'categories') return c.value(x);
    const raw = String(x[c.keys[0]] ?? '').trim();
    if (!raw) return c.value(x);
    return this.categoryNames().get(raw) || raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  }

  private async loadCategories() {
    try {
      const r = await this.api.list('/staff/categories');
      this.categoryNames.set(new Map(r.items.map((c) => [String(c['key']), String(c['name'] ?? '')])));
      this.categories.set(
        r.items.filter((c) => c['status'] !== 'Hidden').map((c) => ({ value: String(c['key']), label: String(c['name']) })),
      );
    } catch {
      this.categories.set([]);
    }
  }

  protected optionsOf(f: Field): { value: string; label: string }[] {
    const blank = f.blank !== undefined ? [{ value: '', label: f.blank }] : [];
    if (f.optionsFrom === 'categories') {
      const cur = this.str(f.key);
      const known = this.categories();
      // A category the list no longer offers stays selectable, so saving does not silently drop it.
      return [...blank, ...known, ...(cur && !known.some((k) => k.value === cur) ? [{ value: cur, label: cur }] : [])];
    }
    // The sections questions already have, each once however its capitals are typed, then the field's own option.
    if (f.optionsFrom === 'sections') {
      const seen = new Map<string, string>();
      const mine = this.str(f.key);
      for (const v of [f.options?.includes(mine) ? '' : mine, ...this.items().map((x) => String(x[f.key] ?? ''))])
        if (v.trim() && !seen.has(v.trim().toLowerCase())) seen.set(v.trim().toLowerCase(), v);
      return [
        ...blank,
        ...[...seen.values()].map((v) => ({ value: v, label: v })),
        ...(f.options ?? []).map((o) => ({ value: o, label: f.optionLabel?.(o) ?? o })),
      ];
    }
    // A new record is offered only the choices no other record has.
    const options = (f.oneEach && !this.editing()?.id && this.free()) || f.options || [];
    return [
      ...blank,
      ...options.filter((o) => o !== '' || !blank.length).map((o) => ({ value: o, label: f.optionLabel?.(o) ?? (o || 'None') })),
    ];
  }

  protected builtIn(x: ContentItem) {
    return this.area.builtIn?.(x) ?? null;
  }
  protected img(x: ContentItem, copy: 'live' | 'draft' = 'draft') {
    return imageOf(x, copy, this.area.image?.field);
  }
  protected exp(x: ContentItem, copy: 'live' | 'draft' = 'draft') {
    return photoOf(x, copy, this.area.image?.field)?.expiresAt ?? null;
  }
  private readonly refetching = new Set<string>();
  /** A signed picture link expired or failed: fetch the item again for fresh links (once per item at a time). */
  protected async refetch(x: ContentItem) {
    if (this.refetching.has(x.id)) return;
    this.refetching.add(x.id);
    try {
      const fresh = await this.api.fresh(this.area.path, x.id);
      if (!fresh) return;
      this.items.update((all) => all.map((y) => (y.id === fresh.id ? fresh : y)));
      if (this.picked()?.id === fresh.id) this.picked.set(fresh);
    } catch {
      // The placeholder stays; the next list load brings new links.
    } finally {
      setTimeout(() => this.refetching.delete(x.id), 10_000);
    }
  }
  protected changedPicture(x: ContentItem) {
    return pictureChanged(x);
  }
  protected confirmText(x: ContentItem, a: Action) {
    const d = this.previewData();
    if (d && a.confirmWith) return a.confirmWith(x, d);
    return typeof a.confirm === 'function' ? a.confirm(x) : (a.confirm ?? '');
  }

  protected async pickFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    const spec = this.area.image;
    if (!file || !spec) return;
    this.uploadNote.set('');
    this.uploadError.set('');
    if (file.size > 10 * 1024 * 1024) {
      this.uploadError.set('That picture is over 10 MB. Choose a smaller one.');
      input.value = '';
      return;
    }
    this.uploading.set(true);
    try {
      // v1.1.4: the server only takes the app's shape, so crop in the centre first and say what was trimmed.
      let fitted: Fitted;
      try {
        fitted = await this.cropper.fit(file, spec.shape);
      } catch {
        this.uploadError.set('This picture could not be read. Use a JPG, PNG or WebP picture.');
        return;
      }
      const up = await this.images.upload(fitted.file, spec.purpose);
      this.newImage.set(up.id);
      if (fitted.cropped) {
        const [w, h] = fitted.cropped.from;
        const r = w / h;
        const kind = Math.abs(r - 1) < 0.05 ? 'square' : r > 1 ? 'wide' : 'tall';
        this.uploadNote.set(
          `This picture was ${w} × ${h} px (${kind}). The app shows ${spec.shapeName}, so ${r > spec.shape ? 'the sides were' : 'the top and bottom were'} trimmed to ${fitted.cropped.to[0]} × ${fitted.cropped.to[1]} px. Check the preview.`,
        );
      }
    } catch (e) {
      this.uploadError.set(
        e instanceof ApiError && e.code === 'IMAGE_ASPECT_RATIO'
          ? aspectProblem(e.details, spec)
          : e instanceof ApiError && e.code === 'FILE_TOO_LARGE'
            ? 'That picture is too large to upload.'
            : e instanceof ApiError && e.code === 'FILE_TYPE_NOT_ALLOWED'
              ? 'Use a JPG, PNG or WebP picture.'
              : describeError(e),
      );
    } finally {
      this.uploading.set(false);
    }
  }

  protected startNew() {
    if (this.noneFree() && this.area.allMade) {
      this.allMade.set(this.area.allMade);
      return;
    }
    const blank: Record<string, unknown> = {};
    for (const f of this.area.fields ?? [])
      blank[f.key] =
        f.type === 'check'
          ? true
          : f.type === 'select' && f.blank === undefined
            ? (((f.oneEach && this.free()) || f.options)?.[0] ?? '')
            : '';
    this.vals.set(blank);
    this.resetUpload();
    this.editing.set({ id: '' });
    this.clearMessages();
    this.reveal();
  }

  protected startEdit(x: ContentItem) {
    this.vals.set({ ...(this.area.values?.(x) ?? {}) });
    this.resetUpload();
    this.editing.set(x);
    this.clearMessages();
    this.reveal();
  }

  /** Takes the uploaded picture off (on Save); the app then shows its own picture, or none. */
  protected removePicture() {
    this.newImage.set(null);
    this.uploadError.set('');
    const ed = this.editing();
    this.uploadNote.set(
      'The picture is taken off when you save.' + (ed?.id && this.builtIn(ed) ? ' The app then shows its own picture.' : ''),
    );
  }

  /** What saving does to what residents see (content-07). */
  protected saveNote(ed: ContentItem): string {
    if (!ed.id || !this.area.drafts) return '';
    if ('live' in ed) return 'Saving keeps it as it is in the app until it is published.';
    if (ed.status !== 'Published') return 'Residents do not see it until it is published.';
    return ['Residents see this change right away.', this.area.liveEditNote?.(ed)].filter(Boolean).join(' ');
  }

  protected set(key: string, v: unknown) {
    this.vals.update((o) => ({ ...o, [key]: v }));
  }
  protected setAsk(key: string, v: unknown) {
    this.askVals.update((o) => ({ ...o, [key]: v }));
  }
  protected str(key: string) {
    const v = this.vals()[key];
    return v === null || v === undefined ? '' : String(v);
  }
  protected askStr(f: Field) {
    const v = this.askVals()[f.key] ?? f.options?.[0] ?? '';
    return String(v);
  }

  /** A dialog's text with fewer characters than the server takes: the button is off, and this says why. */
  protected tooShort(f: Field) {
    return (
      f.type !== 'select' && f.type !== 'number' && (f.min ?? 0) > 1 && this.askStr(f).trim().length < f.min! && !this.ok(f, this.askStr(f))
    );
  }
  private ok(f: Field, v: unknown): boolean {
    const t = v === null || v === undefined ? '' : String(v).trim();
    if (f.required && !t) return false;
    if (f.type === 'number')
      return (
        !t || (Number.isFinite(Number(t)) && (f.min === undefined || Number(t) >= f.min) && (f.max === undefined || Number(t) <= f.max))
      );
    if (t && f.min !== undefined && f.type !== 'select' && t.length < f.min) return false;
    return true;
  }

  private may(action: string) {
    const me = this.me();
    return !!me && can(me, this.area.tab, this.area.item, action);
  }
  protected mayOpen(tab: string, sub: string) {
    return canOpenSub(this.me(), tab, sub);
  }
  /** A post's name as its replies carry it (the server's rule), for the reply box under its comments. */
  protected sourceOf(x: ContentItem) {
    return String(x['official'] ?? '').trim() || LGU_SOURCE;
  }
  protected canEdit(x: ContentItem) {
    return this.mayEdit(x) && !this.editLocked(x);
  }
  private mayEdit(x: ContentItem) {
    return !!this.area.fields && !!this.area.editNeed && this.may(this.area.editNeed) && (this.area.editable?.(x) ?? true);
  }
  /** The access this person lacks to edit this record, when only that stops them (a published event needs Publish). */
  protected editLocked(x: ContentItem): string | null {
    const also = this.area.editAlso?.(x);
    return also && this.mayEdit(x) && !this.may(also) ? also : null;
  }
  protected factsOf(x: ContentItem) {
    return this.area.facts.filter((c) => c.showWhen?.(x) ?? true);
  }
  protected actionsFor(x: ContentItem) {
    return this.area.actions.filter((a) => a.when(x) && (!a.hideLocked || this.allowed(a)));
  }
  protected allowed(a: Action) {
    return this.may(a.need);
  }
  /** Balita posts: hiding or restoring a resident's comment needs Publish (the backend checks it too). */
  protected mayPublish() {
    return this.may('Publish');
  }
  protected locked(x: ContentItem) {
    return this.actionsFor(x)
      .filter((a) => !this.allowed(a))
      .map((a) => a.label);
  }

  protected choose(x: ContentItem, a: Action) {
    this.clearMessages();
    const question = typeof a.confirm === 'function' ? a.confirm(x) : a.confirm;
    if (!question && !a.ask) {
      void this.run(x, a);
      return;
    }
    this.askVals.set({});
    this.previewData.set(null);
    this.acting.set({ x, a });
    if (a.preview) {
      const want = this.acting();
      this.api.read<Record<string, unknown>>(a.preview.path, a.preview.query(x)).then(
        (d) => this.acting() === want && this.previewData.set(d),
        () => undefined, // keep the plain wording; publishing is still allowed
      );
    }
  }

  protected async save() {
    const ed = this.editing();
    if (!ed || !this.area.body) return;
    const raw = this.area.body(this.vals(), !ed.id) as Record<string, unknown>;
    const body = this.area.image ? withImage(raw, this.newImage(), this.area.image.field) : raw;
    await this.write(ed, async () => {
      const edit = () =>
        this.area.editMethod === 'put'
          ? this.api.put(this.area.path, ed.id, body, this.versionOf(ed))
          : this.api.patch(this.area.path, ed.id, body, this.versionOf(ed));
      const saved = ed.id
        ? await this.api.guarded(this.area.path, ed, edit, this.guardOpts())
        : await this.api.create(this.area.path, body);
      this.editing.set(null);
      return {
        saved,
        done: ed.id
          ? 'Changes saved.'
          : this.area.drafts
            ? `The ${this.area.noun} was saved as a draft.`
            : `The ${this.area.noun} was added.`,
      };
    });
  }

  protected async run(x: ContentItem, a: Action) {
    const v: Record<string, unknown> = {};
    for (const f of a.ask ?? []) v[f.key] = this.askVals()[f.key] ?? f.options?.[0] ?? '';
    if (this.area.path === '/staff/problem-reports' && a.verb === 'reply') {
      await this.replyOnce(x, a, v);
      return;
    }
    await this.write(
      x,
      async () => {
        const ev = this.versionOf(x);
        // 'delete' and 'patch' are those methods on the record (Action.verb); anything else is a POST to the verb's path.
        const go = () =>
          a.verb === 'delete'
            ? this.api.remove(this.area.path, x.id, ev)
            : a.verb === 'patch'
              ? this.api.patch(this.area.path, x.id, (a.body ? a.body(x, v) : {}) as Record<string, unknown>, ev)
              : this.api.act(this.area.path, x.id, a.verb, a.body ? (a.body(x, v) as Record<string, unknown>) : undefined, ev);
        const saved = await this.api.guarded(this.area.path, x, go, this.guardOpts());
        this.acting.set(null);
        return { saved: a.verb === 'delete' ? null : (saved as ContentItem), done: this.doneText(a, x) };
      },
      Object.fromEntries((a.ask ?? []).map((f) => ['/' + f.key, f.label])),
    );
  }

  private doneText(a: Action, x: ContentItem) {
    return typeof a.done === 'function' ? a.done(x) : a.done;
  }

  private async replyOnce(x: ContentItem, a: Action, values: Record<string, unknown>) {
    if (this.busy()) return;
    const actor = this.access.signedIn(),
      person = this.access.current(),
      scope = this.access.scopeFilter(),
      status = this.status(),
      query = this.q();
    const current = () =>
      scope === this.access.scopeFilter() &&
      status === this.status() &&
      query === this.q() &&
      !!actor &&
      actor === this.access.signedIn() &&
      person === this.access.current() &&
      this.may('Reply');
    this.busy.set(true);
    this.clearMessages();
    let sent = false;
    try {
      await this.api.act(
        this.area.path,
        x.id,
        'reply',
        a.body ? (a.body(x, values) as Record<string, unknown>) : {},
        this.versionOf(x),
        current,
      );
      sent = true;
      if (!current()) return;
      this.acting.set(null);
      const fresh = await this.api.one(this.area.path, x.id);
      if (!current()) return;
      await this.load(null, current);
      if (!current()) return;
      this.picked.set(fresh);
      this.notice.set(this.doneText(a, x));
      this.toasts.success(this.doneText(a, x));
    } catch (e) {
      if (!current()) return;
      this.acting.set(null);
      this.picked.set(null);
      // Refused by the server (4xx): not sent, for certain. Anything else (no answer, a server fault) may have been saved.
      const refused = !sent && e instanceof ApiError && e.status >= 400 && e.status < 500;
      const wrote = ` You wrote: "${String(values['text'] ?? '').trim()}"`;
      const why = describeError(e, { '/text': 'Reply' });
      this.problem.set(
        sent
          ? 'Your reply was sent, but the report could not be read again. ' + why
          : refused
            ? 'Your reply was not sent. ' + why + wrote
            : 'It is not known if your reply was sent. Read the messages on the report before you send it again. ' + why + wrote,
      );
      try {
        const fresh = await this.api.one(this.area.path, x.id);
        if (!current()) return;
        await this.load(null, current);
        if (!current()) return;
        this.picked.set(fresh);
        // SUP-05, SUP-12: one plain message when a colleague closed or answered it first.
        const count = (r: ContentItem) => (Array.isArray(r['replies']) ? r['replies'].length : 0);
        if (refused && fresh.status === 'Closed')
          this.problem.set('This report was closed by a colleague. Your reply was not sent.' + wrote);
        else if (refused && isConflict(e))
          this.problem.set(
            (count(fresh) > count(x)
              ? 'Someone else answered this report first. Your reply was not sent. Read their answer below, then reply again only if it is still needed.'
              : 'This report changed while you had it open. Your reply was not sent. Read it again below, then reply.') + wrote,
          );
      } catch {
        /* Keep details cleared when current read is unavailable. */
      }
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  /** The version the person saw, sent as `expected_version` (v1.1.3); incident moves carry their own. */
  private versionOf(x: ContentItem): number | undefined {
    return this.area.ownVersion || typeof x.version !== 'number' ? undefined : x.version;
  }
  private guardOpts() {
    return { hasOne: !!this.area.hasOne, idKey: this.area.idKey, listOnly: !!this.area.listOnly };
  }

  /** `labels`: the dialog's fields by the server's `details[]` path, so a VALIDATION_FAILED names the field. */
  private async write(seen: ContentItem, run: () => Promise<{ saved: ContentItem | null; done: string }>, labels?: FieldLabels) {
    this.busy.set(true);
    this.clearMessages();
    try {
      const { saved: raw, done } = await run();
      const k = this.area.idKey;
      const saved = raw && k && raw[k] !== undefined ? { ...raw, id: String(raw[k]) } : raw; // rows keyed by `key` / `record`
      await this.reload();
      this.picked.set(saved ? (this.items().find((x) => x.id === saved.id) ?? (saved.id ? saved : null)) : null);
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      this.acting.set(null);
      if (e instanceof StaleError || isConflict(e)) {
        this.editing.set(null);
        await this.reload();
        const fresh = e instanceof StaleError ? e.fresh : (this.items().find((x) => x.id === seen.id) ?? null);
        this.picked.set(fresh);
        if (fresh) {
          this.updated.set({ id: fresh.id, keys: e instanceof StaleError ? e.changed : new Set(['status']) });
          this.conflict.set(
            `Someone else changed this ${this.area.noun} while you had it open. It has been reloaded with their changes; check it and make your change again.`,
          );
        } else this.conflict.set(`Someone else deleted this ${this.area.noun} while you had it open.`);
      } else {
        const why =
          e instanceof ApiError && e.status === 403
            ? `Your access does not allow this here. ${describeError(e)}`
            : e instanceof ApiError && e.serverMessage && e.status === 409
              ? e.serverMessage.replace(/\.$/, '') + '.'
              : null;
        // content-14, DIR-07: a refused form says why beside its Save button, naming the field.
        if (this.editing()) this.formProblem.set(this.fieldWords(e) ?? why ?? this.formWords(e));
        else this.problem.set(why ?? describeError(e, labels));
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** The server's reason, starting with the field's label: "Phone: digits, spaces, +, - or ()." */
  private formWords(e: unknown): string {
    return describeError(e, this.formLabels()).replace(/^Some details need fixing\. (?=.)/, '');
  }
  private formLabels(): FieldLabels {
    return Object.fromEntries([
      ...(this.area.fields ?? []).map((f) => ['/' + f.key, plainLabel(f)] as const),
      ['/' + (this.area.image?.field ?? 'photo_file_id'), 'Picture'] as const,
    ]);
  }
  /** A refusal that names one field of the form in `details.field` ("Question: this question is already under Dokyu."). */
  private fieldWords(e: unknown): string | null {
    const field = e instanceof ApiError ? (e.details as { field?: unknown } | null | undefined)?.field : null;
    const label = typeof field === 'string' ? fieldLabel(field, this.formLabels()) : null;
    return e instanceof ApiError && label && e.serverMessage ? label + ': ' + plainProblem(e.serverMessage) + '.' : null;
  }

  private resetUpload() {
    this.newImage.set(undefined);
    this.uploadNote.set('');
    this.uploadError.set('');
  }

  private clearMessages() {
    this.notice.set('');
    this.problem.set('');
    this.formProblem.set('');
    this.conflict.set('');
    this.updated.set(null);
  }

  protected isUpdated(x: ContentItem, keys: string[]) {
    const u = this.updated();
    return !!u && u.id === x.id && keys.some((k) => u.keys.has(k));
  }
  /** The text split into parts, the words typed marked (only where the portal narrows the list itself). */
  protected mark(text: string) {
    return markWords(text, this.area.localSearch ? this.q() : '');
  }
  protected statusOf(x: ContentItem) {
    return this.tab.key === 'app-content' ? appStatus(x) : String(x.status ?? '');
  }
  protected tone(x: ContentItem) {
    const st = String(x.status ?? '');
    if (this.area.key === 'incidents') return phaseTone(st);
    if (this.area.key === 'hotlines' && !st) return toneOf(x['shown'] ? 'Shown' : 'Hidden');
    return toneOf(st);
  }
  protected history(x: ContentItem): { what: string; by: string; at: string }[] {
    const h = x['history'];
    if (!Array.isArray(h)) return [];
    return h
      .map((e: Record<string, unknown>) => ({
        what:
          String(e['what'] ?? e['status'] ?? e['to'] ?? '') +
          // SUP-06: a privacy request keeps what staff wrote at each step as its note.
          ((e['remarks'] ?? e['note']) ? ': ' + String(e['remarks'] ?? e['note']) : ''),
        by: String(e['by'] ?? e['actor'] ?? ''),
        at: String(e['at'] ?? ''),
      }))
      .reverse();
  }
  protected date = fmtDate;
  protected at = dateTime;
}
