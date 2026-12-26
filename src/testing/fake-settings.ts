import { StaffMe, can, canOpenSub } from '../app/core/access';
import type { BarangayFacts, HallFacts } from '../app/core/barangay-facts';
import { BARANGAYS } from '../app/core/barangays';
import type { CleanUp, RetentionDecision, RetentionDue, RetentionRule } from '../app/core/retention';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { STAFF_ME } from './staff-me.fixtures';

const DAY = 86_400_000;
const whoOf = (c: Call) => {
  const id = /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
  return id ? (STAFF_ME[id as keyof typeof STAFF_ME] as StaffMe | undefined) : undefined;
};

const KINDS: Record<string, [label: string, least: number | null]> = {
  resident_profiles: ['Resident profiles', null],
  verification_documents: ['Verification documents', 30],
  document_requests: ['Document requests', 365],
  assistance_applications: ['Assistance applications', 365],
  incident_reports: ['Incident reports', 365],
  payments: ['Payments', 365],
  audit_log: ['Audit log', null],
};
const DECISION = ['action', 'keep_days', 'basis', 'status', 'set_by', 'set_at'] as const;
const NEVER: RetentionDecision = { action: 'keep', keep_days: null, basis: null, status: 'To be set', set_by: null, set_at: null };
const decisionOf = (r: RetentionDecision) => Object.fromEntries(DECISION.map((k) => [k, r[k]])) as unknown as RetentionDecision;

/**
 * Settings › Data retention on a {@link fakeBackend}, as Milagros-Backend answers it (`directory/service.ts`): a rule
 * nobody made comes as "keep" without a period and with version 0. `safe` is a server that deletes safely: it sends the
 * smallest periods and how many records there are, starts a new Delete rule seven days later and takes it back with
 * `/stop`; without it, the server of 5146d9e. `set` changes a rule as somebody else would. Specs only.
 */
export function fakeRetention(api: ReturnType<typeof fakeBackend>, safe = true) {
  const rules: Record<string, RetentionRule> = {};
  const state = {
    rules,
    last_sweep: null as CleanUp | null,
    due: { count: 41, oldest_at: '2022-03-04T02:00:00.000Z' as string | null, kept_back: 3 } as Omit<
      RetentionDue,
      'record' | 'keep_days' | 'starts_at'
    >,
    /** How many there are of a kind and from when; the others have none yet, and the log is too long to count. */
    figures: { payments: [1204, '2025-11-03T02:00:00.000Z'], audit_log: [null, null] } as Record<string, [number | null, string | null]>,
    /** What the next save or stop does after it is done: its answer is lost. */
    lose: false,
    set(record: string, r: Partial<RetentionRule>, by = 'MSWDO Staff 2') {
      const was = view(record);
      rules[record] = { ...was, status: 'Set', set_by: by, set_at: new Date().toISOString(), version: was.version + 1, ...r };
    },
  };
  const view = (record: string): RetentionRule => ({
    record,
    label: KINDS[record][0],
    ...NEVER,
    version: 0,
    ...(safe ? { min_days: KINDS[record][1], starts_at: null, previous: null } : {}),
    ...(rules[record] as RetentionRule | undefined),
  });
  const counted = (record: string) => {
    const [total, oldest_at] = state.figures[record] ?? [0, null];
    return { ...view(record), ...(safe ? { total, oldest_at } : {}) };
  };
  /** The rule that counts today: the one before while a new one waits. */
  const counts = (r: RetentionRule) => (r.starts_at ? r.previous! : decisionOf(r));
  const waits = (record: string, days: number) => {
    const now = counts(view(record));
    return !(now.status === 'Set' && now.action === 'delete' && now.keep_days !== null && days >= now.keep_days);
  };
  const answer = (record: string) => {
    if (!state.lose) return { status: 200, body: view(record) };
    state.lose = false;
    return envelope(503, 'UNAVAILABLE');
  };

  api.on((c) => {
    const m = /^\/staff\/settings\/retention(?:\/([a-z_]+))?(?:\/(due|stop))?$/.exec(c.path);
    const me = m && whoOf(c);
    if (!m || !me) return undefined;
    if (!can(me.person, 'settings', 'Data retention', c.method === 'GET' && !m[2] ? 'View' : 'Edit'))
      return envelope(403, 'MISSING_ACTION');
    const [, record, verb] = m;
    if (!record)
      return {
        status: 200,
        body: {
          note: '…',
          ...(safe ? { safe_delete: true } : {}),
          items: Object.keys(KINDS).map(counted),
          last_sweep: state.last_sweep,
        },
      };
    const cur = view(record);
    const b = (c.body ?? {}) as { keep_days: number | null; action: 'keep' | 'delete'; basis: string; expected_version?: number };
    const least = KINDS[record][1];
    const starts = (days: number) => (waits(record, days) ? new Date(Date.now() + 7 * DAY).toISOString() : null);
    if (verb && !safe) return envelope(404, 'NOT_FOUND');
    if (verb === 'due') {
      const days = Number(new URLSearchParams(c.search).get('keep_days'));
      if (least && days < least) return envelope(400, 'RETENTION_PERIOD_TOO_SHORT', 'Keep them longer.');
      return { status: 200, body: { record, keep_days: days, starts_at: starts(days), ...state.due } };
    }
    if (b.expected_version !== cur.version) return envelope(409, 'VERSION_CONFLICT', 'Somebody else changed this');
    if (verb === 'stop') {
      if (!cur.starts_at) return envelope(409, 'RETENTION_ALREADY_STARTED', 'This rule has already started.');
      rules[record] = { ...cur, ...cur.previous!, starts_at: null, previous: null, version: cur.version + 1 };
      return answer(record);
    }
    const deletes = b.action === 'delete';
    if (deletes && safe && least && b.keep_days! < least) return envelope(400, 'RETENTION_PERIOD_TOO_SHORT', 'Keep them longer.');
    const wait = deletes && safe ? starts(b.keep_days!) : null;
    rules[record] = {
      ...cur,
      action: b.action,
      keep_days: deletes ? b.keep_days : null,
      basis: b.basis,
      status: 'Set',
      set_by: me.person.name,
      set_at: new Date().toISOString(),
      version: cur.version + 1,
      ...(safe ? { starts_at: wait, previous: wait ? counts(cur) : null } : {}),
    };
    return answer(record);
  });
  return state;
}

