import { Injectable, inject } from '@angular/core';
import { AccessService } from './access';
import { CentreProfilesApi } from './centre-profiles-api';
import { OfficeAccessApi, domainSpec, noHolding } from './office-access-api';

/** The Super Admin, signed in as themselves and not looking at the portal as someone else. */
export function actualSuperAdmin(access: Pick<AccessService, 'signedIn' | 'viewingAs' | 'current'>): boolean {
  const me = access.signedIn?.();
  return !!me?.superAdmin && !access.viewingAs?.() && me.id === access.current().id;
}

/**
 * - `skipped`: not the Super Admin, so nothing was looked at
 * - `ready`: they receive at every center
 * - `no-centers`: there is no center yet
 * - `failed`: it couldn't be read or saved; what they had before still counts
 */
export type Receiving = 'skipped' | 'ready' | 'no-centers' | 'failed';

/** The server keeps at most this many receiving centers for one person. */
export const MAX_RECEIVING = 100;
/** The list of centers comes in pages of 25: far more than a town has. */
const MAX_PAGES = 20;

/**
 * Owner (17 Dec 2026): "dont make super admin stuck in the flows because super admin can do everything".
 *
 * The server lists the families on their way to a center, and records their arrival, only for someone who has that center among
 * their receiving centers. It asks this of the Super Admin too, whose own offices nobody can change, so the Receiving inbox and
 * the Offices page sent them back and forth. As with relief (super-admin-relief.ts), the pages about transfers first give the
 * Super Admin every center. Asked each time, because a center can be added in between; saved only when one is missing or gone.
 * The save is the Super Admin's own and shows in the audit log.
 */
@Injectable({ providedIn: 'root' })
export class SuperAdminReceiving {
  private readonly access = inject(AccessService);
  private readonly offices = inject(OfficeAccessApi);
  private readonly profiles = inject(CentreProfilesApi);
  private running: Promise<Receiving> | null = null;

  /** Never throws: the page goes on with what the Super Admin has, and says what is missing. */
  ensure(): Promise<Receiving> {
    if (this.access.mode !== 'api' || !actualSuperAdmin(this.access)) return Promise.resolve('skipped');
    return (this.running ??= this.open(this.access.current().id)
      .catch((): Receiving => 'failed')
      .finally(() => (this.running = null)));
  }

  private async open(me: string): Promise<Receiving> {
    const evacuees = domainSpec('evacuation')!;
    const [centres, held] = await Promise.all([this.centres(), this.offices.holdings(evacuees)]);
    if (!centres.length) return 'no-centers';
    const own = held.holdings.get(me) ?? noHolding(me, evacuees),
      had = own.extra ?? [];
    // Those they have already come first, so a town with more than a hundred centers never loses one it works with.
    const all = [...new Set([...had.filter((id) => centres.includes(id)), ...centres])].slice(0, MAX_RECEIVING);
    if (all.length === had.length && all.every((id) => had.includes(id))) return 'ready';
    // An office that was removed since would stop the save.
    const offices = own.office_ids.filter((id) => held.offices.some((o) => o.id === id));
    await this.offices.save(evacuees, me, null, own.version, { office_ids: offices, extra: all });
    return 'ready';
  }

  /** Every center on record. A list that goes on past the last page is an error, never a short list. */
  private async centres(): Promise<string[]> {
    const out: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const p = await this.profiles.list(cursor);
      out.push(...p.items.map((c) => c.id));
      if (!p.next_cursor) return out;
      cursor = p.next_cursor;
    }
    throw new Error('Too many centers to read');
  }
}
