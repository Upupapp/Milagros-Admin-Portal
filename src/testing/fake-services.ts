import { can, personFromServer, StaffMe } from '../app/core/access';
import type { Payment, Program, RequestDetail, ServiceDetail, ServiceRow, Step } from '../app/core/services-api';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { STAFF_ME } from './staff-me.fixtures';

const T0 = '2026-10-01T01:00:00.000Z';

function request(over: Partial<RequestDetail> & Pick<RequestDetail, 'id' | 'reference_no' | 'status'>): RequestDetail {
  return {
    kind: 'dokyu',
    service_key: 'dokyu_barangay_clearance',
    item: 'Barangay Clearance',
    type_name: 'Barangay Clearance',
    applicant_name: 'Sample Resident 19',
    barangay: 'Matanglad',
    stage: 0,
    submitted_at: T0,
    source: 'Mobile App',
    handled_by: 'barangay',
    claimed_by_user_id: null,
    claimed_by_name: null,
    open_flags: 0,
    requires_payment: true,
    paid: false,
    appeal_state: null,
    can_work: true,
    version: 1,
    answers: [{ step: 'Clearance Details', key: 'date_of_birth', label: 'Date of Birth', value: '1990-06-08' }],
    requirements: [
      { label: 'One (1) valid government-issued ID', mandatory: true, received: false, flag: null, file_ids: [] },
      { label: 'Proof of residency', mandatory: true, received: false, flag: null, file_ids: [] },
    ],
    payment: { required: true, fee: '₱50.00', needs_fee: false, paid: false, method: null, reference: null, or_number: null },
    history: [{ status: 'Submitted', at: T0, remarks: 'Request submitted via mobile app.', actor: 'Resident', by_user_id: null }],
    steps: [],
    missing_actions: [],
    wrong_level: false,
    appeal: null,
    release: null,
    rejection: null,
    request: { purpose: 'Employment' },
    ...over,
  };
}

/** The seed-like starting rows the specs work on. */
export const REQUESTS = (): RequestDetail[] => [
  request({ id: 'req-sub', reference_no: 'DOK-2026-0001', status: 'Submitted' }),
  request({
    id: 'req-tawad',
    reference_no: 'DOK-2026-0002',
    status: 'Under Verification',
    applicant_name: 'Lorna Dizon',
    barangay: 'Tawad',
  }),
  request({
    id: 'req-rej',
    reference_no: 'DOK-2026-0003',
    status: 'Rejected',
    type_name: 'Certificate of Indigency',
    item: 'Indigency',
    service_key: 'dokyu_indigency',
    requires_payment: false,
    payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null, or_number: null },
    rejection: { reason: 'The income certificate is from 2023.', guidance: 'Submit a new application.', rejected_at: T0 },
  }),
  request({
    id: 'tul-1',
    reference_no: 'TUL-2026-0001',
    kind: 'tulong',
    status: 'Submitted',
    service_key: 'tulong_medical',
    item: 'Medical AICS',
    type_name: 'Medical Assistance (AICS)',
    requires_payment: false,
    handled_by: 'lgu',
    payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null, or_number: null },
    request: { purpose: 'Employment', amount_approved_centavos: null },
  }),
];

export const SERVICES = (): ServiceRow[] => [
  {
    key: 'dokyu_barangay_clearance',
    kind: 'dokyu',
    item: 'Barangay Clearance',
    name: 'Barangay Clearance',
    group: 'Barangay',
    office: 'Barangay Hall',
    fee: '₱50.00',
    days: '1-2 working days',
    status: 'Published',
    published_version: 1,
    has_draft: false,
    can_manage: true,
  },
  {
    key: 'dokyu_cedula',
    kind: 'dokyu',
    item: 'Cedula',
    name: 'Community Tax Certificate (Cedula)',
    group: 'Treasury',
    office: 'Municipal Treasurer',
    fee: '₱5.00 and up',
    days: 'Same day',
    status: 'Paused',
    published_version: 1,
    has_draft: false,
    can_manage: true,
  },
  {
    key: 'tulong_medical',
    kind: 'tulong',
    item: 'Medical AICS',
    name: 'Medical Assistance (AICS)',
    group: 'AICS',
    office: 'MSWDO',
    fee: 'Free',
    days: '3-5 working days',
    status: 'Published',
    published_version: 1,
    has_draft: false,
    can_manage: true,
  },
];

