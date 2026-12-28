import { permissionCatalog } from '../../testing/permission-catalog';
import { apiHidden } from './access';
import type { PermissionCatalog } from './admin-permissions-api';
import {
  AccessSection,
  UNUSED_ACTIONS,
  accessGaps,
  accessParts,
  accessSection,
  accessSections,
  pageName,
  pageRights,
  pagesGiven,
  pagesText,
  partText,
} from './page-actions';
import { permissionDiff } from './permission-draft';
import { RESIDENT_GROUPS } from './resident-groups';
import { SAKUNA_GROUPS } from './sakuna-groups';

const catalog = permissionCatalog(),
  sections = accessSections(catalog),
  section = (key: string): AccessSection => sections.find((s) => s.key === key)!,
  tab = (key: string) => catalog.tabs.find((t) => t.key === key)!,
  names = (key: string) => section(key).pages.map((p) => p.name),
  actions = (key: string, slug: string) =>
    section(key)
      .pages.find((p) => p.slug === slug)!
      .actions.map((a) => a.name),
  /** Ticks as the review gets them: from nothing to these. */
  ticks = (tabs: Parameters<typeof permissionDiff>[1]['tabs']) => permissionDiff({ scope: 'lgu', tabs: {} }, { scope: 'lgu', tabs }).added;

