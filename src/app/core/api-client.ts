import { Injectable, inject } from '@angular/core';
import { API_CONFIG } from './api-config';
import { serverCopy } from './error-copy';
import { ServerClock } from './server-clock';

/**
 * The backend's one error shape, `{error: {code, message, details}}`, as a thrown value.
 * Read `code`, never `message`: codes are stable, server messages may change (client guide).
 * `status` 0 means the server could not be reached.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly serverMessage: string,
    readonly details?: unknown,
    /** Seconds to wait, from `Retry-After` on a 429. */
    readonly retryAfter?: number,
  ) {
    super(serverMessage || code);
    this.name = 'ApiError';
  }
}

/** A field problem from `details[]`, with its JSON-pointer `path`. */
export interface FieldProblem {
  path: string;
  message: string;
}

export function fieldProblems(err: ApiError): FieldProblem[] {
  const d = err.details;
  if (!Array.isArray(d)) return [];
  return d
    .filter((x): x is { path?: unknown; message?: unknown } => !!x && typeof x === 'object')
    .map((x) => ({
      path: typeof x.path === 'string' ? x.path : '',
      message: typeof x.message === 'string' ? x.message : 'Check this field',
    }));
}

/**
 * The server could not read the record's id in the address (/disasters/abc): a 400 or 422 about the id, or about nothing
 * else. `names` are the ids the read sends besides `id` ("lot_id").
 */
