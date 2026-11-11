/** Provisional local-only S06-C protocol. No HTTP or accepted S06-A adapter. */
export type CheckoutRootKind =
  'checkout_draft_create' | 'checkout_draft_edit' | 'checkout_observe' | 'checkout';
export type CheckoutKind = CheckoutRootKind | 'checkout_fence';
export const checkoutKinds: CheckoutKind[] = [
  'checkout_draft_create',
  'checkout_draft_edit',
  'checkout_observe',
  'checkout',
  'checkout_fence',
];
export type ExitScenario =
  | 'ready'
  | 'admission_expired'
  | 'admission_revoked'
  | 'room_archived'
  | 'capacity_zero'
  | 'support_unknown'
  | 'needs_missing'
  | 'mapping_unknown'
  | 'baseline_drift'
  | 'active_hold'
  | 'in_transit'
  | 'exit_policy_expired'
  | 'exit_policy_revoked'
  | 'exit_policy_missing'
  | 'recover_revoked';
export type ExitDelivery = 'deliver' | 'lose_after_commit' | 'drop_before_forward' | 'delay';
export interface ExitDetails {
  destinationStatus: 'stated' | 'unknown' | 'refused';
  destination: string;
  followUpStatus: 'stated' | 'unknown' | 'refused';
  followUp: string;
}
export interface ExitSelection extends ExitDetails {
  members: string[];
  room: string;
}
export interface ExitDraft extends ExitSelection {
  id: string;
  version: number;
  selectionRevision: number;
  aggregateVersion: number;
  counterVersion: number;
  needsRevision: number;
  policyRevision: number;
  consumed: boolean;
  observation: {
    id: string;
    actor: string;
    purpose: 'synthetic_checkout_departure';
    expires: number;
    selectionRevision: number;
  } | null;
}
export interface ExitMember {
  id: string;
  label: string;
  state: 'present' | 'departed' | 'in_transit';
  room: string | null;
  family: string;
}
export interface ExitCommand {
  uuid: string;
  kind: CheckoutKind;
  actor: string;
  aggregate: string;
  expectedAggregate: number;
  expectedCounter: number;
  draftId: string | null;
  expectedDraft: number | null;
  selection?: ExitSelection;
  observed?: boolean;
  target?: { uuid: string; kind: CheckoutKind };
}
export interface ExitRef {
  uuid: string;
  kind: CheckoutKind;
  target?: { uuid: string; kind: CheckoutKind };
}
export interface ExitMarker {
  version: 1;
  api: string;
  actor: string;
  aggregate: string;
  root: ExitRef;
  fences: ExitRef[];
}
export interface ExitView {
  exitPolicy: {
    id: string;
    purpose: 'synthetic_checkout_departure';
    starts: number;
    expires: number;
    grantedActor: string;
    available: boolean;
  };
  api: string;
  aggregate: string;
  aggregateVersion: number;
  counterVersion: number;
  needsRevision: number;
  policyRevision: number;
  clock: number;
  scenario: ExitScenario;
  members: ExitMember[];
  draft: ExitDraft | null;
  people: number;
  families: number;
  rooms: { id: string; label: string; people: number; families: number }[];
  journal: { uuid: string; room: string; delta: number }[];
  warnings: string[];
  block: string | null;
  observationCurrent: boolean;
}
export interface ExitReceipt {
  api: string;
  actor: string;
  aggregate: string;
  uuid: string;
  kind: CheckoutKind;
  outcome: 'recorded' | 'terminal';
  original: ExitView;
}
export const EXIT_FAMILY = '10000000-0000-4000-8000-000000000001';
export const EXIT_AGGREGATE = '20000000-0000-4000-8000-000000000001';
export const EXIT_ACTOR = '30000000-0000-4000-8000-000000000001';
export const EXIT_ROOMS = [
  { id: '40000000-0000-4000-8000-000000000001', label: 'North room · sample' },
  { id: '40000000-0000-4000-8000-000000000002', label: 'South room · sample' },
];
export function exitCopy<T>(v: T): T {
  return structuredClone(v);
}
function fail(code: string): never {
  throw Error(code);
}
export class CheckoutFixture {
  readonly api = 'local-volatile-checkout:' + crypto.randomUUID();
  clock = Date.parse('2026-10-17T00:00:00Z');
  scenario: ExitScenario = 'ready';
  needsRevision = 1;
  policyRevision = 1;
  actor = EXIT_ACTOR;
  allowed = true;
  viewAs = false;
  online = true;
  aggregateVersion = 1;
  counterVersion = 1;
  private baselinePeople = 2;
  members: ExitMember[] = [
    {
      id: '50000000-0000-4000-8000-000000000001',
      label: 'Sample member A',
      family: EXIT_FAMILY,
      state: 'present',
      room: EXIT_ROOMS[0].id,
    },
    {
      id: '50000000-0000-4000-8000-000000000002',
      label: 'Sample member B',
      family: EXIT_FAMILY,
      state: 'present',
      room: EXIT_ROOMS[1].id,
    },
  ];
  draft: ExitDraft | null = null;
  journal: ExitView['journal'] = [];
  private ledger = new Map<string, { digest: string | null; receipt: ExitReceipt }>();
  access() {
    if (!this.online) fail('OFFLINE_PRIVATE_WITHHELD');
    if (!this.allowed || this.actor !== EXIT_ACTOR || this.viewAs)
      fail('ACTUAL_SCOPE_OR_ACTION_DENIED');
  }
  private newExecution() {
    this.access();
    const reason = this.block();
    if (reason) fail(reason);
  }
  block(): string | null {
    if (this.scenario === 'recover_revoked') return 'CURRENT_RECOVER_PERMISSION_DENIED';
    if (
      this.clock < Date.parse('2026-10-17T00:00:00Z') ||
      this.clock >= Date.parse('2026-10-17T01:00:00Z')
    )
      return 'INDEPENDENT_EXIT_POLICY_UNAVAILABLE';
    if (
      ['exit_policy_missing', 'exit_policy_expired', 'exit_policy_revoked'].includes(this.scenario)
    )
      return 'INDEPENDENT_EXIT_POLICY_UNAVAILABLE';
    if (this.scenario === 'mapping_unknown') return 'RECORDED_SOURCE_MAPPING_UNKNOWN';
    if (
      this.scenario === 'baseline_drift' ||
      this.baselinePeople + this.journal.reduce((n, e) => n + e.delta, 0) !==
        this.members.filter((m) => m.state === 'present').length
    )
      return 'BASELINE_RECONCILIATION_REQUIRED';
    if (this.scenario === 'active_hold') return 'ACTIVE_TRANSFER_OR_RESERVATION_HOLD';
    if (this.scenario === 'in_transit') return 'SELECTED_PRESENCE_NOT_ELIGIBLE';
    return null;
  }
  view(): ExitView {
    this.access();
    const present = this.members.filter((m) => m.state === 'present');
    const warning: Partial<Record<ExitScenario, string>> = {
      admission_expired:
        'Admission qualification expired. This alone does not block recording exit.',
      admission_revoked: 'Admission qualification revoked. Independent exit policy still applies.',
      room_archived: 'The source room is archived. Its recorded room placement can still be found.',
      capacity_zero:
        'Source capacity reduced to zero. Remaining occupants may still exceed the limit.',
      support_unknown:
        'Support availability unknown. Exit does not require positive admission support.',
      needs_missing:
        'Needs snapshot missing (revision 0 / unknown). No absence of needs is inferred.',
    };
    return exitCopy({
      exitPolicy: {
        id: 'new-local-synthetic-exit-policy-1',
        purpose: 'synthetic_checkout_departure',
        starts: Date.parse('2026-10-17T00:00:00Z'),
        expires: Date.parse('2026-10-17T01:00:00Z'),
        grantedActor: EXIT_ACTOR,
        available:
          !['exit_policy_missing', 'exit_policy_expired', 'exit_policy_revoked'].includes(
            this.scenario,
          ) &&
          this.clock >= Date.parse('2026-10-17T00:00:00Z') &&
          this.clock < Date.parse('2026-10-17T01:00:00Z'),
      },
      api: this.api,
      aggregate: EXIT_AGGREGATE,
      aggregateVersion: this.aggregateVersion,
      counterVersion: this.counterVersion,
      needsRevision: this.needsRevision,
      policyRevision: this.policyRevision,
      clock: this.clock,
      scenario: this.scenario,
      members: this.members,
      draft: this.draft,
      people: present.length,
      families: new Set(present.map((m) => m.family)).size,
      rooms: EXIT_ROOMS.map((r) => {
        const rows = present.filter((m) => m.room === r.id);
        return { ...r, people: rows.length, families: new Set(rows.map((m) => m.family)).size };
      }),
      journal: this.journal,
      warnings: warning[this.scenario] ? [warning[this.scenario]!] : [],
      block: this.block(),
      observationCurrent: this.observationCurrent(),
    });
  }
  observationCurrent() {
    const d = this.draft;
    return (
      !!d &&
      !d.consumed &&
      !!d.observation &&
      d.observation.actor === this.actor &&
      d.observation.expires > this.clock &&
      d.observation.selectionRevision === d.selectionRevision &&
      d.aggregateVersion === this.aggregateVersion &&
      d.counterVersion === this.counterVersion &&
      d.needsRevision === this.needsRevision &&
      d.policyRevision === this.policyRevision
    );
  }
  configure(s: ExitScenario) {
    // Admission warnings do not change exit trust. Revoke/missing/expiry/restore do,
    // even when the final designation matches the initially observed policy.
    const trust = (value: ExitScenario) =>
      value.startsWith('exit_policy_') ? value : 'current_exit_policy';
    if (trust(s) !== trust(this.scenario)) {
      this.policyRevision++;
      if (this.draft) this.draft.observation = null;
    }
    this.scenario = s;
    const next = s === 'needs_missing' ? 0 : 1;
    if (next !== this.needsRevision) {
      this.needsRevision = next;
      if (this.draft) this.draft.observation = null;
    }
  }
  bumpNeeds() {
    this.needsRevision++;
    if (this.draft) this.draft.observation = null;
  }
  lookup(ref: ExitRef, api: string, actor: string): ExitReceipt | null {
    this.access();
    if (this.scenario === 'recover_revoked') fail('CURRENT_RECOVER_PERMISSION_DENIED');
    if (api !== this.api || actor !== this.actor) return null;
    const row = this.ledger.get(ref.uuid);
    if (!row) return null;
    if (
      row.receipt.actor !== actor ||
      row.receipt.kind !== ref.kind ||
      row.receipt.aggregate !== EXIT_AGGREGATE
    )
      return null;
    return exitCopy(row.receipt);
  }
  private validateSelection(s: ExitSelection) {
    if (
      !s ||
      !Array.isArray(s.members) ||
      s.members.length < 1 ||
      s.members.length > 31 ||
      new Set(s.members).size !== s.members.length
    )
      fail('SELECT_1_TO_31_UNIQUE_MEMBERS');
    if (!EXIT_ROOMS.some((r) => r.id === s.room)) fail('RECORDED_ROOM_REQUIRED');
    for (const id of s.members) {
      const m = this.members.find((m) => m.id === id);
      if (!m || m.family !== EXIT_FAMILY || m.state !== 'present' || m.room !== s.room)
        fail('EXACT_PRESENT_FAMILY_ROOM_REQUIRED');
    }
    for (const [status, text] of [
      [s.destinationStatus, s.destination],
      [s.followUpStatus, s.followUp],
    ]) {
      if (
        !['stated', 'unknown', 'refused'].includes(status) ||
        !text.trim() ||
        text.trim().length > 2000
      )
        fail('EXPLICIT_DETAIL_OR_UNKNOWN_REFUSED_REASON_REQUIRED');
    }
  }
  apply(c: ExitCommand): ExitReceipt {
    this.access();
    if (c.actor !== this.actor || c.aggregate !== EXIT_AGGREGATE || !checkoutKinds.includes(c.kind))
      fail('OWN_TYPED_COMMAND_REQUIRED');
    const digest = JSON.stringify(c);
    const old = this.ledger.get(c.uuid);
    if (old) {
      if (old.receipt.outcome === 'terminal') fail('CHECKOUT_TERMINAL');
      if (old.digest !== digest) fail('UUID_DIGEST_CONFLICT');
      return exitCopy(old.receipt);
    }
    if (c.kind === 'checkout_fence') {
      if (this.scenario === 'recover_revoked') fail('CURRENT_RECOVER_PERMISSION_DENIED');
      if (!c.target || c.target.uuid === c.uuid || !checkoutKinds.includes(c.target.kind))
        fail('EXACT_TYPED_TARGET_REQUIRED');
      const target = this.ledger.get(c.target.uuid);
      if (target && (target.receipt.actor !== c.actor || target.receipt.kind !== c.target.kind))
        fail('TARGET_SCOPE_CONFLICT');
      if (!target)
        this.ledger.set(c.target.uuid, {
          digest: null,
          receipt: this.receipt(c.target.uuid, c.target.kind, 'terminal'),
        });
    } else {
      this.newExecution();
      if (
        c.expectedAggregate !== this.aggregateVersion ||
        c.expectedCounter !== this.counterVersion
      )
        fail('CURRENT_AGGREGATE_COUNTER_VERSION_REQUIRED');
      if (c.kind === 'checkout_draft_create' || c.kind === 'checkout_draft_edit') {
        if (!c.selection) fail('EXPLICIT_SELECTION_REQUIRED');
        this.validateSelection(c.selection);
        if (
          c.kind === 'checkout_draft_edit' &&
          (!this.draft ||
            this.draft.id !== c.draftId ||
            this.draft.version !== c.expectedDraft ||
            this.draft.consumed)
        )
          fail('OWN_CURRENT_UNCONSUMED_DRAFT_REQUIRED');
        this.draft = {
          ...exitCopy(c.selection),
          id: c.kind === 'checkout_draft_create' ? crypto.randomUUID() : this.draft!.id,
          version: c.kind === 'checkout_draft_create' ? 1 : this.draft!.version + 1,
          selectionRevision:
            c.kind === 'checkout_draft_create' ? 1 : this.draft!.selectionRevision + 1,
          aggregateVersion: this.aggregateVersion,
          counterVersion: this.counterVersion,
          needsRevision: this.needsRevision,
          policyRevision: this.policyRevision,
          consumed: false,
          observation: null,
        };
      } else {
        const d = this.draft;
        if (d && d.policyRevision !== this.policyRevision) fail('CHECKOUT_EXIT_POLICY_CHANGED');
        if (
          !d ||
          d.id !== c.draftId ||
          d.version !== c.expectedDraft ||
          d.consumed ||
          d.aggregateVersion !== this.aggregateVersion ||
          d.counterVersion !== this.counterVersion ||
          d.needsRevision !== this.needsRevision ||
          d.policyRevision !== this.policyRevision
        )
          fail('OWN_CURRENT_UNCONSUMED_DRAFT_REQUIRED');
        this.validateSelection(d);
        if (c.kind === 'checkout_observe') {
          if (c.observed !== true) fail('EXPLICIT_DEPARTURE_OBSERVATION_REQUIRED');
          d.observation = {
            id: crypto.randomUUID(),
            actor: this.actor,
            purpose: 'synthetic_checkout_departure',
            expires: this.clock + 120000,
            selectionRevision: d.selectionRevision,
          };
          d.version++;
        } else if (c.kind === 'checkout') {
          if (!this.observationCurrent()) fail('FRESH_OWN_DEPARTURE_OBSERVATION_REQUIRED');
          this.members = this.members.map((m) =>
            d.members.includes(m.id) ? { ...m, state: 'departed', room: null } : m,
          );
          this.journal.push({ uuid: c.uuid, room: d.room, delta: -d.members.length });
          this.aggregateVersion++;
          this.counterVersion++;
          d.consumed = true;
          d.version++;
        }
      }
    }
    const receipt = this.receipt(c.uuid, c.kind, 'recorded');
    this.ledger.set(c.uuid, { digest, receipt });
    return exitCopy(receipt);
  }
  private receipt(uuid: string, kind: CheckoutKind, outcome: ExitReceipt['outcome']): ExitReceipt {
    return {
      api: this.api,
      actor: this.actor,
      aggregate: EXIT_AGGREGATE,
      uuid,
      kind,
      outcome,
      original: this.view(),
    };
  }
  /** A separate multi-family fixture is only used by source-state tests. */
  addOtherFamilyForTest() {
    if (this.journal.length || this.draft) fail('NEW_FIXTURE_ONLY');
    this.members.push({
      id: crypto.randomUUID(),
      label: 'Other sample family',
      family: crypto.randomUUID(),
      state: 'present',
      room: EXIT_ROOMS[0].id,
    });
    this.baselinePeople++;
  }
}
