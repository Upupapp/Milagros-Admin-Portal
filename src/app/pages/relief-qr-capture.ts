import { Component, DestroyRef, ElementRef, ViewChild, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FAMILY_RECORD_PREFIX } from '../core/family-record-locator';
import { QrReader, scannerNotLoaded } from '../core/qr-reader';
import { reliefReferenceFromTyped, reliefReferenceValid } from '../core/relief-qr';
import { Icon } from '../core/ui';

/**
 * CG18h and CG18i (25 Dec 2026): a family's other QRs read well too, and the page said "Looking up the family" and did nothing.
 * What the scanned QR is instead, with the two ways on; '' for a relief QR.
 */
function notReliefQr(text: string): string {
  if (reliefReferenceValid(reliefReferenceFromTyped(text))) return '';
  const what = text.startsWith(FAMILY_RECORD_PREFIX)
    ? 'This is the family’s QR for check-in at a center, not their relief QR.'
    : /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(text)
      ? 'This is a Resident ID, not the relief QR.'
      : 'This is not a relief QR.';
  return what + ' Ask the family to show the relief QR in their app, or find them under Ready to hand out.';
}

@Component({
  selector: 'app-relief-qr-capture',
  imports: [Icon],
  template: `
    <section class="cap" aria-labelledby="qr-capture-title">
      <div class="ttl"><app-icon name="qr" [size]="18" /><h2 id="qr-capture-title">Scan the relief QR</h2></div>
      <div class="vf" [class.live]="active()">
        <span class="c tl"></span><span class="c tr"></span><span class="c bl"></span><span class="c br"></span>
        <video #preview muted playsinline [hidden]="!active()" aria-label="Relief QR camera preview"></video>
        @if (!active()) {
          <app-icon name="qr" [size]="40" class="big" />
          <p>{{ working() ? 'Opening camera or reading image…' : 'Point the camera at the relief QR' }}</p>
        }
      </div>
      @if (active()) {
        <!-- 25 Dec 2026: the scanner itself comes with the first scan; on a slow line a QR held up before it is there reads as a fault. -->
        <p class="hint" role="status">{{ working() ? 'Getting the scanner ready…' : 'Point the camera at one QR. It will stop after a code is read.' }}</p>
      }
      <div class="acts">
        @if (active() || working()) {
          <button type="button" class="btn" (click)="stop()"><app-icon name="x" [size]="16" />Stop camera</button>
        } @else {
          <button type="button" class="btn primary" [disabled]="disabled()" (click)="start()"><app-icon name="camera" [size]="16" />Start camera</button>
        }
        <label class="btn file" [class.off]="disabled() || working() || active()"
          ><app-icon name="image" [size]="16" />QR image<input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Read a QR image on this device"
            [disabled]="disabled() || working() || active()"
            (change)="readImage($event)"
        /></label>
      </div>
      <p class="hint lockl"><app-icon name="lock" [size]="14" />Images are read on this device, not uploaded.</p>
      @if (message()) {
        <p class="msg" role="status" aria-live="polite">{{ message() }}</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .cap { height: 100%; box-sizing: border-box; padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line);
      box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    .ttl { display: flex; align-items: center; gap: var(--s-2); color: var(--brand-700); }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
    p { margin: 0; overflow-wrap: anywhere; }
    /* End-to-end run (22 Dec 2026): beside a taller Look up card the camera box takes the extra height, so no empty band
       sits under the image note. */
    .vf { position: relative; flex: 1 0 auto; min-height: 12rem; border-radius: var(--r-lg); background: var(--brand-wash); border: 1px dashed var(--brand-200);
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
    video { display: block; width: 100%; max-height: 20rem; object-fit: contain; }
    video[hidden] { display: none; }
    .acts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-2); }
    .acts .btn { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); white-space: nowrap; min-width: 0; }
    .file { position: relative; cursor: pointer; }
    .file input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
    .file.off { opacity: .55; cursor: not-allowed; }
    .file.off input { cursor: not-allowed; }
    .file:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
    .hint { font-size: var(--fs-xs); color: var(--muted); }
    .lockl { display: flex; align-items: center; gap: var(--s-1); }
    .msg { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); color: var(--text); font-size: var(--fs-sm); }
  `,
})
export class ReliefQrCapture {
  readonly disabled = input(false);
  /** The program is chosen, so a read code is looked up straight away. */
  readonly ready = input(false);
  /** The code of a relief QR; '' for any other QR, so a family found before doesn't stay open for the next person. */
  readonly decoded = output<string>();
  /** Where the last code came from, so the next family can start the camera again. */
  readonly lastSource = signal<'camera' | 'image' | null>(null);
  readonly active = signal(false);
  readonly working = signal(false);
  readonly message = signal('');
  private readonly reader = inject(QrReader);
  private generation = 0;
  private stream: MediaStream | null = null;
  private stopReader: (() => void) | null = null;
  @ViewChild('preview', { static: true }) private preview!: ElementRef<HTMLVideoElement>;
  constructor() {
    effect(() => {
      if (this.disabled()) untracked(() => this.stop());
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }
  stop() {
    this.generation++;
    this.stopReader?.();
    this.stopReader = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.preview) this.preview.nativeElement.srcObject = null;
    this.active.set(false);
    this.working.set(false);
  }
  async start() {
    if (this.disabled() || this.working() || this.active()) return;
    this.stop();
    const generation = this.generation;
    this.message.set('');
    if (!navigator.mediaDevices?.getUserMedia) {
      this.message.set('Camera capture is unavailable. Read a QR image or type the code under the relief QR.');
      return;
    }
    this.working.set(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (generation !== this.generation || this.disabled()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const video = this.preview.nativeElement;
      video.srcObject = stream;
      await video.play();
      if (generation !== this.generation) return;
      this.active.set(true);
      const stop = await this.reader.camera(video, (text) => {
        if (generation === this.generation && !this.disabled()) this.accept(text, 'camera');
      });
      if (generation !== this.generation) stop();
      else this.stopReader = stop;
    } catch (error) {
      if (generation === this.generation) {
        this.stop();
        this.message.set(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Camera permission was denied. Read a QR image or type the code under the relief QR.'
            : scannerNotLoaded(error, 'Type the code under the relief QR') ||
                'Camera could not start. Read a QR image or type the code under the relief QR.',
        );
      }
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }
  private accept(text: string, source: 'camera' | 'image') {
    this.stop();
    const wrong = notReliefQr(text.trim());
    if (wrong) {
      this.message.set(wrong);
      this.decoded.emit('');
      return;
    }
    this.lastSource.set(source);
    this.message.set(
      this.ready() ? 'Code read. Looking up the family.' : 'Code read. Choose the program you are handing out to look the family up.',
    );
    this.decoded.emit(text);
  }
  async readImage(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.disabled() || this.working() || this.active()) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      this.message.set('Choose a PNG, JPEG or WebP image up to 10 MB, or type the code under the relief QR.');
      return;
    }
    this.stop();
    const generation = this.generation;
    this.working.set(true);
    this.message.set('');
    try {
      const text = await this.reader.image(file);
      if (generation === this.generation && !this.disabled()) this.accept(text, 'image');
    } catch (error) {
      if (generation === this.generation)
        this.message.set(
          scannerNotLoaded(error, 'Type the code under the relief QR') ||
            'No readable QR was found. Try a clearer image or type the code under the relief QR.',
        );
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }
}
