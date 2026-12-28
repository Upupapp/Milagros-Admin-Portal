import { Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { ContentApi, ContentItem, StaleError } from '../../core/content-api';
import { ContentImages, Fitted, ImageCropper } from '../../core/content-image';
import { clockTime, manilaToday } from '../../core/overview';
import { Icon } from '../../core/ui';
import { toneOf } from '../../core/status';
import { BalitaPhone, EarlierPost, PreviewMode, PreviewPost, postTime } from './balita-phone';
import {
  Audience,
  BARANGAY_NAMES,
  Category,
  KINDS,
  LGU_SOURCE,
  NO_WHEN,
  TOO_FAR,
  TOO_SOON,
  manilaAt,
  manilaFields,
  officeSource,
  scheduleProblem,
  shortDate,
  whenText,
  sourceLine,
} from './balita-data';
import { ContentThumb } from './content-thumb';
import { ConfirmDialog } from './live-bits';
import { PostComments } from './post-comments';
import { sizeText, type PostAttachment } from './post-media';
import { Toasts } from '../../core/toast';
import { num } from '../../core/money';
import { InfoTip } from '../info-tip';
import { BackLink } from '../back-link';

const KIND_HINT: Record<string, string> = { Abiso: 'Notice or advisory', Programa: 'Program or event', Barangay: 'Barangay update' };
const TITLE_MAX = 200,
  TEXT_MAX = 10000,
  NAME_MAX = 120;
/** Attachments in one post: the server's limit (POST /staff/posts `media`, max 10). */
const PHOTO_MAX = 10;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const FILE_TYPES: Record<string, 'video' | 'document'> = {
  'video/mp4': 'video',
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};
const ACCEPT = [...PHOTO_TYPES, ...Object.keys(FILE_TYPES), '.docx'].join(',');
const TYPE_SAY = 'Use a JPG, PNG or WebP picture, an MP4 video, or a PDF or Word (.docx) document.';
/** Per kind, in MB (Kim, 28 Dec 2026); the server's own limits (its `files/purposes.ts`). */
const FILE_MB: Record<'video' | 'document', number> = { video: 25, document: 50 };
const attachmentsOf = (x: ContentItem) => (Array.isArray(x['media']) ? (x['media'] as PostAttachment[]) : []);
/** FE-41: a saved post's photos in order (videos and documents left out, as the app leaves them out of the grid). */
const photoIds = (x: ContentItem) =>
  attachmentsOf(x)
    .filter((m) => (m.type ?? 'image') === 'image')
    .map((m) => String(m.file_id));
type Ask = 'publish' | 'schedule' | 'live' | 'archive' | 'delete' | 'leave' | null;
/** What a write did: the saved post and the notice to show. */
interface Done {
  x: ContentItem;
  say: string;
}
/** The draft was saved, but the server refused the time (SCHEDULE_TOO_SOON, SCHEDULE_TOO_FAR, NOT_DRAFT). */
class Refused extends Error {
  constructor(
    readonly saved: ContentItem,
    readonly date: string,
    readonly time: string,
    message: string,
  ) {
    super(message);
  }
}
interface Form {
  barangay: string;
  kind: string;
  category: string;
  title: string;
  body: string;
  official: string;
  author: string;
  photos: string[];
  /** Videos and documents, in order; the photos go before them. */
  files: string[];
  comments: boolean;
}

/**
 * Create and edit a Balita post (BALITA-SPEC §4, BL-20 to BL-22 and BL-26; Kim's approved mockups 5 to 8): the form
 * column (Post to, Photo, Post details, Schedule, then the action bar) and the preview column (the phone in three modes
 * and the "Before you publish" checklist). Allow comments (BL-23), scheduling (BL-25) and the audience count (BL-04)
 * are the server's, as API-BALITA.md v0.2 describes them.
 */
@Component({
  selector: 'app-balita-compose',
  imports: [BackLink, RouterLink, Icon, BalitaPhone, ContentThumb, ConfirmDialog, PostComments, InfoTip],
  template: `
    <a class="back" appBackLink="/balita/balita-posts" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Balita posts') }}</a>
    <div class="head"><h1>{{ heading() }}</h1>@if (!missing()) { <span [class]="'st ' + chipTone()">{{ chip() }}</span> }</div>

    @if (loading()) { <p class="muted" role="status">Loading the post…</p> }
    @else if (missing()) { <div class="card"><p class="say">That post is not here. It may have been deleted, or it is outside your access.</p><a class="btn small" routerLink="/balita/balita-posts">Back to Balita posts</a></div> }
    @else {
    <div class="grid">
      <div class="formcol">
        @if (notice()) { <p class="did-note" role="status" tabindex="-1" #noticeEl>{{ notice() }}</p> }
        @if (problem()) { <p class="note bad" role="alert">{{ problem() }}</p> }
        @if (conflict()) { <p class="note warn" role="alert">{{ conflict() }}</p> }
        @if (mine(); as m) {
          <!-- content-28: what the person typed stays here to copy after someone else saved first. -->
          <section class="card" aria-labelledby="c-my">
            <div class="hrow"><h2 id="c-my">What you typed</h2><button type="button" class="btn small" (click)="mine.set(null)">Close</button></div>
            <p class="muted">This was not saved. Copy what you still need into the post below.</p>
            <label class="field">Your title<input type="text" readonly [value]="m.title" /></label>
            <label class="field" for="bl-mine">Your text</label>
            <textarea id="bl-mine" rows="6" readonly [value]="m.body"></textarea>
          </section>
        }
        @if (status() === 'Archived') { <div class="note" role="note"><p>Archived posts can't be edited.@if (canWrite()) { You can copy the words to a new draft. }</p>@if (canWrite()) { <a class="btn small" routerLink="/balita/balita-posts/new" [queryParams]="{ copy: post()!.id }">Copy to a new draft</a> }</div> }
        @else if (readOnly()) { <p class="note" role="note">{{ readOnlyWhy() }}</p> }

        <section class="card" aria-labelledby="c-to">
          <h2 id="c-to">Post to</h2>
          <div class="panel"><span class="m" aria-hidden="true">M</span><span><b>Milagros app · Balita</b><app-info about="Milagros app · Balita"><p>Residents see it in the Balita tab. Those who turned on Balita notifications also get one.</p></app-info></span></div>
          @if (readOnly()) { <p class="ro"><span>Who should see it</span><b>{{ f().barangay || 'Whole LGU' }}</b></p> }
          @else {
            <label class="field">Who should see it
              <select [value]="f().barangay" (change)="set({ barangay: $any($event.target).value })"><option value="">Whole LGU</option>@for (b of barangays; track b) { <option [value]="b" [selected]="b === f().barangay">{{ b }}</option> }</select>
            </label>
          }
        </section>

        <section class="card" aria-labelledby="c-ph">
          <div class="named"><h2 id="c-ph">Photos, videos and documents</h2><app-info about="Photos, videos and documents"><p>Up to {{ photoMax }} files in one post: pictures (JPG, PNG, WebP), MP4 videos, and PDF or Word documents. A picture can be up to 10 MB, a video up to {{ fileMb.video }} MB, and a PDF or Word document up to {{ fileMb.document }} MB. With more than one photo, the app shows them as a grid with the first photo large; residents tap a photo to see them all full screen. Videos and documents come after the photos. Use only files the LGU has approved for the app.</p></app-info></div>
          @for (ph of f().photos; track ph; let i = $index) {
            <div class="file"><span class="fthumb" aria-hidden="true"><app-content-thumb [fileId]="ph" ratio="16 / 9" /></span>
              <span class="fname"><b>{{ meta()[ph]?.name || 'Photo ' + (i + 1) }}</b><span class="muted">{{ i === 0 ? 'First photo · ' : '' }}{{ meta()[ph]?.size ? meta()[ph]!.size + ' · ' : '' }}cropped to 16:9 in the app</span></span>
              @if (!readOnly()) {
                @if (i > 0) { <button type="button" class="btn small" [attr.aria-label]="'Make photo ' + (i + 1) + ' the first photo'" (click)="makeFirst(i)">Make first</button> }
                <button type="button" class="btn small rm" [attr.aria-label]="'Remove photo ' + (i + 1)" (click)="removePhoto(i)">Remove</button>
              }</div>
          }
          @for (id of f().files; track id; let i = $index) {
            <div class="file"><span class="fthumb ficon" aria-hidden="true"><app-icon [name]="meta()[id]?.type === 'video' ? 'play' : 'file'" [size]="20" /></span>
              <span class="fname"><b>{{ meta()[id]?.name || 'File ' + (i + 1) }}</b><span class="muted">{{ meta()[id]?.type === 'video' ? 'Video' : 'Document' }}{{ meta()[id]?.size ? ' · ' + meta()[id]!.size : '' }}</span></span>
              @if (!readOnly()) { <button type="button" class="btn small rm" [attr.aria-label]="'Remove ' + (meta()[id]?.name || 'file ' + (i + 1))" (click)="removeFile(i)">Remove</button> }</div>
          }
          @if (readOnly() && !attached()) { <p class="say">Nothing attached.</p> }
          @if (!readOnly() && attached() < photoMax) {
            <label class="addph" [class.over]="dragging()" [class.off]="uploading()" (dragover)="dragOver($event)" (dragleave)="dragging.set(false)" (drop)="dropPhotos($event)">
              <span class="adic" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24"><path class="back" d="M5.5 4.5H4a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 4 19.5h1.5" /><rect x="7.5" y="3" width="14" height="18" rx="2.5" /><path class="plus" d="M14.5 8.5v7M11 12h7" /></svg></span>
              <b>{{ attached() ? 'Add more photos, videos or documents' : 'Add photos, videos or documents' }}</b><span class="ordrop">or drag and drop</span>
              <input class="sr-only" type="file" multiple [accept]="accept" [disabled]="uploading()" (change)="pick($any($event.target))" />
            </label>
          }
          @if (!readOnly() && attached()) { <p class="hint">{{ attached() }} of {{ photoMax }} files</p> }
          @if (uploading()) { <p class="muted" role="status">{{ upCount() || 'Uploading…' }}</p> }
          @if (cropNote()) { <p class="note warn" role="status">{{ cropNote() }}</p> }
          @if (photoError()) { <p class="note bad" role="alert">{{ photoError() }}</p> }
        </section>

        <section class="card" aria-labelledby="c-dt">
          <h2 id="c-dt">Post details</h2>
          <fieldset class="kinds" [disabled]="readOnly()"><legend>Kind</legend>
            <div class="kgrid" role="radiogroup" aria-label="Kind">
              @for (k of kinds; track k) {
                <label class="kc" [class.on]="f().kind === k"><input type="radio" name="bl-kind" class="sr-only" [value]="k" [checked]="f().kind === k" (change)="set({ kind: k })" /><b>{{ k }}</b><span>{{ hint(k) }}</span></label>
              }
            </div>
          </fieldset>
          @if (readOnly()) { <p class="ro"><span>Category</span><b>{{ catName(f().category) || 'No category' }}</b></p> }
          @else {
            <label class="field">Category
              @if (catState() === 'loading') { <select disabled><option>Loading categories…</option></select> }
              @else { <select [value]="f().category" (change)="set({ category: $any($event.target).value })"><option value="">No category</option>@for (c of activeCats(); track c.key) { <option [value]="c.key" [selected]="c.key === f().category">{{ c.name }}</option> }</select> }
            </label>
            @if (catState() === 'error') { <p class="note warn" role="status">Categories could not be loaded; you can still save without one.</p> }
          }
          <label class="field" for="bl-title"><span class="lrow"><span>Title@if (!readOnly()) {<span class="req-mark" aria-hidden="true">*</span>} <span class="sr-only">(required)</span></span><span class="cnt" id="bl-title-c">{{ f().title.length }} / {{ titleMax }}</span></span></label>
          <input id="bl-title" #titleEl type="text" [maxLength]="titleMax" [readOnly]="readOnly()" [value]="f().title" placeholder="What residents will read first" aria-required="true" [attr.aria-invalid]="showErr() && !titleOk() ? 'true' : null" [attr.aria-describedby]="'bl-title-c' + (showErr() && !titleOk() ? ' bl-title-e' : '')" [class.bad]="showErr() && !titleOk()" (input)="set({ title: $any($event.target).value })" />
          @if (showErr() && !titleOk()) { <p class="err" id="bl-title-e">At least 3 characters.</p> }
          <label class="field" for="bl-text"><span class="lrow"><span>Text@if (!readOnly()) {<span class="req-mark" aria-hidden="true">*</span>} <span class="sr-only">(required)</span></span><span class="cnt" id="bl-text-c">{{ num(f().body.length) }} / 10,000</span></span></label>
          <textarea id="bl-text" #textEl rows="7" [maxLength]="textMax" [readOnly]="readOnly()" [value]="f().body" placeholder="Write the notice, program or barangay update in full" aria-required="true" [attr.aria-invalid]="showErr() && !textOk() ? 'true' : null" [attr.aria-describedby]="'bl-text-c' + (showErr() && !textOk() ? ' bl-text-e' : '')" [class.bad]="showErr() && !textOk()" (input)="set({ body: $any($event.target).value })"></textarea>
          @if (showErr() && !textOk()) { <p class="err" id="bl-text-e">Write the text residents will read.</p> }
          <p class="sr-only" aria-live="polite">{{ nearLimit() }}</p>
          <div class="two">
            <label class="field"><span class="lrow"><span>Official<app-info about="Official"><p>Residents see the Official, or else the Author, as the post's source. Name an office, not a person.</p></app-info></span></span><input type="text" [maxLength]="nameMax" [readOnly]="readOnly()" [value]="f().official" placeholder="Optional" (input)="set({ official: $any($event.target).value })" /></label>
            <label class="field">Author<input type="text" [maxLength]="nameMax" [readOnly]="readOnly()" [value]="f().author" [placeholder]="lguSource" (input)="set({ author: $any($event.target).value })" /></label>
          </div>
          <div class="swrow">
            <span class="swtext"><b id="bl-cm-l">Allow comments</b></span>
            <button type="button" role="switch" class="sw" [class.on]="f().comments" [attr.aria-checked]="f().comments" aria-labelledby="bl-cm-l" [disabled]="readOnly()" (click)="set({ comments: !f().comments })"><span></span></button>
          </div>
        </section>

        @if (status() === 'Draft') {
        <section class="card" aria-labelledby="c-sc">
          <div class="hrow"><h2 id="c-sc">Schedule</h2>
            @if (canPublish() && !readOnly()) { <span class="swmini"><span id="bl-sc-l">Set date and time</span><button type="button" role="switch" class="sw" [class.on]="sched()" [attr.aria-checked]="sched()" aria-labelledby="bl-sc-l" [disabled]="busy()" (click)="toggleSched()"><span></span></button></span> }
          </div>
          @if (!canPublish() || readOnly()) {
            @if (!canPublish()) { <p class="muted">Scheduling needs Publish access.</p> }
            @if (scheduledAt(); as at) { <p class="ro"><span>Scheduled for</span><b>{{ when(at) }}</b></p> }
            @if (scheduledAt() && !readOnly()) { <p class="note warn" role="note">Saving your changes cancels the schedule. Someone with Publish access needs to schedule it again.</p> }
          } @else {
            @if (sched()) {
              <div class="two">
                <label class="field">Date<span class="req-mark" aria-hidden="true">*</span><input #dateEl type="date" [min]="today()" [value]="sDate()" aria-required="true" [attr.aria-invalid]="showSchedErr() ? 'true' : null" [attr.aria-describedby]="showSchedErr() ? 'bl-sc-e' : null" [class.bad]="showSchedErr()" (input)="sDate.set($any($event.target).value)" /></label>
                <label class="field">Time<span class="req-mark" aria-hidden="true">*</span><input type="time" [value]="sTime()" aria-required="true" [attr.aria-invalid]="showSchedErr() ? 'true' : null" [attr.aria-describedby]="showSchedErr() ? 'bl-sc-e' : null" [class.bad]="showSchedErr()" (input)="sTime.set($any($event.target).value)" /></label>
              </div>
              @if (showSchedErr()) { <p class="note warn" id="bl-sc-e" role="alert">{{ schedErr() }}</p> }
            }
          }
        </section>
        }

        @if (post(); as x) {
          @if (status() === 'Published') { <section class="card" aria-label="Comments"><app-post-comments [postId]="x.id" [canModerate]="canPublish()" [canComment]="x['allow_comments'] !== false" [source]="sourceOf(x)" /></section> }
          @if (history().length) {
            <section class="card" aria-labelledby="c-hi"><h2 id="c-hi">History</h2>
              <ul class="hist">@for (h of history(); track $index) { <li>{{ h }}</li> }</ul></section>
          }
          @if (status() === 'Published' && canPublish()) {
            <section class="card" aria-labelledby="c-ar"><h2 id="c-ar">Archive this post</h2><p class="muted">Residents stop seeing it in the app. It stays on record here. This cannot be undone, but you can copy it to a new draft.</p>
              <button type="button" class="btn small" [disabled]="busy()" (click)="ask.set('archive')">Archive</button></section>
          }
          @if (status() === 'Draft' && canWrite()) {
            <section class="card" aria-labelledby="c-de"><h2 id="c-de">Delete this draft</h2><p class="muted">This cannot be undone.</p>
              <button type="button" class="btn small danger" [disabled]="busy()" (click)="ask.set('delete')">Delete draft</button></section>
          }
        }

        @if (!readOnly()) {
          <div class="card bar">
            <p class="help" [class.need]="!ready()" role="status">@if (!ready()) { <app-icon name="alert" [size]="14" /> }{{ help() }}</p>
            <div class="acts">
              <a class="btn" routerLink="/balita/balita-posts">Cancel</a>
              @if (status() !== 'Published') { <button type="button" class="btn" [disabled]="busy() || uploading()" (click)="saveDraft()">{{ busy() && pending() === 'draft' ? 'Saving…' : 'Save as draft' }}</button> }
              @if (status() === 'Published') { <button type="button" class="btn main" [class.off]="!ready()" [attr.aria-disabled]="!ready() || null" [disabled]="busy() || uploading()" (click)="ready() ? ask.set('live') : focusMissing()">Save changes</button> }
              @else if (canPublish()) { <button type="button" class="btn main" [class.off]="!readyAll()" [attr.aria-disabled]="!readyAll() || null" [disabled]="busy() || uploading()" (click)="readyAll() ? ask.set(sched() ? 'schedule' : 'publish') : focusMissing()">{{ mainLabel() }}</button> }
              <a class="btn seep" href="#bl-prev" (click)="seePreview($event)">See preview</a>
            </div>
          </div>
        }
      </div>

      <aside class="card prev" id="bl-prev" aria-label="Preview">
        <div class="hrow"><h2>Preview</h2>
          <label class="psel"><span class="sr-only">Preview</span><select aria-label="Preview" [value]="mode()" (change)="mode.set($any($event.target).value)"><option value="feed">Balita feed preview</option><option value="opened">Opened post preview</option><option value="notification">Notification preview</option></select></label>
        </div>
        <p class="sr-only">{{ summary() }}</p>
        <app-balita-phone [mode]="mode()" [p]="preview()" [earlier]="earlier()" />
        @if (mode() === 'notification') { <p class="muted center">Only residents who turned on Balita notifications get this{{ f().barangay ? ', in ' + f().barangay : '' }}.</p> }
        <h3 class="bh">Before you publish</h3>
        <ul class="check" aria-label="Before you publish">
          @for (c of checklist(); track c.label) {
            <li><span [class]="'mk ' + c.mark" aria-hidden="true">{{ c.mark === 'ok' ? '✓' : c.mark === 'need' ? '!' : '–' }}</span><span class="sr-only">{{ c.mark === 'ok' ? 'Done' : c.mark === 'need' ? 'Needed' : 'Optional, not added' }}: </span><span class="ct"><b>{{ c.label }}</b><span class="muted">{{ c.detail }}</span></span></li>
          }
        </ul>
      </aside>
    </div>
    }

    @switch (ask()) {
      @case ('publish') { <app-confirm-dialog title="Publish now?" confirmLabel="Publish now" [busy]="busy()" (confirm)="publish()" (cancel)="ask.set(null)"><p>{{ publishLine() }}</p></app-confirm-dialog> }
      @case ('schedule') { <app-confirm-dialog title="Schedule this post?" confirmLabel="Schedule" [busy]="busy()" (confirm)="schedule()" (cancel)="ask.set(null)"><p>It goes live on {{ when(at()) }}. Until then it stays a draft.</p></app-confirm-dialog> }
      @case ('live') { <app-confirm-dialog title="Update the live post?" confirmLabel="Save changes" [busy]="busy()" (confirm)="saveLive()" (cancel)="ask.set(null)"><p>Residents see the change at once. No new notification is sent.</p></app-confirm-dialog> }
      @case ('archive') { <app-confirm-dialog title="Archive this post?" confirmLabel="Archive" [busy]="busy()" (confirm)="archive()" (cancel)="ask.set(null)"><p>Residents stop seeing it in the app. It stays on record here. This cannot be undone, but you can copy it to a new draft.</p></app-confirm-dialog> }
      @case ('delete') { <app-confirm-dialog title="Delete this draft?" confirmLabel="Delete draft" [danger]="true" [busy]="busy()" (confirm)="remove()" (cancel)="ask.set(null)"><p>This cannot be undone.</p></app-confirm-dialog> }
      @case ('leave') { <app-confirm-dialog title="Leave without saving?" confirmLabel="Leave" cancelLabel="Stay" [danger]="true" (confirm)="answerLeave(true)" (cancel)="answerLeave(false)"><p>Your changes to this post will be lost.</p></app-confirm-dialog> }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .back { display: inline-flex; align-items: center; gap: var(--s-1); align-self: flex-start; color: var(--brand-700); font-size: var(--fs-sm); text-decoration: none; min-height: var(--ctl-sm); }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .head h1 { font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); }
    .st { padding: var(--s-0) var(--s-3); border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 500; } .st.slate { background: var(--slate-50); color: var(--slate); } .st.green { background: var(--green-50); color: var(--green); }
    .grid { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); align-items: stretch; }
    @media (min-width: 780px) { .grid { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); } }
    /* Just wide enough for the menu beside the page: the phone keeps its own width, the form takes the rest. */
    @media (min-width: 1001px) and (max-width: 1099px) { .grid { grid-template-columns: minmax(0, 1fr) 21rem; } }
    .formcol { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .card { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4) calc(var(--s-4) + var(--s-0)); min-width: 0; }
    .card h2 { font-size: var(--fs-lg); font-weight: 600; }
    .hrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); } .hrow > span:first-child { display: flex; flex-direction: column; gap: var(--s-0); }
    .panel { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); border: 1px solid var(--line); font-size: var(--fs-sm); }
    .panel > span:last-child { display: flex; align-items: center; gap: var(--s-1); } .panel b { color: var(--ink); font-weight: 600; }
    .m { flex: none; width: 34px; height: 34px; border-radius: 50%; background: var(--brand); color: var(--white); box-shadow: 0 0 0 2px var(--gold-300); display: inline-flex; align-items: center; justify-content: center; font-weight: 600; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .field select, .field input, input#bl-title, textarea { width: 100%; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-md); font-weight: 400; }
    textarea { padding: var(--s-2) var(--s-3); resize: vertical; line-height: 1.5; }
    .field select:focus-visible, .field input:focus-visible, input#bl-title:focus-visible, textarea:focus-visible { border-color: var(--brand); }
    input.bad, textarea.bad { border-color: var(--rose); }
    .err { margin-top: calc(-1 * var(--s-2)); font-size: var(--fs-xs); color: var(--rose); }
    .lrow { display: flex; justify-content: space-between; gap: var(--s-2); } .cnt { color: var(--muted); font-weight: 400; font-variant-numeric: tabular-nums; }
    .hint { font-size: var(--fs-xs); color: var(--muted); }
    .ro { display: flex; flex-direction: column; gap: var(--s-0); font-size: var(--fs-sm); } .ro span { color: var(--muted); } .ro b { color: var(--ink); font-weight: 500; }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); padding: var(--s-2); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); }
    .fthumb { flex: none; width: 88px; border-radius: var(--r-sm); overflow: hidden; background: linear-gradient(145deg, var(--brand-200), var(--brand-300)); } .fthumb app-content-thumb { width: 100%; }
    .ficon { display: grid; place-items: center; aspect-ratio: 16 / 9; background: var(--brand-50); color: var(--brand-700); }
    .fname { flex: 1 1 8rem; min-width: 0; display: flex; flex-direction: column; font-size: var(--fs-sm); overflow-wrap: anywhere; } .fname b { font-weight: 500; color: var(--ink); }
    .btn.rm { color: var(--rose); }
    .addph { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-0); min-height: 9rem; padding: var(--s-4); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--slate-50); color: var(--ink); text-align: center; cursor: pointer; transition: background .15s ease, border-color .15s ease; }
    .addph:hover, .addph.over { background: var(--brand-50); border-color: var(--brand); } .addph:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; } .addph.off { opacity: .6; cursor: progress; }
    .addph.over > * { pointer-events: none; } .addph b { font-size: var(--fs-md); font-weight: 600; } .ordrop { font-size: var(--fs-xs); color: var(--muted); } @media (hover: none) { .ordrop { display: none; } }
    .adic { display: grid; place-items: center; width: 44px; height: 44px; margin-bottom: var(--s-1); border-radius: 50%; background: var(--line); } .adic svg { fill: var(--ink); } .adic path { fill: none; stroke: var(--ink); stroke-width: 1.8; stroke-linecap: round; } .adic .plus { stroke: var(--white); stroke-width: 2; }
    .kinds { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; } .kinds legend { padding: 0 0 var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--ink); }
    .kgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
    .kc { display: flex; flex-direction: column; gap: var(--s-0); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); font-size: var(--fs-sm); cursor: pointer; min-width: 0; }
    .kc span { font-size: var(--fs-xs); color: var(--muted); } .kc.on { background: var(--brand-50); border-color: var(--brand); color: var(--brand-700); } .kc.on span { color: var(--brand-700); }
    .kc:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); } .two input { min-width: 0; width: 100%; }
    .swrow { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .swtext { display: flex; flex-direction: column; gap: var(--s-0); font-size: var(--fs-sm); } .swtext b { font-weight: 600; color: var(--ink); }
    .swmini { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
    .sw { flex: none; position: relative; width: 44px; height: 26px; padding: 0; border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--slate-50); cursor: pointer; }
    .sw span { position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 50%; background: var(--white); box-shadow: var(--shadow-sm); transition: left .15s ease; }
    .sw.on { background: var(--brand); border-color: var(--brand); } .sw.on span { left: 20px; }
    .sw:disabled { cursor: not-allowed; opacity: .6; }
    .note p { margin: 0; } .note .btn { margin-top: var(--s-2); }
    .note { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); background: var(--slate-50); color: var(--slate); } .note.bad { background: var(--rose-50); color: var(--rose); } .note.warn { background: var(--gold-50); color: var(--gold-800); }
    .say { font-size: var(--fs-sm); color: var(--text); }
    .hist { margin: 0; padding-left: var(--s-4); font-size: var(--fs-sm); color: var(--slate); display: flex; flex-direction: column; gap: var(--s-1); }
    .bar { flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); box-shadow: var(--shadow); }
    .help { flex: 1 1 12rem; font-size: var(--fs-xs); color: var(--muted); } .help.need { display: flex; align-items: center; gap: var(--s-1); color: var(--rose); }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); justify-content: flex-end; }
    .btn.main { border-color: var(--brand); background: var(--brand); color: var(--white); font-weight: 600; }
    .btn.main.off { border-color: var(--slate-50); background: var(--slate-50); color: var(--muted); }
    .seep { display: none; }
    /* No dead space (Ella, 27 Dec 2026): the preview is as tall as the form, the phone stands in the room left, and the checks share the width. */
    .prev { gap: var(--s-3); } .prev app-balita-phone { flex: 1 1 auto; }
    .psel select { min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .center { text-align: center; } .bh { font-size: var(--fs-md); font-weight: 600; }
    .check { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); column-gap: var(--s-4); }
    .check li { display: flex; gap: var(--s-3); align-items: flex-start; padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .ct { display: flex; flex-direction: column; } .ct b { font-weight: 500; color: var(--ink); }
    .mk { flex: none; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 700; }
    .mk.ok { background: var(--green-50); color: var(--green); } .mk.need { background: var(--gold-50); color: var(--gold-800); } .mk.opt { background: var(--slate-50); color: var(--muted); }
    .foot { font-size: var(--fs-xs); }
    @media (max-width: 480px) {
      .two { grid-template-columns: minmax(0, 1fr); }
      .seep { display: inline-flex; }
      .acts { justify-content: flex-start; }
    }
  `,
})
export class BalitaCompose {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(ContentApi);
  private readonly images = inject(ContentImages);
  private readonly cropper = inject(ImageCropper);
  private readonly http = inject(ApiClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly num = num;
  protected readonly kinds = KINDS;
  protected readonly barangays = BARANGAY_NAMES;
  protected readonly titleMax = TITLE_MAX;
  protected readonly textMax = TEXT_MAX;
  protected readonly nameMax = NAME_MAX;
  protected readonly lguSource = LGU_SOURCE;

  private readonly id = this.route.snapshot.paramMap.get('id');
  private readonly me = computed(() => this.access.current());
  protected readonly canWrite = computed(() => can(this.me(), 'balita', 'Balita posts', 'Write'));
  protected readonly canPublish = computed(() => can(this.me(), 'balita', 'Balita posts', 'Publish'));

  protected readonly post = signal<ContentItem | null>(null);
  protected readonly loading = signal(!!this.id);
  protected readonly missing = signal(false);
  protected readonly f = signal<Form>(this.blank());
  private readonly saved = signal<string>(JSON.stringify(this.blank()));
  /** The Schedule switch and its two fields (Manila date, time in PHT). */
  protected readonly sched = signal(false);
  protected readonly sDate = signal('');
  protected readonly sTime = signal('');
  /** Ticks every 30 seconds, so the 10-minute check follows the clock. */
  private readonly clock = signal(Date.now());
  protected readonly aud = signal<Audience | null>(null);
  protected readonly audState = signal<'idle' | 'loading' | 'ok' | 'error'>('idle');
  private audSeq = 0;
  protected readonly mode = signal<PreviewMode>('feed');
  protected readonly busy = signal(false);
  protected readonly pending = signal<'draft' | 'other' | null>(null);
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  /** The title and text typed when someone else saved first, kept to copy from; null when there are none. */
  protected readonly mine = signal<{ title: string; body: string } | null>(null);
  protected readonly ask = signal<Ask>(null);
  protected readonly tried = signal(false);
  protected readonly uploading = signal(false);
  /** A file is being held over the photo box. */
  protected readonly dragging = signal(false);
  protected readonly cropNote = signal('');
  protected readonly photoError = signal('');
  /** The name and size of photos picked on this page (a saved post only has their ids). */
  protected readonly meta = signal<Record<string, { name: string; size: string; type?: 'video' | 'document' }>>({});
  protected readonly upCount = signal('');
  protected readonly photoMax = PHOTO_MAX;
  protected readonly fileMb = FILE_MB;
  protected readonly accept = ACCEPT;
  protected readonly attached = computed(() => this.f().photos.length + this.f().files.length);
  private readonly cats = signal<Category[]>([]);
  protected readonly catState = signal<'loading' | 'ok' | 'error'>('loading');
  private readonly live = signal<ContentItem[]>([]);
  private readonly titleEl = viewChild<ElementRef<HTMLInputElement>>('titleEl');
  private readonly textEl = viewChild<ElementRef<HTMLTextAreaElement>>('textEl');
  private readonly noticeEl = viewChild<ElementRef<HTMLElement>>('noticeEl');
  private readonly dateEl = viewChild<ElementRef<HTMLInputElement>>('dateEl');
  private leaving: ((ok: boolean) => void) | null = null;
  private allowLeave = false;

  constructor() {
    // A new post just saved opens here as Edit, with the notice it was saved with.
    const carried = (this.router.getCurrentNavigation()?.extras.state as { notice?: string } | undefined)?.notice;
    if (carried) this.notice.set(carried);
    void this.load();
    // QA-03 M4: a new post's source is the writer's office (or the LGU), never their own name.
    effect(() => {
      this.me();
      untracked(() => {
        if (!this.id && !this.f().author) this.set({ author: officeSource(this.me().roleKey) }, true);
      });
    });
    effect(() => {
      if (this.notice()) untracked(() => setTimeout(() => this.noticeEl()?.nativeElement.focus()));
    });
    // Who a post reaches (BL-04, Write): read again whenever the audience changes.
    effect(() => {
      const b = this.f().barangay,
        w = this.canWrite();
      untracked(() => void this.readAudience(b, w));
    });
    const tick = setInterval(() => this.clock.set(Date.now()), 30000);
    inject(DestroyRef).onDestroy(() => {
      this.leaving?.(true);
      clearInterval(tick);
    });
  }

  private blank(): Form {
    return {
      barangay: '',
      kind: 'Abiso',
      category: '',
      title: '',
      body: '',
      official: '',
      author: '',
      photos: [],
      files: [],
      comments: true,
    };
  }
  private formOf(x: ContentItem): Form {
    return {
      barangay: String(x['barangay'] ?? ''),
      kind: String(x['kind'] ?? 'Abiso'),
      category: String(x['category'] ?? ''),
      title: String(x['title'] ?? ''),
      body: String(x['body'] ?? ''),
      official: String(x['official'] ?? ''),
      author: String(x['author'] ?? ''),
      photos: photoIds(x),
      files: attachmentsOf(x)
        .filter((m) => m.type === 'video' || m.type === 'document')
        .map((m) => String(m.file_id)),
      comments: x['allow_comments'] !== false,
    };
  }

  /** content-27: a new post filled in from an archived one (`?copy=<id>`). Its files belong to the old post, so they are added again. */
  private readonly copyOf = this.id ? null : (this.route.snapshot.queryParamMap?.get('copy') ?? null);
  private copyFrom(x: ContentItem) {
    this.f.set({ ...this.formOf(x), photos: [], files: [] });
    this.notice.set(
      'Copied from "' +
        String(x['title'] ?? '') +
        '". Nothing is saved yet.' +
        (attachmentsOf(x).length
          ? attachmentsOf(x).length === photoIds(x).length
            ? ' Add the photos again.'
            : ' Add the files again.'
          : ''),
    );
  }

  private async load() {
    const [p, c, l] = await Promise.allSettled([
      this.id || this.copyOf ? this.api.one('/staff/posts', (this.id ?? this.copyOf)!) : Promise.resolve(null),
      this.api.list('/staff/categories'),
      this.api.list('/staff/posts', { status: 'Published' }),
    ]);
    if (c.status === 'fulfilled') {
      this.cats.set(
        c.value.items.map((x) => ({
          key: String(x['key']),
          name: String(x['name']),
          status: String(x['status']),
          sort: Number(x['sort'] ?? 0),
        })),
      );
      this.catState.set('ok');
    } else this.catState.set('error');
    if (l.status === 'fulfilled') this.live.set(l.value.items);
    if (this.id) {
      if (p.status === 'fulfilled' && p.value) this.adopt(p.value);
      else if (p.status === 'rejected' && p.reason instanceof ApiError && p.reason.status !== 404)
        this.problem.set(describeError(p.reason));
      else this.missing.set(true);
      this.loading.set(false);
    } else if (this.copyOf) {
      if (p.status === 'fulfilled' && p.value) this.copyFrom(p.value);
      else this.problem.set('That post could not be copied. Write a new one here, or go back and try again.');
    }
  }
  private async readAudience(barangay: string, may: boolean) {
    const n = ++this.audSeq;
    if (!may) {
      this.audState.set('idle');
      this.aud.set(null);
      return;
    }
    this.audState.set('loading');
    try {
      const a = await this.api.read<Audience>('/staff/posts/audience', barangay ? { barangay } : {});
      if (n !== this.audSeq) return;
      this.aud.set(a);
      this.audState.set('ok');
    } catch {
      if (n === this.audSeq) {
        this.aud.set(null);
        this.audState.set('error');
      }
    }
  }
  private adopt(x: ContentItem) {
    this.post.set(x);
    this.meta.update((m) => {
      const all = { ...m };
      for (const a of attachmentsOf(x))
        if (a.type === 'video' || a.type === 'document')
          all[a.file_id] = { name: a.name ?? '', size: a.size ? sizeText(a.size) : '', type: a.type };
      return all;
    });
    const form = this.formOf(x);
    this.f.set(form);
    this.saved.set(JSON.stringify(form));
    const sa = x['scheduled_at'] ? String(x['scheduled_at']) : '';
    this.sched.set(!!sa);
    if (sa) {
      const m = manilaFields(sa);
      this.sDate.set(m.date);
      this.sTime.set(m.time);
    }
    this.tried.set(false);
  }

  // ------------------------------------------------------------ state
  protected readonly status = computed(() => this.post()?.status ?? 'Draft');
  protected readonly heading = computed(() => (this.id ? (this.readOnly() ? 'Post' : 'Edit post') : 'Create post'));
  /** View only, or a live post without Publish, or an archived post: the fields are shown as text (spec §4, Q-40). */
  protected readonly readOnly = computed(() => {
    const st = this.status();
    if (st === 'Archived') return true;
    if (st === 'Published') return !this.canPublish();
    return !this.canWrite();
  });
  protected readonly readOnlyWhy = computed(() =>
    this.status() === 'Published' ? 'Editing a live post needs Publish access.' : 'Writing a post needs Write access.',
  );
  /** The schedule on the server (a draft only). */
  protected readonly scheduledAt = computed(() =>
    this.status() === 'Draft' && this.post()?.['scheduled_at'] ? String(this.post()!['scheduled_at']) : '',
  );
  /** The time picked in the Schedule card, or null. */
  protected readonly at = computed(() => (this.sched() ? manilaAt(this.sDate(), this.sTime()) : null));
  private readonly schedDirty = computed(() => {
    if (!this.canPublish() || this.status() !== 'Draft') return false;
    const was = this.scheduledAt() ? Date.parse(this.scheduledAt()) : null;
    const now = this.sched() ? (this.at() ? Date.parse(this.at()!) : NaN) : null;
    return was !== now;
  });
  protected readonly dirty = computed(() => JSON.stringify(this.f()) !== this.saved() || this.schedDirty());
  protected readonly today = computed(() => manilaToday(new Date(this.clock())));
  protected readonly schedErr = computed(() => (this.sched() ? scheduleProblem(this.at(), new Date(this.clock())) : ''));
  /** The too-soon and too-far checks show as soon as they apply (mockup 8); a missing field after a try. */
  protected readonly showSchedErr = computed(() => !!this.schedErr() && (this.schedErr() !== NO_WHEN || this.tried()));
  protected readonly readyAll = computed(() => this.ready() && !this.schedErr());
  protected readonly mainLabel = computed(() =>
    this.sched() ? (this.at() ? 'Schedule for ' + this.when(this.at()) : 'Schedule') : 'Publish now',
  );
  protected when(iso: string | null) {
    return whenText(iso);
  }
  protected readonly chip = computed(() => {
    const x = this.post(),
      st = this.status();
    if (!x) return 'Draft · not saved yet';
    if (st === 'Published') return 'Published ' + shortDate(String(x['published_at'] ?? '')) + ' · live in the app';
    if (st === 'Archived') return 'Archived · not shown in the app';
    if (this.scheduledAt()) return 'Draft · scheduled for ' + whenText(this.scheduledAt());
    const at = String(x['updated_at'] ?? '');
    const when = at && new Date(at).toDateString() && this.isToday(at) ? clockTime(at) : shortDate(at);
    return 'Draft · saved ' + when;
  });
  protected readonly chipTone = computed(() => (toneOf(this.status()) === 'green' ? 'green' : 'slate'));
  private isToday(iso: string) {
    return manilaToday(new Date(iso)) === manilaToday();
  }

  protected readonly titleOk = computed(() => this.f().title.trim().length >= 3);
  protected readonly textOk = computed(() => this.f().body.trim().length >= 1);
  protected readonly ready = computed(() => this.titleOk() && this.textOk());
  protected readonly showErr = computed(() => this.tried() || (this.f().title.length > 0 && !this.titleOk()));
  protected readonly nearLimit = computed(() => {
    const t = this.f().title.length,
      b = this.f().body.length;
    if (t >= TITLE_MAX * 0.9) return t + ' of ' + TITLE_MAX + ' characters';
    if (b >= TEXT_MAX * 0.9) return num(b) + ' of 10,000 characters';
    return '';
  });
  /** The action bar's help line (spec §4.6). */
  protected readonly help = computed(() => {
    if (!this.ready()) return 'Add a title (3 characters or more) and the text.';
    if (this.status() === 'Published') return 'This post is live. Saving changes updates it in the app at once.';
    if (!this.canPublish()) return 'Save it as a draft; someone with Publish access publishes it.';
    if (this.sched()) return this.schedErr() || 'Residents get it on ' + this.when(this.at()) + '.';
    return 'Residents get it in the Balita tab right away.';
  });

  protected readonly activeCats = computed(() =>
    this.cats()
      .filter((c) => c.status !== 'Hidden' || c.key === this.f().category)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
  );
  protected catName(k: string) {
    return this.cats().find((c) => c.key === k)?.name ?? k;
  }
  protected hint(k: string) {
    return KIND_HINT[k] ?? '';
  }

  // ------------------------------------------------------------ preview
  protected readonly preview = computed<PreviewPost>(() => {
    const f = this.f();
    return {
      kind: f.kind,
      title: f.title.trim(),
      body: f.body.trim(),
      official: f.official.trim(),
      author: f.author.trim(),
      barangay: f.barangay,
      category: this.catName(f.category),
      photo: f.photos[0] ?? null,
      gallery: f.photos,
      files: f.files.map((id) => ({ name: this.meta()[id]?.name || '', type: this.meta()[id]?.type ?? 'document' })),
      comments: f.comments,
      when: '',
    };
  });
  /**
   * The two newest live posts the chosen audience would see, as the app's "Earlier" (spec §5.2, QA8-02): Whole LGU
   * sees whole-LGU posts only; a barangay sees those and its own (Q-76a). None are invented.
   */
  protected readonly earlier = computed<EarlierPost[]>(() =>
    this.live()
      .filter((x) => x.status === 'Published' && x.id !== this.post()?.id && (!x['barangay'] || x['barangay'] === this.f().barangay))
      .sort((a, b) => String(b['published_at'] ?? '').localeCompare(String(a['published_at'] ?? '')))
      .slice(0, 2)
      .map((x) => ({
        id: x.id,
        kind: String(x['kind'] ?? ''),
        category: this.catName(String(x['category'] ?? '')),
        title: String(x['title'] ?? ''),
        body: String(x['body'] ?? ''),
        official: sourceLine(String(x['official'] ?? ''), String(x['author'] ?? '')),
        photo: photoIds(x)[0] ?? null,
        gallery: photoIds(x),
        files: attachmentsOf(x)
          .filter((m) => m.type === 'video' || m.type === 'document')
          .map((m) => ({ name: m.name ?? '', type: m.type as 'video' | 'document' })),
        date: postTime(String(x['published_at'] ?? '')),
        barangay: (x['barangay'] as string | null) ?? null,
        likes: Number(x['like_count'] ?? 0),
        comments: Number(x['comment_count'] ?? 0),
      })),
  );
  protected readonly summary = computed(() => {
    const p = this.preview();
    return (
      'Preview: ' +
      p.kind +
      ' post "' +
      (p.title || 'no title yet') +
      '", ' +
      (p.barangay ? 'for ' + p.barangay : 'Whole LGU') +
      ', ' +
      ((p.gallery?.length ?? 0) > 1 ? 'with ' + p.gallery!.length + ' photos' : p.photo ? 'with a photo' : 'no photo') +
      (p.files?.length ? ' and ' + p.files.length + (p.files.length === 1 ? ' file' : ' files') : '') +
      ', comments ' +
      (p.comments ? 'on' : 'off') +
      ', ' +
      (this.sched() && this.at() && !this.schedErr() ? 'goes out on ' + this.when(this.at()) : 'goes out now') +
      '.'
    );
  });
  /** "Before you publish" (spec §4.7), with the audience counts of BL-04 when they can be read. */
  protected readonly checklist = computed(() => {
    const f = this.f(),
      cat = f.category ? this.catName(f.category) : '';
    return [
      {
        label: 'Title',
        mark: this.titleOk() ? 'ok' : 'need',
        detail: this.titleOk() ? f.title.length + ' of 200 characters' : 'At least 3 characters',
      },
      {
        label: 'Text',
        mark: this.textOk() ? 'ok' : 'need',
        detail: this.textOk() ? num(f.body.length) + ' characters' : 'Write what residents need to know',
      },
      {
        label: 'Category',
        mark: cat ? 'ok' : 'opt',
        detail: cat ? cat + ' · residents can filter by it' : 'Optional, helps residents find it',
      },
      {
        label: 'Photos and files',
        mark: this.attached() ? 'ok' : 'opt',
        detail:
          [
            f.photos.length > 1 ? f.photos.length + ' photos · shown as a grid' : f.photos.length ? '1 photo' : '',
            f.files.length ? f.files.length + (f.files.length === 1 ? ' video or document' : ' videos and documents') : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Optional',
      },
      { label: 'Who sees it', mark: 'ok', detail: this.whoDetail() },
      { label: 'Comments', mark: 'ok', detail: f.comments ? 'Residents can comment' : 'Turned off for this post' },
    ];
  });
  private readonly whoDetail = computed(() => {
    const b = this.f().barangay,
      a = this.aud(),
      n = (x: number) => num(x);
    if (this.audState() === 'loading') return 'Counting residents…';
    if (this.audState() === 'ok' && a)
      return (
        (b || 'Whole LGU') +
        ' · ' +
        n(a.registered) +
        (a.registered === 1 ? ' registered resident' : ' registered residents') +
        ' · ' +
        n(a.notify_on) +
        ' get Balita notifications'
      );
    return b ? 'Only residents of ' + b : 'Whole LGU';
  });
  /** The Publish confirm (spec §4.6): the notification count from BL-04, or the plain line without it. */
  protected readonly publishLine = computed(() => {
    const a = this.aud();
    if (this.audState() !== 'ok' || !a)
      return 'Residents see it in the Balita tab now. Residents who turned on Balita notifications get one.';
    return (
      'Residents see it in the Balita tab now. ' +
      (a.notify_on === 1 ? '1 resident gets a notification.' : num(a.notify_on) + ' residents get a notification.')
    );
  });
  /** The published post's name as its replies carry it (the server's rule), for the reply box under its comments. */
  protected sourceOf(x: ContentItem) {
    return String(x['official'] ?? '').trim() || LGU_SOURCE;
  }
  protected readonly history = computed(() => {
    const h = this.post()?.['history'];
    return Array.isArray(h)
      ? h.map((e) => {
          const x = e as Record<string, unknown>;
          return [x['what'], x['by'], shortDate(String(x['at'] ?? ''))].filter(Boolean).join(' · ');
        })
      : [];
  });

  // ------------------------------------------------------------ edits
  protected set(change: Partial<Form>, quiet = false) {
    this.f.update((v) => ({ ...v, ...change }));
    if (quiet) this.saved.set(JSON.stringify(this.f()));
    if (!quiet) {
      this.notice.set('');
    }
  }
  protected focusMissing() {
    this.tried.set(true);
    if (!this.ready()) (this.titleOk() ? this.textEl() : this.titleEl())?.nativeElement.focus();
    else this.dateEl()?.nativeElement.focus();
  }
  /** Turning the switch on starts at tomorrow, 8:00 AM PHT, or at the post's own schedule. */
  protected toggleSched() {
    const on = !this.sched();
    this.sched.set(on);
    this.notice.set('');
    if (on && !this.sDate()) {
      const sa = this.scheduledAt();
      const m = sa
        ? manilaFields(sa)
        : { date: new Date(Date.parse(this.today() + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10), time: '08:00' };
      this.sDate.set(m.date);
      this.sTime.set(m.time);
    }
  }
  protected seePreview(e: Event) {
    e.preventDefault();
    document.getElementById('bl-prev')?.scrollIntoView({ behavior: 'smooth' });
  }

  protected async pick(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value = '';
    await this.addPhotos(picked);
  }
  protected dragOver(e: DragEvent) {
    e.preventDefault();
    this.dragging.set(!this.uploading());
  }
  protected async dropPhotos(e: DragEvent) {
    e.preventDefault();
    this.dragging.set(false);
    if (!this.uploading()) await this.addPhotos(Array.from(e.dataTransfer?.files ?? []));
  }
  /** Adds the files in order, up to the post's limit; one that fails is named and the rest still go in. */
  private async addPhotos(picked: File[]) {
    if (!picked.length) return;
    this.cropNote.set('');
    this.photoError.set('');
    const room = PHOTO_MAX - this.attached();
    const files = picked.slice(0, Math.max(room, 0));
    const problems: string[] = [];
    const left = picked.length - files.length;
    if (left) problems.push('A post holds up to ' + PHOTO_MAX + ' files, so ' + (left === 1 ? '1 was' : left + ' were') + ' left out.');
    const trimmed: string[] = [];
    this.uploading.set(true);
    try {
      for (const [i, file] of files.entries()) {
        this.upCount.set(files.length > 1 ? 'Uploading ' + (i + 1) + ' of ' + files.length + '…' : '');
        const named = (say: string) => problems.push(files.length > 1 ? file.name + ': ' + say : say);
        const type = FILE_TYPES[file.type];
        if (type) {
          if (file.size > FILE_MB[type] * 1024 * 1024) {
            named('That ' + type + ' is over ' + FILE_MB[type] + ' MB. Choose a smaller one.');
            continue;
          }
          try {
            const up = await this.images.upload(file, 'post_media');
            this.meta.update((m) => ({ ...m, [up.id]: { name: file.name, size: sizeText(file.size), type } }));
            this.set({ files: [...this.f().files, up.id] });
          } catch (e) {
            named(
              e instanceof ApiError && e.code === 'FILE_TYPE_NOT_ALLOWED'
                ? TYPE_SAY
                : e instanceof ApiError && e.code === 'FILE_TOO_LARGE'
                  ? 'That ' + type + ' is over ' + FILE_MB[type] + ' MB. Choose a smaller one.'
                  : describeError(e),
            );
          }
          continue;
        }
        if (!PHOTO_TYPES.includes(file.type)) {
          named(TYPE_SAY);
          continue;
        }
        if (file.size > 10 * 1024 * 1024) {
          named('That picture is over 10 MB. Choose a smaller one.');
          continue;
        }
        let fitted: Fitted;
        try {
          fitted = await this.cropper.fit(file, 16 / 9);
        } catch {
          named('This picture could not be read. Use a JPG, PNG or WebP picture.');
          continue;
        }
        try {
          const up = await this.images.upload(fitted.file, 'post_media');
          this.set({ photos: [...this.f().photos, up.id] });
          this.meta.update((m) => ({ ...m, [up.id]: { name: file.name, size: sizeText(fitted.file.size) } }));
          if (fitted.cropped) {
            const [w, h] = fitted.cropped.from,
              r = w / h;
            trimmed.push(
              `This picture was ${w} × ${h} px (${Math.abs(r - 1) < 0.05 ? 'square' : r > 1 ? 'wide' : 'tall'}). The app shows a wide 16:9 picture, so ${r > 16 / 9 ? 'the sides were' : 'the top and bottom were'} trimmed. Check the preview.`,
            );
          }
        } catch (e) {
          named(
            e instanceof ApiError && e.code === 'FILE_TYPE_NOT_ALLOWED'
              ? 'Use a JPG, PNG or WebP picture.'
              : e instanceof ApiError && e.code === 'FILE_TOO_LARGE'
                ? 'That picture is over 10 MB. Choose a smaller one.'
                : describeError(e),
          );
        }
      }
    } finally {
      this.uploading.set(false);
      this.upCount.set('');
    }
    if (trimmed.length)
      this.cropNote.set(
        files.length === 1
          ? trimmed[0]!
          : (trimmed.length === 1 ? '1 picture was' : trimmed.length + ' pictures were') +
              " trimmed to the app's wide 16:9 shape. Check the preview.",
      );
    if (problems.length) this.photoError.set(problems.join(' '));
  }
  protected removePhoto(i: number) {
    this.set({ photos: this.f().photos.filter((_, j) => j !== i) });
    this.cropNote.set('');
    this.photoError.set('');
  }
  protected removeFile(i: number) {
    this.set({ files: this.f().files.filter((_, j) => j !== i) });
    this.photoError.set('');
  }
  /** The first photo leads the post in the feed. */
  protected makeFirst(i: number) {
    const ps = [...this.f().photos];
    const [p] = ps.splice(i, 1);
    this.set({ photos: [p!, ...ps] });
  }

  // ------------------------------------------------------------ writes
  private body(): Record<string, unknown> {
    const f = this.f();
    return {
      title: f.title.trim(),
      body: f.body.trim(),
      kind: f.kind,
      category: f.category || null,
      barangay: f.barangay || null,
      official: f.official.trim(),
      author: f.author.trim() || (f.official.trim() ? '' : LGU_SOURCE),
      media: [...f.photos, ...f.files].map((file_id) => ({ file_id })),
      allow_comments: f.comments,
    };
  }
  /** Creates the draft, or saves the changes with the version seen; a conflict reloads the post and says so. */
  private async write(): Promise<ContentItem> {
    const x = this.post();
    if (!x) return this.api.create('/staff/posts', this.body());
    return this.api.guarded('/staff/posts', x, () => this.api.patch('/staff/posts', x.id, this.body(), x.version));
  }
  /** `leave`: a publish or a schedule goes back to the posts list with the notice (Kim, 20 Nov 2026). */
  private async run(kind: 'draft' | 'other', job: () => Promise<Done>, leave = false) {
    this.busy.set(true);
    this.pending.set(kind);
    this.problem.set('');
    this.conflict.set('');
    this.notice.set('');
    const wasNew = !this.post();
    try {
      const { x: saved, say: done } = await job();
      this.ask.set(null);
      this.mine.set(null);
      this.adopt(saved);
      this.notice.set(done);
      this.toasts.success(done);
      if (leave) {
        this.allowLeave = true;
        void this.router.navigate(['/balita/balita-posts'], { replaceUrl: true, state: { notice: done } });
      } else if (wasNew) {
        this.allowLeave = true;
        void this.router.navigate(['/balita/balita-posts', saved.id], { replaceUrl: true, state: { notice: done } });
      }
    } catch (e) {
      this.ask.set(null);
      if (e instanceof Refused) {
        // The draft was saved but the time was refused: keep the draft open (as Edit) with the reason shown.
        this.adopt(e.saved);
        this.sched.set(true);
        this.sDate.set(e.date);
        this.sTime.set(e.time);
        this.problem.set(e.message);
        if (wasNew) {
          this.allowLeave = true;
          void this.router.navigate(['/balita/balita-posts', e.saved.id], { replaceUrl: true });
        }
      } else if (e instanceof StaleError) {
        const typed = { title: this.f().title, body: this.f().body };
        if (e.fresh) {
          this.adopt(e.fresh);
          const now = this.f();
          if (typed.title.trim() !== now.title.trim() || typed.body.trim() !== now.body.trim()) this.mine.set(typed);
        } else this.missing.set(true);
        this.conflict.set(
          'Someone else changed this post while you had it open. It has been reloaded with their changes. Check it and make your change again.',
        );
      } else
        this.problem.set(
          e instanceof ApiError && e.status === 403 ? 'Your access does not allow this here. ' + describeError(e) : describeError(e),
        );
    } finally {
      this.busy.set(false);
      this.pending.set(null);
    }
  }
  /**
   * Saves the draft. With the Schedule switch turned off on a scheduled draft, it also cancels the schedule; an edit by
   * someone without Publish clears the schedule on the server (API-BALITA.md §6), and the notice says so.
   */
  protected saveDraft() {
    if (this.f().title.trim().length < 3 || !this.f().body.trim()) {
      this.focusMissing();
      return;
    }
    const was = this.scheduledAt();
    const cancel = !!was && !this.sched() && this.canPublish();
    void this.run('draft', async () => {
      let d = await this.write();
      if (cancel && d['scheduled_at']) d = await this.unschedule(d);
      return {
        x: d,
        say: was && !d['scheduled_at'] ? 'The schedule was cancelled. The post stays a draft.' : 'The post was saved as a draft.',
      };
    });
  }
  protected publish() {
    void this.run(
      'other',
      async () => {
        const d = await this.write();
        return {
          x: await this.api.act('/staff/posts', d.id, 'publish', undefined, d.version),
          say: 'The post is published. Residents see it in the app now.',
        };
      },
      true,
    );
  }
  /** Saves, then sets the time (`POST /staff/posts/:id/schedule`). A refused time keeps the saved draft and says why. */
  protected schedule() {
    const at = this.at();
    if (!at) return;
    const date = this.sDate(),
      time = this.sTime();
    void this.run(
      'other',
      async () => {
        const d = await this.write();
        try {
          const s = await this.api.act('/staff/posts', d.id, 'schedule', { at }, d.version);
          return { x: s, say: 'The post is scheduled for ' + this.when(String(s['scheduled_at'] ?? at)) + '.' };
        } catch (e) {
          if (!(e instanceof ApiError) || !['SCHEDULE_TOO_SOON', 'SCHEDULE_TOO_FAR', 'NOT_DRAFT'].includes(e.code)) throw e;
          throw new Refused(
            d,
            date,
            time,
            e.code === 'SCHEDULE_TOO_SOON'
              ? TOO_SOON
              : e.code === 'SCHEDULE_TOO_FAR'
                ? TOO_FAR
                : 'Only a draft can be scheduled, and this post is no longer a draft.',
          );
        }
      },
      true,
    );
  }
  private unschedule(d: ContentItem): Promise<ContentItem> {
    return this.http.delete<ContentItem>('/staff/posts/' + encodeURIComponent(d.id) + '/schedule', {
      query: { expected_version: d.version },
    });
  }
  protected saveLive() {
    void this.run('other', async () => ({ x: await this.write(), say: 'Changes saved.' }));
  }
  protected archive() {
    const x = this.post();
    if (x)
      void this.run('other', async () => ({
        x: await this.api.guarded('/staff/posts', x, () => this.api.act('/staff/posts', x.id, 'archive', undefined, x.version)),
        say: 'The post is archived and no longer shown in the app.',
      }));
  }
  protected async remove() {
    const x = this.post();
    if (!x) return;
    this.busy.set(true);
    try {
      await this.api.remove('/staff/posts', x.id, x.version);
      this.allowLeave = true;
      void this.router.navigate(['/balita/balita-posts']);
    } catch (e) {
      this.ask.set(null);
      this.problem.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ leaving
  /** The route guard: leaving with unsaved changes asks first (spec §4.6). */
  leave(): boolean | Promise<boolean> {
    if (this.allowLeave || !this.dirty() || this.readOnly()) return true;
    this.ask.set('leave');
    return new Promise((ok) => (this.leaving = ok));
  }
  protected answerLeave(ok: boolean) {
    this.ask.set(null);
    const r = this.leaving;
    this.leaving = null;
    r?.(ok);
  }
  @HostListener('window:beforeunload', ['$event'])
  protected unload(e: BeforeUnloadEvent) {
    if (this.dirty() && !this.readOnly()) e.preventDefault();
  }
}
