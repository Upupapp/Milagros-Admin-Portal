import { Component, DestroyRef, ElementRef, Injector, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError, describeError } from '../../core/api-client';
import { barangayName } from '../../core/barangays';
import { optionLabel } from '../../core/display-text';
import { noAnswer } from '../../core/lost-answer';
import {
  CombineHome,
  CombineJoining,
  CombinePreview,
  CombineWrite,
  HouseholdDetail,
  HouseholdRow,
  RELATIONSHIPS,
  ResidentsApi,
} from '../../core/residents-api';
import { searchWords } from '../../core/text-match';
import { Toasts } from '../../core/toast';
import { revealAlert, revealPart } from '../reveal-alert';
import { ConfirmDialog } from './live-bits';

/** How many households the search shows. One more is asked for, because the open one is left out. */
const SHOWN = 20;
const LATER = 'This can’t be done just now. Try again in a few minutes.';
const LOST = 'We don’t know if the households were combined. Press Combine again: if it went through already, nothing happens twice.';
/** Every refused save starts with it: the question box is gone by then, and the card may be much shorter than before. */
const NOT_DONE = 'The households were not combined.';
const CHANGED =
  NOT_DONE + ' Somebody changed one of them while you had this open. The names were read again. Check them and press Combine again.';
/** The same, when what was changed stops it now: there is no Combine button to press then. */
const CHANGED_STOP = NOT_DONE + ' Somebody changed one of them, and the names were read again: see what stops it.';

/** "Cruz" in "the Cruz household": the family name without a last word "Family" or "Household", or the head's last name. */
export function homeName(family: string | null | undefined, head: string | null | undefined): string {
  const name = (family ?? '')
    .trim()
    .replace(/(^|\s+)(family|household)$/i, '')
    .trim();
  return name || (head ?? '').trim().split(/\s+/).at(-1) || 'other';
}
/** "Cruz household"; when both have the same name the head is added: "Santos household (Maria Santos)". */
export function calledHome(it: CombineHome, both: CombineHome[]): string {
  const of = (h: CombineHome) => homeName(h.family_name, h.head.name);
  const same = both.some((h) => h.id !== it.id && searchWords(of(h)) === searchWords(of(it)));
  return of(it) + ' household' + (same ? ' (' + it.head.name + ')' : '');
}
/** "Maria Cruz, Juan Cruz and Ana Cruz". */
const andList = (names: string[]) =>
  names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : (names[0] ?? '');
const peopleWords = (n: number) => n + (n === 1 ? ' person' : ' people');
const goneWord = (p: CombineJoining) => (p.state === 'deceased' ? 'deceased' : 'moved out');

/** What the page gets after the save: the household that stays (it can be the other one) and the sentence to show. */
export interface CombineDone {
  home: HouseholdDetail;
  said: string;
}

/** One person of the household that closes, as the card shows them. */
interface Cell {
  key: string;
  who: CombineJoining;
  /** join: needs a relationship; once: listed in both, nothing to ask; ask: staff say if it is one person or two. */
  kind: 'join' | 'once' | 'ask';
  /** Takes the whole width, so no half of a row stays empty. */
  wide: boolean;
}

/**
 * "Combine two households into one" (testers, 2 Jan 2027), a card on the full household page: find the other household, say
 * who the head is, give everybody who joins their relationship, then save. The server looks first (GET .../combine) and
 * names everything that stops it; nothing is written before the last press. Which of the two households stays follows from
 * the head that was chosen, so the page may have to open the other one afterwards (`done`).
 */
