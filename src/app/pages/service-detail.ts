import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can } from '../core/access';
import { download } from '../core/csv';
import { tabByKey } from '../core/nav';
import { ServiceStore } from '../core/service-store';
import { Icon } from '../core/ui';
import { FormPreview } from './form-preview';

/** A service added in the portal: what residents will see, and the definition the app reads. */
@Component({
  selector: 'app-service-detail',
  imports: [RouterLink, Icon, FormPreview],
  template: `
    @if (def(); as d) {
      <section class="banner rise">
        <span class="chip"><app-icon [name]="tab()!.icon" [size]="24" /></span>
        <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
          <h1>{{ d.name }}</h1>
          <p>{{ d.description || (tab()!.label + ' · ' + d.group) }}</p>
        </div>
        <span class="pill" [class]="'pill tone-' + (d.status === 'Published' ? 'green' : 'slate')">{{ d.status }}</span>
      </section>

      @if (d.status === 'Published') {
        <p class="note ok" role="status">Published in the portal: it is in the {{ tab()!.label }} catalogue, in search, and can be given to staff in Permissions. The mobile app shows it once the app reads services from the server; until then, hand the definition file to the app team.</p>
      } @else {
        <p class="note" role="status">This is a draft. Residents and staff do not see it yet.</p>
      }

      <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
        <section class="card stack" style="flex: 999 1 420px; min-width: 0; gap: var(--s-3)" aria-labelledby="s-h">
          <h2 id="s-h">Summary</h2>
          <dl class="facts">
            <div><dt>{{ d.kind === 'dokyu' ? 'Section' : 'Group' }}</dt><dd>{{ d.group }}</dd></div>
            <div><dt>Office</dt><dd>{{ d.office }} · {{ d.handledBy === 'barangay' ? "handled by the resident's barangay" : 'handled for the whole LGU' }}</dd></div>
            <div><dt>Form</dt><dd>{{ fields() }} questions in {{ d.formSpec.steps.length }} steps{{ d.source ? ' · built from ' + d.source.fileName + ' (' + d.source.readAs + ')' : '' }}</dd></div>
            <div><dt>Documents to attach</dt><dd>{{ d.requirements.length ? d.requirements.join('; ') : 'None' }}</dd></div>
            <div><dt>Payment</dt><dd>{{ d.fee }}{{ d.payment.required ? ' · ' + d.payment.methods.join(', ') : '' }}</dd></div>
            <div><dt>Processing time</dt><dd>{{ d.days }}</dd></div>
            <div><dt>Approval steps</dt><dd>{{ d.process.join(' → ') }}</dd></div>
            <div><dt>Added by</dt><dd>{{ d.createdBy }}</dd></div>
          </dl>
          <div class="wrap" style="gap: var(--s-2)">
            <a class="btn primary" [routerLink]="['/', d.kind, home()]">Open the catalogue</a>
            <a class="btn" [routerLink]="['/', d.kind, queue()]">See its requests</a>
            @if (canManage()) {
              <a class="btn" routerLink="/access/permissions">Give staff access</a>
              <button type="button" class="btn" (click)="exportJson()">Download definition (JSON)</button>
              <button type="button" class="btn danger" (click)="remove()">Remove</button>
            }
          </div>
        </section>
        <app-form-preview [def]="d" />
      </div>
    } @else {
      <section class="card stack" style="gap: var(--s-2); max-width: 560px">
        <h1 style="font-size: var(--fs-xl); font-weight: 600">That service is not here</h1>
        <p class="muted">It may have been removed, or you may not have access to it.</p>
        <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--text); font-size: var(--fs-sm); line-height: 1.5; } .note.ok { background: var(--green-50); color: var(--green); }
    .facts { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--s-3); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); overflow-wrap: anywhere; }
  `,
})
export class ServiceDetail {
  private readonly store = inject(ServiceStore);
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key') ?? '')), { initialValue: '' });

  /** Only people who can view the item see it. */
  protected readonly def = computed(() => {
    const d = this.store.all().find((s) => s.key === this.key());
    return d && can(this.access.current(), d.kind, d.name, 'View') ? d : null;
  });
  protected readonly tab = computed(() => tabByKey(this.def()?.kind ?? 'dokyu'));
  protected readonly home = computed(() => (this.def()?.kind === 'tulong' ? 'programs' : 'services-catalogue'));
  protected readonly queue = computed(() => (this.def()?.kind === 'tulong' ? 'applications' : 'request-queue'));
  protected readonly fields = computed(() => this.def()?.formSpec.steps.reduce((n, s) => n + s.fields.length, 0) ?? 0);
  protected readonly canManage = computed(() => this.access.current().superAdmin || (!!this.def() && can(this.access.current(), this.def()!.kind, this.def()!.name, 'Approve')));

  protected exportJson() {
    const d = this.def()!;
    download(d.key + '.json', JSON.stringify(d, null, 2) + '\n');
  }
  protected remove() {
    const d = this.def()!;
    this.store.remove(d.key);
    void this.router.navigate(['/', d.kind, d.kind === 'tulong' ? 'programs' : 'services-catalogue']);
  }
}
