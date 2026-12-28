import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError, FieldLabels, describeError } from '../../core/api-client';
import { barangayName, barangayShort, bareBarangay } from '../../core/barangays';
import { dateTime, fmtDate } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { load, save } from '../../core/persist';
import { QrReader, scannerNotLoaded } from '../../core/qr-reader';
import { toneOf } from '../../core/status';
import { Icon, ROW_FILTER_CSS } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager, pageOf } from '../pager';
import { FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';

/** The server's results, in its order (`Result` in Milagros-Backend `src/modules/residentid/routes.ts`). */
export const SCAN_RESULTS = ['Valid', 'Expired', 'Suspended', 'Replaced', 'Invalid'] as const;
export type ScanResult = (typeof SCAN_RESULTS)[number];

/** `POST /staff/id-scans/verify`: the check, already logged. `holder` is null for an Invalid code. */
export interface ScanCheck {
  result: ScanResult;
  reason: string | null;
  scan_id: string;
  holder: { number: string; name: string; barangay: string; valid_until: string } | null;
}

/** One row of `GET /staff/id-scans`. An Invalid check has no resident, number or barangay. */
export interface ScanRow {
  id: string;
  number: string | null;
  name: string | null;
  barangay: string | null;
  result: ScanResult;
  reason: string | null;
  location: string;
  by: string;
  at: string;
}

/** The form's visible labels, so a `VALIDATION_FAILED` names the field. */
const LABELS: FieldLabels = { '/location': 'Checked at', '/qr': 'Resident ID QR' };
/** The verify route takes at most this many characters of QR text. */
const QR_MAX = 2000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGE_MAX = 10 * 1024 * 1024;

/** What each result means, under the big word. */
const MEANING: Record<ScanResult, string> = {
  Valid: 'This Resident ID is genuine and in force.',
  Expired: 'This Resident ID is genuine, but its valid-until date has passed.',
  Suspended: 'The LGU has suspended this Resident ID.',
  Replaced: 'This card is no longer in use. Ask to see the current card in the resident’s app.',
  Invalid: 'This QR is not a Milagros Resident ID, or it was changed.',
};
/** The server's reasons that read as technical, in plain words. Any other reason is shown as the server wrote it. */
const PLAIN_REASON: Record<string, string> = {
  'Not a Resident ID QR': 'The code is not a Resident ID QR',
  'Signed with an unknown key': 'The code was not issued by Milagros',
  'The signature does not match (edited or forged)': 'The code was edited or forged',
  'Unreadable payload': 'The code could not be read as a Resident ID',
  'No Resident ID with that number': 'No Resident ID has this number',
};
const ICON: Record<ScanResult, string> = { Valid: 'check', Expired: 'clock', Suspended: 'lock', Replaced: 'rotate', Invalid: 'alert' };

export const plainReason = (reason: string | null) => (reason ? (PLAIN_REASON[reason] ?? reason) : '');

/**
 * Digital ID › QR scan log in API builds. At the top, "Check a Resident ID": the QR is read on this device (camera, or
 * a photo or screenshot through {@link QrReader}) and only its text goes to `POST /staff/id-scans/verify`, which checks
 * it and logs the check; the text itself is never shown or kept. Below, the log (`GET /staff/id-scans`), newest first,
 * as the server limits it to the person's barangays (an Invalid check, which has no barangay, only for whole-LGU staff).
 */
@Component({
  selector: 'app-live-id-scans',
  imports: [PageFrame, ListState, Pager, Icon],
  template: `
    <app-page-frame [tab]="tab" active="qr-scan-log" title="QR scan log" [live]="true"
      desc="Check a Resident ID by its QR code. Every check is recorded here, newest first." />
    <div class="checkrow rise">
      <section class="card cap" aria-labelledby="chk-h">
        <div class="ttl"><app-icon name="qr" [size]="18" /><h2 id="chk-h">Check a Resident ID</h2></div>
        @if (viewing()) {
          <p class="note" role="status">A check is recorded under your own account. Stop viewing as {{ who() }} to check an ID.</p>
        } @else {
          <label class="field">Checked at<span class="req-mark" aria-hidden="true">*</span><input #loc type="text" maxlength="120" autocomplete="off" placeholder="MSWDO counter" aria-required="true" [attr.aria-invalid]="locError() ? 'true' : null" [attr.aria-describedby]="locError() ? 'loc-err' : null" [value]="location()" [disabled]="busy()" (input)="setLocation($any($event.target).value)" /></label>
          @if (locError()) { <p id="loc-err" class="ferr" role="alert">{{ locError() }}</p> }
          <div class="vf" [class.live]="active()">
            <span class="c tl"></span><span class="c tr"></span><span class="c bl"></span><span class="c br"></span>
            <video #preview muted playsinline [hidden]="!active()" aria-label="Camera preview"></video>
            @if (!active()) {
              <app-icon name="qr" [size]="36" class="big" />
              <p>{{ working() ? 'Opening the camera or reading the image…' : 'Point the camera at the QR on the resident’s phone or printed card.' }}</p>
            }
          </div>
          @if (active()) {
            <p class="hint" role="status">{{ working() ? 'Getting the scanner ready…' : 'Point the camera at one QR. It will stop after a code is read.' }}</p>
          }
          <div class="acts">
            @if (active()) {
              <button type="button" class="btn" (click)="stop()"><app-icon name="x" [size]="16" />Stop camera</button>
            } @else {
              <button #scanBtn type="button" class="btn primary" [disabled]="busy()" (click)="scan()"><app-icon name="camera" [size]="16" />Scan with camera</button>
            }
            <button type="button" class="btn" [disabled]="busy() || active()" (click)="pick()"><app-icon name="upload" [size]="16" />Upload a photo</button>
            <input #file type="file" hidden [accept]="imageTypes" aria-label="Upload a photo or screenshot of the QR" (change)="readImage($event)" />
          </div>
          <p class="hint"><app-icon name="lock" [size]="14" />A photo or screenshot of the QR works too. It is read on this device; only the code is sent.</p>
          @if (capMsg()) { <p class="msg" role="status" aria-live="polite">{{ capMsg() }}</p> }
        }
      </section>
      <section class="card res" aria-labelledby="res-h" [attr.aria-busy]="checking()">
        <h2 id="res-h">Result</h2>
        <div class="out" aria-live="polite">
          @if (checking()) {
            <p class="empty" role="status">Checking the ID…</p>
          } @else if (checkError()) {
            <p class="bad" role="alert">{{ checkError() }}</p>
          } @else if (check(); as c) {
            <div [class]="'verdict tone-' + tone(c.result)">
              <app-icon [name]="icon(c.result)" [size]="28" />
              <div><b>{{ c.result }}</b><span>{{ meaning(c.result) }}</span></div>
            </div>
            @if (c.holder; as h) {
              <dl class="kv">
                <div><dt>Name</dt><dd>{{ h.name }}</dd></div>
                <div><dt>Resident no.</dt><dd class="nowrap">{{ h.number }}</dd></div>
                <div><dt>Barangay</dt><dd>{{ brgy(h.barangay) }}</dd></div>
                <div><dt>Valid until</dt><dd>{{ date(h.valid_until) }}</dd></div>
              </dl>
            }
            @if (reason(c.reason); as r) { <p class="why"><span>Reason</span>{{ r }}</p> }
          } @else {
            <p class="lead"><app-icon name="info" [size]="16" />Scan or upload a Resident ID QR. The result shows here, as one of these.</p>
            <ul class="legend" aria-label="What a check can say">
              @for (r of results; track r) {
                <li><span [class]="'pill tone-' + tone(r)">{{ r }}</span><span>{{ meaning(r) }}</span></li>
              }
            </ul>
          }
        </div>
        @if (!checking() && (check() || checkError())) {
          <div class="foot">
            @if (checkedAt()) { <span class="muted">Checked at {{ checkedAt() }}</span> }
            <button type="button" class="btn primary" (click)="again()"><app-icon name="qr" [size]="16" />Check another</button>
          </div>
        }
      </section>
    </div>
    <section class="card stack log rise d2" aria-labelledby="log-h" [attr.aria-busy]="loading()">
      <div class="lhead">
        <h2 id="log-h">Recent checks</h2>
        <app-pager [total]="visible().length" [(page)]="page" label="Pages of the QR scan log" />
      </div>
      <div class="filters">
        <form class="srch" role="search" (submit)="search($event)">
          <app-icon name="search" [size]="16" />
          <input type="search" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Resident no., e.g. MM-RES-2026-0001" aria-label="Search by resident number" [value]="draft()" (input)="typed($any($event.target).value)" />
        </form>
        <label class="fl">Result
          <select [value]="result()" (change)="filterResult($any($event.target).value)">
            <option value="">All results</option>
            @for (r of results; track r) { <option [value]="r">{{ r }}</option> }
          </select>
        </label>
      </div>
      @if (denied()) {
        <p class="note" role="status">{{ denied() }}</p>
      } @else {
        <app-list-state [loading]="loading()" [error]="error()" [count]="visible().length" what="checks" [empty]="emptyText()" (retry)="load()" />
      }
      @if (shown().length) {
        <div class="scroll-x"><table><caption class="sr-only">Resident ID checks, newest first</caption>
          <thead><tr><th>When</th><th>Resident</th><th>Resident no.</th><th>Barangay</th><th>Checked at</th><th>Checked by</th><th>Result</th></tr></thead>
          <tbody>@for (x of shown(); track x.id) {
            <tr>
              <td class="nowrap">{{ when(x.at) }}</td>
              <td class="who">{{ x.name || '–' }}</td>
              <td class="nowrap">{{ x.number || '–' }}</td>
              <td class="nowrap">{{ x.barangay ? short(x.barangay) : '–' }}</td>
              <td>{{ x.location }}</td>
              <td>{{ x.by }}</td>
              <td><span [class]="'pill tone-' + tone(x.result)">{{ x.result }}</span>@if (x.reason) { <small class="rs">{{ reason(x.reason) }}</small> }</td>
            </tr>
          }</tbody>
        </table></div>
      }
    </section>
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    ROW_FILTER_CSS +
    `h2, p, dd { overflow-wrap: anywhere; }
    /* A name wraps between words, never inside one ("Halimbaw/a" at 1024 px, 15 Dec 2026); the table scrolls instead. */
    td { overflow-wrap: break-word; }
    /* A name keeps room for about 20 letters a line, so it takes two lines at most at 1024 px (15 Dec 2026: it took three). */
    td.who { min-width: 9rem; }
    .filters .srch { flex: 1 1 22rem; }
    @media (max-width: 600px) { .filters .srch { flex: 1 1 100%; } }
    p { margin: 0; }
    .checkrow { display: grid; grid-template-columns: minmax(18rem, 24rem) minmax(0, 1fr); gap: var(--s-3); align-items: stretch; }
    @media (max-width: 900px) { .checkrow { grid-template-columns: minmax(0, 1fr); } }
    .cap, .res { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .ttl { display: flex; align-items: center; gap: var(--s-2); color: var(--brand-700); }
    .ttl h2 { color: var(--ink); }
    .ferr { margin-top: calc(var(--s-2) * -1); font-size: var(--fs-xs); color: var(--rose); }
    .vf { position: relative; flex: 1 1 auto; min-height: 9rem; border-radius: var(--r-lg); background: var(--brand-wash); border: 1px dashed var(--brand-200);
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-4); text-align: center;
      color: var(--muted); font-size: var(--fs-sm); overflow: hidden; }
    .vf.live { padding: 0; background: var(--ink); border-style: solid; border-color: var(--brand); }
    .vf .big { color: var(--brand-300); }
    .c { position: absolute; width: 1.4rem; height: 1.4rem; border: 0 solid var(--brand-300); z-index: 1; }
    .vf.live .c { border-color: var(--brand); }
    .tl { left: var(--s-2); top: var(--s-2); border-width: 3px 0 0 3px; border-top-left-radius: var(--r-sm); }
    .tr { right: var(--s-2); top: var(--s-2); border-width: 3px 3px 0 0; border-top-right-radius: var(--r-sm); }
    .bl { left: var(--s-2); bottom: var(--s-2); border-width: 0 0 3px 3px; border-bottom-left-radius: var(--r-sm); }
    .br { right: var(--s-2); bottom: var(--s-2); border-width: 0 3px 3px 0; border-bottom-right-radius: var(--r-sm); }
    video { display: block; width: 100%; max-height: 18rem; object-fit: contain; }
    video[hidden] { display: none; }
    .acts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
    .acts .btn { justify-content: center; white-space: nowrap; min-width: 0; }
    .hint { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .msg { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .out { flex: 1 1 auto; display: flex; flex-direction: column; gap: var(--s-3); }
    .empty { flex: 1 1 auto; min-height: 6rem; display: flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-3); border-radius: var(--r-md);
      background: var(--brand-wash); color: var(--muted); font-size: var(--fs-sm); text-align: center; }
    /* Before a check, the card says what each result means, in rows that share its height: no empty box. */
    .lead { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .legend { flex: 1 1 auto; display: grid; grid-auto-rows: 1fr; margin: 0; padding: 0; list-style: none; }
    .legend li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); align-items: center; gap: var(--s-3); padding: var(--s-2) 0; font-size: var(--fs-sm); color: var(--text); }
    .legend li { border-top: 1px solid var(--line); }
    @media (min-width: 1200px) { .legend { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--s-5); } .legend li:last-child:nth-child(odd) { grid-column: 1 / -1; } }
    .legend .pill { justify-self: start; }
    .bad { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; text-align: center; padding: var(--s-3); border-radius: var(--r-md); background: var(--rose-50); color: var(--rose); font-size: var(--fs-sm); }
    /* After a check the result tile takes the card's spare height (no empty band above Check another, 15 Dec 2026). */
    .verdict { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; gap: var(--s-3); padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); }
    .verdict > div { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .verdict b { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -0.4px; line-height: 1.15; }
    .verdict span { font-size: var(--fs-sm); color: var(--text); }
    .why { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
    .why span { color: var(--muted); }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .foot .btn { margin-left: auto; }
    .log { gap: var(--s-2); }
    .lhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
    .nowrap { white-space: nowrap; }
    .rs { display: block; margin-top: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }`,
})
export class LiveIdScans {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly reader = inject(QrReader);
  private readonly injector = inject(Injector);
  readonly tab = tabByKey('digital-id')!;
  readonly results = SCAN_RESULTS;
  readonly imageTypes = IMAGE_TYPES.join(',');

  private readonly preview = viewChild<ElementRef<HTMLVideoElement>>('preview');
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('file');
  private readonly locInput = viewChild<ElementRef<HTMLInputElement>>('loc');
  private readonly scanBtn = viewChild<ElementRef<HTMLButtonElement>>('scanBtn');

  private readonly meId = computed(() => this.access.current().id);
  readonly viewing = computed(() => !!this.access.viewingAs());
  readonly who = computed(() => this.access.current().name);
  private readonly locationKey = computed(() => 'id-scans.location.' + this.meId());

  // Check a Resident ID.
  readonly location = signal('');
  readonly locError = signal('');
  readonly active = signal(false);
  readonly working = signal(false);
  readonly capMsg = signal('');
  readonly checking = signal(false);
  readonly check = signal<ScanCheck | null>(null);
  readonly checkError = signal('');
  readonly checkedAt = signal('');
  readonly busy = computed(() => this.working() || this.checking());
  private source: 'camera' | 'image' | null = null;
  private generation = 0;
  private checkEpoch = 0;
  private stream: MediaStream | null = null;
  private stopReader: (() => void) | null = null;

  // The log.
  readonly rows = signal<ScanRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly denied = signal('');
  readonly result = signal<'' | ScanResult>('');
  readonly number = signal('');
  readonly draft = signal('');
  readonly page = signal(0);
  private readonly reread = signal(0);
  private epoch = 0;
  private abort: AbortController | null = null;
  /** The top bar's barangay narrows the rows the server sent (the route takes no barangay). */
  readonly visible = computed(() => {
    const scope = this.access.scopeFilter();
    if (!scope || scope === 'ALL') return this.rows();
    return this.rows().filter((r) => !!r.barangay && bareBarangay(r.barangay) === bareBarangay(scope));
  });
  readonly shown = computed(() => pageOf(this.visible(), this.page()).rows);
  readonly emptyText = computed(() => {
    const scope = this.access.scopeFilter();
    if (this.number()) return `No checks of ${this.number()}. Type the whole resident number, e.g. MM-RES-2026-0001.`;
    if (this.result()) return `No checks with the result ${this.result()}.`;
    if (scope && scope !== 'ALL' && this.rows().length) return `No checks in ${barangayName(scope)}.`;
    return 'No Resident IDs checked yet.';
  });

  readonly tone = toneOf;
  readonly icon = (r: ScanResult) => ICON[r] ?? 'info';
  readonly meaning = (r: ScanResult) => MEANING[r] ?? '';
  readonly reason = plainReason;
  readonly brgy = barangayName;
  readonly short = barangayShort;
  readonly date = fmtDate;
  readonly when = dateTime;

  constructor() {
    // Another person (sign-in, view as): their own last place, no result or camera left from before.
    effect(() => {
      const key = this.locationKey();
      untracked(() => {
        this.stop();
        this.checkEpoch++;
        this.checking.set(false);
        this.clearResult();
        this.capMsg.set('');
        this.locError.set('');
        const last = load<unknown>(key, '');
        this.location.set(typeof last === 'string' ? last.slice(0, 120) : '');
      });
    });
    effect(() => {
      this.access.current();
      this.result();
      this.number();
      this.reread();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      this.checkEpoch++;
      this.epoch++;
      this.abort?.abort();
    });
  }

  setLocation(value: string) {
    this.location.set(value);
    if (this.locError() && value.trim().length >= 2) this.locError.set('');
  }

  /** The place is required before a check: the server refuses one without it (2 to 120 characters). */
  private requireLocation(): boolean {
    const v = this.location().trim();
    if (v.length >= 2) return true;
    this.locError.set(v ? 'Checked at: use at least 2 characters.' : 'Checked at: fill this in.');
    this.locInput()?.nativeElement.focus();
    return false;
  }

  private clearResult() {
    this.check.set(null);
    this.checkError.set('');
    this.checkedAt.set('');
  }

  stop() {
    this.generation++;
    this.stopReader?.();
    this.stopReader = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const video = this.preview()?.nativeElement;
    if (video) video.srcObject = null;
    this.active.set(false);
    this.working.set(false);
  }

  async scan() {
    if (this.busy() || this.active() || this.viewing()) return;
    if (!this.requireLocation()) return;
    this.stop();
    const generation = this.generation;
    this.capMsg.set('');
    this.clearResult();
    if (!navigator.mediaDevices?.getUserMedia) {
      this.capMsg.set('No camera can be used here. Upload a photo or screenshot of the QR instead.');
      return;
    }
    this.working.set(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (generation !== this.generation) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const video = this.preview()?.nativeElement;
      if (!video) {
        this.stop();
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (generation !== this.generation) return;
      this.active.set(true);
      const stop = await this.reader.camera(video, (text) => {
        if (generation === this.generation) this.decoded(text, 'camera');
      });
      if (generation !== this.generation) stop();
      else this.stopReader = stop;
    } catch (error) {
      if (generation === this.generation) {
        this.stop();
        this.capMsg.set(scannerNotLoaded(error) || cameraProblem(error));
      }
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }

  /** Upload a photo: the place is asked for first, then the file chooser opens. */
  pick() {
    if (this.busy() || this.active() || this.viewing()) return;
    if (!this.requireLocation()) return;
    this.fileInput()?.nativeElement.click();
  }

  async readImage(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.busy() || this.active() || this.viewing()) return;
    if (!this.requireLocation()) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size > IMAGE_MAX) {
      this.capMsg.set('Choose a PNG, JPEG or WebP image up to 10 MB.');
      return;
    }
    this.stop();
    const generation = this.generation;
    this.working.set(true);
    this.capMsg.set('');
    this.clearResult();
    try {
      const text = await this.reader.image(file);
      if (generation === this.generation) this.decoded(text, 'image');
    } catch (error) {
      if (generation === this.generation)
        this.capMsg.set(
          scannerNotLoaded(error) ||
            'No QR code was found in this image. Try a sharper photo, or a screenshot with the whole code in view.',
        );
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }

  /** The decoded text is untrusted: it is only sent to the check, never shown or kept. */
  private decoded(text: string, source: 'camera' | 'image') {
    this.stop();
    this.source = source;
    const qr = text.trim();
    if (!qr || qr.length > QR_MAX) {
      this.clearResult();
      this.checkError.set('This QR is not a Milagros Resident ID.');
      return;
    }
    void this.verify(qr);
  }

  private async verify(qr: string) {
    if (!this.requireLocation()) return;
    const location = this.location().trim(),
      epoch = ++this.checkEpoch,
      key = this.locationKey();
    this.clearResult();
    this.checking.set(true);
    try {
      const r = await this.api.post<ScanCheck>('/staff/id-scans/verify', { qr, location });
      if (epoch !== this.checkEpoch || key !== this.locationKey()) return;
      this.check.set(r);
      this.checkedAt.set(location);
      save(key, location);
      this.showNewest();
    } catch (e) {
      if (epoch !== this.checkEpoch) return;
      this.checkError.set(describeError(e, LABELS));
    } finally {
      if (epoch === this.checkEpoch) this.checking.set(false);
    }
  }

  /** After a check the log is read again from its first page, with no filter, so the new check is on top. */
  private showNewest() {
    this.page.set(0);
    this.result.set('');
    this.number.set('');
    this.draft.set('');
    this.reread.update((n) => n + 1);
  }

  again() {
    this.checkEpoch++;
    this.checking.set(false);
    this.clearResult();
    this.capMsg.set('');
    if (this.source === 'camera') void this.scan();
    else afterNextRender(() => this.scanBtn()?.nativeElement.focus(), { injector: this.injector });
  }

  typed(value: string) {
    this.draft.set(value);
    // The search box's own clear (×) shows every check again.
    if (!value.trim() && this.number()) this.applyNumber('');
  }

  search(event: Event) {
    event.preventDefault();
    this.applyNumber(this.draft());
  }

  private applyNumber(value: string) {
    this.page.set(0);
    this.number.set(value.trim().replace(/\s+/g, '').toUpperCase());
  }

  filterResult(value: string) {
    this.page.set(0);
    this.result.set((SCAN_RESULTS as readonly string[]).includes(value) ? (value as ScanResult) : '');
  }

  async load() {
    this.epoch++;
    this.abort?.abort();
    const epoch = this.epoch,
      abort = (this.abort = new AbortController());
    this.loading.set(true);
    this.error.set('');
    this.denied.set('');
    try {
      const r = await this.api.get<{ items: ScanRow[] }>('/staff/id-scans', {
        query: { result: this.result() || undefined, number: this.number() || undefined },
        signal: abort.signal,
      });
      if (epoch !== this.epoch) return;
      this.rows.set([...(r.items ?? [])].sort((a, b) => b.at.localeCompare(a.at)));
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return;
      this.rows.set([]);
      if (e instanceof ApiError && e.status === 403)
        this.denied.set('Your access does not include the QR scan log, so no checks are listed.');
      else this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.loading.set(false);
    }
  }
}

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Camera permission was denied. Upload a photo or screenshot of the QR instead.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'No camera was found. Upload a photo or screenshot of the QR instead.';
  return 'The camera could not start. Upload a photo or screenshot of the QR instead.';
}
