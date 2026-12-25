import { Component, DestroyRef, ElementRef, ViewChild, effect, inject, input, output, signal, untracked } from '@angular/core';
import { QrReader, scannerNotLoaded } from '../core/qr-reader';

@Component({
  selector: 'app-family-record-capture',
  host: { '[class.compact]': 'compact()' },
  template: `
 @if(compact()){
 <!-- Family lookup B (owner, 8 Dec 2026): Scan QR and QR image as two buttons beside the search box; the camera and the messages open under it. -->
 <button type="button" class="btn" [disabled]="disabled()||(working()&&!active())" [attr.aria-pressed]="active()" (click)="active()?stop():start()">{{active()?'Stop camera':'Scan QR'}}</button>
 @if(!imageAfterFailure()||(message()&&!active())){<button type="button" class="btn" [disabled]="disabled()||working()||active()" (click)="file.click()">QR image</button>}
 <input #file type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Read a QR image on this device" [disabled]="disabled()||working()||active()" (change)="readImage($event)" />
 <div class="extra" [hidden]="!active()&&!working()&&!message()">
  <video #preview muted playsinline [hidden]="!active()" aria-label="Family record camera preview"></video>
  @if(active()){<p role="status">{{working()?'Getting the scanner ready…':'Point the camera at one QR. It stops after a code is read.'}}</p>}
  @if(working()&&!active()){<p role="status">Opening camera or reading image…</p>}
  @if(message()){<p role="status" aria-live="polite">{{message()}}</p>}
 </div>
 }@else{
 <section class="card stack" aria-labelledby="family-capture-title">
  <h2 id="family-capture-title">Read a family record QR</h2>
  <p>Ask the resident to show their family record reference. Verify each person and confirm normal admission separately.</p>
  <video #preview muted playsinline [hidden]="!active()" aria-label="Family record camera preview"></video>
  <div class="actions"><button type="button" class="btn" [disabled]="disabled()||working()||active()" (click)="start()">Start camera</button>
  <button type="button" class="btn" [disabled]="!active()&&!working()" (click)="stop()">Stop camera</button></div>
  <label class="field">Or read a QR image on this device<input type="file" accept="image/png,image/jpeg,image/webp" [disabled]="disabled()||working()||active()" (change)="readImage($event)" /></label>
  <p class="muted">The image is decoded on this device. It is not uploaded. You can also enter the readable reference below.</p>
  @if(active()){<p role="status">{{working()?'Getting the scanner ready…':'Point the camera at one QR. It will stop after a code is read.'}}</p>}
  @if(working()&&!active()){<p role="status">Opening camera or reading image…</p>}
  @if(message()){<p role="status" aria-live="polite">{{message()}}</p>}
 </section>
 }
 `,
  styleUrl: './relief-rule-editor.css',
  styles: `h1,h2,h3,label,dt,dd{overflow-wrap:anywhere}.btn{white-space:normal;max-width:100%;overflow-wrap:anywhere;min-width:0}:host{display:block;min-width:0}video{display:block;width:100%;max-height:320px;object-fit:contain;background:var(--ink);border-radius:var(--r-md)}video[hidden]{display:none}:host(.compact){display:contents}.extra{order:10;flex:1 1 100%;display:flex;flex-direction:column;gap:var(--s-2);padding:var(--s-2) var(--s-3)}.extra[hidden]{display:none}.extra p{margin:0;font-size:var(--fs-sm)}.actions{display:flex;flex-wrap:wrap;gap:var(--s-2)}input{max-width:100%;min-width:0}p{overflow-wrap:anywhere}`,
})
export class FamilyRecordCapture {
  readonly disabled = input(false);
  /** Two buttons for a search row (Scan QR, QR image) instead of the card. */
  readonly compact = input(false);
  /** Only Scan QR until the camera can't be used; QR image then shows as the other way in (Kim, 16 Dec 2026). */
  readonly imageAfterFailure = input(false);
  readonly context = input('');
  readonly decoded = output<string>();
  readonly active = signal(false);
  readonly working = signal(false);
  readonly message = signal('');
  private readonly reader = inject(QrReader);
  private generation = 0;
  private stream: MediaStream | null = null;
  private stopReader: (() => void) | null = null;
  @ViewChild('preview') private preview?: ElementRef<HTMLVideoElement>;
  constructor() {
    effect(() => {
      this.disabled();
      this.context();
      untracked(() => this.stop());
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
      this.message.set('Camera capture is unavailable. Read a QR image or enter the readable reference.');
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
      const video = this.preview?.nativeElement;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (generation !== this.generation) return;
      this.active.set(true);
      const stop = await this.reader.camera(video, (text) => {
        if (generation === this.generation && !this.disabled()) this.accept(text);
      });
      if (generation !== this.generation) stop();
      else this.stopReader = stop;
    } catch (error) {
      if (generation === this.generation) {
        this.stop();
        this.message.set(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Camera permission was denied. Read a QR image or enter the readable reference.'
            : scannerNotLoaded(error, 'Enter the readable reference') ||
                'Camera could not start. Read a QR image or enter the readable reference.',
        );
      }
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }
  private accept(text: string) {
    this.stop();
    if (!text || text.length > 256) {
      this.message.set('This is not a supported family record reference. Use the readable reference or manual family review.');
      return;
    }
    this.message.set('Code read. Choose the current office and check the family record explicitly.');
    this.decoded.emit(text);
  }
  async readImage(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.disabled() || this.working() || this.active()) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      this.message.set('Choose a PNG, JPEG or WebP image up to 10 MB, or enter the readable reference.');
      return;
    }
    this.stop();
    const generation = this.generation;
    this.working.set(true);
    this.message.set('');
    try {
      const text = await this.reader.image(file);
      if (generation === this.generation && !this.disabled()) this.accept(text);
    } catch (error) {
      if (generation === this.generation)
        this.message.set(
          scannerNotLoaded(error, 'Enter the readable reference') ||
            'No readable QR was found. Try a clearer image or enter the readable reference.',
        );
    } finally {
      if (generation === this.generation) this.working.set(false);
    }
  }
}