describe('what may be ticked', () => {
  it('leaves no action of the server out without saying so, and offers none that nothing asks for', () => {
    for (const s of sections) {
      const offered = new Set(['View', ...s.pages.flatMap((p) => p.actions.map((a) => a.key)), ...s.rowActions.map((a) => a.key)]),
        unused = UNUSED_ACTIONS[s.key] ?? [];
      expect(
        tab(s.key).actions.filter((a) => !offered.has(a) && !unused.includes(a)),
        s.label,
      ).toEqual([]);
      expect(
        unused.filter((a) => offered.has(a)),
        s.label,
      ).toEqual([]);
    }
  });
  it('offers only pages that open in the live portal: no practice page, none that isn’t built yet', () => {
    const slugs = sections.flatMap((s) => s.pages.map((p) => s.key + '/' + p.slug));
    for (const gone of [
      'dashboard/reports-and-exports',
      'digital-id/government-id-wallet',
      'digital-id/id-card-templates',
      'tulong/payouts',
      'payments/payment-methods',
      'payments/reconciliation',
      'app-content/app-text-and-labels',
      'access/scopes',
      'sakuna/synthetic-arrival',
      'sakuna/synthetic-checkout',
      'sakuna/evacuation-planning',
      'sakuna/centre-administrative-review',
    ])
      expect(slugs, gone).not.toContain(gone);
    for (const s of sections) for (const p of s.pages) expect(apiHidden(s.key, p.slug)).toBe(false);
    expect(slugs).toContain('sakuna/relief-and-logistics');
  });
  it('names every page as the side menu does', () => {
    expect(names('residents')).toEqual([
      'Resident registry',
      'Verification › To review',
      'Verification › Rejected & appeals',
      'Verification › Duplicates',
      'Households › All households',
      'Households › Vulnerability',
      'Barangay updates',
    ]);
    expect(names('sakuna')).toEqual([
      'Incident reports',
      'Incident reports, older app only',
      'Hotlines',
      'Hotlines › Coordination directory',
      'Evacuation centers › Centers',
      'Evacuation centers › Readiness',
      'Evacuation centers › Configuration',
      'Evacuation centers › Evacuees',
      'Evacuation centers, names only',
      'Advisories & alerts',
      'Barangay preparedness',
      'Relief & logistics',
      'Damage & needs',
      'Reports',
    ]);
    // The first word of each stands in the menu.
    const menu = [...SAKUNA_GROUPS, ...RESIDENT_GROUPS].map((g) => g.label);
    for (const name of [...names('sakuna'), ...names('residents')])
      expect(
        menu.some((m) => name === m || name.startsWith(m + ' › ') || name.startsWith(m + ', ')),
        name,
      ).toBe(true);
    expect(pageName('sakuna', 'command-and-response')).toBe('Incident reports');
    expect(pageName('access', 'permissions', 'Permissions')).toBe('Permissions');
  });
  it('gives each page only its own actions, 12 at most, and what an action needs stands on the same page', () => {
    for (const s of sections)
      for (const p of s.pages) {
        expect(p.actions.length, p.name).toBeLessThanOrEqual(12);
        for (const a of p.actions)
          for (const need of a.needs)
            expect(
              p.actions.map((x) => x.key),
              a.name,
            ).toContain(need);
      }
    // Verify shows on that page only for someone who may also change it (practice run, 26 Dec 2026).
    const vulnerability = sections.flatMap((s) => s.pages).find((p) => p.name === 'Households › Vulnerability')!;
    expect(vulnerability.actions.find((x) => x.key === 'Verify')!.needs).toEqual(['Edit']);
    // The desk that checks families in: the old "Check in" did nothing.
    expect(actions('sakuna', 'evacuee-monitoring')).toEqual([
      'View evacuee needs',
      'Register evacuees',
      'Manage evacuation',
      'Receive evacuation',
      'Record evacuee assistance',
      'Export reports',
    ]);
    // No page of the live portal asks for relief in a family’s name, so that tick gave nothing (practice run, 26 Dec 2026).
    expect(actions('sakuna', 'relief-and-logistics')).not.toContain('Request relief');
    expect(actions('access', 'admin-users')).toEqual([]);
    expect(actions('access', 'permissions')).toEqual(['Grant', 'Revoke']);
    expect(actions('support', 'help-and-faq')).toEqual(['Reply']);
    expect(actions('sakuna', 'damage-and-needs')).not.toContain('Verify');
  });
  it('shows a page the portal doesn’t know yet, with the actions no other page has', () => {
    const support = structuredClone(tab('support'));
    support.subs.push({ slug: 'text-messages', label: 'Text messages' });
    support.actions.push('Send texts');
    const page = accessSection(support).pages.at(-1)!;
    expect(page.name).toBe('Text messages');
    expect(page.actions.map((a) => a.key)).toEqual(['Send texts']);
  });
  it('lists the documents and programs of the server, a new one too, apart from the pages', () => {
    const more: PermissionCatalog = structuredClone(catalog);
    more.tabs.find((t) => t.key === 'tulong')!.item_groups[0]!.items.push('Typhoon Ben Relief');
    const tulong = accessSections(more).find((s) => s.key === 'tulong')!;
    expect(tulong.rows[0]!.items.map((i) => i.name)).toContain('Typhoon Ben Relief');
    expect(tulong.pages.every((p) => p.item === null && !p.actions.length)).toBe(true);
    expect(tulong.rowActions.map((a) => a.key)).toEqual(['View', 'Process', 'Approve', 'Release', 'Import past records']);
  });
  it('names a program made here as it is called now, and keeps its ticks under the name it was made with', () => {
    const more: PermissionCatalog = structuredClone(catalog),
      tulong = more.tabs.find((t) => t.key === 'tulong')!,
      rows = () =>
        accessSections(more)
          .find((s) => s.key === 'tulong')!
          .rows[0]!.items.slice(-2);
    tulong.item_groups[0]!.items.push('Boat Repair Help', 'Seed Help');
    // A server that sends no names, or none for these two: the names they were made with.
    const made = [
      { key: 'Boat Repair Help', name: 'Boat Repair Help' },
      { key: 'Seed Help', name: 'Seed Help' },
    ];
    expect(rows()).toEqual(made);
    tulong.item_labels = {};
    expect(rows()).toEqual(made);
    tulong.item_labels = { 'Boat Repair Help': 'Boat and Net Repair Help', 'Seed Help': 'Seed Help (archived)' };
    expect(rows()).toEqual([
      { key: 'Boat Repair Help', name: 'Boat and Net Repair Help' },
      { key: 'Seed Help', name: 'Seed Help (archived)' },
    ]);
    const given = { tulong: { subs: ['applications'], items: { 'Boat Repair Help': ['View', 'Approve'] } } };
    expect(accessParts(accessSections(more), ticks(given)).map(partText)).toContain('Tulong › Boat and Net Repair Help: View, Approve');
  });
});

