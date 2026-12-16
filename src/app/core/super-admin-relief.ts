import { Injectable, inject, signal } from '@angular/core';
import { AccessService } from './access';
import { OfficeAccessApi } from './office-access-api';
import { ReliefIntakeAssignmentApi } from './relief-intake-assignment-api';
import { startReviewing } from './relief-review-start';

/**
 * Owner (17 Dec 2026): "dont make super admin stuck in the flows because super admin can do everything".
 *
 * The server opens relief requests, programs, stock and the QR hand-out only through explicit rows: a review
 * assignment and a relief office and warehouse scope, which it asks of the Super Admin too. So when the actual Super
 * Admin (signed in as themselves, not viewing as someone else) opens a relief page, the portal makes sure they hold
 * both: a reviewer for all of Tulong and every program, and every office and warehouse. Once per page load; nothing is
 * saved when they already hold everything. Every save is the Super Admin's own and shows in the audit log.
 */
@Injectable({ providedIn: 'root' })
export class SuperAdminRelief {
  private readonly access = inject(AccessService);
  private readonly assignments = inject(ReliefIntakeAssignmentApi);
  private readonly offices = inject(OfficeAccessApi);
  private readonly done = new Set<string>();
  /** Goes up each time something was opened, so an open relief page can read again. */
  readonly opened = signal(0);

  /** True when it gave the Super Admin something new. Never throws: a failed setup leaves the page as it was. */
  async ensure(): Promise<boolean> {
    const a = this.access,
      me = a.signedIn();
    if (a.mode !== 'api' || !me?.superAdmin || a.viewingAs() || me.id !== a.current().id || this.done.has(me.id)) return false;
    this.done.add(me.id);
    let changed = false;
    try {
      changed = (await startReviewing(this.assignments, me.id)) || changed;
    } catch {
      // The office scope below is still worth trying.
    }
    try {
      changed = (await this.offices.openReliefToSelf(me.id)) || changed;
    } catch {
      // Left as it was; the page still says what is missing.
    }
    if (changed) this.opened.update((n) => n + 1);
    return changed;
  }
}
