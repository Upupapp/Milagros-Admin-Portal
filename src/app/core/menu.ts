import { AccessService, canOpenSub } from './access';
import type { PinnedDisasters } from './disasters-api';
import { displayLabel } from './display-text';
import { feesInServices, hiddenInNav } from './guards';
import { canOpenOverview, isOverviewTab } from './overview';
import { residentEntries } from './resident-groups';
import { Mode, SAKUNA_FAQ_ENTRY, sakunaEntries } from './sakuna-groups';

export interface MenuLink {
  key: string;
  label: string;
  path: string;
  pin?: string;
  count?: number;
  more?: boolean;
}
export interface MenuSection {
  key: string;
  cluster: string;
  label: string;
  icon: string;
  links: MenuLink[];
  /** Where the section's own link leads. */
  firstPath: string;
}

/**
 * The side menu as this person sees it: every section with something to open, and its pages by the names shown. The pages that
 * stop someone (No access, Not found) offer the same list, so it is made in one place (26 Dec 2026; it was in shell.ts).
 */
export function menuSections(access: AccessService, pinned?: PinnedDisasters): MenuSection[] {
  const me = access.current(),
    mode: Mode = access.mode === 'local' ? 'local' : 'api';
  return access
    .tabs()
    .map((t) => {
      const subs = t.subs.filter(
        (s) => canOpenSub(me, t.key, s.slug) && !feesInServices(me, t.key, s.slug) && !(mode === 'api' && hiddenInNav(me, t.key, s.slug)),
      );
      // Sakuna shows its groups (AUDIT-NAV §2), not its sub functions one by one; every other tab lists its subs as before.
      const sakuna = t.key === 'sakuna' ? sakunaEntries(me, mode, t.subs) : [];
      // FE-17: the staff Sakuna FAQ comes last, for anyone with a Sakuna page (canOpenSakunaFaq, its guard's rule).
      // Designer (9 Dec 2026): at most three open disasters are pinned, one line each; Disasters shows how many are open,
      // and "All N open disasters" opens the rest. However many disasters there are, the sidebar keeps its length.
      const open = pinned?.ordered().length ?? 0;
      const pins: MenuLink[] = (pinned?.shown() ?? []).map((d) => ({
        key: 'disaster:' + d.id,
        label: d.name,
        path: '/sakuna/disasters/' + d.id,
        pin: d.state,
      }));
      if (open > pins.length)
        pins.push({ key: 'disasters-more', label: 'All ' + open + ' open disasters', path: '/sakuna/disasters', more: true });
      const withPins: MenuLink[] = sakuna.flatMap((e) => (e.key === 'disasters' ? [{ ...e, count: open || undefined }, ...pins] : [e]));
      const own: MenuLink[] =
        t.key === 'sakuna'
          ? withPins.length
            ? [...withPins, SAKUNA_FAQ_ENTRY]
            : []
          : // Owner, 23 Nov 2026: Residents shows four entries (core/resident-groups.ts), not its seven sub functions.
            t.key === 'residents'
            ? residentEntries(me, mode, t.subs)
            : subs.map((s) => ({ key: s.slug, label: s.label, path: '/' + t.key + '/' + s.slug }));
      // Q-55 (display only): API builds list "Overview" first in the five sections, and the header opens it.
      const links =
        mode === 'api' && isOverviewTab(t.key) && own.length && canOpenOverview(me, t.key)
          ? [{ key: 'overview', label: 'Overview', path: '/' + t.key + '/overview' }, ...own]
          : own;
      return {
        key: t.key,
        cluster: t.cluster,
        label: t.label,
        icon: t.icon,
        links: links.map((l) => ({ ...l, label: displayLabel(l.label) })),
        firstPath: links[0]?.path ?? '/' + t.key + '/' + t.subs[0]?.slug,
      };
    })
    .filter((t) => t.links.length);
}
