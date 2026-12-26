import { Component, computed, input } from '@angular/core';
import type { TabGrant } from '../../core/access';
import { contactActionWords, contactActions } from '../../core/contacts-access';
import { givesEveryContact } from '../../core/office-fill';
import { moneyWords, opensSections, plainNote } from '../../core/role-rules';
import type { RoleContacts, RoleOffices } from '../../core/roles-api';
import { roleOfficesText } from './role-parts';

/** The parts of a role that giving it sets on a person. */
export interface RoleGivesRole {
  key?: string;
  title?: string;
  /** Who the role is for, in the town's own words (Roles › a role › Details). */
  note?: string | null;
  office?: string;
  scope?: 'lgu' | 'barangay';
  grant?: Record<string, TabGrant>;
  contacts?: RoleContacts | null;
  offices?: RoleOffices | null;
}

/** "Dashboard, Sakuna, Notifications": the sections a role opens, by name. */
export function roleSectionsText(grant: Record<string, TabGrant> | undefined): string {
  return (
    opensSections(grant)
      .map((s) => s.label)
      .join(', ') || 'Nothing yet (set it in Roles)'
  );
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
      : givesEveryContact(r)
        ? 'all contacts'
        : r.office
          ? 'the contacts of ' + r.office
          : 'none yet: the role has no office';
  return contactActionWords(acts) + '; ' + which + '.';
}

/**
 * Owner, 19 Dec 2026 ("make sure all is centralized and aligns to each other"): what a role gives, shown the same way
 * wherever a role is about to be given (Create staff account, a person's Change role, a role's own People): what they can
 * do, their offices and their emergency contacts, as one row of equal cards. Above it who the role is for, and under it what
 * a tick can't show: a role made from the Treasurer's can't take money (R6, R25, 26 Dec 2026).
 */
@Component({
  selector: 'app-role-gives',
  template: `
    @if (forWhom()) { <p class="for">{{ forWhom() }}</p> }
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
    @if (money()) { <p class="for warn">{{ money() }}</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    .for { margin: 0; font-size: var(--fs-sm); color: var(--slate); overflow-wrap: anywhere; }
    .for.warn { color: var(--gold-800); }
    .gives { flex: 1; margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--s-2); }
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
  /** The office list, when the page has it: an office that isn't in it is then told as what it gives, nothing (R8). */
  readonly officeList = input<readonly { id: string; name: string }[]>([]);
  /** The roles there are, to name the ones that can take money. */
  readonly roles = input<readonly { key: string; title: string }[]>([]);
  protected readonly forWhom = computed(() =>
    [plainNote(this.role().note), this.role().scope === 'barangay' ? 'They see only their own barangays.' : ''].filter(Boolean).join(' '),
  );
  protected readonly money = computed(() => (this.role().key ? moneyWords(this.role(), this.roles()) : ''));
  protected readonly sections = computed(() => roleSectionsText(this.role().grant));
  protected readonly offices = computed(() => {
    const r = this.role();
    return roleOfficesText(
      r.offices ?? null,
      r.grant ?? {},
      r.office ?? '',
      (id) => this.names().get(id) ?? 'an office',
      this.officeList(),
    );
  });
  protected readonly contacts = computed(() => roleContactsText(this.role(), this.names(), this.keep()));
}