export function badRecordId(err: unknown, ...names: string[]): boolean {
  if (!(err instanceof ApiError) || (err.status !== 400 && err.status !== 422)) return false;
  const paths = fieldProblems(err).map((p) => p.path.replace(/^\//, '').toLowerCase());
  return !paths.length || paths.some((p) => p === 'id' || p.endsWith('/id') || names.includes(p));
}

/**
 * A link that leads to no record (edge cases N1 to N18, 25 Dec 2026): nothing there, or an id the server can't read. The
 * page shows `app-not-here` with a way back to its list, never "Id: enter a valid ID" with a Try again that can't help.
 * A 403 is each page's own: it may name the access that is missing.
 */
export const noSuchRecord = (err: unknown, ...names: string[]): boolean =>
  (err instanceof ApiError && err.status === 404) || badRecordId(err, ...names);

/** What a person reads for an error code. Copy is the portal's own; the server's message is only a last resort. */
const COPY: Record<string, string> = {
  // Matrix G M11 (24 Dec 2026): the barangay chosen at the top isn't one this page can find (the page sets this code).
  BARANGAY_UNKNOWN: 'That barangay isn’t in the list here. Choose another barangay at the top, or all of them.',
  // Relief plan 4.12 (18 Dec 2026): the allowance, waiting list and one-open-request codes, in staff words.
  RELIEF_NOT_YET_ELIGIBLE: 'This family can’t get its next pack yet. Put the request on the waiting list.',
  RELIEF_PENDING_PACK: 'This family has a pack waiting to be collected. Hand that one out first.',
  RELIEF_OPERATION_CAP_REACHED: 'This family has had all the packs this relief operation allows.',
  RELIEF_OPERATION_CLOSED: 'This relief operation has ended. Choose the operation now running.',
  RELIEF_REQUEST_ALREADY_OPEN: 'This family already has a request open. Open that one instead.',
  RELIEF_WAITING_NOT_NEEDED: 'This family can get a pack now, or the request needs a decision. Reload and decide it.',
  RELIEF_MAKEUP_LIMIT: 'This family already had a make-up pack this period.',
  RELIEF_MAKEUP_SELF_APPROVAL: 'Someone else must approve the make-up pack you asked for.',
  RELIEF_APPEAL_WINDOW_CLOSED: 'The 30 days to appeal have passed.',
  RELIEF_APPEAL_ALREADY_USED: 'This decision was already appealed once.',
  RELIEF_OPERATION_EVENT_REQUIRED: 'Choose the disaster this relief operation is for.',
  NO_API: 'This is not available in the sample version.',
  NETWORK: "The server can't be reached. Check your connection and try again.",
  TIMEOUT: 'The server is taking too long to answer. Try again.',
  INVALID_CREDENTIALS: 'That email, mobile number, or password is not right.',
  ACCOUNT_DISABLED: 'This account is turned off. Ask your Super Admin.',
  UNAUTHORIZED: 'Your session has ended. Sign in again.',
  INVALID_TOKEN: 'Your session has ended. Sign in again.',
  TOKEN_EXPIRED: 'Your session has ended. Sign in again.',
  SESSION_REVOKED: 'You were signed out. Sign in again.',
  STAFF_ONLY: 'This account is not an LGU staff account. Residents use the Milagros app.',
  NO_ACCESS: 'You do not have access to this.',
  MISSING_ACTION: 'Your access does not include this action.',
  OUT_OF_SCOPE: 'This record belongs to a barangay outside your access.',
  CASHIER_ROLE_REQUIRED: "Only the Municipal Treasurer's Office records payments. Ask a cashier to record it.",
  REQUEST_CLOSED: 'This request is closed (cancelled, rejected or released), so it takes no payment.',
  PAYMENT_NOT_PENDING: 'This payment is no longer waiting to be paid.',
  ALREADY_PAID: 'This request is already paid.',
  VIEW_AS_FORBIDDEN: 'Only the Super Admin can view the portal as someone else.',
  // Decided 26 Dec 2026: viewing as someone else is to look only, and staff limited to some barangays manage their own people.
  VIEW_AS_READ_ONLY: 'You are only looking at the portal as someone else, so nothing was saved. Go back to your own view first.',
  STAFF_OUT_OF_SCOPE: 'You manage only the staff of your own barangays. Ask the Super Admin for the others, and for roles.',
  ACCESS_RIGHT_SUPER_ADMIN_ONLY:
    'Only the Super Admin gives someone the right to give or take away access (Grant and Revoke on Permissions).',
  SUPER_ADMIN_ONLY: 'Only the Super Admin, signed in as themselves, can do this.',
  VERSION_CONFLICT: 'Someone else changed this record. Reload it and try again.',
  ROLE_BUILT_IN: 'This role cannot be deleted on this server yet. Change it instead.',
  ROLE_IN_USE: 'People still hold this role. Give them another role first, then delete it.',
  NOT_FOUND: 'That record no longer exists.',
  VALIDATION_FAILED: 'Some details need fixing.',
  PAYLOAD_TOO_LARGE: 'That is too large to send.',
  INTERNAL: 'Something went wrong on the server. Try again in a moment.',
  // FE-31 (BE-24): a number the resident verified is theirs; staff remove it with a reason instead.
  MOBILE_VERIFIED_BY_RESIDENT:
    'The resident verified this mobile number in the app, so it cannot be changed here. Use Remove number with a reason; the resident then verifies a new one.',
  NO_MOBILE: 'This resident has no mobile number to remove.',
  // FE-24: advisory audiences (communities and memberships).
  INVALID_TARGETING_TIME:
    "The audience's check must be current: Valid until after today and at most a year away. If its check ran out, edit the audience and give a new Valid until first.",
  TARGETING_CHECK_PREDATES_CHANGE: 'This changed a moment ago. Try again.',
  COMMUNITY_PARENT_IMMUTABLE: "An audience's barangay cannot change. Make a new audience for another barangay.",
  INVALID_COMMUNITY_MEMBER:
    "This resident can't be in this audience now: their account is turned off or blocked, or they moved to another barangay. Remove them from this audience instead.",
  // QA (10 Dec 2026, live admin test): command and response, said in plain words instead of the server's internal terms.
  RESOURCE_ALLOCATED: 'This team is out on an incident right now. Release it from that incident first, then check or change it.',
  RESPONDER_ALREADY_ALLOCATED:
    'The team lead or a driver you chose is still assigned to another incident. Release them from that incident first, or choose another team.',
  INVALID_READINESS_TIME:
    "Check the times: the check can't be earlier than the resource's last change or later than now, and it stays valid for at most 24 hours after it was done.",
  READINESS_CHECKS_REQUIRED: 'Tick every readiness check before you save.',
  DISPATCH_TEAM_LEAD_REQUIRED: 'Choose a team lead from the teams you selected.',
  CAPABILITY_SHORTFALL: "The teams you chose don't cover what this incident needs. Add a team, or change the needs.",
  RESOURCE_NOT_AVAILABLE:
    'Not enough of that team is free now. Send fewer, or check its readiness and whether it is out on another incident.',
  INCIDENT_NOT_VALIDATED: 'Validate the incident before you send a team.',
  RESPONDER_EVENT_SCOPE: "A person you chose isn't assigned to this disaster. Choose another team.",
  CANCEL_NOT_PERMITTED: "This dispatch can't be cancelled at this stage.",
  INDEPENDENT_CLOSURE_REVIEW_REQUIRED:
    "Another staff member with Close access must approve this closure. You can't approve a closure you proposed.",
  // E2E (11 Dec 2026): a refused closure names the field to fill in (cases.ts closure), never the server's internal terms.
  CLOSURE_EVIDENCE_REQUIRED:
    'Some details need fixing. Why some proof is missing: fill this in. It is needed when no team was sent, or when there are no photos or files from the response or for the closure.',
  CLOSURE_COUNT_REQUIRED: 'Some details need fixing. People assisted: enter a number, 0 if none.',
  RESPONSE_REQUIRED:
    'Closure can be proposed once the response has started, or for a received report reviewed as a duplicate or not actionable.',
  NO_HANDOFF_REASON_REQUIRED:
    'Some details need fixing. Why not (under “Did another office take in people from this incident?”): fill this in.',
  // Advisories: review and approval only work while the advisory is within its issue and expiry times.
  ADVISORY_NOT_CURRENT:
    'An advisory can be reviewed and approved only between its issue time and its expiry time. Wait until the issue time, or edit the draft so it starts now.',
  // Flow 04 (10 Dec 2026): Publish waits for a follow-up where the advisory can't reach every resident.
  COVERAGE_FOLLOWUP_REQUIRED:
    "Some residents in this audience can't be reached. Before publishing, add a follow-up for them, due today or later, in Coverage & outreach › Follow-up.",
  // E2E (10 Dec 2026): Approve takes only a review of the current content and the audience as it is now.
  CURRENT_ADVISORY_REVIEW_REQUIRED:
    'The review is out of date: the content or the audience changed after it was recorded. Tick the three checks and press Record review again, then approve.',
  REPLACEMENT_NOT_CURRENT: 'Choose a replacement that is published, in effect now and from the same issuing office.',
  // Practice arrivals and checkouts are recorded by ordinary staff signed in as themselves.
  ARRIVAL_ACTUAL_ACTOR:
    "Sample arrivals are recorded by staff signed in as themselves. The Super Admin, or someone viewing the portal as another person, can't record one.",
  CHECKOUT_ACTUAL_ACTOR:
    "Sample checkouts are recorded by staff signed in as themselves. The Super Admin, or someone viewing the portal as another person, can't record one.",
  // Evacuees: one family whose resident account is missing or turned off stops the family list.
  EVAC_ACCOUNT_BLOCKED:
    "A resident account in these family records is turned off or missing, so the families can't be shown. Ask an administrator to check the household records.",
};

/**
 * A 409 that means the record changed since this page read it, so a reload and a comparison make sense. Every other
 * 409 is a rule the server applied (a team already out, a time window): the page says why and keeps the form open.
 */
export function isStaleWrite(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  return err.code === 'VERSION_CONFLICT' || err.code === 'STALE' || /_(CHANGED|STALE)$/.test(err.code);
}

/**
 * A form's visible labels by the JSON-pointer `path` the server puts in `details[]`, e.g.
 * `{'/triage/notes': 'Private triage notes'}`. A `*` segment matches one array index, and `{n}` in the
 * label becomes that index plus one: `{'/triage/requirements/* /quantity': 'Required quantity {n}'}` (no space).
 */
export type FieldLabels = Readonly<Record<string, string>>;

/** A path or a label key as its segments: `/a/b`, `a/b` and `a.b` are the same field. */
const segments = (p: string) => (p.startsWith('/') ? p : '/' + p.replace(/\./g, '/')).split('/').slice(1);

/**
 * The visible label for a problem's path, or `null` when the form has none for it. Accepts `a.b` paths too, and label
 * keys written with or without the leading `/` (`{ scope: 'Barangays' }` and `{ '/scope': 'Barangays' }` alike; a key
 * without it never matched before 20 Dec 2026, so those forms showed the server's words without the field's name).
 */
export function fieldLabel(path: string, labels: FieldLabels): string | null {
  const segs = segments(path);
  if (!segs.length || !segs[0]) return null;
  for (const [pattern, label] of Object.entries(labels)) {
    const want = segments(pattern);
    if (want.length !== segs.length) continue;
    let index: number | null = null;
    if (want.every((w, i) => w === segs[i] || (w === '*' && /^\d+$/.test(segs[i]) && ((index ??= Number(segs[i])), true)))) {
      return index === null ? label : label.replace('{n}', String(index + 1));
    }
  }
  return null;
}

/** zod's default wording, which the server passes through in `details[].message`, said the portal's way. */
const PLAIN: [RegExp, (m: RegExpMatchArray) => string][] = [
  [
    /^(?:Required|Too small: expected string to have >=?1 characters?|Invalid input: expected \w+, received (?:undefined|null))$/i,
    () => 'fill this in',
  ],
  [/^Too small: expected string to have >=(\d+) characters?$/i, (m) => `use at least ${m[1]} characters`],
  [/^Too big: expected string to have <=(\d+) characters?$/i, (m) => `use ${m[1]} characters or fewer`],
  [/^Too small: expected (?:number|int|bigint) to be >=(-?[\d.]+)$/i, (m) => `enter ${m[1]} or more`],
  [/^Too small: expected (?:number|int|bigint) to be >(-?[\d.]+)$/i, (m) => `enter more than ${m[1]}`],
  [/^Too big: expected (?:number|int|bigint) to be <=(-?[\d.]+)$/i, (m) => `enter ${m[1]} or less`],
  [/^Too big: expected (?:number|int|bigint) to be <(-?[\d.]+)$/i, (m) => `enter less than ${m[1]}`],
  [/^Too small: expected array to have >=(\d+) items?$/i, (m) => `add at least ${m[1]}`],
  [/^Too big: expected array to have <=(\d+) items?$/i, (m) => `add no more than ${m[1]}`],
  [/^Invalid (?:option|enum value)\b/i, () => 'choose one of the options'],
  [/^Invalid (?:UUID|GUID)\b/i, () => 'enter a valid ID'],
  // Live (24 Dec 2026, test matrix D2.5): zod's "Invalid ISO datetime" for a date and time left empty or mistyped.
  [/^Invalid ISO datetime\b/i, () => 'choose a date and time'],
  [/^Invalid ISO date\b/i, () => 'choose a date'],
  [/^Invalid input: expected \w+, received \w+$/i, () => 'check this value'],
  // Matrix G J24 (24 Dec 2026): zod's regex check ("Invalid string: must match pattern /^…$/") never shows its pattern.
  [/^Invalid string: must match pattern\b/i, () => 'check how it is written'],
  // Final run (11 Dec 2026): "Give the due date (due_on) as YYYY-MM-DD", for a date field left empty.
  [/^Give the .+ as YYYY-MM-DD$/i, () => 'choose a date'],
  // Live (20 Dec 2026): 'Unknown barangay "X"; use one of the 27 (GET /api/v1/barangays)'.
  [/^Unknown barangay "(.+)"(?:; use one of the \d+)?$/i, (m) => `there is no barangay called "${m[1]}"`],
];

/**
 * A field's key the server names in brackets ("the due date (due_on)") is never shown (final run, 11 Dec 2026), nor an
 * address of the API ("(GET /api/v1/barangays)", live 20 Dec 2026).
 */
const withoutKeys = (message: string) =>
  message.replace(/\s*\([a-z][a-z0-9]*(?:_[a-z0-9]+)+\)/g, '').replace(/\s*\((?:GET|POST|PUT|PATCH|DELETE)\s+\/[^)]*\)/g, '');

/** One field's problem as a short clause: zod's defaults reworded; a server's own (friendlier) sentence kept. */
export function plainProblem(message: string): string {
  const m = withoutKeys(message.trim()).replace(/\.+$/, '');
  for (const [re, say] of PLAIN) {
    const hit = m.match(re);
    if (hit) return say(hit);
  }
  // A full sentence (it ends with a full stop) keeps its capital: it may start with a name ("Municipal Mayor covers …").
  if (/\.\s*$/.test(message)) return m;
  return /^[A-Z][a-z]/.test(m) ? m.charAt(0).toLowerCase() + m.slice(1) : m;
}

/** A field's path in words when the form gave no label: `/location/description` becomes "Location description". */
function pathWords(path: string): string {
  const segs = path.split(/[/.]/).filter((x) => x && !/^\d+$/.test(x));
  const last = segs.slice(-2).join(' ').replace(/_/g, ' ').trim();
  return last ? last.charAt(0).toUpperCase() + last.slice(1).toLowerCase() : '';
}

/** A problem whose field the form did not label: named from its path; a server's own sentence is kept as it is. */
function unlabeledProblem(p: FieldProblem): string {
  const m = withoutKeys(p.message.trim()).replace(/\.+$/, '');
  if (!PLAIN.some(([re]) => re.test(m))) return m + '.';
  const where = pathWords(p.path);
  const said = plainProblem(m);
  return where ? where + ': ' + said + '.' : said.charAt(0).toUpperCase() + said.slice(1) + '.';
}

/** When the server sends no message (QA9-01). */
const GENERIC_ERROR = 'Something went wrong. Please try again, or contact the system administrator.';

/** Codes whose `details[]` name form fields as `{path, message}`: schema validation, and the command triage checks. */
const FIELD_DETAIL_CODES = ['VALIDATION_FAILED', 'TRIAGE_EVIDENCE_REQUIRED', 'DUPLICATE_REVIEW_REQUIRED'];

/**
 * A clean sentence for any error the portal shows: known codes get the portal's copy or its plain wording of the server's
 * message (error-copy.ts); the rest show the server's own message, already plain. No code is ever shown.
 * Pass the form's {@link FieldLabels} to have a `VALIDATION_FAILED`, or a triage check that lists its missing items,
 * name each field by its visible label ("Some details need fixing. Private triage notes: fill this in."). Without
 * labels, or when no path has one, the message is the same as before.
 */
export function describeError(err: unknown, labels?: FieldLabels): string {
  if (!(err instanceof ApiError)) return 'Something went wrong. Try again.';
  if (err.code === 'RATE_LIMITED') {
    const s = err.retryAfter && err.retryAfter > 0 ? err.retryAfter : 60;
    return `Too many tries. Wait ${s} ${s === 1 ? 'second' : 'seconds'} and try again.`;
  }
  if (labels && FIELD_DETAIL_CODES.includes(err.code)) {
    const problems = fieldProblems(err);
    const named = problems.map((p) => {
      const label = fieldLabel(p.path, labels);
      return label ? label + ': ' + plainProblem(p.message) + '.' : null;
    });
    // E2E (10 Dec 2026, flow 05): a problem the form has no label for is still named (from its path), so a refused
    // dispatch lists "Resources" beside "Team lead" and "Instructions" instead of dropping it.
    if (named.some((n) => n !== null))
      return [COPY['VALIDATION_FAILED'], ...new Set(named.map((n, i) => n ?? unlabeledProblem(problems[i])))].slice(0, 9).join(' ');
  }
  if (err.code === 'VALIDATION_FAILED') {
    // QA (10 Dec 2026): name every problem, not only the first, and never zod's own wording.
    const all = fieldProblems(err).map(unlabeledProblem);
    if (all.length) return [COPY['VALIDATION_FAILED'], ...new Set(all)].slice(0, 9).join(' ');
  }
  // QA9-01: never show a code. The portal's own copy, else its plain wording of the server's (error-copy.ts, owner 20 Dec
  // 2026), else the server's message as it is, else one plain sentence.
  const said = err.code.startsWith('HTTP_') ? '' : (err.serverMessage ?? '').trim();
  return COPY[err.code] ?? serverCopy(err.code, err.details) ?? (said || GENERIC_ERROR);
}

export interface RequestOptions {
  /** Authenticated original evidence shares the JSON client's refresh/denial handling. */
  responseType?: 'blob' | 'download';
  /** Query parameters; `undefined` and `null` are left out. */
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Send without the session token (sign-in, public reads). */
  anonymous?: boolean;
  /** Internal: this is already the retry after a refresh. */
  retried?: boolean;
  /** Accountable commands may require explicit recovery instead of a POST retry after a 401. */
  retryUnauthorized?: boolean;
  signal?: AbortSignal;
  /** Recheck reviewed identity/authority after asynchronous refresh, immediately before dispatch. */
  dispatchGuard?: () => boolean;
}

/**
 * The one way the portal talks to the backend. Adds the base URL, the Bearer token and `X-View-As`,
 * sends and reads JSON, and turns every non-2xx reply into an {@link ApiError}. A 401 on a signed-in call
 * tells the session owner (see {@link onUnauthorized}) so the person goes back to sign-in.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly config = inject(API_CONFIG);
  private readonly serverClock = inject(ServerClock);

  /** Supplied by the session owner (AccessService). */
  token: () => string | null = () => null;
  viewAs: () => string | null = () => null;
  onUnauthorized: (err: ApiError) => void = () => {};
  /**
   * Renews the session (`POST /auth/refresh`) and reports whether it worked; it fails when the server gave no answer.
   * Supplied by the session owner. Calls go through {@link refreshOnce}, so many expiries or 401s at the same time share
   * one refresh.
   */
  refreshSession: (() => Promise<boolean>) | null = null;
  /** True when the access token has expired or is about to (checked before sending). */
  tokenExpiring: () => boolean = () => false;
  private refreshing: Promise<boolean> | null = null;

  /** One refresh at a time: every caller that needs it waits for the same call. */
  refreshOnce(): Promise<boolean> {
    if (!this.refreshSession) return Promise.resolve(false);
    this.refreshing ??= this.refreshSession().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /**
   * Waits for the shared renewal, but no longer than the call's own signal allows. The renewal itself goes on, because its key
   * works only once, and the next call joins it. A reload on a line that hangs said "Loading…" without a way out (25 Dec 2026).
   */
  private renewed(signal?: AbortSignal): Promise<boolean> {
    const renewal = this.refreshOnce();
    if (!signal) return renewal;
    return new Promise<boolean>((done, fail) => {
      // As fetch does below: out of time reads as a lost connection, and a page that was left as nothing at all.
      const stop = () =>
        fail(
          (signal.reason as Error | undefined)?.name === 'TimeoutError'
            ? new ApiError(0, 'NETWORK', 'Network error')
            : new DOMException('Request context changed', 'AbortError'),
        );
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
      void renewal.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
    });
  }

  get enabled() {
    return this.config.mode === 'api' && !!this.config.baseUrl;
  }

  url(path: string, query?: RequestOptions['query']): string {
    if (!this.config.baseUrl) throw new ApiError(0, 'NO_API', 'This is not available in the sample version.');
    const q = Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null);
    const qs = q.length ? '?' + new URLSearchParams(q.map(([k, v]) => [k, String(v)])).toString() : '';
    return this.config.baseUrl + (path.startsWith('/') ? path : '/' + path) + qs;
  }

  get<T>(path: string, opts: RequestOptions = {}) {
    return this.request<T>('GET', path, opts);
  }
  getBlob(path: string, opts: RequestOptions = {}) {
    return this.request<Blob>('GET', path, {
      ...opts,
      responseType: 'blob',
      headers: { accept: 'application/octet-stream', ...opts.headers },
    });
  }
  /** A file download: the bytes plus the response headers (file name, `X-Export-*` counts). Errors are the usual ApiError. */
  download(path: string, opts: RequestOptions = {}) {
    return this.request<{ blob: Blob; headers: Headers }>('GET', path, {
      ...opts,
      responseType: 'download',
      headers: { accept: '*/*', ...opts.headers },
    });
  }
  post<T>(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.request<T>('POST', path, { ...opts, body });
  }
  put<T>(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.request<T>('PUT', path, { ...opts, body });
  }
  patch<T>(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.request<T>('PATCH', path, { ...opts, body });
  }
  delete<T>(path: string, opts: RequestOptions = {}) {
    return this.request<T>('DELETE', path, opts);
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    // Looking at the portal as someone else is to look only (decided 26 Dec 2026; the server refuses it too). Signing out and
    // going on to another person still work.
    if (method !== 'GET' && !opts.anonymous && this.viewAs() && !/^\/(auth|staff\/view-as)\//.test(path))
      throw new ApiError(403, 'VIEW_AS_READ_ONLY', 'Looking only');
    // An access token about to expire is renewed first (shared with any other call doing the same). When that gets no answer
    // the call goes out all the same: the token may have a moment left, and a 401 below asks once more. A command that may
    // not be sent again is not sent at all, because its 401 would end the session.
    if (!opts.anonymous && !opts.retried && this.refreshSession && this.token() && this.tokenExpiring())
      await this.renewed(opts.signal).catch((e: unknown) => {
        if (opts.retryUnauthorized === false || opts.signal?.aborted) throw e;
      });
    const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
    const token = opts.anonymous ? null : this.token();
    if (token) headers['authorization'] = 'Bearer ' + token;
    const viewAs = opts.anonymous ? null : this.viewAs();
    if (viewAs) headers['x-view-as'] = viewAs;
    let body: BodyInit | undefined;
    if (opts.body !== undefined) {
      if (opts.body instanceof FormData) body = opts.body;
      else {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(opts.body);
      }
    }

    if (opts.signal?.aborted || (opts.dispatchGuard && !opts.dispatchGuard()))
      throw new DOMException('Request context changed', 'AbortError');

    let res: Response;
    const sent = Date.now();
    try {
      res = await fetch(this.url(path, opts.query), { method, headers, body, signal: opts.signal });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if ((e as Error)?.name === 'AbortError') throw e;
      throw new ApiError(0, 'NETWORK', 'Network error');
    }
    const got = Date.now();

    if (res.ok) {
      if (res.status === 204 || res.status === 304) return undefined as T;
      if (opts.responseType === 'blob') return (await res.blob()) as unknown as T;
      if (opts.responseType === 'download') return { blob: await res.blob(), headers: res.headers } as unknown as T;
      const text = await res.text();
      const answer = (text ? JSON.parse(text) : undefined) as T;
      // Only a fresh read: a save sent a second time gets its first answer back, with the server's time of then.
      // The `Date` header only of a signed-in read: no cache keeps that answer, so the time on it is the time of now.
      if (method === 'GET') this.serverClock.learn(answer, sent, got, token ? res.headers.get('date') : null);
      return answer;
    }

    const err = await toApiError(res);
    if (res.status === 401 && token) {
      // The token changed while this call was out (another call refreshed it): just try again with the new one.
      if (opts.retryUnauthorized !== false && !opts.retried && this.token() && this.token() !== token)
        return this.request<T>(method, path, { ...opts, retried: true });
      // Otherwise renew once (shared) and try again. A refused refresh ends the session; one without an answer fails this
      // call as a dropped request does, and the person stays signed in (25 Dec 2026).
      if (opts.retryUnauthorized !== false && !opts.retried && this.refreshSession && (await this.renewed(opts.signal)))
        return this.request<T>(method, path, { ...opts, retried: true });
      // Any 401 that is left means the session is over (expired, revoked, disabled).
      this.onUnauthorized(err);
    }
    throw err;
  }
}

/** Reads the error envelope; a body that is not one still becomes an ApiError with an HTTP_<status> code. */
export async function toApiError(res: Response): Promise<ApiError> {
  const retry = Number(res.headers.get('retry-after'));
  const retryAfter = Number.isFinite(retry) && retry > 0 ? retry : undefined;
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    parsed = undefined;
  }
  const e = (parsed as { error?: { code?: unknown; message?: unknown; details?: unknown } } | undefined)?.error;
  if (e && typeof e.code === 'string')
    return new ApiError(res.status, e.code, typeof e.message === 'string' ? e.message : '', e.details, retryAfter);
  return new ApiError(res.status, 'HTTP_' + res.status, res.statusText || '', undefined, retryAfter);
}
