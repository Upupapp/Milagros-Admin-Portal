import { can, personFromServer, StaffMe } from '../app/core/access';
import { CLASSES, CLASS_FLAGS, CombinePreview, CombineWrite, HouseholdDetail } from '../app/core/residents-api';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { STAFF_ME } from './staff-me.fixtures';
import {
  DUPLICATES,
  HOUSEHOLD,
  HOUSEHOLD_APPLICATIONS,
  HOUSEHOLDS,
  QUEUE,
  RESIDENT_DETAILS,
  RESIDENTS,
  VERIFICATION_RESIDENT20,
} from './residents.fixtures';

type Reply = { status: number; body?: unknown };

/** A member's sectors after a write: each `is_*` flag sent turns its sector on or off (the server's CLASS_OF). */
function classesOf(before: string[], body: Record<string, unknown>): string[] {
  return CLASSES.filter((c) => (typeof body[CLASS_FLAGS[c]] === 'boolean' ? body[CLASS_FLAGS[c]] === true : before.includes(c)));
}

/**
 * Adds the A2 staff routes (residents, verification, households, duplicates) to a {@link fakeBackend}, from the
 * captured seed replies. Lists are limited to the caller's barangays like the server's, writes check the
 * caller's grants and `expected_version`, and the state changes so a reload shows it. Specs only.
 */