/** The second names the server keeps (PSA), for the three barangays that have one. */
const ALSO: Record<string, string> = { Calumpang: 'Taisan', Paraiso: 'Potot', Tinaclipan: 'Bato' };

/**
 * Settings › Barangays on a {@link fakeBackend}: the 27 with the server's numbers, the halls as the app shows them
 * (`GET /directory`), and the staff accounts and evacuation centers a barangay's panel names. All of it starts empty, as on
 * staging; `set`, `hall`, `account` and `center` fill it. `today` is the server of 5146d9e, which doesn't send how many
 * residents use the app, the centers and the staff of the whole LGU. Specs only.
 */
export function fakeBarangays(api: ReturnType<typeof fakeBackend>, today = false) {
  const rows: BarangayFacts[] = BARANGAYS.map((b, i) => ({
    id: 'brgy-' + (i + 1),
    code: b.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-$/, ''),
    name: b.name,
    alt_name: ALSO[b.name] ?? null,
    population_2020: b.population,
    residents: 0,
    scoped_staff: 0,
    ...(today ? {} : { residents_in_app: 0, evacuation_centers: 0 }),
  }));
  const halls: HallFacts[] = BARANGAYS.map((b) => ({
    barangay: b.name,
    name: 'Barangay ' + b.name + ' Hall',
    address: null,
    captain: null,
    contact: null,
    hours: null,
  }));
  const accounts: Record<string, unknown>[] = [];
  const centers: Record<string, unknown>[] = [];
  const state = {
    whole: 13,
    halls,
    /** Addresses that answer "unavailable" while they are in here. */
    down: new Set<string>(),
    set: (name: string, patch: Partial<BarangayFacts>) =>
      void Object.assign(
        rows.find((b) => b.name === name)!,
        patch,
      ),
    hall: (name: string, patch: Partial<HallFacts>) =>
      void Object.assign(
        halls.find((h) => h.barangay === name)!,
        patch,
      ),
    account: (name: string, scope: 'lgu' | string[], off = false) =>
      void accounts.push({
        id: 'u-' + (accounts.length + 1),
        person_id: 'p-' + (accounts.length + 1),
        name,
        role: scope === 'lgu' ? 'Social Welfare Officer' : 'Barangay staff',
        scope,
        disabled_at: off ? '2026-12-01T00:00:00.000Z' : null,
      }),
    center: (name: string, barangay: string, reported_status = 'Standby', reported_capacity: number | null = null) =>
      void centers.push({
        id: 'c-' + (centers.length + 1),
        state: {
          profile: { name, barangay_id: rows.find((b) => b.name === barangay)!.id, reported_status, reported_capacity },
        },
      }),
  };
  api.on((c) => {
    // The portal's own list for "See as" (`include=access`) stays the built-in one.
    if (c.method !== 'GET' || c.search.includes('include=')) return undefined;
    if (state.down.has(c.path)) return envelope(503, 'UNAVAILABLE');
    if (c.path === '/directory') return { status: 200, body: { barangay_halls: halls } };
    const me = whoOf(c)?.person;
    if (!me) return undefined;
    if (c.path === '/staff/settings/barangays') {
      if (!can(me, 'settings', 'Barangays', 'View')) return envelope(403, 'MISSING_ACTION');
      return { status: 200, body: { editable: false, note: '…', items: rows, ...(today ? {} : { whole_lgu_staff: state.whole }) } };
    }
    if (c.path === '/staff/users')
      return canOpenSub(me, 'access', 'admin-users')
        ? { status: 200, body: { items: accounts, next_cursor: null } }
        : envelope(403, 'MISSING_ACTION');
    if (c.path === '/staff/centre-profiles')
      return canOpenSub(me, 'sakuna', 'centre-profiles')
        ? { status: 200, body: { items: centers, next_cursor: null } }
        : envelope(403, 'MISSING_ACTION');
    return undefined;
  });
  return state;
}
