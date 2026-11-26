import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import {
  CoordinationApi,
  CoordinationContact,
  CoordinationContext,
  CoordinationCatalogue,
  CoordinationAssignment,
  CoordinationScope,
  CoordinationData,
  CoordinationReceipt,
  CoordinationAudit,
  CoordinationHistory,
  CoordinationAvailability,
  PublicCoordinationContact,
  coordinationLeaseRemaining,
  emptyCoordinationScope,
  emptyCoordinationData,
  noDirectoryScope,
  NO_DIRECTORY_SCOPE,
} from '../../core/coordination-api';

import { PageParts } from '../page-parts';
import { printSheet } from '../../core/print';
import { localPhone } from '../../core/phone';
import { manilaDateTime } from '../../core/dates';
import { Toasts } from '../../core/toast';
@Component({
  selector: 'app-coordination-live',
  imports: [PageParts, FormsModule, RouterLink],
  templateUrl: './coordination-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: ['pre{white-space:pre-wrap;overflow-wrap:anywhere} input,textarea,select{max-width:100%} .stack{min-width:0}'],
})
export class LiveCoordinationPage {
  /** QA9-02: tab names, sub-function names and keys in plain words. */
  readonly w = plainKey;
  readonly when = manilaDateTime;
  tabLabel(k: string) {
    return tabByKey(k)?.label ?? plainKey(k);
  }
  subLabel(l: string) {
    return l.replace(/^Synthetic /, 'Sample ');
  }
  readonly api = inject(CoordinationApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  readonly view = this.route.snapshot.data['view'] as 'directory' | 'verify' | 'roles' | 'matrix' | 'audit';
  private routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))), { initialValue: this.route.snapshot.paramMap.get('id') });
  get id() {
    return this.routeId();
  }
  readonly context = signal<CoordinationContext | null>(null);
  readonly rows = signal<CoordinationContact[]>([]);
  readonly next = signal<string | null>(null);
  readonly contact = signal<CoordinationContact | null>(null);
  readonly latest = signal<CoordinationContact | null>(null);
  readonly draft = signal<CoordinationData>(emptyCoordinationData());
  readonly catalogue = signal<CoordinationCatalogue | null>(null);
  readonly assignment = signal<CoordinationAssignment | null>(null);
  readonly latestAssignment = signal<CoordinationAssignment | null>(null);
  readonly scope = signal<CoordinationScope>(emptyCoordinationScope());
  readonly audit = signal<CoordinationAudit[]>([]);
  readonly auditNext = signal<string | null>(null);
  readonly receipt = signal<CoordinationReceipt | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly search = signal('');
  readonly person = signal('');
  readonly auditId = signal('');
  readonly evidence = signal('');
  readonly checked = signal('');
  readonly expires = signal('');
  readonly attested = signal(false);
  readonly reason = signal('');
  readonly scopeKeys = ['office_ids', 'barangay_ids', 'event_ids', 'centre_ids'] as const;
  /** FE-40: a person with directory actions but no directory scope sees no contact and cannot add one (the server's DIRECTORY_OBJECT_SCOPE), so the page says why instead of "No contacts match". */
  readonly noScope = computed(() => noDirectoryScope(this.context()));
  readonly noScopeNote = NO_DIRECTORY_SCOPE;
  readonly history = signal<CoordinationHistory[]>([]);
  readonly historyNext = signal<string | null>(null);
  readonly publicContact = signal<PublicCoordinationContact | null>(null);
  readonly publicNotice = signal('Public projection not loaded.');
  readonly availabilityValue = signal<CoordinationAvailability['value']>('unknown');
  readonly availabilityEvidence = signal('');
  readonly availabilityChecked = signal('');
  readonly availabilityExpires = signal('');
  private leaseTimer?: ReturnType<typeof setTimeout>;
  readonly textFields = [
    'name',
    'organization',
    'office_id',
    'private_location',
    'public_location',
    'phone',
    'website',
    'public_source_label',
    'source_evidence',
    'source_checked_at',
    'source_expires_at',
    'fallback',
    'private_note',
  ] as const;
  readonly arrayFields = ['barangay_ids', 'event_ids', 'centre_ids'] as const;
  readonly groups = ['MDRRMO', 'Responder', 'PNP', 'BFP', 'Hospital', 'Agency'] as const;
  private generation = 0;
  private controller?: AbortController;
  private pending: { fingerprint: string; uuid: string } | null = null;
  constructor() {
    effect(() => {
      const actor = JSON.stringify([this.access.current(), this.access.signedIn(), this.access.viewingAs(), this.id]);
      untracked(() => {
        void actor;
        this.reset();
        void this.initial();
      });
    });
    this.destroy.onDestroy(() => {
      this.generation++;
      this.controller?.abort();
      clearTimeout(this.leaseTimer);
    });
  }
  private reset() {
    this.generation++;
    this.controller?.abort();
    this.controller = new AbortController();
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.busy.set(false);
    this.context.set(null);
    this.rows.set([]);
    this.contact.set(null);
    this.latest.set(null);
    this.catalogue.set(null);
    this.assignment.set(null);
    this.latestAssignment.set(null);
    this.scope.set(emptyCoordinationScope());
    this.audit.set([]);
    this.receipt.set(null);
    this.draft.set(emptyCoordinationData());
    this.pending = null;
    this.publicNotice.set('Public projection not loaded.');
    this.next.set(null);
    this.auditNext.set(null);
    this.search.set('');
    this.person.set('');
    this.auditId.set('');
    this.error.set('');
    this.notice.set('');
    this.conflict.set(false);
    this.clearActionInputs();
  }
  private async run(task: (generation: number) => Promise<void>) {
    if (this.busy()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await task(generation);
    } catch (e) {
      if (generation === this.generation) {
        this.error.set(describeError(e));
        if (e instanceof ApiError && e.status === 409) this.conflict.set(true);
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          this.contact.set(null);
          this.rows.set([]);
          this.audit.set([]);
          this.context.set(null);
          this.assignment.set(null);
          this.latest.set(null);
          this.latestAssignment.set(null);
          this.draft.set(emptyCoordinationData());
          this.history.set([]);
          clearTimeout(this.leaseTimer);
          this.publicContact.set(null);
          this.clearActionInputs();
        }
      }
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  private async initial() {
    await this.run(async (g) => {
      if (this.view === 'roles') {
        const c = await this.api.catalogue(this.controller?.signal);
        if (g === this.generation) this.catalogue.set(c);
        return;
      }
      if (this.view === 'matrix' || this.view === 'audit') return;
      const context = await this.api.context(this.controller?.signal);
      if (g !== this.generation) return;
      this.context.set(context);
      if (this.view === 'directory') {
        const page = await this.api.list({ search: this.search() }, this.controller?.signal);
        if (g === this.generation) {
          this.rows.set(page.items);
          this.next.set(page.next_cursor);
        }
      } else if (this.id && this.id !== 'new') {
        const c = await this.api.get(this.id, this.controller?.signal);
        if (g === this.generation) this.apply(c);
      }
    });
  }
  /** E2E1-19: a link to an Access control page is shown only to someone who can open it. */
  openAccess(sub: string) {
    return canOpenSub(this.access.current(), 'access', sub);
  }
  allowed(action: string) {
    const names: Record<string, string> = {
      Edit: 'Edit coordination contacts',
      Verify: 'Verify coordination contacts',
      Publish: 'Publish coordination contacts',
      Availability: 'Report contact availability',
      Revoke: 'Revoke coordination contacts',
    };
    const actions = this.context()?.actions ?? [];
    return (
      (!['Verify', 'Publish', 'Revoke', 'Availability'].includes(action) || !this.access.viewingAs()) &&
      actions.includes(names[action] ?? action) &&
      (!['Verify', 'Revoke', 'Availability'].includes(action) || actions.includes('View coordination private'))
    );
  }
  private clearActionInputs() {
    this.reason.set('');
    this.availabilityValue.set('unknown');
    this.availabilityEvidence.set('');
    this.availabilityChecked.set('');
    this.availabilityExpires.set('');
    this.evidence.set('');
    this.checked.set('');
    this.expires.set('');
    this.attested.set(false);
  }
  private apply(c: CoordinationContact) {
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.history.set([]);
    this.historyNext.set(null);
    this.contact.set(c);
    this.draft.set(structuredClone(c.state.data));
    this.latest.set(null);
    this.conflict.set(false);
    this.clearActionInputs();
    this.pending = null;
  }
  setField(key: (typeof this.textFields)[number], value: string) {
    this.draft.update((d) => ({ ...d, [key]: ['phone', 'website', 'public_location'].includes(key) ? value || null : value }));
    this.attested.set(false);
  }
  setArray(key: (typeof this.arrayFields)[number], value: string) {
    this.draft.update((d) => ({ ...d, [key]: this.ids(value) }));
    this.attested.set(false);
  }
  setScope(key: (typeof this.scopeKeys)[number], value: string) {
    this.scope.update((s) => ({ ...s, [key]: this.ids(value) }));
  }
  setLgu(value: boolean) {
    this.scope.update((s) => ({ ...s, lgu: value }));
  }
  private ids(value: string) {
    return value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  reportAvailability() {
    const c = this.contact();
    if (!c || this.dirty()) return;
    const availability: CoordinationAvailability = {
      value: this.availabilityValue(),
      source_evidence: this.availabilityEvidence(),
      checked_at: this.availabilityChecked() || null,
      expires_at: this.availabilityExpires() || null,
    };
    this.write('availability', availability, (key) => this.api.availability(c.id, { ...key, availability }));
  }
  loadHistory(more = false) {
    const id = this.contact()?.id;
    if (!id) return;
    void this.run(async (g) => {
      const p = await this.api.history(id, more ? (this.historyNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.contact()?.id) {
        this.history.set(more ? [...this.history(), ...p.items] : p.items);
        this.historyNext.set(p.next_cursor);
      }
    });
  }
  previewPublic() {
    const id = this.contact()?.id;
    if (!id) return;
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    this.publicNotice.set('Reading the current public projection…');
    void this.run(async (g) => {
      try {
        const started = performance.now(),
          c = await this.api.publicDetail(id, this.controller?.signal);
        if (g !== this.generation) return;
        const remaining = coordinationLeaseRemaining(c, started, performance.now());
        if (!remaining) {
          this.publicNotice.set('The resident view has expired or can’t be shown. Refresh to check again.');
          return;
        }
        this.publicContact.set(c);
        this.publicNotice.set('Fresh guest projection. No call or website navigation is performed.');
        this.leaseTimer = setTimeout(() => {
          this.publicContact.set(null);
          this.publicNotice.set('The resident view has expired. Refresh to check again.');
        }, remaining);
      } catch (e) {
        if (g === this.generation) {
          this.publicContact.set(null);
          this.publicNotice.set('Public projection unavailable. No fallback contact is substituted.');
        }
        throw e;
      }
    });
  }
  dirty() {
    return !!this.contact() && JSON.stringify(this.contact()!.state.data) !== JSON.stringify(this.draft());
  }
  refresh(more = false) {
    void this.run(async (g) => {
      const page = await this.api.list(
        { search: this.search(), cursor: more ? (this.next() ?? undefined) : undefined },
        this.controller?.signal,
      );
      if (g === this.generation) {
        this.rows.set(more ? [...this.rows(), ...page.items] : page.items);
        this.next.set(page.next_cursor);
      }
    });
  }
  private key(action: string, body: unknown) {
    const fingerprint = JSON.stringify([this.contact()?.id, action, this.contact()?.version, body]);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, uuid: crypto.randomUUID() };
    return { client_uuid: this.pending.uuid, expected_version: this.contact()?.version ?? 0 };
  }
  private write(
    action: string,
    body: unknown,
    request: (key: { client_uuid: string; expected_version: number }) => Promise<CoordinationReceipt>,
  ) {
    if (this.conflict()) return;
    clearTimeout(this.leaseTimer);
    this.publicContact.set(null);
    const key = this.key(action, body);
    void this.run(async (g) => {
      const receipt = await request(key);
      if (g !== this.generation) return;
      this.receipt.set(receipt);
      this.notice.set('Command recorded. Reading the current contact separately.');
      this.toasts.success('Contact saved.');
      try {
        const current = await this.api.get(receipt.entity_id, this.controller?.signal);
        if (g === this.generation) {
          this.apply(current);
          this.notice.set('Current contact loaded after the command receipt.');
        }
      } catch (e) {
        if (g === this.generation) {
          this.contact.set(null);
          this.notice.set('Command recorded; current contact could not be loaded. Reload before another action.');
        }
        throw e;
      }
    });
  }
  save() {
    const data = structuredClone(this.draft()),
      c = this.contact();
    if (!c && this.id !== 'new') return;
    this.write('save', data, (key) =>
      c ? this.api.edit(c.id, { ...key, data }) : this.api.create({ client_uuid: key.client_uuid, data }),
    );
  }
  verify() {
    const c = this.contact();
    if (!c || this.dirty() || !this.attested()) return;
    const body = { attested: true as const, evidence: this.evidence(), checked_at: this.checked(), expires_at: this.expires() };
    this.write('verify', body, (key) => this.api.verify(c.id, { ...key, ...body }));
  }
  publish() {
    const c = this.contact();
    if (!c || this.dirty()) return;
    this.write('publish', {}, (key) => this.api.publish(c.id, key));
  }
  suppress(action: 'withdraw' | 'revoke') {
    const c = this.contact();
    if (!c || this.dirty()) return;
    const reason = this.reason();
    this.write(action, { reason }, (key) => this.api.suppress(c.id, action, { ...key, reason }));
  }
  compare() {
    const id = this.contact()?.id ?? this.id;
    if (!id || id === 'new') return;
    void this.run(async (g) => {
      const c = await this.api.get(id, this.controller?.signal);
      if (g === this.generation) this.latest.set(c);
    });
  }
  adoptLatest() {
    const c = this.latest();
    if (c) {
      this.apply(c);
      this.notice.set('Latest contact loaded. Your input was discarded; nothing was saved.');
    }
  }
  loadAssignment(compare = false) {
    const person = this.person().trim();
    if (!person) return;
    void this.run(async (g) => {
      const a = await this.api.assignment(person, this.controller?.signal);
      if (g === this.generation && person === this.person().trim()) {
        if (compare) this.latestAssignment.set(a);
        else {
          this.assignment.set(a);
          this.scope.set(structuredClone(a.scope ?? emptyCoordinationScope()));
          this.latestAssignment.set(null);
          this.conflict.set(false);
        }
      }
    });
  }
  adoptAssignment() {
    const a = this.latestAssignment();
    if (a) {
      this.assignment.set(a);
      this.scope.set(structuredClone(a.scope ?? emptyCoordinationScope()));
      this.latestAssignment.set(null);
      this.conflict.set(false);
    }
  }
  saveAssignment() {
    const a = this.assignment();
    if (!a || this.conflict() || a.person_id !== this.person().trim()) return;
    const body = { ...structuredClone(this.scope()), expected_version: a.version };
    void this.run(async (g) => {
      const saved = await this.api.assign(a.person_id, body);
      if (g === this.generation && a.person_id === this.person().trim()) {
        this.assignment.set(saved);
        this.scope.set(structuredClone(saved.scope ?? emptyCoordinationScope()));
        this.notice.set('Directory scope saved. Existing action grants remain separately managed.');
        this.toasts.success('Directory scope saved.');
      }
    });
  }
  loadAudit(more = false) {
    const id = this.auditId().trim();
    if (!id) return;
    void this.run(async (g) => {
      const p = await this.api.audit(id, more ? (this.auditNext() ?? undefined) : undefined, this.controller?.signal);
      if (g === this.generation && id === this.auditId().trim()) {
        this.audit.set(more ? [...this.audit(), ...p.items] : p.items);
        this.auditNext.set(p.next_cursor);
      }
    });
  }
  json(value: unknown) {
    return JSON.stringify(value, null, 2);
  }
  /** FE-27: the contacts loaded here (this search) as an A4 list. Internal contacts are not public, so the sheet is confidential. */
  print() {
    const rows = this.rows().map((c) => {
      const d = c.state.data;
      return [
        d.name,
        d.organization,
        d.group,
        d.phone ? localPhone(d.phone) : (d.website ?? ''),
        d.visibility === 'public' ? 'Public' : 'Internal',
        c.verification_current ? 'Verified' : 'Needs verification',
      ];
    });
    printSheet({
      title: 'Emergency coordination directory',
      by: this.access.current().role,
      confidential: true,
      empty: 'No contacts loaded for this search and access scope.',
      lines: [
        (this.search().trim() ? 'Search: ' + this.search().trim() + ' · ' : '') +
          rows.length +
          (rows.length === 1 ? ' contact' : ' contacts') +
          (this.next() ? '. More contacts are not loaded: use Load more contacts first to print them too.' : ''),
      ],
      heads: ['Contact', 'Office', 'Service', 'Number or website', 'Shown to', 'Verification'],
      rows,
    });
  }
}