export const PROGRAMS = (): Program[] => [
  {
    key: 'tulong_medical',
    name: 'Medical Assistance (AICS)',
    item: 'Medical AICS',
    service_status: 'Published',
    window: { mode: 'always', from: '', to: '', slots: null },
    eligibility: { minAge: null, maxAge: null, barangays: [], oncePer: 'none' },
    slots_taken: 1,
    slots_remaining: null,
    window_status: 'Open',
    closed_reason: null,
    overridden: false,
    closed_by_staff: false,
    auto_closed_at: null,
    assistance: { form: 'Cash', amount: '₱1,000 – ₱150,000 per case' },
    version: 0,
  },
];

const FORM = {
  steps: [
    {
      label: 'Clearance Details',
      fields: [
        { key: 'date_of_birth', label: 'Date of Birth', type: 'date', required: true },
        { key: 'age', label: 'Age', type: 'derivedAge', required: false, derivedFromKey: 'date_of_birth' },
        { key: 'purpose', label: 'Purpose', type: 'select', required: true, options: ['Local Employment', 'Others'] },
      ],
    },
  ],
};

/**
 * Adds the A3 staff routes (requests, services, payments, Tulong windows) to a {@link fakeBackend}. Like the server:
 * lists are limited to the caller's barangays, the next steps come from the request's status and the caller's
 * grants, every move checks `version` (409 STALE), and the state changes so a reload shows it. Specs only.
 */