describe('how much of a section is given', () => {
  it('counts only pages that can be opened', () => {
    const tabs = {
      payments: { subs: ['transactions', 'payment-methods', 'reconciliation'], items: { Transactions: ['View'] } },
      tulong: { subs: ['applications', 'payouts'], items: {} },
      dashboard: { subs: ['overview', 'my-work-queue', 'reports-and-exports'], items: {} },
      'app-content': { subs: ['app-text-and-labels'], items: { 'App text & labels': ['View'] } },
    };
    expect(pagesText(section('payments'), tabs)).toBe('Its page');
    expect(pagesText(section('tulong'), tabs)).toBe('1 of 3 pages');
    expect(pagesText(section('dashboard'), tabs)).toBe('All 2 pages');
    expect(pagesText(section('app-content'), tabs)).toBe('Not given');
    expect(pagesText(section('sakuna'), tabs)).toBe('Not given');
  });
  it('counts the Resident IDs only with View on them, as the server does', () => {
    const ids = section('digital-id');
    expect(pagesGiven(ids, { 'digital-id': { subs: ['resident-ids'], items: {} } })).toEqual([]);
    expect(
      pagesGiven(ids, { 'digital-id': { subs: ['resident-ids'], items: { 'Milagros Resident ID': ['View'] } } }).map((p) => p.name),
    ).toEqual(['Resident IDs']);
  });
});

describe('ticks that lead nowhere yet', () => {
  it('says that Dokyu without a document is an empty list, for a person and for a role', () => {
    const tabs = { dokyu: { subs: ['request-queue'], items: {} } };
    expect(accessGaps(sections, tabs)).toEqual([
      { section: 'dokyu', kind: 'rows', text: 'Dokyu: no document is ticked, so they see an empty list.', slug: '' },
    ]);
    expect(accessGaps(sections, tabs, 'this role')[0]!.text).toBe('Dokyu: no document is ticked, so its people see an empty list.');
    expect(accessGaps(sections, { dokyu: { subs: ['request-queue'], items: { Cedula: ['View'] } } })).toEqual([]);
  });
  it('says when documents are ticked but not the page that lists them', () => {
    expect(accessGaps(sections, { tulong: { subs: ['payouts'], items: { TUPAD: ['View'] } } })).toEqual([
      {
        section: 'tulong',
        kind: 'page',
        text: 'Tulong: Applications isn’t ticked, so the programs ticked can’t be opened.',
        slug: 'applications',
      },
    ]);
    expect(
      accessGaps(sections, { dokyu: { subs: ['services-catalogue'], items: { Cedula: ['View', 'Process'] } } }).map((g) => g.text),
    ).toEqual(['Dokyu: Request queue isn’t ticked, so the documents ticked can’t be worked on.']);
    // Someone at the release window needs no queue.
    expect(accessGaps(sections, { dokyu: { subs: ['release-and-pickup'], items: { Cedula: ['View', 'Release'] } } })).toEqual([]);
  });
  it('says that access can’t be given without the list of people', () => {
    const tabs = { access: { subs: ['permissions'], items: { Permissions: ['View', 'Grant'] } } };
    expect(accessGaps(sections, tabs).map((g) => [g.kind, g.slug])).toEqual([['users', 'admin-users']]);
  });
});

