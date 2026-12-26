import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { CommandOverview } from '../../core/command-api';
import type { Source, Centres, Stock, AdvisoryCoverage } from '../../core/command-overview';
import { CommandOverviewPanel } from './command-overview';
const stamp = '2026-10-22T12:00:00Z';
const times = () => ({ oldest_source_updated_at: stamp, newest_source_updated_at: stamp, earliest_source_expires_at: null });
const envelope = <T>(data: T, kind: string): Source<T> => ({
  status: 'available',
  checked_at: stamp,
  scope: { kind, event_association: 'not_available' },
  complete: true,
  reasons: [],
  can_drilldown: true,
  data,
});
function overview(): CommandOverview {
  return {
    contract: 'command-operational-overview-v1',
    checked_at: stamp,
    active_incidents: 2,
    affected_barangays: 1,
    command_counts_complete: true,
    command_counts_reasons: [],
    phases: { responding: 2 },
    scope: { office_ids: null, barangay_ids: [], event_ids: null },
    resources: null,
    dependencies: [],
    centres: envelope<Centres>(
      {
        assigned_centres: 2,
        evaluated_centres: 2,
        current_approved_centres: 1,
        reported_open_centres: 2,
        comparable_centres: 1,
        unknown_centres: 1,
        recorded_present_people: 3,
        recorded_reserved_people: 2,
        approved_capacity_people: 20,
        capacity_residual_people: 15,
        excluded: [{ centre_id: 'other', label: 'Synthetic unknown center', reasons: ['Opening unavailable'] }],
        source_times: times(),
      },
      'assigned_visible_readiness_centres',
    ),
    stock: envelope<Stock>(
      {
        scoped_warehouses: 1,
        evaluated_warehouses: 1,
        evaluated_lots: 1,
        groups: [
          {
            warehouse_id: 'w',
            warehouse_label: 'Synthetic warehouse',
            item_id: 'rice',
            item_label: 'Synthetic rice',
            unit_code: 'kg',
            precision: 3,
            lot_count: 1,
            known_opening_lots: 1,
            unknown_opening_lots: 0,
            on_hand: '10.000',
            reserved: '2.000',
            quarantined: '1.000',
            ledger_unheld: '7.000',
            lots: [
              {
                lot_id: 'lot',
                lot_code: 'Synthetic lot',
                opening_known: true,
                expiry_kind: 'not_applicable',
                expires_on: null,
                expired: false,
                unit_matches_current_item: true,
                references_active: true,
                low_buffer: '0.000',
                low_stock: false,
                reasons: [],
                on_hand: '10.000',
                reserved: '2.000',
                quarantined: '1.000',
                ledger_unheld: '7.000',
              },
            ],
          },
        ],
        source_times: times(),
      },
      'assigned_visible_stock_warehouses',
    ),
    advisory_coverage: envelope<AdvisoryCoverage>(
      {
        visible_canonical_communities: 4,
        current_canonical_communities: 3,
        current_published_advisories: 2,
        current_municipality_public_advisories: 1,
        targeted_current_communities: 2,
        untargeted_current_communities: 1,
        unknown_source_communities: 1,
        source_times: times(),
      },
      'visible_canonical_communities',
    ),
  };
}
async function setup(o = overview()) {
  TestBed.configureTestingModule({ imports: [CommandOverviewPanel], providers: [provideRouter([])] });
  const f = TestBed.createComponent(CommandOverviewPanel);
  f.componentRef.setInput('overview', o);
  f.detectChanges();
  await f.whenStable();
  return { f, p: f.componentInstance, section: (id: string) => f.nativeElement.querySelector('#' + id).closest('section') as HTMLElement };
}
describe('staff operational overview semantics', () => {
  it('preserves exact ledger strings and distinct denominators without inventing issuable or resident coverage', async () => {
    const { f, section } = await setup();
    expect(section('stock-title').textContent).toContain('7.000');
    expect(section('stock-title').textContent).toContain('opening stock known for 1 of 1 batches');
    expect(section('stock-title').textContent).toContain('Free to release');
    // 25 Dec 2026: true whether the server counts the centers assigned to the person or every center they oversee.
    expect(section('centres-title').textContent).toContain('Centers you can see');
    // Ella, 22 Dec 2026: stock kept back is never shown, even when the server reports some.
    expect(section('stock-title').textContent).not.toMatch(/quarantin|set aside|set-aside/i);
    // UI review FE-06: none of the developer words are left.
    for (const old of [
      'Ledger unheld',
      'Known-opening subset',
      'Comparable capacity sources',
      'Capacity residual',
      'Without community-targeted',
    ])
      expect(f.nativeElement.textContent).not.toContain(old);
    expect(section('centres-title').textContent).toContain('1 center has figures that can be added together');
    expect(section('advisories-title').textContent).toContain('Municipality-wide');
    expect(section('advisories-title').textContent).not.toContain('does not mark every community as covered');
    expect(f.nativeElement.textContent).not.toContain('%');
  });
  it('displays complete zero reads while leaving an absent comparable capacity unknown', async () => {
    const o = overview();
    o.active_incidents = 0;
    o.affected_barangays = 0;
    Object.assign(o.centres!.data!, {
      assigned_centres: 0,
      evaluated_centres: 0,
      current_approved_centres: 0,
      reported_open_centres: 0,
      comparable_centres: 0,
      unknown_centres: 0,
      recorded_present_people: null,
      recorded_reserved_people: null,
      approved_capacity_people: null,
      capacity_residual_people: null,
      excluded: [],
    });
    const { p, section } = await setup(o);
    expect(p.countsCurrent()).toBe(true);
    expect(p.value(0)).toBe('0');
    expect(section('centres-title').textContent).toContain('0 of 0 centers checked');
    // UI review FE-06: an unknown figure is a dash with "Not reported yet", never "Unavailable" in display type.
    expect(section('centres-title').querySelector('.metrics dd.nr')!.textContent).toBe('—Not reported yet');
    expect(section('centres-title').querySelector('.metrics')!.textContent).not.toContain('Unavailable');
  });
  it('clears earlier source data and drill-down when that source becomes denied', async () => {
    const { f, p, section } = await setup();
    const denied = overview();
    denied.centres = {
      status: 'denied',
      checked_at: stamp,
      scope: null,
      complete: false,
      reasons: ['Current centre-readiness access required'],
      can_drilldown: false,
      data: null,
    };
    f.componentRef.setInput('overview', denied);
    f.detectChanges();
    expect(p.centres()?.data).toBeNull();
    expect(section('centres-title').textContent).toContain('Access required');
    expect(section('centres-title').textContent).not.toContain('People checked in');
    expect(section('centres-title').querySelector('a')).toBeNull();
    expect(p.stock()?.data?.groups[0].ledger_unheld).toBe('7.000');
  });
  it('rejects denied envelopes carrying data and negative residuals instead of rendering hidden or clamped counts', async () => {
    const o = overview();
    o.centres!.status = 'denied';
    const { f, p } = await setup(o);
    expect(p.centres()).toBeNull();
    const negative = overview();
    negative.centres!.data!.capacity_residual_people = -1;
    f.componentRef.setInput('overview', negative);
    f.detectChanges();
    expect(p.centres()).toBeNull();
  });
  it('keeps partial reasons visible and hides incomplete incident totals', async () => {
    const o = overview();
    o.command_counts_complete = false;
    o.command_counts_reasons = ['Complete case aggregation unavailable'];
    o.stock!.status = 'partial';
    o.stock!.complete = false;
    o.stock!.reasons = ['OVERVIEW_STOCK_LOCAL_LIMIT'];
    const { p, section } = await setup(o);
    expect(p.countsCurrent()).toBe(false);
    expect(section('stock-title').textContent).toContain('Partly available');
    expect(section('stock-title').textContent).toContain(
      'Too many batches to add up here. Open Inventory under Relief & logistics instead.',
    );
    expect(p.stock()?.data?.groups[0].ledger_unheld).toBe('7.000');
  });
  it('does not turn a legacy null projection or malformed quantity into zero', async () => {
    const o = overview();
    delete o.contract;
    const { f, p } = await setup(o);
    expect(p.centres()).toBeNull();
    expect(p.stock()).toBeNull();
    const bad = overview();
    bad.stock!.data!.groups[0].ledger_unheld = 'NaN';
    f.componentRef.setInput('overview', bad);
    f.detectChanges();
    expect(p.stock()).toBeNull();
    expect(p.advisories()?.data?.targeted_current_communities).toBe(2);
  });
  it('contains malformed nested records within their source while other valid sources remain rendered', async () => {
    const o = overview();
    o.stock!.data!.groups = [null] as unknown as Stock['groups'];
    const { f, p, section } = await setup(o);
    expect(p.stock()).toBeNull();
    expect(section('centres-title').textContent).toContain('People checked in');
    expect(section('advisories-title').textContent).toContain('Communities targeted');
    const badLot = overview();
    badLot.stock!.data!.groups[0].lots = [null] as unknown as Stock['groups'][number]['lots'];
    f.componentRef.setInput('overview', badLot);
    expect(() => f.detectChanges()).not.toThrow();
    expect(p.stock()).toBeNull();
    expect(p.centres()?.data?.recorded_present_people).toBe(3);
    const badCentre = overview();
    badCentre.centres!.data!.excluded = [null] as unknown as Centres['excluded'];
    f.componentRef.setInput('overview', badCentre);
    expect(() => f.detectChanges()).not.toThrow();
    expect(p.centres()).toBeNull();
    expect(section('stock-title').textContent).toContain('7.000');
    expect(section('advisories-title').textContent).toContain('Communities targeted');
    const badScope = overview();
    badScope.stock!.scope = { kind: 42, event_association: 'not_available' } as unknown as NonNullable<Source<Stock>['scope']>;
    f.componentRef.setInput('overview', badScope);
    expect(() => f.detectChanges()).not.toThrow();
    expect(p.stock()).toBeNull();
  });

  it('shows plain source explanations and a generic unknown-code fallback without guessing facts', async () => {
    const o = overview();
    o.command_counts_reasons = ['COMMAND_ACTIVE_LOCAL_LIMIT'];
    o.centres!.reasons = ['READINESS_CONFIGURATION_REQUIRED', 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED'];
    o.centres!.data!.excluded[0].reasons = ['READINESS_CONFIGURATION_REQUIRED'];
    o.stock!.reasons = ['OPENING_UNKNOWN', 'EXPIRY_UNKNOWN'];
    o.stock!.data!.groups[0].lots[0].reasons = ['UNKNOWN_NEW_REASON'];
    o.advisory_coverage!.reasons = ['COMMUNITY_SOURCE_UNAVAILABLE_OR_EXPIRED'];
    const { f, p, section } = await setup(o);
    expect(section('centres-title').textContent).toContain('A center’s setup is not finished');
    expect(section('stock-title').textContent).toContain('A batch has no starting count, so it is not in these totals.');
    expect(section('advisories-title').textContent).toContain('Some audience lists are out of date, so they are not counted here.');
    for (const code of [
      'COMMAND_ACTIVE_LOCAL_LIMIT',
      'READINESS_CONFIGURATION_REQUIRED',
      'EXPLICIT_MDRRMO_APPROVAL_REQUIRED',
      'OPENING_UNKNOWN',
      'EXPIRY_UNKNOWN',
      'COMMUNITY_SOURCE_UNAVAILABLE_OR_EXPIRED',
      'UNKNOWN_NEW_REASON',
    ])
      expect(f.nativeElement.textContent).not.toContain(code);
    for (const unknown of ['UNKNOWN_NEW_REASON', 'constructor', '__proto__'])
      expect(p.reasonText(unknown)).toBe('Some of these figures could not be checked. Open the page itself to see them.');
  });
  it('25 Dec 2026: the yellow notes say what is wrong and what to do, with no office words', async () => {
    const o = overview();
    o.centres!.reasons = ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'];
    o.stock!.reasons = ['EXPIRED', 'EXPIRY_UNKNOWN'];
    o.advisory_coverage = {
      status: 'denied',
      checked_at: stamp,
      scope: null,
      complete: false,
      reasons: ['ALERT_OFFICE_UNASSIGNED'],
      can_drilldown: false,
      data: null,
    };
    o.dependencies = ['Resource aggregate unavailable: empty office scope or local500-resource/13500-area limit'];
    const { f, section } = await setup(o);
    const notes = (id: string) => Array.from(section(id).querySelectorAll('.note.warn')).map((n) => n.textContent);
    expect(notes('centres-title')).toEqual(['A center’s readiness is not approved yet.']);
    expect(notes('stock-title')).toEqual([
      'A batch has expired. Don’t give it out. It is still counted in these totals.',
      'A batch has no expiry date on record. Check it before giving it out.',
    ]);
    expect(notes('advisories-title')).toEqual(['Your access doesn’t include this.']);
    expect(section('overview-title').querySelector('details p')!.textContent).toContain('Open Resources to see them.');
    // An older or broken answer has no figures from the other pages.
    delete o.contract;
    f.componentRef.setInput('overview', { ...o });
    f.detectChanges();
    expect(notes('overview-title')).toEqual([
      'Centers, relief stock and advisories can’t be read now. Incidents and response resources are still shown below.',
    ]);
    expect(f.nativeElement.textContent).not.toMatch(/Cross-module|monitoring|aggregate|ledger|\blot\b|eligibility|evaluation limit/i);
  });

  it('25 Dec 2026: a center left out says why in Center readiness’s words, each sentence once', async () => {
    const over = 'More people are present or expected than the center’s person limit. Check the counts or the limit.';
    const o = overview();
    o.centres!.status = 'partial';
    o.centres!.complete = false;
    o.centres!.reasons = [
      'CENTRE_OVER_CAPACITY',
      'APPROVED_MATERIAL_CHANGED',
      'EXPLICIT_MDRRMO_APPROVAL_REQUIRED',
      'FUTURE_CODE',
      'ANOTHER_FUTURE_CODE',
    ];
    o.centres!.data!.excluded = [
      { centre_id: 'a', label: 'Sample school', reasons: ['CENTRE_OVER_CAPACITY', 'CENTRE_OVER_CAPACITY'] },
      { centre_id: 'b', label: 'Sample covered court', reasons: ['APPROVED_MATERIAL_CHANGED'] },
    ];
    const { section } = await setup(o);
    const card = section('centres-title');
    expect(Array.from(card.querySelectorAll('.note.warn')).map((n) => n.textContent)).toEqual([
      over,
      'A center changed after it was approved, so it has to be approved again.',
      'A center’s readiness is not approved yet.',
      // Codes no page has words for are said once, and never shown.
      'Readiness could not be confirmed. Review the source and current center details before you continue.',
    ]);
    const details = Array.from(card.querySelectorAll('details p')).map((p) => p.textContent);
    expect(details).toContain('Sample school: ' + over);
    expect(details).toContain('Sample covered court: A center changed after it was approved, so it has to be approved again.');
    expect(card.textContent).not.toContain('could not be checked');
  });
  it('25 Dec 2026: someone with no office assigned is told who can assign one', async () => {
    const o = overview();
    o.dependencies = ['Resource aggregate unavailable: empty office scope or local500-resource/13500-area limit'];
    const { section } = await setup(o);
    expect(section('overview-title').querySelector('details p')!.textContent).toContain(
      'Open Resources to see them. If it is empty, ask an administrator to assign an office to you.',
    );
  });

  it('marks each phase count that rose since the person looked, and nothing without a baseline (P1-PRE-05)', async () => {
    const o = overview();
    o.phases = { received: 3, responding: 2 };
    const { f, p } = await setup(o);
    expect(p.rise('received')).toBe(0);
    expect(f.nativeElement.textContent).not.toContain('when you looked');
    // Look check P2 (25 Dec 2026): the line that explains the + is there only with a +.
    expect(f.nativeElement.querySelector('.ohint')).toBeNull();
    f.componentRef.setInput('seen', { received: 3, responding: 2 });
    f.detectChanges();
    expect(f.nativeElement.querySelector('.ohint')).toBeNull();
    f.componentRef.setInput('seen', { received: 1, responding: 2 });
    f.detectChanges();
    expect(p.rise('received')).toBe(2);
    expect(p.rise('responding')).toBe(0);
    expect(f.nativeElement.textContent).toMatch(/Received\s*3\s*\+2 more in this phase than when you looked/);
    expect(f.nativeElement.querySelector('.ohint').textContent).toBe('The + shows how many more than when you last looked');
    expect(f.nativeElement.textContent).not.toMatch(/Responding\s*2\s*\+/);
  });

  it('Round 5 board 39 A: each source is an equal card with large figures, a Details fold and its Open link', async () => {
    const o = overview();
    o.resources = {
      team: { records: 2, total_units: 3, allocated_units: 1, available_units: 2, unavailable_units: 0, unknown_units: 0 },
    } as unknown as CommandOverview['resources'];
    const { f, section } = await setup(o);
    const cards = Array.from(f.nativeElement.querySelectorAll('.overview-grid > section.src')) as HTMLElement[];
    expect(cards.map((c) => c.querySelector('h2')!.textContent!.trim())).toEqual([
      'Response resources',
      'Evacuation centers',
      'Relief stock',
      'Published advisories',
    ]);
    // Every card ends with Details and its Open link, which still names where it goes.
    expect(cards.map((c) => c.querySelector('.sfoot details summary')!.textContent)).toEqual(['Details', 'Details', 'Details', 'Details']);
    expect(cards.map((c) => c.querySelector('.sfoot a')!.textContent)).toEqual([
      'Open Resources',
      'Open Center readiness',
      'Open Inventory',
      'Open Advisories',
    ]);
    // The state chip sits on each source that has one.
    expect(cards.slice(1).map((c) => c.querySelector('.source-state')!.textContent)).toEqual(['Up to date', 'Up to date', 'Up to date']);
    // Resources: units and assigned on the card, records, free, out and unknown in Details.
    const res = section('resources-title');
    expect(Array.from(res.querySelectorAll('.rmini tbody td')).map((t) => t.textContent)).toEqual(['3', '1']);
    expect(res.querySelector('.sfoot details .rtable')!.textContent).toMatch(/Teams\s*2 · 3 units\s*1\s*2\s*0\s*0/);
    // Today's sentences now sit in each card's Details.
    expect(section('centres-title').querySelector('.sfoot details')!.textContent).toContain('Synthetic unknown center');
    expect(section('stock-title').querySelector('.sfoot details')!.textContent).toContain('Synthetic lot');
    expect(section('advisories-title').querySelector('.sfoot details')!.textContent).toContain('Barangays: 3 with current data');
  });
});
