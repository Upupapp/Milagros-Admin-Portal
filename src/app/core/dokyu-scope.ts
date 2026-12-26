import { Injectable, inject, signal } from '@angular/core';
import { can, canOpenChatKind, canOpenSub, canRecordPayment, type Person } from './access';
import { ServicesApi } from './services-api';

/**
 * Kim (11 Nov 2026, DOKYU-TWO-SERVICES.md): Dokyu offers two documents only, the certified copies of the Certificate of
 * Live Birth and of the Death Certificate. The other Dokyu services are switched off: out of the app, closed to new
 * requests, kept with their history, and requests already filed stay in the queues.
 *
 * In API mode the server decides which services are switched off (their stored status); the portal only shows it.
 * The item names below are used by the local sample build only.
 */
export const DOKYU_ACTIVE_ITEMS: readonly string[] = ['Live Birth copy', 'Death Certificate copy'];

/** The empty text for someone whose account has no document service at all. */
export const NO_DOKYU_SERVICES = 'Your account has no document services.';
/** The same, for someone who has document services, but none that is offered now (the Treasurer, MSWDO). */
export const LIMITED_DOKYU_SERVICES = "This page lists only the document services in your account's access.";
const FEES_TO_COLLECT = ' Fees to collect are in Payments, under Transactions.';

/** A switched-off Dokyu service is one the server has taken out of the app (stored as Archived). */
export function switchedOff(s: { status?: string | null; switched_off?: boolean | null } | null | undefined): boolean {
  return !!s && (s.switched_off === true || s.status === 'Archived');
}

/**
 * The Super Admin adds, copies and switches back on a Dokyu service (Kim's answer 4). Publishing follows the server's
 * `can_publish` (QA6-02, BE 1302ee2): a manager with LGU-wide scope publishes changes to an active service's fee,
 * processing time and requirements; changes to its name, office, kind or form need the Super Admin.
 */
export function dokyuAdmin(me: Person | null | undefined): boolean {
  return !!me?.superAdmin;
}

/**
 * Which Dokyu services are still in the app, for the small "Service switched off" note on requests already filed.
 * A request's service has been published at least once, so a service missing from the public catalogue (published and
 * paused services) has been taken out of the app. Nothing is said until the catalogue has been read.
 */
@Injectable({ providedIn: 'root' })
export class DokyuServiceState {
  private readonly api = inject(ServicesApi);
  private readonly inApp = signal<Set<string> | null>(null);
  private readonly items = signal<string[]>([]);
  private loading: Promise<void> | null = null;

  /** Reads the public catalogue once (again after a failure). */
  load(): Promise<void> {
    if (this.inApp() || this.loading) return this.loading ?? Promise.resolve();
    // A failed or missing read says nothing (a sync throw becomes a rejection).
    this.loading = Promise.resolve()
      .then(() => this.api.catalogue())
      .then(
        (c) => {
          const on = (c.dokyu ?? []).filter((x) => !switchedOff(x));
          this.items.set(on.map((x) => x.item));
          this.inApp.set(new Set(on.map((x) => x.key)));
        },
        () => {
          this.inApp.set(null);
        },
      )
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /**
   * PAY-24, D20: this person can open none of the documents Dokyu offers (the Treasurer, MSWDO), so an empty list is not
   * "no requests". Says so, and points a cashier to the fees; '' for anyone else, and until the catalogue has been read.
   */
  noneText(p: Person): string {
    const items = this.items();
    if (!items.length || items.some((x) => can(p, 'dokyu', x, 'View'))) return '';
    const cashier = canRecordPayment(p, { handledBy: 'barangay' }) && canOpenSub(p, 'payments', 'transactions');
    return (canOpenChatKind(p, 'dokyu') ? LIMITED_DOKYU_SERVICES : NO_DOKYU_SERVICES) + (cashier ? FEES_TO_COLLECT : '');
  }

  /**
   * Whether a request's Dokyu service is switched off. A server field on the request (`service_switched_off` or
   * `service_status`) wins; otherwise the public catalogue decides, and nothing is said before it is read.
   */
  isOff(r: { kind?: string; service_key?: string; service_switched_off?: boolean | null; service_status?: string | null }): boolean {
    if (r.kind && r.kind !== 'dokyu') return false;
    if (typeof r.service_switched_off === 'boolean') return r.service_switched_off;
    if (r.service_status) return r.service_status === 'Archived';
    const set = this.inApp();
    return !!set && !!r.service_key && !set.has(r.service_key);
  }
}