describe('ticks as lines to read', () => {
  it('names every action, one line per page', () => {
    const lines = accessParts(
      sections,
      ticks({
        sakuna: {
          subs: ['relief-and-logistics', 'command-and-response'],
          items: { 'Relief & logistics': ['View', 'Release relief', 'Approve relief'], 'Command & response': ['View'] },
        },
      }),
    ).map(partText);
    expect(lines).toEqual(['Sakuna › Incident reports: View', 'Sakuna › Relief & logistics: View, Approve relief, Release relief']);
  });
  it('puts documents with the same ticks in one line, by their group when it is the whole group', () => {
    const dokyu = section('dokyu'),
      registry = dokyu.rows.find((g) => g.group === 'Civil registry')!.items,
      items = Object.fromEntries(registry.map((i) => [i.key, ['View', 'Process']]));
    expect(
      accessParts([dokyu], ticks({ dokyu: { subs: ['request-queue'], items: { ...items, Cedula: ['View'] } } })).map(partText),
    ).toEqual([
      'Dokyu › Request queue: View',
      'Dokyu › All 9 of Civil registry: View, Process',
      'Dokyu › Cedula (Community Tax Certificate): View',
    ]);
    const all = Object.fromEntries(dokyu.rows.flatMap((g) => g.items).map((i) => [i.key, ['View']]));
    expect(accessParts([dokyu], ticks({ dokyu: { subs: [], items: all } })).map(partText)).toEqual(['Dokyu › All 21 documents: View']);
  });
  it('leaves out what isn’t offered', () => {
    expect(
      accessParts(
        sections,
        ticks({
          sakuna: { subs: ['evacuee-monitoring', 'synthetic-arrival'], items: { 'Evacuee monitoring': ['View', 'Check in', 'Assist'] } },
        }),
      ).map(partText),
    ).toEqual(['Sakuna › Evacuation centers › Evacuees: View']);
  });
});

describe('who can do what on a page (28 Dec 2026)', () => {
  const words = (tabKey: string, slug: string) => pageRights(tabKey, slug).map((r) => [r.item, r.actions.map((a) => a.what || a.name)]);
  it('opening the page first, then its steps in the words of Access control', () => {
    expect(words('residents', 'barangay-updates')).toEqual([
      [
        'Barangay updates',
        ['Open this page and read it', 'Report a birth, a death or a move', 'Approve births and deaths', 'Approve moves'],
      ],
    ]);
  });
  it('a page whose steps are ticked under another page names those', () => {
    expect(pageRights('residents', 'waiting-for-resident').map((r) => r.item)).toEqual(['Verification queue']);
    expect(pageRights('sakuna', 'hotlines').map((r) => r.item)).toEqual(['Hotlines', 'Coordination directory']);
    // Pages only the server registers have their name in another list; without it the sign was missing on these.
    expect(pageRights('sakuna', 'evacuation-centres').map((r) => r.item)).toEqual([
      'Centre profiles',
      'Centre configuration',
      'Centre readiness',
    ]);
    expect(pageRights('sakuna', 'incident-reports').map((r) => r.item)).toEqual(['Command & response']);
    for (const s of ['centre-readiness', 'centre-configuration', 'evacuee-monitoring', 'relief-and-logistics', 'damage-and-needs'])
      expect(pageRights('sakuna', s).length, s).toBe(1);
    const disasters = pageRights('sakuna', 'disasters').flatMap((r) => r.actions.map((a) => a.key));
    expect(disasters).toContain('Manage disasters');
    expect(disasters).not.toContain('Submit improvement action');
    expect(pageRights('access', 'admin-users').length).toBeGreaterThan(0);
  });
  it('nothing to name on a page that only shows', () => {
    expect(pageRights('digital-id', 'qr-scan-log')).toEqual([]);
    expect(pageRights('residents', 'no-such-page')).toEqual([]);
  });
  it('every page asks only for rights that the server has: with an unknown one it answers with an error, and no names', () => {
    for (const t of catalog.tabs)
      for (const s of [...t.subs.map((x) => x.slug), 'hotlines', 'evacuation-centres', 'disasters'])
        for (const r of pageRights(t.key, s)) {
          const items = t.item_groups.flatMap((g) => g.items);
          expect(items.length ? items : t.subs.map((x) => x.label), t.key + '/' + s).toContain(r.item);
          for (const a of r.actions) expect(t.actions, t.key + '/' + s + ': ' + a.key).toContain(a.key);
        }
  });
});