export function fakeServices(api: ReturnType<typeof fakeBackend>) {
  const db = { requests: REQUESTS(), services: SERVICES(), programs: PROGRAMS(), payments: [] as Payment[], n: 10 };
  const who = (c: Call) => /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
  const meOf = (c: Call): StaffMe | undefined => {
    const id = who(c);
    const viewAs = c.headers['x-view-as'];
    return id ? (STAFF_ME[(viewAs || id) as keyof typeof STAFF_ME] as StaffMe | undefined) : undefined;
  };
  const inScope = (me: StaffMe, kind: string, b: string) => {
    const s = me.sidebar.find((t) => t.key === kind)?.visible_barangays;
    return s === null || (s ?? []).includes(b);
  };
  const may = (me: StaffMe, kind: string, item: string, action: string) => can(personFromServer(me), kind, item, action);
  const q = (c: Call) => new URLSearchParams(c.search);

  /** The portal workflow's next steps (backend nextSteps plus the appeal steps). */
  const stepsFor = (me: StaffMe, r: RequestDetail): Step[] => {
    const allRec = r.requirements.every((x) => !x.mandatory || x.received);
    const mk = (label: string, action: string, to: string, blocked = '', danger = false): Step => ({
      label,
      action,
      to,
      danger,
      allowed: may(me, r.kind, r.item, action),
      blocked,
    });
    const reject = mk('Reject', 'Approve', 'Rejected', '', true);
    if (r.appeal?.state === 'open') {
      const same = r.appeal.rejected_by === me.person.name ? 'The person who rejected it cannot decide its appeal.' : '';
      return [mk('Grant the appeal', 'Approve', 'Under Verification', same), mk('Deny the appeal', 'Approve', 'Rejected', same, true)];
    }
    switch (r.status) {
      case 'Submitted':
      case 'Resubmitted':
        return [mk('Start verification', 'Process', 'Under Verification'), reject];
      case 'Under Verification':
        return [
          mk('Approve', 'Approve', 'Approved', allRec ? '' : 'Tick every mandatory requirement as received first.'),
          mk('Flag a requirement', 'Process', 'Under Review'),
          reject,
        ];
      case 'Approved':
        return [
          mk('Mark to release', 'Process', 'Mark to Release', r.payment.required && !r.payment.paid ? 'Record the payment first.' : ''),
          reject,
        ];
      case 'Mark to Release':
        return [mk('Release', 'Release', 'Released'), reject];
      case 'Rejected':
        return r.appeal ? [] : [mk('Record an appeal', 'Process', 'Under Review')];
      default:
        return [];
    }
  };
  const view = (me: StaffMe, r: RequestDetail): RequestDetail => {
    const steps = stepsFor(me, r);
    return {
      ...structuredClone(r),
      steps,
      can_work: steps.some((s) => s.allowed),
      missing_actions: [...new Set(steps.filter((s) => !s.allowed).map((s) => s.action))],
    };
  };
  const row = (me: StaffMe, r: RequestDetail) => {
    const v = view(me, r);
    const {
      answers: _a,
      requirements: _q,
      payment: _p,
      history: _h,
      steps: _s,
      missing_actions: _m,
      wrong_level: _w,
      appeal: _ap,
      release: _r,
      rejection: _j,
      request: _rq,
      ...rest
    } = v;
    return rest;
  };
  const bump = (r: RequestDetail, to: string, actor: string, remarks: string | null) => {
    r.status = to;
    r.version += 1;
    r.history.push({ status: to, at: new Date().toISOString(), remarks, actor, by_user_id: null });
  };

  /** The public catalogue item, as `GET /catalog/:key` answers. */
  const catalogItem = (s: ServiceRow) => ({
    key: s.key,
    kind: s.kind,
    item: s.item,
    name: s.name,
    group: s.group,
    office: s.office,
    description: '',
    fee: s.fee,
    days: s.days,
    status: s.status,
    version: s.published_version,
    accepting_requests: s.status === 'Published',
    closed_reason: null,
    handledBy: 'barangay',
    formSpec: FORM,
    process: [],
    requirements: ['One (1) valid government-issued ID', 'Proof of residency'],
    requirements_detail: [
      { label: 'One (1) valid government-issued ID', mandatory: true },
      { label: 'Proof of residency', mandatory: true },
    ],
    payment: { required: s.kind === 'dokyu', amount: 50, methods: ['Onsite'] },
  });

  api.on((c) => {
    const path = c.path;
    if (c.method === 'GET' && path === '/catalog') {
      const items = db.services.filter((s) => s.status === 'Published' || s.status === 'Paused').map(catalogItem);
      return { status: 200, body: { dokyu: items.filter((i) => i.kind === 'dokyu'), tulong: items.filter((i) => i.kind === 'tulong') } };
    }
    let cm: RegExpExecArray | null;
    if (c.method === 'GET' && (cm = /^\/catalog\/([^/]+)$/.exec(path))) {
      const s = db.services.find((x) => x.key === decodeURIComponent(cm![1]) && (x.status === 'Published' || x.status === 'Paused'));
      return s ? { status: 200, body: catalogItem(s) } : envelope(404, 'NOT_FOUND');
    }
    if (!/^\/staff\/(requests|services|payments|programs)/.test(path)) return undefined;
    const me = meOf(c);
    if (!me) return undefined;
    const p = q(c);
    let m: RegExpExecArray | null;

    if (c.method === 'GET' && path === '/staff/requests') {
      const kind = p.get('kind') ?? 'dokyu';
      const sub = kind === 'tulong' ? 'applications' : 'request-queue';
      if (!me.sidebar.find((t) => t.key === kind)?.subs.some((s) => s.slug === sub)) return envelope(403, 'NO_ACCESS');
      const appeal = p.get('appeal');
      // v1.1.2: appeal=open|decided|any|none; without status, every status is searched.
      const status = p.get('status') ?? (appeal ? 'all' : 'open');
      const appealOk = (a: string | null) =>
        !appeal || (appeal === 'any' ? !!a : appeal === 'none' ? !a : appeal === 'decided' ? !!a && a !== 'open' : a === appeal);
      const text = (p.get('q') ?? '').toLowerCase();
      const b = p.get('barangay');
      const open = (s: string) => !['Released', 'Rejected', 'Cancelled', 'Completed'].includes(s);
      const rows = db.requests.filter(
        (r) =>
          r.kind === kind &&
          inScope(me, kind, r.barangay) &&
          may(me, kind, r.item, 'View') &&
          (!b || r.barangay === b) &&
          (status === 'all' || (status === 'open' ? open(r.status) : r.status === status)) &&
          (!text || (r.reference_no + ' ' + r.applicant_name + ' ' + r.type_name).toLowerCase().includes(text)) &&
          (p.get('mine') !== 'true' || r.claimed_by_name === me.person.name) &&
          appealOk(r.appeal_state),
      );
      const limit = Number(p.get('limit') ?? 50);
      return {
        status: 200,
        body: {
          items: rows.slice(0, limit).map((r) => row(me, r)),
          total: rows.length,
          next_cursor: rows.length > limit ? String(limit) : null,
        },
      };
    }
    if (c.method === 'POST' && path === '/staff/requests/walk-in') {
      const b = c.body as {
        resident_id: string;
        service_key: string;
        form_fields: Record<string, unknown>;
        received?: string[];
        pay_now?: string;
      };
      if (!b.form_fields['date_of_birth'])
        return envelope(400, 'FORM_INVALID', 'Some answers need attention', { details: { fields: { date_of_birth: 'Required' } } });
      if (!may(me, 'dokyu', 'Barangay Clearance', 'Process'))
        return envelope(403, 'MISSING_ACTION', 'Needs the Process action on Barangay Clearance');
      const r = request({ id: 'req-new', reference_no: 'DOK-2026-00' + db.n++, status: 'Submitted', source: 'Barangay Encoder' });
      r.requirements.forEach((x) => (x.received = !!b.received?.includes(x.label)));
      db.requests.push(r);
      return { status: 201, body: view(me, r) };
    }
    if ((m = /^\/staff\/requests\/([^/]+)(\/[a-z-]+)?$/.exec(path))) {
      const r = db.requests.find((x) => x.id === decodeURIComponent(m![1]));
      if (!r || !inScope(me, r.kind, r.barangay) || !may(me, r.kind, r.item, 'View')) return envelope(404, 'NOT_FOUND');
      const op = m[2] ?? '';
      if (c.method === 'GET' && !op) return { status: 200, body: view(me, r) };
      const b = (c.body ?? {}) as Record<string, unknown>;
      if (op === '/claim' || op === '/unclaim') {
        if (!may(me, r.kind, r.item, 'Process')) return envelope(403, 'MISSING_ACTION', 'Needs the Process action on ' + r.item);
        if (op === '/claim' && r.claimed_by_name && r.claimed_by_name !== me.person.name) return envelope(409, 'ALREADY_CLAIMED');
        r.claimed_by_name = op === '/claim' ? me.person.name : null;
        r.version += 1;
        return { status: 200, body: view(me, r) };
      }
      if (op === '/requirements') {
        const x = r.requirements.find((q) => q.label === b['requirement']);
        if (!x) return envelope(400, 'UNKNOWN_REQUIREMENT', 'Not a requirement');
        x.received = !!b['received'];
        r.version += 1;
        return { status: 200, body: view(me, r) };
      }
      if (op === '/payment') {
        r.payment = {
          ...r.payment,
          paid: true,
          method: String(b['method']),
          reference: 'PAY-2026-0001',
          or_number: (b['or_number'] as string) ?? null,
        };
        r.paid = true;
        r.version += 1;
        db.payments.push({
          id: 'pay-1',
          ref: 'PAY-2026-0001',
          request_id: r.id,
          request_reference: r.reference_no,
          method: b['method'] as 'Onsite',
          provider: 'counter',
          amount_centavos: 5000,
          amount: '₱50.00',
          status: 'paid',
          paid_at: new Date().toISOString(),
          refunded_centavos: 0,
          created_at: new Date().toISOString(),
          barangay: r.barangay,
          item: r.item,
          refunds: [],
          version: 1,
        });
        return { status: 200, body: view(me, r) };
      }
      if (op === '/transition') {
        if (b['version'] !== undefined && b['version'] !== r.version)
          return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this request; reload it', {
            details: { expected: b['version'], actual: r.version, legacy_code: 'STALE', version: r.version },
          });
        const step = stepsFor(me, r).find((s) => s.to === b['to']);
        if (!step) return envelope(409, 'ILLEGAL_TRANSITION');
        if (!step.allowed) return envelope(403, 'MISSING_ACTION', `Needs the ${step.action} action on ${r.item}`);
        if (step.blocked) return envelope(409, 'STEP_BLOCKED', step.blocked);
        const text = (k: string) => String(b[k] ?? '').trim();
        if (r.status === 'Rejected' && step.to === 'Under Review') {
          if (text('grounds').length < 10)
            return envelope(400, 'GROUNDS_REQUIRED', "Write the resident's grounds (at least 10 characters)");
          r.appeal = {
            grounds: text('grounds'),
            filed_at: new Date().toISOString(),
            state: 'open',
            decision: null,
            decided_at: null,
            decided_by: null,
            filed_by: me.person.name,
            rejected_by: 'Seed Officer',
            rejected_by_user_id: null,
          };
          r.appeal_state = 'open';
          bump(r, 'Under Review', me.person.name, 'Appeal filed: ' + text('grounds'));
        } else if (r.appeal?.state === 'open') {
          if (text('reason').length < 10)
            return envelope(400, 'REASON_REQUIRED', 'Give the reason for the decision (at least 10 characters)');
          r.appeal = {
            ...r.appeal,
            state: step.to === 'Rejected' ? 'denied' : 'granted',
            decision: text('reason'),
            decided_at: new Date().toISOString(),
            decided_by: me.person.name,
          };
          r.appeal_state = r.appeal.state;
          bump(r, step.to, me.person.name, 'Appeal ' + r.appeal.state + ': ' + text('reason'));
        } else if (step.to === 'Rejected') {
          if (text('reason').length < 10) return envelope(400, 'REASON_REQUIRED', 'Give the reason for rejecting (at least 10 characters)');
          r.rejection = { reason: text('reason'), guidance: text('guidance') || null, rejected_at: new Date().toISOString() };
          bump(r, 'Rejected', me.person.name, text('reason'));
        } else if (step.to === 'Released') {
          if (text('released_to').length < 3) return envelope(400, 'RELEASED_TO_REQUIRED', 'Name the person who received it');
          // v1.1.3: { id_type, last4 } instead of id_checked + remarks.
          const idCheck = b['id_type'] ? { id_type: String(b['id_type']), last4: String(b['last4'] ?? '') } : null;
          if (idCheck && !/^\d{4}$/.test(idCheck.last4)) return envelope(400, 'FULL_ID_NOT_ALLOWED', 'Do not enter the full ID number');
          if (!idCheck && text('claim_code').replace(/-/g, '') !== 'ABCD2345') return envelope(422, 'CLAIM_CODE_MISMATCH');
          const labels: Record<string, string> = { philsys: 'PhilSys National ID', umid: 'UMID' };
          r.release = {
            ...r.release!,
            released_at: new Date().toISOString(),
            released_to: text('released_to'),
            released_by: me.person.name,
            method: idCheck ? 'id_checked' : 'claim_code',
            id_check: idCheck ? { ...idCheck, label: (labels[idCheck.id_type] ?? idCheck.id_type) + ' ending ' + idCheck.last4 } : null,
          };
          bump(r, 'Released', me.person.name, 'Released to ' + text('released_to'));
        } else {
          if (step.to === 'Mark to Release')
            r.release = {
              expires_at: '2026-11-03T08:00:00.000Z',
              marked_at: new Date().toISOString(),
              released_at: null,
              released_by: null,
              released_to: null,
              pickup: 'Barangay Matanglad Hall',
              method: null,
            };
          if (step.to === 'Approved' && r.kind === 'tulong') {
            const c = b['amount_approved_centavos'];
            r.request = { ...r.request, amount_approved_centavos: typeof c === 'number' ? c : null };
          }
          bump(r, step.to, me.person.name, text('remarks') || null);
        }
        return { status: 200, body: view(me, r) };
      }
      return envelope(404, 'NOT_FOUND');
    }

    // Like the server: the staff catalogue needs the Services catalogue (Dokyu) or Programs (Tulong) sub function.
    const catalogueSub = (kind: string) =>
      !!me.sidebar.find((t) => t.key === kind)?.subs.some((s) => s.slug === (kind === 'tulong' ? 'programs' : 'services-catalogue'));
    // v1.1.2: counter staff with the queue and Process on the item get the live form of a live service (access walk_in).
    const queueSub = (kind: string) =>
      !!me.sidebar.find((t) => t.key === kind)?.subs.some((s) => s.slug === (kind === 'tulong' ? 'applications' : 'request-queue'));
    let walkIn = false;
    if (path.startsWith('/staff/services')) {
      const one = path === '/staff/services' ? undefined : db.services.find((x) => x.key === decodeURIComponent(path.split('/')[3] ?? ''));
      const k = path === '/staff/services' ? (p.get('kind') ?? 'dokyu') : (one?.kind ?? 'dokyu');
      if (!catalogueSub(k)) {
        walkIn =
          !!one &&
          c.method === 'GET' &&
          /^\/staff\/services\/[^/]+$/.test(path) &&
          one.status === 'Published' &&
          queueSub(k) &&
          may(me, k, one.item, 'Process');
        if (!walkIn) return envelope(403, 'NO_ACCESS', 'No access to Services catalog');
      }
    }
    if (c.method === 'GET' && path === '/staff/services') {
      const kind = p.get('kind');
      return {
        status: 200,
        body: {
          items: db.services
            .filter((s) => s.kind === kind && may(me, s.kind, s.item, 'View'))
            .map((s) => ({ ...s, can_manage: may(me, s.kind, s.item, 'Approve') })),
          can_add: me.person.superAdmin,
        },
      };
    }
    if ((m = /^\/staff\/services\/([^/]+)(\/[a-z]+)?$/.exec(path))) {
      const s = db.services.find((x) => x.key === decodeURIComponent(m![1]));
      if (!s || !may(me, s.kind, s.item, 'View')) return envelope(404, 'NOT_FOUND');
      const detail = (): ServiceDetail => ({
        key: s.key,
        kind: s.kind,
        item: s.item,
        status: s.status,
        published_version: s.published_version,
        draft_version: null,
        live: {
          key: s.key,
          kind: s.kind,
          name: s.name,
          group: s.group,
          office: s.office,
          description: '',
          fee: s.fee,
          days: s.days,
          requirements: ['One (1) valid government-issued ID', 'Proof of residency'],
          process: [],
          handledBy: 'barangay',
          formSpec: FORM,
          payment: { required: s.kind === 'dokyu', amount: 50, methods: ['Onsite'] },
        } as unknown as ServiceDetail['live'],
        draft: null,
        versions: [{ version: 1, published_at: T0, published_by: 'Seed' }],
        optional_requirements: [],
        can_manage: !walkIn && may(me, s.kind, s.item, 'Approve'),
        version: sv(),
        access: walkIn ? 'walk_in' : may(me, s.kind, s.item, 'Approve') ? 'manage' : 'view',
      });
      const sv = () => ((s as { version?: number }).version ??= 1);
      if (c.method === 'GET') return { status: 200, body: detail() };
      if (!may(me, s.kind, s.item, 'Approve')) return envelope(403, 'MISSING_ACTION', 'Needs the Approve action on ' + s.item);
      const ev = p.get('expected_version');
      if (ev !== null && Number(ev) !== sv()) return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this service');
      const to: Record<string, [string[], string]> = {
        '/pause': [['Published'], 'Paused'],
        '/resume': [['Paused'], 'Published'],
        '/archive': [['Published', 'Paused'], 'Archived'],
        '/restore': [['Archived'], 'Published'],
      };
      const mv = to[m[2] ?? ''];
      if (!mv) return envelope(404, 'NOT_FOUND');
      if (!mv[0].includes(s.status)) return envelope(409, 'INVALID_SERVICE_STATUS', `Cannot move a service that is ${s.status}`);
      s.status = mv[1];
      (s as { version?: number }).version = sv() + 1;
      return { status: 200, body: detail() };
    }

    if (c.method === 'GET' && path === '/staff/payments') {
      if (!me.sidebar.some((t) => t.key === 'payments')) return envelope(403, 'NO_ACCESS');
      const rows = db.payments.filter(
        (x) => (!p.get('status') || x.status === p.get('status')) && (!p.get('barangay') || x.barangay === p.get('barangay')),
      );
      const from = Number(p.get('cursor') ?? 0);
      const limit = Number(p.get('limit') ?? 50);
      return {
        status: 200,
        body: {
          items: rows.slice(from, from + limit),
          total: rows.length,
          next_cursor: rows.length > from + limit ? String(from + limit) : null,
        },
      };
    }
    if (c.method === 'POST' && (m = /^\/staff\/payments\/([^/]+)\/refund$/.exec(path))) {
      const pay = db.payments.find((x) => x.id === decodeURIComponent(m![1]));
      if (!pay) return envelope(404, 'NOT_FOUND');
      if (!may(me, 'payments', 'Transactions', 'Refund')) return envelope(403, 'MISSING_ACTION');
      Object.assign(pay, { status: 'refunded', refunded_centavos: pay.amount_centavos, version: pay.version + 1 });
      return { status: 200, body: pay };
    }

    if (c.method === 'GET' && path === '/staff/programs') {
      if (!me.sidebar.find((t) => t.key === 'tulong')?.subs.some((s) => s.slug === 'windows-and-eligibility'))
        return envelope(403, 'NO_ACCESS');
      return { status: 200, body: { items: db.programs.filter((x) => may(me, 'tulong', x.item, 'View')) } };
    }
    if (c.method === 'PUT' && (m = /^\/staff\/programs\/([^/]+)\/window$/.exec(path))) {
      const prog = db.programs.find((x) => x.key === decodeURIComponent(m![1]));
      if (!prog) return envelope(404, 'NOT_FOUND');
      if (!me.person.superAdmin && !may(me, 'tulong', prog.item, 'Approve')) return envelope(403, 'MISSING_ACTION');
      const b = c.body as { window?: Program['window']; open?: boolean; reason?: string; reset?: boolean; version?: number };
      if (b.version !== undefined && b.version !== prog.version)
        return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this window; reload it', {
          details: { expected: b.version, actual: prog.version, version: prog.version },
        });
      if (b.open === false && (b.reason ?? '').trim().length < 5)
        return envelope(400, 'REASON_REQUIRED', 'Say why applications are closed (at least 5 characters)');
      if (b.window) Object.assign(prog, { window: b.window, overridden: true });
      if (b.open === false)
        Object.assign(prog, {
          window_status: 'Closed',
          closed_by_staff: true,
          closed_reason: 'Applications are closed: ' + b.reason!.trim(),
        });
      if (b.open === true) Object.assign(prog, { window_status: 'Open', closed_by_staff: false, closed_reason: null });
      prog.version += 1;
      return { status: 200, body: prog };
    }
    return undefined;
  });

  return {
    db,
    /** Someone else moves a request (bumps its version), as another staff member would. */
    touch(id: string, to: string) {
      bump(
        db.requests.find((x) => x.id === id)!,
        to,
        'Other Staff',
        null,
      );
    },
    /** Someone else saves the service (bumps its version). */
    touchService(key: string) {
      const s = db.services.find((x) => x.key === key)! as { version?: number };
      s.version = (s.version ?? 1) + 1;
    },
    /** Someone else saves the program: bumps its version and optionally changes fields (e.g. the slots). */
    touchProgram(key: string, change: (p: (typeof db.programs)[number]) => void = () => {}) {
      const prog = db.programs.find((x) => x.key === key)!;
      change(prog);
      prog.version += 1;
    },
  };
}

export type FakeServices = ReturnType<typeof fakeServices>;
