import { Component, computed, input } from '@angular/core';
import type { TabGrant } from '../../core/access';
import { contactActionWords, contactActions } from '../../core/contacts-access';
import type { RoleContacts, RoleOffices } from '../../core/roles-api';
import { tabByKey } from '../../core/nav';
import { roleOfficesText } from './role-parts';

/** The parts of a role that giving it sets on a person. */
export interface RoleGivesRole {
  title?: string;
  office?: string;
  scope?: 'lgu' | 'barangay';
  grant?: Record<string, TabGrant>;
  contacts?: RoleContacts | null;
  offices?: RoleOffices | null;
}

/** "Dashboard, Sakuna, Notifications": the sections a role opens, by name. */
export function roleSectionsText(grant: Record<string, TabGrant> | undefined): string {
  const tabs = Object.keys(grant ?? {});
  return tabs.length ? tabs.map((t) => tabByKey(t)?.label ?? t).join(', ') : 'Nothing yet (set it in Roles)';
}

/**
 * What a role does with emergency contacts and which ones it gives, in one line. `keep` is the area a person keeps when
 * the role sets no contacts of its own (giving the role then leaves their area as it is).
 */
export function roleContactsText(r: RoleGivesRole, names: ReadonlyMap<string, string>, keep = ''): string {
  const acts = contactActions(r.grant);
  if (!acts.includes('View')) return "Can't open emergency contacts.";
  const a = r.contacts;
  const which = a
    ? a.lgu
      ? 'all contacts'
      : (a.office_ids.map((id) => names.get(id) ?? 'an office').join(', ') || 'no office') +
        (a.barangay_ids.length
          ? ' in ' + a.barangay_ids.map((id) => names.get(id) ?? 'a barangay').join(', ')
          : r.scope === 'barangay'
            ? " in each person's own barangays"
            : ', every barangay')
    : keep
      ? 'the contacts they see now stay: ' + keep
      : r.office
        ? 'the contacts of ' + r.office
        : 'none yet: the role has no office';
  return contactActionWords(acts) + '; ' + which + '.';
}

/**
 * Owner, 19 Dec 2026 ("make sure all is centralized and aligns to each other"): what a role gives, shown the same way
 * wherever a role is about to be given (Create staff account, a person's Change role): what they can do, their offices
 * and their emergency contacts, as one row of equal cards.
 */
@Component({
  selector: 'app-role-gives',
  template: `
    <dl class="gives" aria-label="What this role gives">
      <div>
        <dt>What they can do</dt>
        <dd>{{ sections() }}</dd>
      </div>
      <div>
        <dt>Offices</dt>
        <dd>{{ offices() }}</dd>
      </div>
      <div>
        <dt>Emergency contacts</dt>
        <dd>{{ contacts() }}</dd>
      </div>
    </dl>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .gives { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--s-2); }
    .gives div { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-wash); min-width: 0; }
    .gives dt { font-size: var(--fs-xs); color: var(--muted); }
    .gives dd { margin: 0; font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
  `,
})
export class RoleGives {
  readonly role = input.required<RoleGivesRole>();
  /** Office and barangay names by id. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  /** The contacts area the person keeps when the role sets none ('' when they have none or it is replaced). */
  readonly keep = input('');
  protected readonly sections = computed(() => roleSectionsText(this.role().grant));
  protected readonly offices = computed(() => {
    const r = this.role();
    return roleOfficesText(r.offices ?? null, r.grant ?? {}, r.office ?? '', (id) => this.names().get(id) ?? 'an office');
  });
  protected readonly contacts = computed(() => roleContactsText(this.role(), this.names(), this.keep()));
}