@Component({
  selector: 'app-household-combine',
  imports: [ConfirmDialog, RouterLink],
  styles: [
    `
    :host { display: block; min-width: 0; }
    /* The sizes go by the card's own width. The question box stands outside it, or it would be placed inside the card. */
    .cmb { display: flex; flex-direction: column; gap: var(--s-4); container: cmb / inline-size; }
    .cmb h3, .cmb h4, .cmb p, .cmb ul { margin: 0; }
    .cmb h3, .cmb-set > legend { padding: 0; font-size: var(--fs-md); font-weight: 600; color: var(--ink); }
    .cmb h4 { font-size: var(--fs-sm); font-weight: 500; color: var(--slate); }
    .cmb-top, .cmb-step { display: flex; flex-direction: column; gap: var(--s-2); }
    /* The reader is taken to this title: a little room stays above it. */
    .cmb-top h2 { scroll-margin-top: var(--s-6); }
    .cmb-fine { color: var(--slate); font-size: var(--fs-sm); }
    .cmb-find { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-2); }
    .cmb-find .field { flex: 1 1 16rem; min-width: 0; }
    .cmb-btns { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .cmb-chosen { display: flex; align-items: center; gap: var(--s-2) var(--s-3); font-size: var(--fs-md); }
    .cmb-chosen p { min-width: 0; overflow-wrap: anywhere; text-wrap: pretty; } .cmb-chosen .btn { flex: none; }
    .cmb-nb { white-space: nowrap; }
    .cmb-chosen b, .cmb-names b, .cmb-head b { font-weight: 500; color: var(--ink); }
    .cmb-set { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; margin: 0; padding: 0; border: 0; }
    .cmb-set > legend { margin-bottom: var(--s-2); }
    .cmb-heads { display: grid; grid-auto-rows: 1fr; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
    .cmb-head { display: flex; align-items: center; gap: var(--s-3); min-width: 0; padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); font-size: var(--fs-sm); color: var(--slate); cursor: pointer; }
    .cmb-head.on { border-color: var(--brand); background: var(--brand-50); }
    .cmb-head > input { flex: none; margin: 0; }
    .cmb-head > span { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
    .cmb-head b { font-size: var(--fs-md); } .cmb-head span > span { text-wrap: pretty; }
    .cmb-names { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-2); padding: 0; list-style: none; }
    .cmb-names > li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); min-width: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); font-size: var(--fs-sm); color: var(--slate); }
    .cmb-hits > li { flex-wrap: nowrap; justify-content: space-between; }
    .cmb-hits .btn { flex: none; }
    .cmb-who { display: flex; flex: 1 1 9rem; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
    .cmb-who small { color: var(--muted); font-size: var(--fs-xs); }
    .cmb-names .field { flex: 1 1 11rem; min-width: 0; } .cmb-names .field > span { text-wrap: balance; }
    .cmb-ask { flex: 2 1 18rem; min-width: 0; margin: 0; padding: 0; border: 0; }
    .cmb-ask legend { padding: 0; color: var(--ink); }
    .cmb-ask div { display: flex; flex-wrap: wrap; gap: 0 var(--s-4); }
    .cmb-total { font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .cmb-box { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; }
    .cmb-box ul { display: flex; flex-direction: column; gap: var(--s-1); padding-left: var(--s-4); }
    .cmb-box.stop { background: var(--gold-50); color: var(--gold-800); } .cmb-box.stop h3 { color: inherit; }
    .cmb-open { margin-left: var(--s-2); color: var(--brand-700); font-weight: 500; }
    @container cmb (min-width: 680px) { .cmb-names { grid-template-columns: repeat(2, minmax(0, 1fr)); } .cmb-names > .wide { grid-column: 1 / -1; } .cmb-names:not(.cmb-hits) > .wide > .cmb-who { flex: 0 1 auto; } }
    @container cmb (max-width: 520px) { .cmb-heads { grid-template-columns: minmax(0, 1fr); } .cmb-names:not(.cmb-hits) > li > :is(.cmb-who, .field) { flex-basis: 100%; } }
  `,
  ],
  template: `
    <section class="card cmb" aria-labelledby="hcb-h" [attr.aria-busy]="busy() || reading()">
      <div class="cmb-top">
        <h2 id="hcb-h">Combine two households into one</h2>
        <p class="cmb-fine">Use this when two households now live together, or when one family was recorded twice. Nobody is deleted and everyone keeps their own account.</p>
      </div>

      @if (ended(); as x) {
        <p class="note warn" role="alert" data-reveal tabindex="-1">{{ x.text }}@if (x.id) { <a class="cmb-open" [routerLink]="['/residents/household', x.id]">{{ x.open }}</a> }</p>
        <div class="cmb-btns"><button type="button" class="btn" [disabled]="looking()" (click)="afresh()">{{ looking() ? 'Reading the household…' : 'Choose another household' }}</button><button type="button" class="btn" (click)="closed.emit(true)">Close</button></div>
      } @else if (!other()) {
        <div class="cmb-step">
          <h3>Find the other household</h3>
          <form class="cmb-find" role="search" aria-label="Find the other household" (submit)="$event.preventDefault(); find()">
            <label class="field">Family name, head or resident number<input type="search" name="hcb-q" autocomplete="off" [value]="q()" (input)="q.set($any($event.target).value)" /></label>
            <span class="cmb-btns"><button type="submit" class="btn primary" [disabled]="searching() || q().trim().length < 2">{{ searching() ? 'Finding…' : 'Find' }}</button><button type="button" class="btn" (click)="closed.emit(false)">Cancel</button></span>
          </form>
          @if (searchFailed()) {
            <p class="note bad" role="alert">The households couldn’t be read. <button type="button" class="btn small" [disabled]="searching()" (click)="find()">Try again</button></p>
          } @else if (hits(); as list) {
            @if (list.rows.length) {
              <ul class="cmb-names cmb-hits" aria-label="Households found">
                @for (r of list.rows; track r.id; let i = $index, last = $last) {
                  <li [class.wide]="last && i % 2 === 0"><span class="cmb-who"><b>{{ rowName(r) }}</b><span>@for (s of rowLine(r).split(' · '); track $index; let end = $last) { <span [class.cmb-nb]="s.length < 22">{{ s }}{{ end ? '' : ' ·' }}</span>{{ ' ' }} }</span>@if (r.found_member) { <small>{{ r.found_member }} lives here</small> }</span><button type="button" class="btn small" [attr.aria-label]="'Choose the ' + rowName(r) + ', head ' + r.head_name" (click)="choose(r)">Choose</button></li>
                }
              </ul>
              @if (list.more) { <p class="cmb-fine" role="status">Showing the first {{ list.rows.length }}. Type more of the name.</p> }
            } @else {
              <p class="note" role="status">{{ list.own ? 'Only the household you have open matches. Type the name of the other family.' : nobody() }}</p>
            }
          }
        </div>
      } @else {
        <div class="cmb-chosen">
          <p>With the <b>{{ rowName(other()!) }}</b> ·{{ ' ' }}@for (s of rowLine(other()!).split(' · '); track $index; let end = $last) { <span [class.cmb-nb]="s.length < 22">{{ s }}{{ end ? '' : ' ·' }}</span>{{ ' ' }} }</p>
          <button type="button" class="btn small" [disabled]="busy() || unsure()" (click)="another()">Choose another</button>
        </div>
        @if (failedRead()) { <p class="note bad" role="alert" data-reveal tabindex="-1">{{ notDone() ? notDone() + ' ' : '' }}{{ failedRead() }} <button type="button" class="btn small" (click)="read()">Try again</button></p> }
        @if (preview(); as p) {
          <fieldset class="cmb-set" [disabled]="busy() || unsure()">
            <legend>Who is the head?</legend>
            <div class="cmb-heads">
              @for (x of p.households; track x.id) {
                <label class="cmb-head" [class.on]="chosen() === x.head.account_id"><input type="radio" name="hcb-head" [value]="x.head.account_id" [checked]="chosen() === x.head.account_id" (change)="chooseHead(x.head.account_id)" /><span><b>{{ x.head.name }}</b><span>{{ appLine(x) }}</span><span>{{ headOf(x) }}</span></span></label>
              }
            </div>
            <p class="cmb-fine">{{ addressLine() }}</p>
          </fieldset>
        }
        @if (reading()) { <p class="note" role="status" aria-live="polite">{{ preview() ? 'Reading the names again…' : 'Reading both households…' }}</p> }
        @else if (preview(); as p) {
          @if (p.blocks.length) {
            <div class="cmb-box stop" role="status" data-reveal tabindex="-1">
              @if (notDone()) { <p>{{ notDone() }}</p> }
              <h3>This can’t be done yet</h3>
              <ul>@for (b of p.blocks; track $index) { <li>{{ b.message }}@if (b.code === 'COMBINE_INSIDE_CENTER') { <span> Both families can be checked in as they are, so this can wait.</span> }</li> }</ul>
              @if (free(); as f) { <p>Or choose {{ f.head.name }} as the head.</p> }
            </div>
          } @else {
            <div class="cmb-step">
              <h3>Who will be together</h3>
              <h4>Already here</h4>
              <ul class="cmb-names" aria-label="Already here">
                @for (m of p.staying; track m.id; let i = $index, last = $last) { <li [class.wide]="last && i % 2 === 0"><span><b>{{ m.name }}</b> · {{ stateLine(optionLabel(m.relationship), m.state) }}</span></li> }
              </ul>
              <h4>Joining</h4>
              <fieldset class="cmb-set" [disabled]="busy() || unsure()" aria-label="Joining">
                <ul class="cmb-names">
                  @for (c of cells(); track c.key) {
                    <li [class.wide]="c.wide">
                      @if (c.kind === 'once') {
                        <span>@if (c.who.already_listed) { <b>{{ c.who.name }}</b> is already listed here. The old household will leave the list. } @else { <b>{{ whoLine(c.who) }}</b> · listed in both households, counted once. }</span>
                      } @else {
                        <span class="cmb-who"><b>{{ whoLine(c.who) }}</b>@if (was(c.who); as w) { <small>{{ w }}</small> }</span>
                        @if (c.kind === 'ask') {
                          <fieldset class="cmb-ask"><legend>{{ sameQuestion(c.who) }}<span class="req-mark" aria-hidden="true">*</span></legend>
                            <div><label class="tick"><input type="radio" [name]="'hcb-same-' + c.key" value="yes" [checked]="same()[c.key] === 'yes'" (change)="setSame(c.key, 'yes')" /> Yes, count once</label>
                            <label class="tick"><input type="radio" [name]="'hcb-same-' + c.key" value="no" [checked]="same()[c.key] === 'no'" (change)="setSame(c.key, 'no')" /> No, two people</label></div>
                          </fieldset>
                        }
                        @if (c.kind === 'join' || same()[c.key] === 'no') {
                          <label class="field"><span>Relationship to {{ headName() }}<span class="req-mark" aria-hidden="true">*</span></span><select aria-required="true" (change)="setRel(c.key, $any($event.target).value)"><option value="" [selected]="!rel()[c.key]">Choose one</option>@for (x of relationships; track x) { <option [value]="x" [selected]="rel()[c.key] === x">{{ optionLabel(x) }}</option> }</select></label>
                        }
                      }
                    </li>
                  }
                  @for (n of alike(); track n.family_id) {
                    <li class="wide">
                      <span class="cmb-who"><b>{{ nameOnly(n) }} family{{ n.head_name ? ' · ' + n.head_name : '' }}</b><small>Listed by name only · {{ peopleWords(n.people) }}</small></span>
                      <fieldset class="cmb-ask"><legend>Is the {{ nameOnly(n) }} family one of these two families?<span class="req-mark" aria-hidden="true">*</span></legend>
                        <div><label class="tick"><input type="radio" [name]="'hcb-named-' + n.family_id" value="yes" [checked]="named()[n.family_id] === 'yes'" (change)="setNamed(n.family_id, 'yes')" /> Yes, count once</label>
                        <label class="tick"><input type="radio" [name]="'hcb-named-' + n.family_id" value="no" [checked]="named()[n.family_id] === 'no'" (change)="setNamed(n.family_id, 'no')" /> No, another family</label></div>
                      </fieldset>
                    </li>
                  }
                </ul>
                @for (n of p.named_only; track n.family_id) {
                  @if (!n.looks_like_joining) { <p class="cmb-fine">The {{ nameOnly(n) }} family ({{ peopleWords(n.people) }}) is listed here by name only and stays listed.</p> }
                }
              </fieldset>
              @if (total(); as n) { <p class="cmb-total">Together: {{ peopleWords(n) }}{{ someGone() ? ' listed' : '' }} in 1 household.</p> }
            </div>
          }
          @if (!p.blocks.length && p.warnings.length) {
            <div class="cmb-box"><h3>What to know</h3><ul>@for (w of p.warnings; track $index) { <li>{{ w.message }}</li> }</ul></div>
          }
        }
        @if (problem(); as x) { <p class="note" [class.warn]="x.soft" [class.bad]="!x.soft" role="alert" data-reveal tabindex="-1">{{ x.text }}</p> }
        <div class="cmb-btns">
          @if (!reading() && preview(); as p) {
            @if (p.blocks.length) { <button type="button" class="btn primary" (click)="read()">Check again</button> }
            @else { <button type="button" class="btn primary" [disabled]="busy() || !!still()" [attr.aria-describedby]="still() ? 'hcb-still' : null" (click)="press()">{{ busy() ? 'Combining…' : unsure() ? 'Combine again' : 'Combine the households' }}</button> }
          }
          <button type="button" class="btn" [disabled]="busy()" (click)="closed.emit(unsure())">Cancel</button>
        </div>
        @if (still() && !reading()) { <p id="hcb-still" class="cmb-fine" role="status">{{ still() }}</p> }
      }
    </section>

    @if (asking()) {
      <app-confirm-dialog [title]="question()" confirmLabel="Combine" [busy]="busy()" (confirm)="send()" (cancel)="asking.set(false)">
        @for (line of sentences(); track $index) { <p>{{ line }}</p> }
      </app-confirm-dialog>
    }
  `,
})
export class HouseholdCombine {
  private readonly api = inject(ResidentsApi);
  private readonly toasts = inject(Toasts);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The household the page shows. */
  readonly home = input.required<HouseholdDetail>();
  /** Saved: the household that stays and what to say about it. */
  readonly done = output<CombineDone>();
  /** The person is finished here without a save. True: the household may have changed, so the page reads it again. */
  readonly closed = output<boolean>();
  /** The page was left before the answer came: a toast says it. */
  private left = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.left = true));
  }

  protected readonly optionLabel = optionLabel;
  protected readonly peopleWords = peopleWords;
  protected readonly relationships = RELATIONSHIPS;

  // ------------------------------------------------------------------------------------------- finding the other household
  protected readonly q = signal('');
  protected readonly searching = signal(false);
  protected readonly searchFailed = signal(false);
  protected readonly hits = signal<{ rows: HouseholdRow[]; more: boolean; own: boolean } | null>(null);
  protected readonly other = signal<HouseholdRow | null>(null);
  protected readonly nobody = computed(
    () =>
      'No household matches in ' +
      barangayName(this.home().barangay) +
      '. A household recorded in another barangay has to be moved here first, by somebody whose access covers all barangays.',
  );

  protected async find() {
    const q = this.q().trim();
    if (q.length < 2 || this.searching()) return;
    this.searching.set(true);
    this.searchFailed.set(false);
    try {
      const page = await this.api.households({ q, barangay: this.home().barangay, limit: SHOWN + 1 });
      const rows = page.items.filter((r) => r.id !== this.home().id);
      this.hits.set({ rows: rows.slice(0, SHOWN), more: !!page.next_cursor || rows.length > SHOWN, own: rows.length < page.items.length });
    } catch {
      this.hits.set(null);
      this.searchFailed.set(true);
    } finally {
      this.searching.set(false);
    }
  }
  protected rowName(r: HouseholdRow) {
    return homeName(r.family_name, r.head_name) + ' household';
  }
  /** "Head Maria Cruz · MM-RES-2024-9113 · Purok 4 · 4 people"; an older server sends no purok. */
  protected rowLine(r: HouseholdRow) {
    return ['Head ' + r.head_name, r.resident_no, r.purok?.trim(), peopleWords(r.members)].filter(Boolean).join(' · ');
  }
  protected choose(r: HouseholdRow) {
    this.other.set(r);
    this.toTop();
    void this.read();
  }
  /** Back to the search, with what was typed and found still there. */
  protected another() {
    this.reads++;
    this.other.set(null);
    this.preview.set(null);
    this.reading.set(false);
    this.failedRead.set('');
    this.ended.set(null);
    this.problem.set(null);
    this.notDone.set('');
    this.clear();
    this.toTop();
  }
  /** The next step stands at the top of the card. With 20 households found, the last Choose is far below it. */
  private toTop() {
    revealPart(this.host, this.injector, '#hcb-h');
  }
  /** The household that is open is read before the next search, after one of the two was combined by somebody else. */
  protected readonly looking = signal(false);
  /**
   * "Choose another household" after "already combined". When the closed one is the household that is open here, every other
   * family would get the same answer, so the card ends and the page moves to the household that stays.
   */
  protected async afresh() {
    if (this.looking()) return;
    const mine = this.home().id;
    let now = mine;
    this.looking.set(true);
    try {
      now = (await this.api.household(mine)).id;
    } catch {
      // Not read: the search says by itself when the server can't be reached.
    }
    this.looking.set(false);
    if (this.left) return;
    if (now !== mine) this.closed.emit(true);
    else this.another();
  }

  // ------------------------------------------------------------------------------------------- what it would do
  protected readonly preview = signal<CombinePreview | null>(null);
  protected readonly reading = signal(false);
  protected readonly failedRead = signal('');
  /** The other head, when nothing would stop it with them as the head. */
  protected readonly free = signal<CombineHome | null>(null);
  private reads = 0;
  /** What staff chose. The keys name the household that stays too, so a choice is still there after trying the other head. */
  private readonly head = signal('');
  protected readonly rel = signal<Record<string, string>>({});
  protected readonly same = signal<Record<string, 'yes' | 'no'>>({});
  /** Families listed by name only that look like one of the two: yes takes that line away, no keeps it. */
  protected readonly named = signal<Record<string, 'yes' | 'no'>>({});
  /**
   * Read by the page: leaving asks first once something was chosen here, or while nobody knows if it was saved ('' while
   * there is nothing to lose).
   */
  readonly work = computed(() => {
    const all = [this.head(), this.rel(), this.same(), this.named()] as const;
    const chosen: string[] = [all[0], ...Object.values(all[1]), ...Object.values(all[2]), ...Object.values(all[3])];
    return this.unsure() || chosen.some(Boolean) ? JSON.stringify([...all, this.unsure()]) : '';
  });
  private clear() {
    this.head.set('');
    this.rel.set({});
    this.same.set({});
    this.named.set({});
    this.free.set(null);
    this.unsure.set(false);
    this.sent = null;
  }

  protected async read() {
    const other = this.other();
    if (!other) return;
    const mine = ++this.reads,
      id = this.home().id;
    this.reading.set(true);
    this.failedRead.set('');
    this.problem.set(null);
    this.notDone.set('');
    this.free.set(null);
    try {
      const p = await this.api.combinePreview(id, other.id, this.head() || undefined);
      if (mine !== this.reads) return;
      this.preview.set(p);
      if (p.blocks.length) void this.tryOtherHead(p, other.id, mine);
    } catch (e) {
      if (mine !== this.reads) return;
      if (e instanceof ApiError && e.code === 'HOUSEHOLD_COMBINED') this.end(e);
      else {
        this.preview.set(null);
        // Both were read a moment ago, so "not found" means that the server doesn't know this step yet.
        this.failedRead.set(e instanceof ApiError && e.status === 404 ? LATER : describeError(e));
      }
    } finally {
      if (mine === this.reads) this.reading.set(false);
    }
  }
  /** Something stops it. "Or choose Maria Cruz as the head" is only said when that would really go through. */
  private async tryOtherHead(p: CombinePreview, other: string, mine: number) {
    const x = p.households.find((h) => h.head.account_id !== p.head);
    // "Pedro Santos is recorded as deceased. Choose Maria Cruz as the head." says it already, and so does "Choose the other head".
    const said = (m: string) => m.includes('Choose the other head') || m.includes('Choose ' + x?.head.name + ' as the head');
    if (!x?.head.available || p.blocks.some((b) => said(b.message))) return;
    try {
      const o = await this.api.combinePreview(this.home().id, other, x.head.account_id);
      if (mine === this.reads && !o.blocks.length) this.free.set(x);
    } catch {
      // Only the advice is left out.
    }
  }

  protected readonly chosen = computed(() => this.head() || this.preview()?.head || '');
  protected chooseHead(id: string) {
    if (id === this.chosen()) return;
    this.head.set(id);
    void this.read();
  }
  private readonly both = computed(() => this.preview()?.households ?? []);
  /** The household of the head stays; the other one leaves the list. */
  private readonly stays = computed(() => this.both().find((h) => h.head.account_id === this.chosen()));
  private readonly closes = computed(() => this.both().find((h) => h.head.account_id !== this.chosen()));
  protected readonly headName = computed(() => this.stays()?.head.name ?? 'the head');
  private called(h: CombineHome | undefined) {
    return h ? calledHome(h, this.both()) : 'other household';
  }
  /** "uses the app · verified", "has no app account". */
  protected appLine(h: CombineHome) {
    return [
      h.head.uses_app ? 'uses the app' : 'has no app account',
      h.head.verified ? 'verified' : '',
      h.head.available ? '' : 'can’t be the head now',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  protected headOf(h: CombineHome) {
    return 'Head of the ' + this.called(h) + ' now · ' + peopleWords(h.people);
  }
  protected readonly addressLine = computed(() => {
    const h = this.stays();
    if (!h) return '';
    const purok = h.purok?.trim() ?? '',
      address = h.address?.trim() ?? '';
    const where = [address.toLowerCase().includes(purok.toLowerCase()) ? '' : purok, address].filter(Boolean).join(', ');
    return where
      ? 'The home of the head is kept: ' + where + '. The other address stays in the old record.'
      : 'The home of the head is kept. It has no address yet: add it afterwards with Edit the household.';
  });

  protected readonly cells = computed((): Cell[] => {
    const p = this.preview();
    if (!p) return [];
    const kindOf = (j: CombineJoining): Cell['kind'] => (j.already_listed || j.match?.kind === 'same' ? 'once' : j.match ? 'ask' : 'join');
    const all = p.joining.map((who): Cell => ({ key: keyOf(p, who), who, kind: kindOf(who), wide: false }));
    const pairs = [...all.filter((c) => c.kind === 'join'), ...all.filter((c) => c.kind === 'once')];
    return [
      ...pairs.map((c, i) => ({ ...c, wide: i === pairs.length - 1 && i % 2 === 0 })),
      ...all.filter((c) => c.kind === 'ask').map((c) => ({ ...c, wide: true })),
    ];
  });
  /** Everybody who comes in as a person of their own (not the ones who are listed in both). */
  private readonly newcomers = computed(() =>
    this.cells().filter((c) => c.kind === 'join' || (c.kind === 'ask' && this.same()[c.key] === 'no')),
  );
  private readonly unanswered = computed(() => this.cells().filter((c) => c.kind === 'ask' && !this.same()[c.key]));
  /** Families listed by name only that may be one of these two: counted twice unless staff say so. */
  protected readonly alike = computed(() => (this.preview()?.named_only ?? []).filter((n) => n.looks_like_joining));
  private readonly unsaid = computed(() => this.alike().filter((n) => !this.named()[n.family_id]));
  /** The lines that go away with the save. */
  private readonly away = computed(() => this.alike().filter((n) => this.named()[n.family_id] === 'yes'));
  /** Why the button is grey, or ''. */
  protected readonly still = computed(() => {
    const p = this.preview();
    if (!p || p.blocks.length) return '';
    const rel = this.newcomers().filter((c) => !this.rel()[c.key]);
    const first = !rel.length ? '' : 'the relationship of ' + (rel.length === 1 ? rel[0].who.name : peopleWords(rel.length));
    const say = (names: string[], what: string) =>
      !names.length ? '' : names.length === 1 ? 'say if ' + names[0] + ' is ' + what : 'say for ' + andList(names) + ' if each is ' + what;
    const then = [
      say(
        this.unanswered().map((c) => c.who.name),
        'one person or two',
      ),
      say(
        this.unsaid().map((n) => 'the ' + this.nameOnly(n) + ' family'),
        'one of these two families',
      ),
    ]
      .filter(Boolean)
      .join(', and ');
    if (first && then) return 'Still needed: ' + first + '. Also ' + then + '.';
    return first || then ? 'Still needed: ' + (first || then) + '.' : '';
  });
  /** How many live there afterwards, as soon as every "is it the same?" is answered: the server counts each of those as two. */
  protected readonly total = computed(() => {
    const p = this.preview();
    if (!p || this.unanswered().length || this.unsaid().length) return null;
    const once = this.cells().filter((c) => c.kind === 'ask' && this.same()[c.key] === 'yes').length;
    return p.people_after - once - this.away().reduce((n, f) => n + f.people, 0);
  });
  /** Somebody of them died or moved out. They stay on the list, and the page's own Members figure leaves them out. */
  protected readonly someGone = computed(() =>
    [...(this.preview()?.staying ?? []), ...(this.preview()?.joining ?? [])].some((x) => !!x.state),
  );

  /** "Head · deceased". */
  protected stateLine(text: string, state: CombineJoining['state']) {
    return text + (state === 'deceased' ? ' · deceased' : state === 'moved_out' ? ' · moved out' : '');
  }
  /** "Ana Santos · 12". */
  protected whoLine(j: CombineJoining) {
    return this.stateLine(j.name + (j.age === null ? '' : ' · ' + j.age), j.state);
  }
  protected was(j: CombineJoining) {
    const from = this.closes();
    if (!from) return '';
    if (j.person === 'head') return 'Was: head of the ' + this.called(from);
    return j.relationship_now ? 'Was: ' + optionLabel(j.relationship_now) + ' of ' + from.head.name : '';
  }
  protected sameQuestion(j: CombineJoining) {
    return 'Is this the same person as ' + j.match!.name + ' in the ' + this.called(this.stays()) + '?';
  }
  protected nameOnly(n: { family_name: string; head_name: string }) {
    return homeName(n.family_name, n.head_name);
  }

  protected setRel(key: string, v: string) {
    this.problem.set(null);
    this.rel.update((r) => ({ ...r, [key]: v }));
  }
  protected setSame(key: string, v: 'yes' | 'no') {
    this.problem.set(null);
    this.same.update((r) => ({ ...r, [key]: v }));
  }
  protected setNamed(id: string, v: 'yes' | 'no') {
    this.problem.set(null);
    this.named.update((r) => ({ ...r, [id]: v }));
  }

  // ------------------------------------------------------------------------------------------- saving
  protected readonly asking = signal(false);
  readonly busy = signal(false);
  /** Why it was not saved, beside the button. Soft: nothing is wrong, something has to be looked at again. */
  protected readonly problem = signal<{ text: string; soft: boolean } | null>(null);
  /** The save was refused and the names were read again: the first words of the box that says what stops it, or of the failed read. */
  protected readonly notDone = signal('');
  /** One of the two was combined already: nothing more can be done on this card. */
  protected readonly ended = signal<{ text: string; id: string; open: string } | null>(null);
  /** No answer came. The very same request goes again, so the choices are locked until it is clear. */
  readonly unsure = signal(false);
  private sent: { id: string; body: CombineWrite } | null = null;

  protected readonly question = computed(
    () => 'Combine the ' + this.called(this.closes()) + ' with the ' + this.called(this.stays()) + '?',
  );
  /** The head who joins died or moved out: nobody asks them to agree, and nothing changes for them in the app. */
  private readonly formerGone = computed(() => this.preview()?.joining.find((j) => j.person === 'head')?.state ?? null);
  /** The head who joins has the app in their hands: not when they died or moved out, or when their account is closed. */
  private readonly formerInApp = computed(() => {
    const head = this.closes()?.head;
    return !!head?.uses_app && head.available && !this.formerGone();
  });
  protected readonly sentences = computed((): string[] => {
    const stays = this.stays(),
      closes = this.closes();
    if (!stays || !closes) return [];
    const came = this.newcomers().map((c) => c.who),
      names = came.filter((p) => !p.state).map((p) => p.name),
      gone = came.filter((p) => !!p.state),
      n = names.length,
      all = this.total() ?? 0;
    const join =
      n === 0
        ? gone.length
          ? ''
          : 'Everybody else is listed there already'
        : n === 1
          ? names[0] + ' joins'
          : (n > 3 ? names.slice(0, 2).join(', ') + ' and ' + (n - 2) + ' more' : andList(names)) + ' join';
    const count = peopleWords(all) + (all === 1 ? ' is' : ' are') + (this.someGone() ? ' listed' : '') + ' in one household.';
    const app = [
      stays.head.uses_app ? 'In the app, ' + stays.head.name + ' can then see and change these people.' : '',
      this.formerInApp()
        ? closes.head.name + (stays.head.uses_app ? ' no longer can.' : ' can no longer see or change them in the app.')
        : '',
      this.formerGone() ? '' : 'Both heads should agree to this.',
    ];
    return [
      stays.head.name + ' is the head. ' + (join ? join + ', so ' : '') + count,
      gone.length === 1
        ? gone[0].name + ' stays listed as ' + goneWord(gone[0]) + '.'
        : gone.length
          ? andList(gone.map((p) => p.name + ' (' + goneWord(p) + ')')) + ' stay listed.'
          : '',
      'The ' + this.called(closes) + ' leaves the list. Its old records stay.',
      app.filter(Boolean).join(' '),
      'This can’t be undone with one button, so check the names first.',
    ].filter(Boolean);
  });

  /** The first press asks. After a lost answer the person has said yes already: the same request goes again at once. */
  protected press() {
    if (this.unsure()) void this.send();
    else this.asking.set(true);
  }
  private body(p: CombinePreview, other: string): CombineWrite {
    const people: CombineWrite['people'] = [];
    for (const c of this.cells()) {
      if (c.kind === 'once') continue;
      const answer = this.same()[c.key];
      people.push({
        person: c.who.person,
        ...((c.kind === 'join' || answer === 'no') && { relationship_to_head: this.rel()[c.key] }),
        ...(c.kind === 'ask' && { same_as: answer === 'yes' ? c.who.match!.id : null }),
      });
    }
    return {
      other_id: other,
      head_account_id: this.chosen(),
      seen: p.seen,
      people,
      remove_named: this.away().map((n) => n.family_id),
    };
  }
  protected async send() {
    const p = this.preview(),
      other = this.other();
    if (!p || !other || this.busy()) return;
    const sent = this.unsure() && this.sent ? this.sent : { id: this.home().id, body: this.body(p, other.id) };
    this.sent = sent;
    this.busy.set(true);
    this.problem.set(null);
    try {
      const home = await this.api.combine(sent.id, sent.body);
      const said = this.doneText(home);
      if (this.left) this.toasts.success(said);
      else {
        this.clear();
        this.done.emit({ home, said });
      }
    } catch (e) {
      await this.notSaved(e);
    } finally {
      this.busy.set(false);
      this.asking.set(false);
    }
  }
  /** "The Cruz household was combined with the Santos household. 7 people are in it now, and Pedro Santos is the head. …" */
  private doneText(home: HouseholdDetail) {
    const stays = this.stays(),
      closes = this.closes(),
      n = home.counts.residents,
      are = (n === 1 ? ' is' : ' are') + (this.someGone() ? ' listed' : '');
    return [
      'The ' + this.called(closes) + ' was combined with the ' + this.called(stays) + '.',
      peopleWords(n) + are + ' in it now, and ' + (home.head?.name ?? this.headName()) + ' is the head.',
      closes && this.formerInApp() ? closes.head.name + ' gets a notice in the app.' : '',
      'Next: check their care needs once more.',
    ]
      .filter(Boolean)
      .join(' ');
  }
  private async notSaved(e: unknown) {
    const lost = noAnswer(e);
    if (this.left) {
      const which = 'The ' + this.called(this.closes()) + ' and the ' + this.called(this.stays());
      this.toasts.error(
        which + (lost ? ': we don’t know if they were combined. Open one of them and check.' : ' were not combined. ' + refusal(e)),
      );
      return;
    }
    this.asking.set(false);
    if (lost) {
      this.unsure.set(true);
      this.problem.set({ text: LOST, soft: true });
    } else {
      this.unsure.set(false);
      this.sent = null;
      const code = e instanceof ApiError ? e.code : '';
      if (code === 'HOUSEHOLD_COMBINED') this.end(e as ApiError);
      else {
        const changed = code === 'VERSION_CONFLICT';
        if (changed || code.startsWith('COMBINE_')) await this.read();
        const p = this.preview();
        if (p && !p.blocks.length)
          this.problem.set(changed ? { text: CHANGED, soft: true } : { text: NOT_DONE + ' ' + refusal(e), soft: false });
        // Something stops it since the names were read: the box above names all of it, so it isn't said twice. Or the names
        // couldn't be read again. Either box starts with what became of the save.
        else if (!this.ended()) this.notDone.set(p && changed ? CHANGED_STOP : NOT_DONE);
      }
    }
    if (!this.left) revealAlert(this.host, this.injector);
  }
  /** One of the two was combined by somebody else, or the other way round: the server says with whom and who the head is. */
  private end(e: ApiError) {
    const id = (e.details as { household_id?: string } | null | undefined)?.household_id ?? '',
      there = this.both().find((h) => h.id === id),
      row = this.other();
    const name = there ? this.called(there) : row?.id === id ? this.rowName(row) : '';
    this.ended.set({
      text: e.serverMessage || 'One of these two households was already combined with another one.',
      id: id === this.home().id ? '' : id,
      open: name ? 'Open the ' + name : 'Open that household',
    });
    this.preview.set(null);
    this.clear();
  }
}

/** The choice of one person, for one direction and one question: another match is another question. */
function keyOf(p: CombinePreview, j: CombineJoining): string {
  return [p.staying_id, j.person, j.match?.id].filter(Boolean).join(':');
}
/** The server's sentence names the people and the next step, so it goes before the portal's general one. */
function refusal(e: unknown): string {
  if (!(e instanceof ApiError)) return describeError(e);
  // With a field and a person in its details the server's sentence names who is meant; a list is the general check of the form.
  if (e.code === 'VALIDATION_FAILED' && (!e.details || Array.isArray(e.details)))
    return 'Something is still missing. Look at each person who joins, then press Combine again.';
  const own = e.status === 409 || e.status === 400;
  return own && e.serverMessage ? e.serverMessage : describeError(e);
}
