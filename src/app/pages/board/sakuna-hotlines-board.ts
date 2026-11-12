import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AccessService, can } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { ContentApi, ContentItem, StaleError } from '../../core/content-api';
import { tabByKey } from '../../core/nav';
import { isConflict } from '../../core/services-api';
import { Icon } from '../../core/ui';
import { AREAS } from '../live/content-areas';
import { ConfirmDialog, ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { PhoneFrame } from './phone-frame';
import { ApiClient } from '../../core/api-client';
import { BOARD_STYLES, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';

const PATH = '/staff/hotlines';
const AREA = AREAS['hotlines'];

/**
 * FE-01 Sakuna › Hotlines board (API builds). The hotlines residents see, in the app's order, from
 * `GET /staff/hotlines`. Each card shows its number and whether it is shown in the app; the toggle, the editor,
 * the arrows (the server's `sort`, sent with PATCH) and removing a hotline all write through the same version-guarded
 * calls the content page used. The phone shows what the app's Hotlines screen lists: shown hotlines with a number.
 */
@Component({
  selector: 'app-sakuna-hotlines-board',
  imports: [PageFrame, BoardTabs, Icon, ListState, ConfirmDialog, NgTemplateOutlet, PhoneFrame],
  template: `
    <app-page-frame [tab]="tab" active="hotlines" title="Hotlines" [board]="true" [live]="true" icon="phone"
      [desc]="desc()">
      @if (canWrite()) { <button inBanner type="button" class="btn light" (click)="startNew()"><app-icon name="plus" [size]="16" />Add hotline</button> }
    </app-page-frame>
    <app-board-tabs label="Hotlines sections" [tabs]="chips()" [selected]="'/sakuna/hotlines'" />
    @if (notice()) { <p class="notice ok" role="status">{{ notice() }}</p> }
    @if (problem()) { <p class="notice bad" role="alert">{{ problem() }}</p> }
    @if (conflict()) { <p class="notice warn" role="status">{{ conflict() }}</p> }
    <div class="hsplit">
      <section class="list" aria-labelledby="hl-h" [attr.aria-busy]="loading()">
        <div class="bhead">
          <h2 id="hl-h" class="bnote">Residents see shown hotlines in this order.@if (canWrite()) { Use the arrows to reorder. }</h2>
          @if (canWrite()) { <button type="button" class="btn small" (click)="startNew()"><app-icon name="plus" [size]="14" />Add hotline</button> }
        </div>
        @if (editing(); as ed) { @if (!ed.id) { <ng-container *ngTemplateOutlet="editor" /> } }
        <app-list-state [loading]="loading()" [error]="error()" [count]="items().length" what="hotlines" empty="No hotlines yet." (retry)="load()" />
        @for (h of items(); track h.id; let i = $index, last = $last, first = $first) {
          <article class="hcard" [class.off]="!h['shown']">
            <div class="move">
              @if (canWrite()) {
                <button type="button" class="arrow" [disabled]="busy() || first" (click)="move(i, -1)" [attr.aria-label]="'Move ' + h['name'] + ' up'"><app-icon name="down" [size]="14" class="up" /></button>
              }
              <span class="pos">{{ i + 1 }}</span>
              @if (canWrite()) {
                <button type="button" class="arrow" [disabled]="busy() || last" (click)="move(i, 1)" [attr.aria-label]="'Move ' + h['name'] + ' down'"><app-icon name="down" [size]="14" /></button>
              }
            </div>
            <span class="ico" aria-hidden="true"><app-icon [name]="h['kind'] === 'emergency' ? 'alert' : 'phone'" [size]="20" /></span>
            <div class="body">
              <h3><span>{{ h['name'] }}</span><span class="tag tone-slate">{{ h['kind'] === 'emergency' ? 'Emergency' : 'Municipal' }}</span></h3>
              @if (h['number']) { <p class="num">{{ h['number'] }}</p> } @else { <p class="nonum">No number yet. Residents do not see it until it has one.</p> }
              <p class="bnote">{{ h['office'] }}@if (h['source']) { · Source: {{ h['source'] }} }</p>
            </div>
            <div class="acts">
              <label class="toggle" [class.locked]="!canWrite()">
                <input type="checkbox" role="switch" [checked]="!!h['shown']" [disabled]="!canWrite() || busy()" (change)="setShown(h, $any($event.target).checked)" />
                <span class="track" aria-hidden="true"></span><span>Shown in app</span>
              </label>
              @if (canWrite()) { <button type="button" class="btn small" [disabled]="busy()" (click)="startEdit(h)">Edit</button> }
            </div>
            @if (editing()?.id === h.id) { <div class="inline"><ng-container *ngTemplateOutlet="editor" /></div> }
          </article>
        }
        <p class="bnote">Only shown hotlines that have a number appear in the app. Life in danger? Residents are told to call 911.</p>
      </section>
      <aside class="preview" aria-label="Preview in the resident app">
        <p class="bnote">Preview in the resident app</p>
        <!-- FE-02: a copy of the app's Emergency contacts screen (Milagros-Mobile directory/connected_public_directory.dart),
             filled from the same public list the app reads, GET /coordination-contacts. -->
        <app-phone-frame title="Emergency contacts">
          <b class="ph3">Public contacts</b>
          <span>Find verified local emergency contacts.</span>
          <span class="tbtn"><app-icon name="phone" [size]="14" />Life in danger? Call 911</span>
          <span class="pfield"><app-icon name="search" [size]="14" />Search office or service</span>
          <span class="pfield sel"><span><small>Service</small>All</span><app-icon name="down" [size]="14" /></span>
          @if (contactsLoading()) {
            <span class="pmuted">Checking current public contacts…</span>
          } @else if (!contactsAvailable()) {
            <div class="pcard"><b class="ph3">Directory unavailable</b><span>Current local contact information cannot be confirmed. If life is in danger, use 911.</span></div>
          } @else if (!contacts().length) {
            <span>No current verified public contacts match. This does not mean no help is available.</span>
          } @else {
            @for (c of contacts(); track c.id) {
              <div class="pcard"><b class="ph3">{{ c.name }}</b><span>{{ c.organization }}</span><span>{{ groupLabel(c.group) }}</span><span>{{ c.availability }}</span><span class="tbtn in">View verified contact</span></div>
            }
          }
          <span class="tbtn">Refresh contacts</span>
          <span>Listed availability does not confirm a connected call or dispatched help.</span>
        </app-phone-frame>
        <p class="cap">The app's Emergency contacts screen lists the verified public contacts from the Coordination directory. It does not read the hotlines on this page.</p>
      </aside>
    </div>

    <ng-template #editor>
      @if (editing(); as ed) {
        <form class="editor" (submit)="$event.preventDefault(); save()" [attr.aria-label]="ed.id ? 'Edit hotline' : 'New hotline'">
          <h3>{{ ed.id ? 'Edit hotline' : 'New hotline' }}</h3>
          @for (f of fields; track f.key) {
            <label class="field" [class.check]="f.type === 'check'">
              @if (f.type === 'check') {
                <input type="checkbox" [checked]="!!vals()[f.key]" (change)="set(f.key, $any($event.target).checked)" /><span>{{ f.label }}</span>
              } @else if (f.type === 'select') {
                <span>{{ f.label }}</span>
                <select [value]="str(f.key)" (change)="set(f.key, $any($event.target).value)">@for (o of f.options ?? []; track o) { <option [value]="o" [selected]="str(f.key) === o">{{ o === 'emergency' ? 'Emergency' : 'Municipal' }}</option> }</select>
              } @else {
                <span>{{ f.label }}@if (f.required) { <span class="req" aria-hidden="true"> *</span> }</span>
                <input type="text" [value]="str(f.key)" (input)="set(f.key, $any($event.target).value)" [attr.maxlength]="f.max ?? null" [required]="!!f.required" />
              }
            </label>
          }
          @if (missing().length) { <p class="bnote">Still needed: {{ missing().join(', ') }}.</p> }
          <div class="wrap" style="gap: var(--s-2)">
            <button type="submit" class="btn primary" [disabled]="busy() || missing().length > 0">{{ busy() ? 'Saving…' : ed.id ? 'Save changes' : 'Save' }}</button>
            <button type="button" class="btn" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
            @if (ed.id) { <button type="button" class="btn danger" [disabled]="busy()" (click)="removing.set(ed)">Remove</button> }
          </div>
        </form>
      }
    </ng-template>

    @if (removing(); as r) {
      <app-confirm-dialog [title]="'Remove: ' + r['name']" confirmLabel="Remove" [danger]="true" [busy]="busy()" (confirm)="remove(r)" (cancel)="removing.set(null)">
        <p>Remove this hotline? Residents stop seeing it in the app. This cannot be undone.</p>
      </app-confirm-dialog>
    }
  `,
  styles: BOARD_STYLES + SAKUNA_BOARD_STYLES + `
    .hsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); gap: var(--s-4); align-items: start; }
    @media (max-width: 1100px) { .hsplit { grid-template-columns: minmax(0, 1fr); } }
    .list { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .list h2.bnote { font-weight: 400; font-size: var(--fs-sm); }
    .hcard { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-xl); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); }
    .hcard.off { background: var(--paper); box-shadow: none; }
    .move { display: flex; flex-direction: column; align-items: center; gap: var(--s-0); }
    .arrow { width: var(--s-6); height: var(--s-6); display: grid; place-items: center; padding: 0; border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--white); color: var(--slate); cursor: pointer; }
    .arrow:disabled { opacity: .4; cursor: default; }
    .arrow .up { transform: rotate(180deg); }
    .pos { font-size: var(--fs-sm); color: var(--slate); font-variant-numeric: tabular-nums; }
    .ico { width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-lg); display: grid; place-items: center; background: var(--brand-50); color: var(--brand-700); }
    .off .ico { background: var(--slate-50); color: var(--slate); }
    .body { min-width: 0; display: flex; flex-direction: column; gap: var(--s-0); }
    .body h3 { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .num { font-size: var(--fs-xl); font-weight: 600; color: var(--brand-700); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .off .num { color: var(--ink); }
    .nonum { font-size: var(--fs-sm); color: var(--gold-800); }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); justify-content: flex-end; }
    .toggle { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); cursor: pointer; position: relative; }
    .toggle input { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .track { width: var(--s-8); height: var(--s-5); border-radius: var(--r-pill); background: var(--line); position: relative; transition: background-color .15s ease; flex: none; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: calc(var(--s-5) - 4px); height: calc(var(--s-5) - 4px); border-radius: 50%; background: var(--white); box-shadow: var(--shadow-sm); transition: transform .15s ease; }
    .toggle input:checked + .track { background: var(--brand); }
    .toggle input:checked + .track::after { transform: translateX(calc(var(--s-8) - var(--s-5))); }
    .toggle input:focus-visible + .track { box-shadow: var(--focus-ring); }
    .toggle.locked { cursor: default; opacity: .7; }
    .inline { grid-column: 1 / -1; }
    .editor { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-lg); background: var(--paper); border: 1px solid var(--line); }
    .editor h3 { font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.check { flex-direction: row; align-items: center; gap: var(--s-2); color: var(--ink); }
    .field input:not([type=checkbox]), .field select { width: 100%; box-sizing: border-box; min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font: inherit; }
    .req { color: var(--rose); }
    .ph3 { font-size: var(--fs-sm); font-weight: 600; color: var(--ink); }
    /* The app's TextButton (app_theme.dart): grey, full width in the page's list so its label is centred; left in a card. */
    .tbtn { display: flex; align-items: center; justify-content: center; gap: var(--s-1); min-height: var(--ctl-lg); color: var(--muted); font-weight: 500; }
    .tbtn.in { justify-content: flex-start; min-height: var(--ctl); }
    .pfield { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--muted); }
    .pfield.sel { justify-content: space-between; color: var(--ink); } .pfield small { display: block; font-size: var(--fs-3xs); color: var(--muted); }
    .pcard { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); }
    .pmuted { color: var(--muted); }
    .preview { display: flex; flex-direction: column; gap: var(--s-2); position: sticky; top: var(--s-4); }
    @media (max-width: 640px) {
      .hcard { grid-template-columns: auto minmax(0, 1fr); }
      .hcard .ico { display: none; }
      .acts { grid-column: 1 / -1; justify-content: flex-start; }
    }
  `,
})
export class SakunaHotlinesBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(ContentApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly fields = AREA.fields ?? [];

  protected readonly items = signal<ContentItem[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly editing = signal<ContentItem | null>(null);
  protected readonly removing = signal<ContentItem | null>(null);
  protected readonly vals = signal<Record<string, unknown>>({});
  private epoch = 0;

  /** Add, edit, show or hide, reorder and remove all need Publish on Hotlines (the server checks it too). */
  protected readonly canWrite = computed(() => can(this.access.current(), 'sakuna', 'Hotlines', 'Publish'));
  protected readonly inApp = computed(() => this.items().filter((h) => h['shown'] && h['number']));
  protected readonly chips = computed(() => groupChips('hotlines', this.access.current(), { '/sakuna/hotlines': this.loading() && !this.items().length ? null : this.items().length }));
  protected readonly desc = computed(() => {
    const n = this.inApp().length;
    return 'The emergency numbers residents see in the app, and the internal directory staff use to coordinate.' + (this.items().length ? ' ' + (n === 1 ? '1 number is' : n + ' numbers are') + ' live in the app.' : '') + (this.items().some((h) => !h['number']) ? ' Hotlines without a number stay out of the app.' : '');
  });

  /** What the app's Emergency contacts screen lists (public, the same reply the app reads). */
  private readonly client = inject(ApiClient);
  protected readonly contacts = signal<{ id: string; name: string; organization: string; group: string; availability: string }[]>([]);
  protected readonly contactsAvailable = signal(false);
  protected readonly contactsLoading = signal(true);
  /** The app's Service names for a contact group (connected_public_directory.dart `groups`). */
  protected groupLabel(g: string) {
    return ({ MDRRMO: 'MDRRMO', Responder: 'Responders', PNP: 'PNP', BFP: 'BFP', Hospital: 'Hospitals', Agency: 'Agencies' } as Record<string, string>)[g] ?? g;
  }
  private async loadContacts() {
    try {
      const r = await this.client.get<{ items?: { id: string; name: string; organization: string; group: string; availability: string }[]; availability?: string }>('/coordination-contacts', { anonymous: true, query: { limit: 50 } });
      this.contactsAvailable.set(r?.availability === 'available');
      this.contacts.set(r?.items ?? []);
    } catch {
      // The app shows "Directory unavailable" when it cannot read the list; so does the preview.
      this.contactsAvailable.set(false);
      this.contacts.set([]);
    } finally {
      this.contactsLoading.set(false);
    }
  }

  constructor() {
    void this.loadContacts();
    effect(() => {
      this.access.current(); this.access.signedIn();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => this.epoch++);
  }

  async load() {
    const epoch = ++this.epoch;
    this.loading.set(true);
    this.error.set('');
    try {
      const out: ContentItem[] = [];
      let cursor: string | null | undefined;
      // The list is short (a handful of numbers); follow the cursor so the order is complete.
      for (let page = 0; page < 10; page++) {
        const r = await this.api.list(PATH, { limit: 50, cursor: cursor ?? undefined });
        out.push(...r.items);
        cursor = r.next_cursor;
        if (!cursor) break;
      }
      if (epoch !== this.epoch) return;
      this.items.set(out.sort((a, b) => num(a['sort']) - num(b['sort']) || String(a['name']).localeCompare(String(b['name']))));
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.items.set([]);
      this.error.set(e instanceof ApiError && e.status === 403 ? 'Your access does not include hotlines.' : describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }

  protected startNew() {
    this.vals.set({ name: '', office: '', number: '', kind: 'municipal', source: '', shown: true });
    this.editing.set({ id: '' });
    this.clear();
  }
  protected startEdit(h: ContentItem) {
    this.vals.set({ ...(AREA.values?.(h) ?? {}) });
    this.editing.set(h);
    this.clear();
  }
  protected set(key: string, v: unknown) {
    this.vals.update((o) => ({ ...o, [key]: v }));
  }
  protected str(key: string) {
    const v = this.vals()[key];
    return v === null || v === undefined ? '' : String(v);
  }
  protected readonly missing = computed(() => this.fields.filter((f) => {
    const t = this.str(f.key).trim();
    return (f.required && !t) || (!!t && f.min !== undefined && f.type === 'text' && t.length < f.min);
  }).map((f) => f.label));

  protected async save() {
    const ed = this.editing();
    if (!ed || !AREA.body || this.missing().length) return;
    const body = AREA.body(this.vals(), !ed.id) as Record<string, unknown>;
    await this.write(ed, async () => {
      if (ed.id) await this.api.guarded(PATH, ed, () => this.api.patch(PATH, ed.id, body, ver(ed)), { hasOne: true });
      else await this.api.create(PATH, body);
      this.editing.set(null);
      return ed.id ? 'Changes saved.' : 'The hotline was added.';
    });
  }

  protected async setShown(h: ContentItem, shown: boolean) {
    await this.write(h, async () => {
      await this.api.guarded(PATH, h, () => this.api.patch(PATH, h.id, { shown }, ver(h)), { hasOne: true });
      return shown ? h['name'] + ' is shown in the app.' : h['name'] + ' is hidden from the app.';
    });
  }

  /** Swaps the server `sort` of two neighbours (two guarded PATCHes); equal values are spread out first. */
  protected async move(i: number, dir: -1 | 1) {
    const list = this.items(), a = list[i], b = list[i + dir];
    if (!a || !b) return;
    let sa = num(a['sort']), sb = num(b['sort']);
    if (sa === sb) { sa = dir < 0 ? sb : sb + 1; sb = dir < 0 ? sb + 1 : sb; if (sa > 1000 || sb > 1000) return; }
    else [sa, sb] = [sb, sa];
    await this.write(a, async () => {
      await this.api.guarded(PATH, a, () => this.api.patch(PATH, a.id, { sort: sa }, ver(a)), { hasOne: true });
      await this.api.guarded(PATH, b, () => this.api.patch(PATH, b.id, { sort: sb }, ver(b)), { hasOne: true });
      return a['name'] + ' moved ' + (dir < 0 ? 'up.' : 'down.');
    });
  }

  protected async remove(h: ContentItem) {
    await this.write(h, async () => {
      await this.api.guarded(PATH, h, () => this.api.remove(PATH, h.id, ver(h)), { hasOne: true });
      this.removing.set(null);
      this.editing.set(null);
      return 'The hotline was removed.';
    });
  }

  private async write(_seen: ContentItem, run: () => Promise<string>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.clear();
    try {
      const done = await run();
      await this.load();
      this.notice.set(done);
    } catch (e) {
      this.removing.set(null);
      if (e instanceof StaleError || isConflict(e)) {
        this.editing.set(null);
        await this.load();
        const gone = e instanceof StaleError && !e.fresh;
        this.conflict.set(gone ? 'Someone else removed this hotline while you had it open.' : 'Someone else changed this hotline while you had it open. It has been reloaded with their changes; check it and make your change again.');
      } else if (e instanceof ApiError && e.status === 403) {
        this.problem.set('Your access does not allow this here. ' + describeError(e));
      } else {
        // A form's field names come from its labels (VALIDATION_FAILED names the field).
        this.problem.set(describeError(e, { name: 'Name', office: 'Office', number: 'Number', kind: 'Kind', source: 'Source of the number', shown: 'Shown in the app', sort: 'Order' }));
      }
    } finally {
      this.busy.set(false);
    }
  }

  private clear() {
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 100);
const ver = (x: ContentItem) => (typeof x.version === 'number' ? x.version : undefined);