export function fakeResidents(api: ReturnType<typeof fakeBackend>) {
  const db = {
    residents: structuredClone(RESIDENTS),
    details: structuredClone(RESIDENT_DETAILS),
    queue: structuredClone(QUEUE),
    duplicates: structuredClone(DUPLICATES),
    // The household page's charts (owner, 7 Dec 2026): the members' applications of the last 12 months.
    applications: structuredClone(HOUSEHOLD_APPLICATIONS),
    households: structuredClone(HOUSEHOLDS),
    // Combine two households (2 Jan 2027): a spec puts here what the server answers. Without it the answer is 404, as from
    // a server that doesn't know this step yet.
    combine: null as null | { preview: CombinePreview; after: Partial<HouseholdDetail> },
    // v1.1.1: the household and each member carry a version for staff writes.
    household: {
      ...structuredClone(HOUSEHOLD),
      version: 1,
      families: HOUSEHOLD.families.map((f) => ({
        ...structuredClone(f),
        members: f.members.map((m) => ({ ...structuredClone(m), version: 1 })),
      })),
    },
  };
  const who = (c: Call) => /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
  const meOf = (c: Call): StaffMe | undefined => {
    const id = who(c);
    if (!id) return undefined;
    const viewAs = c.headers['x-view-as'];
    return STAFF_ME[(viewAs || id) as keyof typeof STAFF_ME] as StaffMe | undefined;
  };
  const scope = (me: StaffMe) => me.sidebar.find((t) => t.key === 'residents')?.visible_barangays ?? null;
  const inScope = (me: StaffMe, b: string) => {
    const s = scope(me);
    return !s || s.includes(b);
  };
  const may = (me: StaffMe, item: string, action: string) => can(personFromServer(me), 'residents', item, action);
  const q = (c: Call) => new URLSearchParams(c.search);
  const page = <T>(rows: T[], c: Call): Reply => {
    const p = q(c);
    const limit = Number(p.get('limit') ?? 50);
    const start = Number(p.get('cursor') ?? 0);
    const next = start + limit < rows.length ? String(start + limit) : null;
    return { status: 200, body: { items: rows.slice(start, start + limit), total: rows.length, next_cursor: next } };
  };
  const conflict = envelope(409, 'VERSION_CONFLICT', 'Someone else changed this record');

  api.on((c) => {
    const path = c.path;
    if (c.method === 'GET' && /^\/files\/[^/]+\/url$/.test(path) && c.headers['authorization'])
      return { status: 200, body: { url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } };
    if (!/^\/staff\/(residents|verification|households|duplicates|registry\/people)/.test(path)) return undefined;
    const me = meOf(c);
    if (!me) return undefined; // the built-in routes answer 401
    if (!me.sidebar.some((t) => t.key === 'residents')) return envelope(403, 'NO_ACCESS');
    const p = q(c);
    const barangay = p.get('barangay');
    const text = (p.get('q') ?? '').toLowerCase();
    let m: RegExpExecArray | null;

    // The registry as Esperanza lists it (Kim, 24 Nov 2026): the same residents as registry people, a page number at a time.
    if (c.method === 'GET' && path === '/staff/registry/people') {
      const status = p.get('status');
      const open = new Set(db.duplicates.filter((d) => d.status === 'open').flatMap((d) => d.sides.map((x) => x.account_id)));
      const rows = db.residents
        .filter(
          (r) =>
            inScope(me, r.barangay) &&
            (!barangay || r.barangay === barangay) &&
            (!status || r.status === status) &&
            (p.get('imported') !== 'true' || r.source === 'Imported') &&
            (!text || (r.name + ' ' + r.residentNo).toLowerCase().includes(text)),
        )
        .map((r) => {
          const parts = r.name.split(' ');
          return {
            key: 'r:' + r.id,
            kind: 'resident',
            account_id: r.id,
            household_id: null,
            resident_no: r.residentNo,
            name: r.name,
            last_name: parts.at(-1) ?? '',
            first_name: parts.slice(0, -1).join(' '),
            sex: null,
            age: null,
            birthdate: null,
            barangay: r.barangay,
            purok: null,
            household: null,
            relationship: null,
            sectors: [],
            status: r.blocked ? 'Blocked' : r.status,
            stored_status: r.queue || r.status,
            info_requested: db.queue.some((v) => v.resident_id === r.id && !!v.info_request && v.status === 'Rejected'),
            has_open_duplicate: open.has(r.id),
            life: 'living',
            imported: r.source === 'Imported',
          };
        });
      const pageNo = Number(p.get('page') ?? 1),
        limit = Number(p.get('limit') ?? 25);
      return {
        status: 200,
        body: {
          items: rows.slice((pageNo - 1) * limit, pageNo * limit),
          total: rows.length,
          counts: { residents: rows.length, members: 0 },
          as_of: '2026-11-24',
        },
      };
    }
    if (c.method === 'GET' && path === '/staff/residents') {
      const status = p.get('status');
      const rows = db.residents.filter(
        (r) =>
          inScope(me, r.barangay) &&
          (!barangay || r.barangay === barangay) &&
          (!status || r.status === status) &&
          (!text || (r.name + ' ' + r.residentNo).toLowerCase().includes(text)),
      );
      // v1.1.2 row flags.
      const open = new Set(db.duplicates.filter((d) => d.status === 'open').flatMap((d) => d.sides.map((x) => x.account_id)));
      return page(
        rows.map((r) => ({
          ...r,
          has_open_duplicate: open.has(r.id),
          info_requested: db.queue.some((v) => v.resident_id === r.id && !!v.info_request && v.status === 'Rejected'),
        })),
        c,
      );
    }
    if ((m = /^\/staff\/residents\/([^/]+)$/.exec(path))) {
      const d = db.details[decodeURIComponent(m[1])];
      if (!d || !inScope(me, d.barangay)) return envelope(404, 'NOT_FOUND');
      if (c.method === 'GET')
        return { status: 200, body: { ...d, latest_verification_id: db.queue.filter((v) => v.resident_id === d.id).at(-1)?.id ?? null } };
      if (c.method === 'PATCH') {
        if (!may(me, 'Resident registry', 'Edit')) return envelope(403, 'NO_ACCESS');
        const { expected_version, ...change } = c.body as Record<string, unknown>;
        if (expected_version !== d.version) return conflict;
        if ('name' in change) return envelope(422, 'NAME_LOCKED');
        // Sakuna step 5: the registry numbers go in snake_case and read back in camelCase; "4Ps member since" too (2 Jan 2027).
        for (const [snake, camel] of [
          ['rsbsa_no', 'rsbsaNo'],
          ['fishr_no', 'fishrNo'],
          ['four_ps_since', 'fourPsSince'],
        ] as const)
          if (snake in change) {
            change[camel] = change[snake];
            delete change[snake];
          }
        Object.assign(d, change, { version: d.version + 1 });
        const row = db.residents.find((r) => r.id === d.id);
        if (row) Object.assign(row, change, { version: d.version });
        // Like the v1.1.1 server: the reply is the record plus its history, with this save's entry.
        d.history = [
          ...(d.history ?? []),
          { what: 'Details corrected: ' + Object.keys(change).join(', '), by: me.person.name, at: new Date().toISOString() },
        ];
        const { completenessSections: _c, emergency: _e, householdId: _hh, ...saved } = d;
        return { status: 200, body: saved };
      }
    }
    if (c.method === 'POST' && (m = /^\/staff\/residents\/([^/]+)\/verification\/revoke$/.exec(path))) {
      if (!may(me, 'Verification queue', 'Verify')) return envelope(403, 'NO_ACCESS');
      const d = db.details[decodeURIComponent(m[1])];
      if (!d) return envelope(404, 'NOT_FOUND');
      Object.assign(d, { status: 'Unverified', queue: 'Revoked', version: d.version + 1 });
      return { status: 200, body: { ok: true } };
    }

    if (c.method === 'GET' && path === '/staff/verification-queue') {
      const status = p.get('status') ?? 'open';
      const open = (s: string) => /Pending|Resubmitted|Under/.test(s);
      const rows = db.queue.filter(
        (r) =>
          inScope(me, r.barangay) &&
          (!barangay || r.barangay === barangay) &&
          (status === 'all' || (status === 'open' ? open(r.status) : r.status === status)) &&
          (!text || (r.name + ' ' + r.resident_no).toLowerCase().includes(text)),
      );
      return page(rows, c);
    }
    if ((m = /^\/staff\/verification\/([^/]+)(\/decision)?$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      const row = db.queue.find((r) => r.id === id);
      if (!row || !inScope(me, row.barangay)) return envelope(404, 'NOT_FOUND');
      const detail = { ...structuredClone(VERIFICATION_RESIDENT20), submission: row };
      if (c.method === 'GET' && !m[2]) return { status: 200, body: detail };
      if (c.method === 'POST' && m[2]) {
        if (!may(me, 'Verification queue', 'Verify')) return envelope(403, 'NO_ACCESS');
        if (!/Pending|Resubmitted|Under/.test(row.status)) return envelope(409, 'NOT_OPEN');
        const b = c.body as { decision: string; checks?: Record<string, boolean>; reason?: string; fixes?: string };
        if (b.decision === 'request_info') {
          const r = b as unknown as { reason: string; message: string };
          Object.assign(row, {
            status: 'Rejected',
            account_status: 'Rejected',
            rejection: { reason: r.reason, fixes: r.message, when: new Date().toISOString() },
            info_request: { reason: r.reason, message: r.message, requested_at: new Date().toISOString(), requested_by: me.person.name },
          });
        } else if (b.decision === 'approve') {
          const missing = detail.checks.filter((k) => !b.checks?.[k.key]).map((k) => k.key);
          if (missing.length) return envelope(422, 'CHECKS_INCOMPLETE', 'Every check must pass', { missing });
          Object.assign(row, { status: 'Approved', account_status: 'Approved', checks: b.checks });
        } else {
          Object.assign(row, { status: 'Rejected', account_status: 'Rejected', rejection: { reason: b.reason, fixes: b.fixes } });
        }
        return { status: 200, body: row };
      }
    }

    if (c.method === 'GET' && path === '/staff/households') {
      const rows = db.households.filter(
        (h) =>
          inScope(me, h.barangay) &&
          (!barangay || h.barangay === barangay) &&
          (!text || (h.family_name + ' ' + h.head_name).toLowerCase().includes(text)),
      );
      return page(rows, c);
    }
    // Like the server: a kind the person cannot open is left out, its count is null and it is named in `withheld`.
    if (c.method === 'GET' && (m = /^\/staff\/households\/([^/]+)\/applications$/.exec(path))) {
      const h = db.household;
      if (decodeURIComponent(m[1]) !== h.id || !inScope(me, h.barangay)) return envelope(404, 'NOT_FOUND');
      const kinds = (['dokyu', 'tulong'] as const).filter((k) => me.sidebar.some((t) => t.key === k));
      const items = db.applications.filter((a) => (kinds as readonly string[]).includes(a.kind));
      const count = (k: 'dokyu' | 'tulong') =>
        kinds.includes(k)
          ? items.filter((a) => a.kind === k).reduce<Record<string, number>>((o, a) => ({ ...o, [a.status]: (o[a.status] ?? 0) + 1 }), {})
          : null;
      return {
        status: 200,
        body: {
          household_id: h.id,
          months: 12,
          from: '2026-01-01',
          as_of: '2026-12-07T02:00:00.000Z',
          accounts: 1,
          items: [...items].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at)),
          counts: { dokyu: count('dokyu'), tulong: count('tulong') },
          released_centavos: kinds.includes('tulong')
            ? items.filter((a) => a.kind === 'tulong' && a.status === 'Released').reduce((n, a) => n + (a.amount_centavos ?? 0), 0)
            : null,
          withheld: (['dokyu', 'tulong'] as const).filter((k) => !kinds.includes(k)),
        },
      };
    }
    if ((m = /^\/staff\/households\/([^/]+)\/combine$/.exec(path))) {
      const h = db.household;
      if (decodeURIComponent(m[1]) !== h.id || !inScope(me, h.barangay)) return envelope(404, 'NOT_FOUND');
      if (!may(me, 'Households', 'Edit')) return envelope(403, 'MISSING_ACTION', 'Needs the Edit action on Households');
      const x = db.combine;
      if (!x) return envelope(404, 'NOT_FOUND');
      if (c.method === 'GET') return { status: 200, body: { ...x.preview, head: p.get('head') ?? x.preview.head } };
      const b = c.body as CombineWrite;
      if (b.seen !== x.preview.seen) return conflict;
      db.households = db.households.filter((r) => r.id !== b.other_id);
      Object.assign(h, x.after, { version: h.version + 1 });
      return { status: 200, body: h };
    }
    if ((m = /^\/staff\/households\/([^/]+)(\/members(?:\/([^/]+))?)?$/.exec(path))) {
      const h = db.household;
      if (decodeURIComponent(m[1]) !== h.id || !inScope(me, h.barangay)) return envelope(404, 'NOT_FOUND');
      if (c.method === 'GET' && !m[2]) return { status: 200, body: h };
      if (!may(me, 'Households', 'Edit')) return envelope(403, 'MISSING_ACTION', 'Needs the Edit action on Households');
      const b = (c.body ?? {}) as Record<string, unknown>;
      const fam = h.families[0];
      if (!m[2] && c.method === 'PATCH') {
        if (b['expected_version'] !== undefined && b['expected_version'] !== h.version) return conflict;
        if (typeof b['family_name'] === 'string') fam.family_name = b['family_name'];
        if (b['household']) Object.assign(h.info, b['household']);
        h.version += 1;
        return { status: 200, body: h };
      }
      if (m[2] && !m[3] && c.method === 'POST') {
        if (b['expected_version'] !== undefined && b['expected_version'] !== h.version) return conflict;
        if (b['linked_account_id'] === h.head!.resident_no || b['linked_account_id'] === h.head!.account_id)
          return envelope(409, 'HEAD_CANNOT_BE_MEMBER', 'The head is not a member');
        const name = String(b['full_name'] ?? '');
        if (fam.members.some((x) => x.full_name === name)) return envelope(409, 'MEMBER_EXISTS', name + ' is already listed');
        fam.members.push({
          id: 'm-' + (fam.members.length + 1),
          full_name: name,
          relationship_to_head: String(b['relationship_to_head']),
          sex: (b['sex'] as string) ?? null,
          birthdate: (b['birthdate'] as string) ?? null,
          age: null,
          civil_status: null,
          occupation: (b['occupation'] as string) ?? null,
          educational_attainment: null,
          classes: classesOf([], b),
          rsbsa_no: (b['rsbsa_no'] as string) ?? null,
          fishr_no: (b['fishr_no'] as string) ?? null,
          four_ps_since: (b['four_ps_since'] as string) ?? null,
          linked_account_id: null,
          version: 1,
        } as (typeof fam.members)[number]);
        h.version += 1;
        h.counts.residents += 1;
        return { status: 201, body: h };
      }
      const mem = fam.members.find((x) => x.id === decodeURIComponent(m![3] ?? ''));
      if (!mem) return envelope(404, 'NOT_FOUND');
      const v = c.method === 'DELETE' ? Number(p.get('expected_version')) : b['expected_version'];
      if (v !== undefined && !Number.isNaN(v) && v !== mem.version) return conflict;
      if (c.method === 'DELETE') {
        fam.members = fam.members.filter((x) => x !== mem);
        h.counts.residents -= 1;
      } else {
        const { expected_version: _v, ...flagsAndFields } = b;
        // Like the server: sector flags change the member's `classes`; the flags themselves are not echoed.
        const change = Object.fromEntries(Object.entries(flagsAndFields).filter(([k]) => !k.startsWith('is_')));
        Object.assign(mem, change, { classes: classesOf((mem as { classes?: string[] }).classes ?? [], b), version: mem.version + 1 });
      }
      h.version += 1;
      return { status: 200, body: h };
    }

    if (c.method === 'GET' && path === '/staff/duplicates') {
      const status = p.get('status') ?? 'open';
      if (barangay && !inScope(me, barangay)) return envelope(403, 'OUT_OF_SCOPE');
      const rows = db.duplicates.filter(
        (d) =>
          inScope(me, d.barangay) &&
          d.status === status &&
          (!barangay || d.barangay === barangay) &&
          (!text || (d.ref + ' ' + d.sides.map((x) => x.name + ' ' + x.resident_no).join(' ')).toLowerCase().includes(text)),
      );
      return page(rows, c);
    }
    if ((m = /^\/staff\/duplicates\/([^/]+)(\/resolve|\/reopen)?$/.exec(path))) {
      const d = db.duplicates.find((x) => x.id === decodeURIComponent(m![1]));
      if (!d || !inScope(me, d.barangay)) return envelope(404, 'NOT_FOUND');
      if (c.method === 'GET' && !m[2]) return { status: 200, body: d };
      if (!may(me, 'Duplicate accounts', 'Verify')) return envelope(403, 'NO_ACCESS');
      const b = c.body as { decision?: string; expected_version?: number; reason?: string; merge_requests?: boolean };
      if (m[2] === '/resolve') {
        if (d.status !== 'open') return envelope(409, 'NOT_OPEN');
        if (b.expected_version !== d.version) return conflict;
        Object.assign(d, {
          status: 'settled',
          resolution: b.decision,
          outcome: b.decision === 'same' ? 'Same person' : 'Different people',
          can_reopen: true,
          version: d.version + 1,
        });
        d.history = [...d.history, { what: 'Settled: ' + b.decision, by: me.person.name, at: new Date().toISOString() }];
        return { status: 200, body: d };
      }
      if (m[2] === '/reopen') {
        if ((b.reason ?? '').trim().length < 10)
          return envelope(422, 'VALIDATION_FAILED', 'Reason too short', {
            fields: [{ path: 'reason', message: 'At least 10 characters' }],
          });
        Object.assign(d, { status: 'open', resolution: null, outcome: '', can_reopen: false, version: d.version + 1 });
        d.history = [...d.history, { what: 'Reopened: ' + b.reason, by: me.person.name, at: new Date().toISOString() }];
        return { status: 200, body: d };
      }
    }
    return undefined;
  });
  return db;
}
