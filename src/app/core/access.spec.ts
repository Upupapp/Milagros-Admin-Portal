import {
  CHAT_REPLY_ACTIONS,
  PEOPLE,
  Person,
  can,
  canManageChats,
  canOpenChats,
  canOpenRequest,
  canOpenSub,
  canReadChat,
  canReadIncidentChat,
  canRecordPayment,
  canOpenTab,
  canReplyChat,
  canReplyIncidentChat,
  itemsOf,
  toggleAction,
  visibleBarangays,
} from './access';
import { TABS, tabByKey } from './nav';
import { roleByKey } from './roles';

const by = (id: string) => PEOPLE.find((p) => p.id === id)!;

describe('access model', () => {
  it('has 14 tabs in 5 clusters and 61 sub functions including household support', () => {
    expect(TABS).toHaveLength(14);
    expect(new Set(TABS.map((t) => t.cluster)).size).toBe(5);
    expect(TABS.reduce((n, t) => n + t.subs.length, 0)).toBe(61);
  });

  it('lets the Super Admin open and do everything', () => {
    const sa = by('sa');
    for (const tab of TABS) {
      expect(canOpenTab(sa, tab.key)).toBe(true);
      for (const sub of tab.subs) expect(canOpenSub(sa, tab.key, sub.slug)).toBe(true);
    }
    expect(can(sa, 'dokyu', 'Cedula', 'Release')).toBe(true);
    expect(visibleBarangays(sa)).toBeNull();
  });

  it('grants per tab, then per sub function, then per item and action', () => {
    const p = by('mswdo2');
    expect(
      TABS.filter((t) => canOpenTab(p, t.key))
        .map((t) => t.key)
        .sort(),
    ).toEqual(['dashboard', 'dokyu', 'residents', 'tulong']);
    expect(canOpenSub(p, 'tulong', 'applications')).toBe(true);
    expect(canOpenSub(p, 'tulong', 'payouts')).toBe(false);
    expect(can(p, 'tulong', 'Medical AICS', 'Approve')).toBe(true);
    expect(can(p, 'tulong', 'Medical AICS', 'Release')).toBe(false);
    expect(can(p, 'tulong', 'Food AICS', 'View')).toBe(false);
    // FE-19 (owner, 17 Nov 2026): MSWDO staff process the two certified copies. FE-26 (owner, 18 Nov 2026): for now
    // anyone in the MSWDO approves them too (head only later, PENDING.md).
    expect(can(p, 'dokyu', 'Live Birth copy', 'Process')).toBe(true);
    expect(can(p, 'dokyu', 'Death Certificate copy', 'Release')).toBe(true);
    expect(can(p, 'dokyu', 'Death Certificate copy', 'Approve')).toBe(true);
    expect(can(p, 'dokyu', 'Indigency', 'View')).toBe(false);
  });

  it('FE-19: the MSWDO roles work the two Dokyu certified copies; FE-26: for now head and staff approve', () => {
    const copies = ['Live Birth copy', 'Death Certificate copy'];
    const head = roleByKey('mswdo')!.grant['dokyu'];
    const staff = roleByKey('mswdo-staff')!.grant['dokyu'];
    expect(Object.keys(head.items).sort()).toEqual(['Death Certificate copy', 'Live Birth copy', 'Senior Citizen ID']);
    expect(head.subs).toEqual(['request-queue', 'release-and-pickup']);
    for (const item of copies) {
      expect(head.items[item], item).toEqual(['View', 'Process', 'Approve', 'Release']);
      // FE-26 (owner, 18 Nov 2026): "anyone can approve for now, but it should be head only later" (PENDING.md).
      expect(staff.items[item], item).toEqual(['View', 'Process', 'Approve', 'Release']);
      // The Civil Registrar stays the issuing office and keeps them.
      expect(roleByKey('civil-registrar')!.grant['dokyu'].items[item], item).toEqual(['View', 'Process', 'Approve', 'Release']);
    }
    // The sample MSWDO Head holds exactly the head's role, over the whole LGU.
    const sample = by('mswdo-head');
    expect(sample.roleKey).toBe('mswdo');
    expect(sample.scope).toBe('lgu');
    expect(sample.tabs).toEqual(roleByKey('mswdo')!.grant);
    for (const item of copies) expect(can(sample, 'dokyu', item, 'Approve'), item).toBe(true);
  });

  it('FE-22 (MDRRMO role, approved by the owner, 19 Nov 2026): the sample MDRRMO Head and MDRRMO Staff 1 hold exactly their roles, LGU-wide', () => {
    const head = by('mdrrmo-head'),
      staff = by('mdrrmo1');
    expect(head.roleKey).toBe('mdrrmo');
    expect(staff.roleKey).toBe('mdrrmo-staff');
    expect(head.scope).toBe('lgu');
    expect(staff.scope).toBe('lgu');
    expect(head.tabs).toEqual(roleByKey('mdrrmo')!.grant);
    expect(staff.tabs).toEqual(roleByKey('mdrrmo-staff')!.grant);
    expect(can(head, 'sakuna', 'Command & response', 'Close')).toBe(true);
    expect(can(staff, 'sakuna', 'Command & response', 'Close')).toBe(false);
    expect(can(staff, 'sakuna', 'Command & response', 'Dispatch')).toBe(true);
    expect(can(head, 'sakuna', 'Advisories & alerts', 'Approve advisory')).toBe(true);
    expect(can(staff, 'sakuna', 'Advisories & alerts', 'Approve advisory')).toBe(false);
    expect(can(staff, 'sakuna', 'Advisories & alerts', 'Edit advisory')).toBe(true);
  });

  it('owner, 15 Dec 2026: the MDRRMO opens every Sakuna page; the head holds every action, the staff all but the deciding ones', () => {
    const head = by('mdrrmo-head'),
      staff = by('mdrrmo1');
    const pages = [
      'barangay-preparedness',
      'evacuee-monitoring',
      'relief-and-logistics',
      'damage-and-needs',
      'reports-and-executive',
      'centre-configuration',
      'evacuation-planning',
      'centre-administrative-review',
    ];
    for (const p of [head, staff]) for (const s of pages) expect(canOpenSub(p, 'sakuna', s), p.id + ' ' + s).toBe(true);
    // The sample tools are not Sakuna work.
    for (const s of ['synthetic-arrival', 'synthetic-checkout']) expect(canOpenSub(head, 'sakuna', s), s).toBe(false);
    const work: [string, string][] = [
      ['Damage & needs', 'Edit assessment'],
      ['Damage & needs', 'Submit assessment'],
      ['Relief & logistics', 'Request relief'],
      ['Relief & logistics', 'Release relief'],
      ['Evacuee monitoring', 'Register evacuees'],
      ['Reports & executive', 'Generate reports'],
      ['Reports & executive', 'Import records'],
      ['Centre configuration', 'Edit configuration inventory'],
      ['Centre configuration', 'Record configuration evidence'],
      ['Evacuation planning', 'Compare evacuation plans'],
      ['Centre administrative review', 'Submit administrative review'],
    ];
    for (const [item, a] of work) {
      expect(can(head, 'sakuna', item, a), 'head ' + a).toBe(true);
      expect(can(staff, 'sakuna', item, a), 'staff ' + a).toBe(true);
    }
    const deciding: [string, string][] = [
      ['Damage & needs', 'Validate assessment'],
      ['Damage & needs', 'Consolidate assessments'],
      ['Relief & logistics', 'Approve relief'],
      ['Reports & executive', 'Manage disasters'],
      ['Reports & executive', 'Close improvements'],
      ['Centre administrative review', 'Decide administrative review'],
      ['Centre administrative review', 'Revoke administrative review'],
      ['Centre readiness', 'Approve centre readiness'],
      ['Centre profiles', 'Share centre profiles'],
    ];
    for (const [item, a] of deciding) {
      expect(can(head, 'sakuna', item, a), 'head ' + a).toBe(true);
      expect(can(staff, 'sakuna', item, a), 'staff ' + a).toBe(false);
    }
    // No other role gains Damage & needs work.
    for (const r of ['mayor', 'administrator', 'mswdo', 'engineer', 'health'])
      expect(roleByKey(r)!.grant['sakuna']?.items['Damage & needs']?.filter((a) => a !== 'View') ?? [], r).toEqual([]);
  });

  it('FE-26 (owner, 18 Nov 2026): the MIO, head and staff, replies to and closes problem reports; MSWDO staff approve for now', () => {
    for (const key of ['information', 'information-staff']) {
      const g = roleByKey(key)!.grant['support'];
      expect(g.subs, key).toEqual(['problem-reports', 'help-and-faq']);
      expect(g.items['Problem reports'], key).toEqual(['View', 'Reply', 'Close']);
      // Close is a problem-report action only: Help & FAQ keeps View and Reply.
      expect(g.items['Help & FAQ'], key).toEqual(['View', 'Reply']);
    }
    // The MIO staff still do not publish.
    expect(roleByKey('information-staff')!.grant['balita'].items['Balita posts']).toEqual(['View', 'Write']);
    // MSWDO staff approve and reject Tulong and Dokyu; nothing else changes for them, and other offices' staff still do not.
    const mswdo = roleByKey('mswdo-staff')!.grant;
    for (const tab of ['tulong', 'dokyu'])
      for (const [item, actions] of Object.entries(mswdo[tab].items))
        expect(actions, item).toEqual(['View', 'Process', 'Approve', 'Release']);
    expect(roleByKey('civil-registrar-staff')!.grant['dokyu'].items['Live Birth copy']).toEqual(['View', 'Process', 'Release']);
    expect(roleByKey('pdao-staff')!.grant['tulong'].items['PWD Registration']).toEqual(['View', 'Process', 'Release']);
  });

  it('limits a barangay-scoped person to their barangays, except on LGU-only tabs', () => {
    const p = by('mswdo2');
    expect(visibleBarangays(p, tabByKey('tulong'))).toEqual(['Tawad', 'Bacolod']);
    expect(visibleBarangays(p, tabByKey('app-content'))).toBeNull();
    expect(visibleBarangays(by('editor1'), tabByKey('balita'))).toBeNull();
  });

  it('keeps the view-only role out of Access control and without write actions', () => {
    const p = by('viewer');
    expect(canOpenTab(p, 'access')).toBe(false);
    expect(can(p, 'dokyu', 'Cedula', 'View')).toBe(true);
    expect(can(p, 'dokyu', 'Cedula', 'Approve')).toBe(false);
  });

  it('makes any action imply View, and removing View remove the rest', () => {
    expect(toggleAction([], 'Approve').sort()).toEqual(['Approve', 'View']);
    expect(toggleAction(['View', 'Approve'], 'Approve')).toEqual(['View']);
    expect(toggleAction(['View', 'Process', 'Approve'], 'View')).toEqual([]);
  });

  it('names the 21 Dokyu items (the 20 kept with their history, plus the Death Certificate), 11 Tulong programs (ERPAT added in v1.1.5) and 15 IDs as grantable items', () => {
    expect(itemsOf(tabByKey('dokyu')!)).toHaveLength(21);
    expect(itemsOf(tabByKey('dokyu')!)).toContain('Death Certificate copy');
    expect(itemsOf(tabByKey('tulong')!)).toHaveLength(11);
    expect(itemsOf(tabByKey('tulong')!)).toContain('ERPAT');
    expect(itemsOf(tabByKey('digital-id')!)).toHaveLength(15);
    expect(itemsOf(tabByKey('payments')!)).toEqual(['Transactions', 'Payment methods', 'Reconciliation']);
  });

  it('lets only the cashier roles record counter payments, as the server does (v1.1.6, E2E2-02)', () => {
    const as = (roleKey: string, scope: Person['scope'] = 'lgu', grants: Person['tabs'] = {}): Person => ({
      ...by('editor1'),
      roleKey,
      scope,
      tabs: grants,
    });
    expect(canRecordPayment(by('sa'))).toBe(true);
    // Grants do not make a cashier: Process on the item or Reconcile on Payments is not enough.
    expect(
      canRecordPayment(
        as('information-staff', 'lgu', { payments: { subs: ['transactions'], items: { Transactions: ['View', 'Reconcile'] } } }),
      ),
    ).toBe(false);
    expect(
      canRecordPayment(
        as('barangay-secretary', ['Tawad'], { dokyu: { subs: ['request-queue'], items: { 'Barangay Clearance': ['View', 'Process'] } } }),
        { handledBy: 'barangay', barangay: 'Tawad' },
      ),
    ).toBe(false);
    expect(canRecordPayment(as('punong-barangay', ['Tawad']), { handledBy: 'barangay', barangay: 'Tawad' })).toBe(false);
    // The Treasurer roles are cashiers.
    expect(canRecordPayment(as('treasurer'), { handledBy: 'lgu', barangay: 'Bacolod' })).toBe(true);
    expect(canRecordPayment(as('treasurer-staff'), { handledBy: 'barangay', barangay: 'Tawad' })).toBe(true);
    // A Barangay Treasurer takes barangay fees in their own barangays only (WRONG_LEVEL, OUT_OF_SCOPE).
    expect(canRecordPayment(as('barangay-treasurer', ['Tawad']), { handledBy: 'barangay', barangay: 'Tawad' })).toBe(true);
    expect(canRecordPayment(as('barangay-treasurer', ['Tawad']), { handledBy: 'lgu', barangay: 'Tawad' })).toBe(false);
    expect(canRecordPayment(as('barangay-treasurer', ['Tawad']), { handledBy: 'barangay', barangay: 'Bacolod' })).toBe(false);
    // A fee whose level is not known is not offered to a Barangay Treasurer (the server would answer WRONG_LEVEL for a municipal one).
    expect(canRecordPayment(as('barangay-treasurer', ['Tawad']), { barangay: 'Tawad' })).toBe(false);
    expect(canRecordPayment(as('barangay-treasurer', ['Tawad']), { handledBy: 'municipal', barangay: 'Tawad' })).toBe(false);
  });

  describe('request chat (FE-12)', () => {
    it('adds no grantable action: the chat follows the request, and its working actions answer it (BE-10)', () => {
      expect(tabByKey('dokyu')!.actions).toEqual(['View', 'Process', 'Approve', 'Release']);
      // Historical imports (Kim, 20 Nov 2026): Tulong's one more action brings in past records from a file; it answers no chat.
      expect(tabByKey('tulong')!.actions).toEqual(['View', 'Process', 'Approve', 'Release', 'Import past records']);
      expect([...CHAT_REPLY_ACTIONS]).toEqual(['Process', 'Approve', 'Release']);
    });

    it('reads a chat with View on the request, replies with a working action on its item', () => {
      const mswdo = by('mswdo2');
      expect(canOpenChats(mswdo)).toBe(true);
      expect(canReplyChat(mswdo, 'tulong', 'Burial AICS')).toBe(true);
      // FE-19: Process on the Live Birth copy, so they answer its chat; nothing on Indigency, so not even read.
      expect(canReplyChat(mswdo, 'dokyu', 'Live Birth copy')).toBe(true);
      expect(canReadChat(mswdo, 'dokyu', 'Indigency')).toBe(false);
      // View only: the chat is read only.
      expect(canReadChat(by('viewer'), 'dokyu', 'Death Certificate copy')).toBe(true);
      expect(canReplyChat(by('viewer'), 'dokyu', 'Death Certificate copy')).toBe(false);
      expect(canReadChat(mswdo, 'tulong', 'Food AICS')).toBe(false);
      const viewer = by('viewer');
      expect(canReadChat(viewer, 'tulong', 'Burial AICS')).toBe(true);
      expect(canReplyChat(viewer, 'tulong', 'Burial AICS')).toBe(false);
      expect(canOpenChats(by('editor1'))).toBe(false);
      // A Barangay Secretary answers the barangay documents (Process, Release), not a municipal service seen from the barangay.
      expect(canReplyChat(by('tawad1'), 'dokyu', 'Barangay Clearance')).toBe(true);
      expect(canReplyChat(by('tawad1'), 'dokyu', 'Barangay Clearance', true)).toBe(false);
    });

    it('offers chat settings to people who work some item; the Super Admin always', () => {
      for (const id of ['sa', 'mswdo2', 'mswdo-head', 'tawad1']) expect(canManageChats(by(id)), id).toBe(true);
      for (const id of ['viewer', 'editor1']) expect(canManageChats(by(id)), id).toBe(false);
      const viewOnly: Person = { ...by('mswdo2'), tabs: { tulong: { subs: ['applications'], items: { 'Burial AICS': ['View'] } } } };
      expect(canManageChats(viewOnly)).toBe(false);
    });
    describe('incident report chat (owner, 23 Nov 2026)', () => {
      const viewOnly: Person = {
        ...by('mdrrmo1'),
        tabs: { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } },
      };

      it('reads with View on Command & response and answers with Respond; the item is ignored', () => {
        for (const id of ['mdrrmo1', 'mdrrmo-head', 'sa']) {
          expect(canReadIncidentChat(by(id)), id).toBe(true);
          expect(canReplyIncidentChat(by(id)), id).toBe(true);
          expect(canReplyChat(by(id), 'incident', 'anything'), id).toBe(true);
        }
        expect(canReadChat(viewOnly, 'incident', '')).toBe(true);
        expect(canReplyChat(viewOnly, 'incident', '')).toBe(false);
        // The auditor views every Sakuna sub function: reads, never answers.
        expect(canReadIncidentChat(by('viewer'))).toBe(true);
        expect(canReplyIncidentChat(by('viewer'))).toBe(false);
        // No Command & response: no incident chat, whatever else the person works.
        for (const id of ['mswdo2', 'tawad1', 'editor1']) expect(canReadChat(by(id), 'incident', ''), id).toBe(false);
        // The sub function without View, or View without the sub function, reads nothing.
        expect(canReadIncidentChat({ ...viewOnly, tabs: { sakuna: { subs: ['command-and-response'], items: {} } } })).toBe(false);
        expect(
          canReadIncidentChat({ ...viewOnly, tabs: { sakuna: { subs: [], items: { 'Command & response': ['View', 'Respond'] } } } }),
        ).toBe(false);
        // An incident report is not a request page.
        expect(canOpenRequest(by('sa'), 'incident', '')).toBe(false);
      });

      it('opens the chat inbox and chat settings for the MDRRMO only where the build has incident chat (API builds)', () => {
        for (const id of ['mdrrmo1', 'mdrrmo-head']) {
          expect(canOpenChats(by(id)), id).toBe(false);
          expect(canOpenChats(by(id), true), id).toBe(true);
          expect(canManageChats(by(id)), id).toBe(false);
          expect(canManageChats(by(id), true), id).toBe(true);
        }
        expect(canOpenChats(viewOnly, true)).toBe(true);
        expect(canManageChats(viewOnly, true)).toBe(false);
        expect(canOpenChats(by('editor1'), true)).toBe(false);
        expect(canManageChats(by('viewer'), true)).toBe(false);
      });
    });
  });
});
