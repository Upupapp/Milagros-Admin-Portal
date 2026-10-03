import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { tabByKey } from '../core/nav';
import { ResidentStore } from '../core/resident-store';
import { DETAIL_CSS, Icon, toneOf } from '../core/ui';

/** One QR check from the scan log: who showed the ID, where, the result, and what the scanner read. */
@Component({
  selector: 'app-scan-page',
  imports: [RouterLink, Icon],
  template: `
    @if (scan(); as s) {
      <section class="banner rise">
        <span class="chip"><app-icon name="qr" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>QR check at {{ s.where }}</h1>
          <p>{{ s.name }} · {{ s.number }} · {{ s.when }} today</p>
        </div>
        <span class="pill" [class]="'pill tone-' + tone(s.result)">{{ s.result }}</span>
        <a class="btn" routerLink="/digital-id/qr-scan-log">Back to the scan log</a>
      </section>

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)">
          <h2>What happened</h2>
          <dl class="facts">
            <div><dt>Result</dt><dd>{{ s.result }}</dd></div>
            <div><dt>Why</dt><dd>{{ why() }}</dd></div>
            <div><dt>Checked at</dt><dd>{{ s.where }}</dd></div>
            <div><dt>Time</dt><dd>{{ s.when }} today</dd></div>
          </dl>
          @if (holder(); as h) { @if (canSeeCard()) {
            <a class="line" [routerLink]="['/digital-id/card', h.id]"><span><b>{{ h.name }}</b><small>Brgy. {{ h.barangay }} · ID {{ h.card.status.toLowerCase() }} · valid until {{ h.card.until }}</small></span><span class="btn small">Open the ID</span></a>
          } @else { <div class="line"><span><b>{{ h.name }}</b><small>Brgy. {{ h.barangay }}</small></span></div> } }
        </section>
        <section class="card stack" style="flex: 1 1 300px; gap: var(--s-2)">
          <h2>What the scanner read</h2>
          <pre class="payload">{{ payload() }}</pre>
          <p class="muted" style="line-height: 1.5">In this demo the QR is plain text marked not valid. A live system would carry a signed code checked against the municipal record.</p>
        </section>
      </div>
    } @else {
      <section class="card stack" style="gap: var(--s-2); max-width: 560px">
        <h1 style="font-size: var(--fs-xl); font-weight: 600">That QR check is not here</h1>
        <p class="muted">The link may be wrong, or the scan log is not in your access.</p>
        <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
      </section>
    }
  `,
  styles: [DETAIL_CSS, `.payload { margin: 0; padding: var(--s-3); border-radius: var(--r-md); background: var(--navy); color: var(--white); font-size: var(--fs-xs); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }`],
})
export class ScanPage {
  private readonly access = inject(AccessService);
  private readonly store = inject(ResidentStore);
  private readonly n = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => Number(p.get('n') ?? -1))), { initialValue: -1 });
  /** A check is shown only when the scan log is in the person's access and the holder is in their barangays. */
  protected readonly scan = computed(() => {
    if (!canOpenSub(this.access.current(), 'digital-id', 'qr-scan-log')) return null;
    const s = this.store.scans().find((x) => x.n === this.n());
    const allowed = this.access.barangaysFor(tabByKey('digital-id'));
    const brgy = s ? this.store.byName(s.name)?.barangay : undefined;
    return s && (!allowed || (!!brgy && allowed.includes(brgy))) ? s : null;
  });
  protected readonly canSeeCard = computed(() => can(this.access.current(), 'digital-id', 'Milagros Resident ID', 'View'));
  protected readonly holder = computed(() => this.store.forIds().find((r) => r.name === this.scan()?.name && r.card.status !== 'Not issued') ?? null);
  protected readonly why = computed(() => {
    const s = this.scan()!;
    if (s.result === 'Suspended') return this.holder()?.card.reason || 'The ID was suspended when it was shown.';
    if (s.result === 'Expired') return 'The ID was past its validity when it was shown.';
    return 'The ID was active and within its validity.';
  });
  /** The same lines the app puts in its QR (lib/utils/resident_id_qr.dart). */
  protected readonly payload = computed(() => {
    const s = this.scan()!;
    const brgy = this.store.byName(s.name)?.barangay ?? '';
    return ['MILAGROS, MASBATE RESIDENT ID', 'DEMO ONLY - NOT A VALID GOVERNMENT ID', 'ID: ' + s.number, 'Name: ' + s.name, 'Barangay: ' + brgy + ', Milagros, Masbate'].join('\n');
  });
  protected tone = toneOf;
}
