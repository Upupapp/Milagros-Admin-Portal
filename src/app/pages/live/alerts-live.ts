import { ADVISORY_DRAFTS, advisoryDraftGroups, disasterInTitle, draftTitle, signalsNamed } from '../../core/advisory-drafts';
import { PlainRecord } from '../plain-record';
import { DidNote } from '../../core/did-note';
import { AdvisorySummary } from './advisory-summary';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { revealAlert } from '../reveal-alert';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError, FieldLabels, badRecordId, describeError, isStaleWrite } from '../../core/api-client';
import { keepTyped, sameBoxes } from '../../core/keep-typed';
import { plainKey } from '../../core/plain-words';
import {
  AlertBundle,
  AlertChecks,
  AlertCommunity,
  AlertContent,
  AlertContext,
  AlertDelivery,
  AlertHistory,
  AlertKey,
  AlertStage,
  AlertTask,
  AlertsApi,
  AlertCoverage,
  AlertOwner,
  AlertSmsNeeds,
  CanonicalAlert,
  RETRY_MAX,
  deliveryReason,
  emptyAlertContent,
  everyAdvisory,
  isSmsProvider,
  sendAgainTakes,
  sentCount,
  skippedNote,
  wroteHow,
} from '../../core/alerts-api';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { OfficeAssignmentHint } from './office-hint';
import { ComposeStash } from '../../core/audiences';
import { typedWork } from '../../core/typed-work';
import { PageParts } from '../page-parts';
import { Icon } from '../../core/ui';
import { dateTime, dayTime, manilaDay, manilaMidnight, ManilaPipe } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { InfoTip } from '../info-tip';
import { ConfirmDialog } from './live-bits';
import { limitedArea } from '../../core/advisory-scope';
import { barangaysText } from '../../core/barangays';
import { num } from '../../core/money';
import { BackLink } from '../back-link';
import { AdvisoryPhone, AdvisoryPhoneView, MOST_SMS_TEXTS, smsTexts, smsWideMarks } from './advisory-phone';
import { NotHere } from '../not-here';
import { ContentApi } from '../../core/content-api';
import { CentreProfilesApi, type ManagedCentre } from '../../core/centre-profiles-api';
import { CentreReadinessApi } from '../../core/centre-readiness-api';
import { deskOf } from './check-in-copy';
import { textHas } from '../../core/text-match';
import { WhoCanRound } from '../../core/who-can';
import { WhoCanNote } from './who-can';
import { WhoDoes } from '../who-does';

/** "1 resident", "1,204 residents". */
/** The follow-up form with nothing in it. */
const noFollowup = () => ({ community_id: '', owner_person_id: '', finding: '', action: '', due_on: '' });
const people = (k: number) => num(k) + (k === 1 ? ' resident' : ' residents');
/** "a", "a and b", "a, b and c". */
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));

/** WA3 (25 Dec 2026): an approver who changed someone else's advisory last: why they can't approve it now, and when they can. */
const CHANGED_LAST =
  'You changed this advisory last, so someone else approves it. You can approve it again after its writer saves another change.';
/** A request the server itself never answered (the connection dropped, or it is busy or restarting): asking again can help. */
const noAnswer = (e: unknown) => !(e instanceof ApiError) || [0, 429, 502, 503, 504].includes(e.status);
/** Said while there is no connection (I45, 25 Dec 2026); it goes by itself once the page has read the advisory again. */
const OFFLINE =
  'You are offline. What you typed is kept, and the page reads the saved advisory again once you are back. Nothing you just sent is confirmed yet.';
/** QA (1 Dec 2026): what a saved action means and what comes next, in place of "Reload before another action". */
const NEXT_STEP: Record<string, string> = {
  save: 'Draft saved. Next, it is reviewed and approved in Review & publication. Someone else approves what you write.',
  review: 'Reviewed. Next, someone else approves it.',
  approve: 'Approved. You can publish it now.',
  publish: 'Published in the app. Residents in its audience have it in their inbox.',
  withdraw: 'Withdrawn. Residents no longer see it as current.',
  supersede: 'Replaced by the newer advisory.',
  outreach: 'Outreach recorded.',
  followup: 'Follow-up created.',
};

/** Look check (25 Dec 2026): what each line of the history says was done ("Publish publish", "Followup" before). */
const HISTORY_WORDS: Record<string, string> = {
  create: 'Draft written',
  edit: 'Changed',
  adopt: 'Older advisory brought in',
  review: 'Reviewed',
  approve: 'Approved',
  publish: 'Published',
  withdraw: 'Withdrawn',
  supersede: 'Replaced',
  outreach: 'Outreach recorded',
  followup: 'Follow-up added',
  complete_followup: 'Follow-up done',
};

/** Final run (11 Dec 2026): the follow-up form's visible labels, so a server refusal names its fields, never their keys. */
const FOLLOWUP_LABELS: FieldLabels = {
  '/community_id': 'Follow-up community',
  '/owner_person_id': 'Owner',
  '/finding': 'Finding',
  '/action': 'Action',
  '/due_on': 'Due date',
};

/** When residents first had an advisory; for one not published yet, when it was written. */
const shownFrom = (a: CanonicalAlert) => Date.parse(a.published_at ?? (a.state === 'Published' ? a.content.issued_at : a.created_at)) || 0;

/** What can be typed beside an advisory: its own record doesn't hold it, so a newer version says nothing about it. */
type TypedBeside = 'reason' | 'replacement' | 'outreach' | 'followup' | 'source';
const TYPED_BESIDE: TypedBeside[] = ['reason', 'replacement', 'outreach', 'followup', 'source'];
/** Which of them an action sends: once it is saved, that one is no longer waiting. */
const SENT_WITH: Record<string, TypedBeside[]> = {
  save: ['reason'],
  withdraw: ['reason', 'replacement'],
  supersede: ['reason', 'replacement'],
  outreach: ['outreach'],
  followup: ['followup'],
};
/** Test matrix F2.14 (24 Dec 2026): the outreach form's labels, so a refusal names "Target community", never "Community id". */
const OUTREACH_LABELS: FieldLabels = {
  '/community_id': 'Target community',
  '/occurred_at': 'Actual confirmation time',
  '/source': 'Confirmation source',
};

/** Test matrix F1.4: completing a follow-up sends its evidence as `source`; the box is called Completion evidence. */
const COMPLETE_LABELS: FieldLabels = { '/source': 'Completion evidence' };

/**
 * Owner (13 Dec 2026): the push and SMS text a draft starts with. The push carries the title on its own line, so its
 * text is the message; a text message has no title line, so it leads with the title. Both stop at the 1,000-character limit.
 */
export function autoChannelText(d: Pick<AlertContent, 'title' | 'body'>) {
  const title = d.title.trim(),
    body = d.body.trim();
  return { push_text: body.slice(0, 1000), sms_text: (title && body ? title + ': ' + body : title || body).slice(0, 1000) };
}
/**
 * What was typed here, on the advisory as someone else saved it. 25 Dec 2026: a push or SMS text that only follows the title
 * and message wasn't typed. It counted as typed, so with a new title here the text message kept the older message.
 */
export function joinDraft(was: AlertContent, typed: AlertContent, saved: AlertContent): AlertContent {
  const out = keepTyped(was, typed, saved),
    follows = (d: AlertContent, k: 'push_text' | 'sms_text') => !d[k].trim() || d[k] === autoChannelText(d)[k];
  for (const k of ['push_text', 'sms_text'] as const)
    if (follows(typed, k)) out[k] = follows(saved, k) ? autoChannelText(out)[k] : saved[k];
  return out;
}

/** Final run (11 Dec 2026): an advisory's level as the app shows it, a tinted label on its row and page (Info grey, Warning gold, Danger red). */
const LEVEL_LOOK: Record<string, { text: string; tone: string }> = {
  info: { text: 'Info', tone: 'tone-slate' },
  warning: { text: 'Warning', tone: 'tone-gold' },
  danger: { text: 'Danger', tone: 'tone-rose' },
};

@Component({
  selector: 'app-live-alerts',
  imports: [
    DidNote,
    BackLink,
    AdvisoryPhone,
    PlainRecord,
    ManilaPipe,
    PageParts,
    FormsModule,
    RouterLink,
    OfficeAssignmentHint,
    AdvisorySummary,
    Icon,
    InfoTip,
    WhoCanNote,
    WhoDoes,
    ConfirmDialog,
    NotHere,
  ],
  templateUrl: './alerts-live.html',
  styleUrls: ['../vulnerability.css', '../alerts.css', './alerts-live.css'],
})
export class LiveAlertsPage {
  /** QA9-02: server keys in plain words, times in Manila. */
  readonly w = plainKey;
  readonly when = dateTime;
  /** For the template: a time in milliseconds, or Infinity when it is missing. */
  parseTime(iso: string | null | undefined) {
    const t = Date.parse(iso ?? '');
    return Number.isNaN(t) ? Infinity : t;
  }
  /** The server's scope note in staff words (QA9-02); the server keeps its own wording for other clients. */
  readonly api = inject(AlertsApi);
  private readonly content = inject(ContentApi);
  private readonly toasts = inject(Toasts);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private stash = inject(ComposeStash);
  readonly access = inject(AccessService);
  /** Refresh reads the names of who can do what again too. */
  protected readonly round = inject(WhoCanRound);
  private route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly view = this.route.snapshot.data['view'] as string;
  /** E2E (10 Dec 2026): a link may name the step to open (`?step=Follow-up`), by the start of its heading. */
  readonly step = this.route.snapshot.queryParamMap?.get('step') ?? '';
  /** The community whose follow-up the link asks for (`?for=<id>`). */
  private readonly followupFor = this.route.snapshot.queryParamMap?.get('for') ?? '';
  /** `?step=Withdraw` (the board's Withdraw) opens the review track with Withdraw and Replace unfolded under More. */
  readonly openStep = this.step === 'Withdraw' ? 'Review, approve, publish' : this.step;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly currentId = signal('');
  readonly context = signal<Awaited<ReturnType<AlertsApi['context']>> | null>(null);
  readonly rows = signal<CanonicalAlert[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly filter = signal<AlertStage | ''>('');
  readonly office = signal('');
  readonly level = signal('');
  readonly search = signal('');
  readonly communities = signal<AlertCommunity[]>([]);
  readonly communityCursor = signal<string | null>(null);
  readonly bundle = signal<AlertBundle | null>(null);
  readonly draft = signal(emptyAlertContent());
  readonly reason = signal('');
  /**
   * N27: what was typed, asked about before it is lost, and kept when the page has to clear itself (N29). On Compose the
   * advisory; on its own page the reason for withdrawing or replacing it (live run L1.7, 25 Dec 2026: the side menu left
   * at once with a reason typed); on Coverage the outreach and the follow-up being written.
   */
  readonly typed = typedWork({
    read: () => ({
      draft: this.draft(),
      reason: this.reason(),
      replacement: this.replacement(),
      outreach: this.outreachDraft(),
      followup: this.followupDraft(),
      source: this.completionSource(),
    }),
    write: (v) => {
      this.draft.set(v.draft);
      this.reason.set(v.reason);
      this.replacement.set(v.replacement);
      this.outreachDraft.set(v.outreach);
      this.followupDraft.set(v.followup);
      this.completionSource.set(v.source);
    },
    key: () => 'advisory:' + this.view + ':' + (this.id() ?? ''),
    ask: () =>
      this.view === 'compose'
        ? 'This advisory isn’t saved. Leave this page and discard what you typed?'
        : 'What you typed about this advisory isn’t saved. Leave this page and discard it?',
  });
  readonly checks = signal({ audience: false, action: false, equivalence: false });
  readonly reviewSource = signal('');
  readonly latest = signal<AlertBundle | null>(null);
  readonly conflict = signal(false);
  readonly requiresReload = signal(false);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  /**
   * Edge matrix N17-N18 (24 Dec 2026): why the advisory in the link can't be opened (removed, wrong link, outside the
   * person's access), or '' when it can. The page then shows "That advisory is not here" and never an empty form.
   */
  readonly missing = signal('');
  readonly notice = signal('');
  /** QA (1 Dec 2026): the draft just saved on Compose, for the "Go to Review & publication" next step. */
  readonly savedDraft = signal('');
  readonly supportingError = signal('');
  readonly history = signal<AlertHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  /** The version of the advisory whose history was read, or could not be: until then nobody knows who wrote it (`writerUnknown`). */
  private readonly historyDone = signal('');
  /** The latest reading of the history: an earlier one that ends later changes nothing. */
  private historyTurn = 0;
  /** No answer came to that reading (a dropped connection, a busy server), so who wrote it is still not known. */
  private readonly historyDropped = signal(false);
  /** The history's own read failed: a failed read of the deliveries or the tasks is not the history's (30 Dec 2026). */
  private readonly historyLost = signal(false);
  /** 30 Dec 2026: the follow-ups, and how many texts a send needs, could not be read. */
  readonly tasksLost = signal(false);
  readonly smsLost = signal(false);
  readonly withheld = signal(false);
  readonly tasks = signal<AlertTask[]>([]);
  readonly taskCursor = signal<string | null>(null);
  readonly deliveries = signal<AlertDelivery[]>([]);
  readonly deliveryCursor = signal<string | null>(null);
  readonly selectedDeliveries = signal<string[]>([]);
  /** The texts a send needs against the day's limit; null when an older server doesn't say, or nothing can be sent. */
  readonly smsNeeds = signal<AlertSmsNeeds | null>(null);
  readonly channels = signal<('push' | 'sms')[]>([]);
  readonly replacement = signal('');
  readonly outreachDraft = signal({ community_id: '', source: '', occurred_at: '' });
  readonly followupDraft = signal(noFollowup());
  /**
   * E2E (10 Dec 2026): the follow-up owner is picked from the staff the server accepts for the chosen community
   * (`GET /staff/alert-followup-owners`), read when the community is chosen; the signed-in person is picked when listed.
   * Nothing is asked before a community is chosen. `ownersFor` is the community the list belongs to.
   */
  readonly owners = signal<AlertOwner[]>([]);
  readonly ownersFor = signal('');
  readonly ownersLoading = signal(false);
  /** Why the owner list didn't load; shown beside the field. */
  readonly ownerError = signal('');
  /** Final run (11 Dec 2026): what the follow-up form still needs, by its labels, said before anything is sent. */
  readonly followupError = signal('');
  /**
   * Final run (11 Dec 2026): residents of each chosen audience whose membership needs a new check (`current` false on
   * Audiences), read for Compose when the person can manage audiences. Missing means not known.
   */
  readonly staleMembers = signal<Record<string, number>>({});
  private ownersSeq = 0;
  readonly me = computed(() => this.access.signedIn());
  /** E2E (10 Dec 2026): Publish, Withdraw and Replace wait for a confirmation, as other irreversible actions do. */
  readonly ask = signal<'publish' | 'withdraw' | 'supersede' | null>(null);
  /** E2E (10 Dec 2026): the advisories that can replace this one (published, in effect, same office), for a picker. */
  readonly replacements = signal<CanonicalAlert[]>([]);
  readonly replacementError = signal('');
  /** 30 Dec 2026: "none is in effect" and "none is set up yet" only once the lists were really read. */
  readonly replacementsReading = signal(false);
  readonly communitiesRead = signal(false);
  /** The last read of the lists of residents failed; while the first one is out the form says that it is reading. */
  readonly communitiesLost = signal(false);
  /** Why the list has no rows, set by its own read only: failed, or refused (the line above says that). */
  readonly listLost = signal<'' | 'failed' | 'refused'>('');
  readonly completionSource = signal('');
  readonly now = signal(Date.now());
  /**
   * Flow 04 (10 Dec 2026): the communities the advisory can't fully reach (unresolved residents, or residents with no
   * phone or device) that have no open follow-up for this content due today or later. The server refuses Publish until
   * each has one (COVERAGE_FOLLOWUP_REQUIRED), so the page says so first.
   * Final run (11 Dec 2026): the server ties each follow-up to the content revision it was created for (`content_revision`
   * on POST …/followup) and counts only those of the current revision; it has no way to carry one over. `earlier` is the
   * open follow-up set for an earlier wording there, so the page can say why it no longer counts and offer it again.
   * Owner (28 Dec 2026): a server that publishes first names them itself (`followup_needed`), before and after publishing.
   */
  readonly followupNeeds = computed(() => {
    const b = this.bundle();
    if (!b) return [];
    const today = manilaDay(this.now()),
      revision = b.advisory.content_revision,
      earlier = (id: string) =>
        this.tasks().find((t) => t.community_id === id && t.state === 'open' && t.content_revision !== revision) ?? null;
    if (b.followup_needed)
      return b.followup_needed.map((n) => ({
        id: n.community_id,
        name: this.communityName(n.community_id),
        residents: n.residents,
        earlier: earlier(n.community_id),
      }));
    return (
      (b.audience.communities ?? [])
        // E2E (10 Dec 2026): each community by its own residents not reached, as the server's publish gate now does; a
        // server older than that sends null there, and its gate used the advisory's total.
        .filter((c) => (c.unresolved_registered ?? b.audience.unresolved_registered) > 0 || c.missing_phone > 0 || c.missing_device > 0)
        .filter(
          (c) =>
            !this.tasks().some(
              (t) => t.community_id === c.community_id && t.content_revision === revision && t.state === 'open' && t.due_on >= today,
            ),
        )
        .map((c) => ({
          id: c.community_id,
          name: this.communityName(c.community_id),
          residents:
            c.not_reached ?? (c.unresolved_registered ?? b.audience.unresolved_registered) + Math.max(c.missing_phone, c.missing_device),
          earlier: earlier(c.community_id),
        }))
    );
  });
  readonly followupMissing = computed(() => this.followupNeeds().map((n) => n.name));
  /** Owner (28 Dec 2026): this server publishes first and keeps the follow-ups to do; an older one refuses until they are made. */
  readonly publishesFirst = computed(() => !!this.bundle()?.followup_needed);
  /** What is still to do now it is out: a follow-up for each community it doesn't fully reach, until somebody creates one. */
  readonly followupTodo = computed(() =>
    this.publishesFirst() && this.bundle()?.advisory.state === 'Published' ? this.followupNeeds() : [],
  );
  todoWords(n: { name: string; residents: number }) {
    return `Tell the ${people(n.residents)} this advisory can’t reach in ${n.name}.`;
  }
  /** What Publish and Coverage say while a follow-up is missing before publishing: where, and why an earlier one no longer counts. */
  followupNeedWords() {
    const a = this.bundle()?.advisory,
      needs = this.followupNeeds();
    if (!a || this.publishesFirst() || a.published_at || this.isEnded(a.state) || !needs.length) return '';
    const earlier = needs.filter((n) => n.earlier).map((n) => n.name);
    return (
      `Before publishing, add a follow-up for residents this advisory can't reach in ${needs.map((n) => n.name).join(', ')}.` +
      (earlier.length
        ? ` The follow-up for ${earlier.join(', ')} was set for the earlier wording, before the latest edit. A follow-up counts only for the wording it was set for, so the current wording needs its own.`
        : '')
    );
  }
  /** A follow-up's wording in plain words, in place of its content revision number. */
  taskWording(t: AlertTask) {
    const a = this.bundle()?.advisory;
    if (!a || t.content_revision === a.content_revision) return 'Set for the current wording';
    return (
      (t.content_revision === a.content_revision - 1
        ? 'Set for the earlier wording (before the latest edit)'
        : 'Set for an earlier wording (before later edits)') +
      (t.state === 'open' && !a.published_at && !this.isEnded(a.state) && !this.publishesFirst()
        ? '; it no longer counts for publishing'
        : '')
    );
  }
  private offset = 0;
  private epoch = 0;
  private listSequence = 0;
  private controller: AbortController | null = null;
  private keys = new Map<string, { payload: string; uuid: string }>();
  private models = viewChildren(NgModel);
  readonly actor = computed(() => JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs()]));
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'advisories-and-alerts') &&
      can(this.access.current(), 'sakuna', 'Advisories & alerts', 'View'),
  );
  readonly filteredRows = computed(() => this.rows().filter((a) => textHas(`${a.content.title} ${a.content.authority}`, this.search())));
  readonly validNow = computed(() => {
    const b = this.bundle();
    return (
      !!b &&
      this.now() >= Date.parse(b.advisory.content.issued_at) &&
      this.now() < Date.parse(b.advisory.content.expires_at) &&
      !['Withdrawn', 'Superseded'].includes(b.advisory.state)
    );
  });
  readonly approvedNow = computed(() => !!this.bundle()?.approval_current && !!this.bundle()?.audience.current && this.validNow());
  /**
   * E2E (10 Dec 2026): whether the recorded review still covers this content and this audience. The server approves only
   * a review of the current content revision and the audience as it is now (CURRENT_ADVISORY_REVIEW_REQUIRED): a resident
   * joining or leaving an audience, or an audience's check being renewed, changes the audience after the review.
   */
  readonly reviewState = computed<'none' | 'content' | 'audience' | 'current'>(() => {
    const b = this.bundle(),
      r = b?.advisory.review;
    if (!b || !r) return 'none';
    if (r.content_revision !== b.advisory.content_revision) return 'content';
    if (r.audience_fingerprint !== b.audience.fingerprint) return 'audience';
    return 'current';
  });
  /** The review in a few words for the advisory's summary and the Approve step. */
  reviewWords() {
    switch (this.reviewState()) {
      case 'none':
        return 'not recorded yet';
      case 'content':
        return 'out of date: the content changed after it was recorded';
      case 'audience':
        return 'out of date: the audience changed after it was recorded (a resident was added, removed or checked again)';
      default:
        return (
          'up to date' +
          (this.bundle()?.advisory.review?.recorded_at ? ', recorded ' + dateTime(this.bundle()!.advisory.review!.recorded_at) : '')
        );
    }
  }
  /** A few words as the start of a line ("Where it stands"). */
  upFirst(s: string) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  /** The approval in a few words: an approval of older content or an older audience no longer counts. */
  approvalWords() {
    const b = this.bundle();
    // Final run (11 Dec 2026): a withdrawn or replaced advisory is history, not "outside its times".
    if (b && this.isEnded(b.advisory.state))
      return b.advisory.approval
        ? `approved ${dateTime(b.advisory.approval.recorded_at)}, before it was ${this.endedHow()}`
        : `not approved before it was ${this.endedHow()}`;
    if (this.approvedNow()) return 'approved for this content and audience';
    if (!b?.advisory.approval) return 'not approved yet';
    if (!this.validNow()) return 'not in effect: outside its issue and expiry times';
    if (!b.audience.current) return "on hold: an audience's source list has expired";
    return 'out of date: approve again after an up-to-date review';
  }
  /** Residents had it at some time: published here, or already up when the older list was brought over. */
  wasOut(a: CanonicalAlert) {
    return !!a.published_at || a.state === 'Published' || a.legacy_origin === 'Published';
  }
  /**
   * N4 (25 Dec 2026): withdrawing a draft said "Residents stop seeing it", which sent staff looking for who had read it. What
   * withdrawing changes: a published one is marked in the app and its message hidden; one never published reached nobody.
   */
  withdrawWords(a: CanonicalAlert) {
    const title = `“${a.content.title}”`;
    return this.wasOut(a)
      ? `The app marks ${title} as withdrawn at once and stops showing its message. It can’t be published again; write a corrected one if it is still needed.`
      : `${title} was ${a.state === 'Approved' ? 'approved but ' : ''}never published, so no resident has seen it and nothing changes in the app. It can’t be published after this; write a corrected one if it is still needed.`;
  }
  /** What an ended advisory means for residents, and who writes the next one when this person can't. */
  endedNote(a: CanonicalAlert) {
    if (a.state === 'Superseded') return 'Replaced by the newer advisory.';
    return (
      (this.wasOut(a) ? 'Residents no longer see it as current.' : 'It was never published, so no resident saw it.') +
      (this.permission('Edit advisory') ? '' : ' If it is still needed, someone who writes advisories can write a corrected one.')
    );
  }
  /** "withdrawn" or "replaced", for the sentences about an ended advisory. */
  endedHow() {
    return this.bundle()?.advisory.state === 'Superseded' ? 'replaced' : 'withdrawn';
  }
  /**
   * Final run (11 Dec 2026): "Withdrawn 11 Dec 2026, 2:05 AM by you", from the advisory's history (the server keeps no
   * withdrawal time on the advisory itself). Who is named only when known: you, or a staff member the page has listed.
   */
  endedWords() {
    const b = this.bundle();
    if (!b || !this.isEnded(b.advisory.state)) return '';
    const withdrawn = b.advisory.state === 'Withdrawn',
      h = this.history().find((x) => (withdrawn ? /withdr/i : /supersed|replac/i).test(x.action)),
      who = h ? this.personWord(h.acting_person_id) : '';
    return (withdrawn ? 'Withdrawn' : 'Replaced') + (h ? ' ' + dateTime(h.recorded_at) : '') + (who ? ' by ' + who : '');
  }
  private personWord(id: string | null | undefined) {
    if (!id) return '';
    if (id === this.me()?.id) return 'you';
    return this.owners().find((o) => o.person_id === id)?.display_name ?? '';
  }
  /** The Publication line: when it was published, as history once the advisory has ended. */
  publicationWords() {
    const a = this.bundle()?.advisory;
    if (!a) return '';
    if (this.isEnded(a.state))
      return a.published_at
        ? `Published ${dateTime(a.published_at)}, before it was ${this.endedHow()}`
        : `Never published; it was ${this.endedHow()} first`;
    return a.published_at ? 'Published ' + dateTime(a.published_at) : 'Not published yet';
  }
  /** Why nothing more can be done with a withdrawn or replaced advisory, or '' while it can (final run, 11 Dec 2026). */
  endedReason() {
    const s = this.bundle()?.advisory.state;
    return s === 'Withdrawn'
      ? "This advisory was withdrawn, so it can't be reviewed, approved, published or sent again. Write a new advisory if it is still needed."
      : s === 'Superseded'
        ? "This advisory was replaced by a newer one, so it can't be reviewed, approved, published or sent again."
        : '';
  }
  /** One step of the review track once the advisory has ended: what happened before, or that it never will. */
  endedStep(step: 'review' | 'approve' | 'publish') {
    const a = this.bundle()?.advisory;
    if (!a) return '';
    const how = this.endedHow();
    if (step === 'review')
      return a.review
        ? `Recorded ${dateTime(a.review.recorded_at)}${a.review.source ? ' · evidence: ' + a.review.source : ''}`
        : `Not recorded before it was ${how}; it can't be reviewed now.`;
    if (step === 'approve')
      return a.approval
        ? `Approved ${dateTime(a.approval.recorded_at)}${a.approval.source ? ' · evidence: ' + a.approval.source : ''}`
        : `Not approved before it was ${how}; it can't be approved now.`;
    return a.published_at
      ? `Published ${dateTime(a.published_at)}, before it was ${how}.`
      : `Not published before it was ${how}; it can't be published now.`;
  }
  readonly localTime = reliefLocalTime;
  readonly fromPHT = reliefTimeFromPHT;
  readonly json = (v: unknown) => JSON.stringify(v, null, 2);
  readonly stages: AlertStage[] = ['Draft', 'In_review', 'Approved', 'Published', 'Withdrawn', 'Superseded'];
  constructor() {
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
      });
    });
    const tick = setInterval(() => this.now.set(Date.now() + this.offset), 1000);
    const fresh = () => {
      if (document.visibilityState === 'visible') void this.refreshAuthority();
    };
    const offline = () => {
      this.epoch++;
      this.controller?.abort();
      this.controller = new AbortController();
      this.writing.set(false);
      this.busy.set(false);
      this.rows.set([]);
      this.latest.set(null);
      this.hideBundle();
      this.error.set(OFFLINE);
      // 30 Dec 2026: lists cut off while they were being read say so, instead of "Reading…" for good.
      if (this.listsOut || !this.communitiesRead()) this.communitiesLost.set(true);
    };
    // I45 (25 Dec 2026): back online, the page reads the advisory (or the list) again by itself and the line goes.
    const online = () => {
      if (this.error() === OFFLINE) this.error.set('');
      // 30 Dec 2026: cut off while it was starting, the page has no offices, lists or advisory yet: it starts again.
      if (this.canView() && !this.busy() && !this.missing() && this.unstarted()) return void this.load(this.currentId());
      if (this.view === 'registry' && this.canView() && !this.rows().length && !this.busy()) void this.loadList();
      if (this.canView() && this.communitiesLost()) void this.readListsAgain();
      fresh();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', fresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      this.epoch++;
      this.controller?.abort();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', fresh);
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Advisories & alerts', action);
  }
  /** Staff-facing workflow words for a stored stage; "In_review" reads "In review" (Final-QA L-4). Not resident status labels. */
  readonly deliveryReason = deliveryReason;
  /** BE-17: what the provider sends from this page. */
  providerNote(provider: string) {
    return provider === 'sandbox'
      ? 'test sending only; nothing reaches a phone'
      : provider === 'semaphore'
        ? 'text messages go out through Semaphore; push goes out when the advisory is published'
        : provider === 'firebase-twilio'
          ? 'text messages go out through Firebase and Twilio; push goes out when the advisory is published'
          : 'text messages are not connected yet; push to phones goes out at publication only if advisory push is switched on';
  }
  /** Round 5 board 40 B: the provider sentence as two chips (what text messages do, what push does). */
  providerChips(provider: string): { text: string; tone: string }[] {
    if (provider === 'sandbox')
      return [
        { text: 'Test sending only', tone: 'tone-slate' },
        { text: 'Nothing reaches a phone', tone: 'tone-slate' },
      ];
    if (provider === 'semaphore' || provider === 'firebase-twilio')
      return [
        {
          text: provider === 'semaphore' ? 'Text messages go out through Semaphore' : 'Text messages go out through Firebase and Twilio',
          tone: 'tone-green',
        },
        { text: 'Push goes out when the advisory is published', tone: 'tone-green' },
      ];
    return [
      { text: 'Text messages not connected yet', tone: 'tone-slate' },
      { text: 'Push goes out at publication, if advisory push is on', tone: 'tone-green' },
    ];
  }
  /** Owner's pick (14 Dec 2026): the one-screen status list says each channel in a word or two; the full sentence is its title. */
  channelWord(provider: string, channel: 'push' | 'sms') {
    if (provider === 'sandbox') return 'Test only';
    if (provider === 'semaphore' || provider === 'firebase-twilio') return 'Ready';
    return channel === 'sms' ? 'Not connected' : 'At publication';
  }
  /** Round 5 board 40 B: the preview tab (display only). */
  /**
   * Owner (14 Dec 2026): Audience is one field that opens a card (the whole municipality, or a checklist of
   * communities), and the issue and expiry times are one field that opens a card to pick the range.
   */
  readonly audOpen = signal(false);
  /** UI audit (Kim, 21 Dec 2026): staff opened the push and SMS text with Edit push and SMS. */
  readonly pushOpen = signal(false);
  /** The push or SMS text no longer follows the title and message (typed by staff, or saved that way). */
  pushEdited(d: Pick<AlertContent, 'title' | 'body' | 'push_text' | 'sms_text'>) {
    const auto = autoChannelText(d);
    return d.push_text !== auto.push_text || d.sms_text !== auto.sms_text;
  }
  /**
   * 25 Dec 2026: the server sends no text message that takes more than three texts, and said so only at Send, when the words
   * could no longer be changed. The SMS text follows the message unseen, so a long message was enough. '' while it fits, or
   * while no text service is connected.
   */
  smsTooLong(text: string | null | undefined) {
    const n = smsTexts(text ?? ''),
      provider = this.bundle()?.provider?.state ?? this.context()?.provider ?? '';
    if (n <= MOST_SMS_TEXTS || !isSmsProvider(provider)) return '';
    return `The SMS text takes ${num(n)} texts, and one that takes more than ${MOST_SMS_TEXTS} is not sent.`;
  }
  /** How to make it fit: one curly quote, long dash or emoji more than doubles the texts a message takes. */
  smsShorter(text: string) {
    const marks = smsWideMarks(text).slice(0, 3);
    return 'Shorten it' + (marks.length ? `, or take out ${listed(marks)}: with such a character each text holds less than half.` : '.');
  }
  readonly whenOpen = signal(false);
  /** The month the range card shows ("YYYY-MM", Manila time) and whether the next day picked is the expiry day. */
  readonly calMonth = signal('');
  readonly pickingEnd = signal(false);
  readonly weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  readonly presets = [
    { label: '6 hours', hours: 6 },
    { label: '12 hours', hours: 12 },
    { label: '1 day', hours: 24 },
    { label: '3 days', hours: 72 },
    { label: '1 week', hours: 168 },
  ];
  /** The weeks of the range card's month, each day as "YYYY-MM-DD" (blank before the 1st). */
  readonly calWeeks = computed(() => {
    const m = this.calMonth();
    if (!/^\d{4}-\d{2}$/.test(m)) return [] as string[][];
    const [y, mo] = m.split('-').map(Number),
      first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(),
      days = new Date(Date.UTC(y, mo, 0)).getUTCDate(),
      cells = [...Array(first).fill(''), ...Array.from({ length: days }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`)],
      weeks: string[][] = [];
    while (cells.length % 7) cells.push('');
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  });
  readonly monthLabel = computed(() => {
    const m = this.calMonth();
    if (!m) return '';
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  });
  /** The chosen communities as chips: their name and resident count from the list the page already read. */
  chosenCommunities(d: AlertContent) {
    return d.community_ids.map((id) => {
      const c = this.communities().find((x) => x.id === id);
      return { id, name: c?.name ?? this.communityName(id), residents: c ? (c.member_count ?? 0) : null, stale: this.needsCheck(id) ?? 0 };
    });
  }
  /** The preview's area line (the app shows it without a label): the app's whole-municipality label, or, as the server
   *  words it for one resident (be alerts/service.ts publicDto), only the community that resident is in. With several
   *  communities the phone shows a resident of the first, and a note under it says each resident sees their own. */
  affectedArea(d: AlertContent): { line: string; note?: string } {
    if (d.audience === 'municipality_public') return { line: 'Municipality-wide public advisory' };
    const names = this.chosenCommunities(d)
      .map((c) => c.name)
      .sort((x, y) => x.localeCompare(y, 'en'));
    if (names.length < 2) return { line: names[0] ?? '' };
    return { line: names[0], note: 'Shown for a resident of ' + names[0] + '. Each resident sees only their own community.' };
  }
  /** Owner's pick (board AdvSum-A, 10 Dec 2026): the stage as one pill at the title's right, and its tone. */
  stagePill(a: CanonicalAlert) {
    return this.stageLabel(a.state) + (a.published_at || this.isEnded(a.state) ? '' : ' · not published');
  }
  stageTone(a: CanonicalAlert) {
    return this.isEnded(a.state) ? 'tone-slate' : a.state === 'Published' ? 'tone-green' : 'tone-gold';
  }
  /** The advisory's office by name, from the offices the page already read. */
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name ?? 'Office not listed';
  }
  /**
   * Board AdvRev-B: a review recorded for the content and the audience as they are now. An edit, or an audience change
   * since then, needs a new review (E2E, 10 Dec 2026: the server approves only an up-to-date one), so the track offers
   * Record review again.
   */
  readonly reviewed = computed(() => this.reviewState() === 'current');
  /**
   * The review step's name. E2E (11 Dec 2026): a withdrawn or replaced advisory can't be reviewed again, so its step
   * names only what happened, never "Record review again" (its recorded review shows read-only).
   */
  reviewTitle() {
    const a = this.bundle()?.advisory;
    if (a && this.isEnded(a.state)) return a.review ? 'Review recorded' : 'Not reviewed';
    return this.reviewed() ? 'Review recorded' : this.reviewState() === 'none' ? 'Record review' : 'Record review again';
  }
  /** Board AdvRev-B: each step of the track reads Done, Your turn (the person can do it now) or Locked. */
  trackBadge(step: 'review' | 'approve' | 'publish') {
    const b = this.bundle();
    if (!b) return 'Locked';
    // Final run (11 Dec 2026): an ended advisory's steps are history: Done when they happened, Locked otherwise.
    if (this.isEnded(b.advisory.state)) {
      const a = b.advisory;
      return (step === 'review' ? !!(a.review || a.approval) : step === 'approve' ? !!a.approval : !!a.published_at) ? 'Done' : 'Locked';
    }
    const done =
      step === 'review' ? this.reviewed() || b.approval_current : step === 'approve' ? b.approval_current : !!b.advisory.published_at;
    if (done) return 'Done';
    if (this.isEnded(b.advisory.state)) return 'Locked';
    return this.actionReason(step) ? 'Locked' : 'Your turn';
  }
  badgeTone(badge: string) {
    return badge === 'Done' ? 'tone-green' : badge === 'Your turn' ? 'tone-gold' : 'tone-slate';
  }
  /** Board AdvRev-B: Withdraw and Replace fold under "More" at the track's head. */
  readonly more = signal(false);
  /** Board Push-B: Retry shows only when an attempt can be retried. */
  readonly retryable = computed(() => this.deliveries().some((d) => this.canRetry(d)));
  /** One Retry takes this many ticked attempts at most. */
  protected readonly retryMax = RETRY_MAX;
  /** A new send takes this attempt up by itself (25 Dec 2026), on a server that does so: the one that also counts the texts. */
  takenUp(d: AlertDelivery) {
    return !!this.smsNeeds() && sendAgainTakes(d);
  }
  canRetry(d: AlertDelivery) {
    return d.state === 'failed' && d.retry_eligible && !this.takenUp(d);
  }
  protected readonly someTakenUp = computed(() => this.deliveries().some((d) => this.takenUp(d)));
  /**
   * Before a send (25 Dec 2026): how many texts it needs and how many are left today, and what happens to the rest when
   * there aren't enough. Null on an older server, which doesn't say.
   */
  readonly smsLine = computed<{ text: string; short: boolean } | null>(() => {
    const a = this.bundle()?.advisory,
      long = a?.state === 'Published' ? this.smsTooLong(a.content.sms_text) : '';
    if (long) return { short: true, text: long + ' To text residents, write its replacement with a shorter one.' };
    const n = this.smsNeeds();
    if (!n) return null;
    const need = n.texts_needed,
      left = n.texts_left_today,
      limit = n.daily_limit === null ? '' : ` (the limit is ${num(n.daily_limit)} a day)`,
      needs = `This needs ${num(need)} ${need === 1 ? 'text' : 'texts'}`;
    if (!need) return { short: false, text: 'There are no new texts to send now.' };
    if (left === null) return { short: false, text: needs + '. There is no daily limit.' };
    const are = `${num(left)} ${left === 1 ? 'is' : 'are'} left`;
    if (left >= need) return { short: false, text: `${needs}. ${are} today${limit}.` };
    return left > 0
      ? {
          short: true,
          text: `Not enough texts are left today. ${needs} and ${are}${limit}, so about ${num(need - left)} won’t go out today. ${this.restWords(need - left, 'the rest')}`,
        }
      : { short: true, text: `No texts are left today${limit}. ${needs}. ${this.restWords(need, 'them')}` };
  });
  /** What to do for the texts today's limit stops: send again once the day turns, unless the advisory ends before then. */
  private restWords(count: number, who: string): string {
    const ends = this.bundle()?.advisory.content.expires_at,
      midnight = Date.parse(manilaMidnight(this.now())) + 86_400_000,
      limit = this.smsNeeds()?.daily_limit ?? null;
    if (ends && Date.parse(ends) <= midnight)
      return `This advisory ends ${this.when(ends)}, before the limit starts over at midnight. To text ${who} tomorrow, publish a replacement that ends later.`;
    return (
      (limit !== null && count > limit ? 'Send again each day until everyone is texted.' : `Send again tomorrow to text ${who}.`) +
      ' Nobody is texted twice.'
    );
  }
  /** The history with its latest entry on top (the server lists the oldest first). */
  readonly historyRows = computed(() => [...this.history()].reverse());
  /** The review page opens with the latest three; one press shows the rest. While older pages are still to load, all that is read shows. */
  readonly allHistory = signal(false);
  readonly historyShown = computed(() => {
    const rows = this.historyRows();
    return this.allHistory() || this.historyCursor() || rows.length <= 4 ? rows : rows.slice(0, 3);
  });
  historyWord(action: string) {
    return HISTORY_WORDS[action.toLowerCase()] ?? plainKey(action);
  }
  /** What was typed with it. The server puts its own words where nothing was typed: those say nothing more. */
  historyWhy(h: AlertHistory) {
    const why = (h.reason || '').replace(/^Sourced task completion is not provider delivery:\s*/, '').trim();
    return why === 'Advisory draft saved' || why.toLowerCase() === h.action.toLowerCase() ? '' : why;
  }
  /** Board AHist-A: an icon and a tone for each recorded action, by its key. */
  historyIcon(action: string) {
    const k = action.toLowerCase();
    return /publish/.test(k)
      ? { icon: 'megaphone', tone: 'tone-brand-soft' }
      : /approv/.test(k)
        ? { icon: 'shield', tone: 'tone-gold' }
        : /review/.test(k)
          ? { icon: 'check', tone: 'tone-blue' }
          : /withdr/.test(k)
            ? { icon: 'x', tone: 'tone-rose' }
            : /supersed|replac/.test(k)
              ? { icon: 'rotate', tone: 'tone-slate' }
              : { icon: 'edit', tone: 'tone-slate' };
  }
  /** A withdrawn or superseded advisory: its text is history, never current instructions. */
  isEnded(stage: string) {
    return stage === 'Withdrawn' || stage === 'Superseded';
  }
  readonly isSmsProvider = isSmsProvider;
  stageLabel(stage: string) {
    return stage === 'In_review' ? 'In review' : stage === 'Superseded' ? 'Replaced' : stage;
  }
  /** Why a review action is unavailable, or '' when it can run (Final-QA MDR-3). */
  actionReason(kind: 'review' | 'approve' | 'publish') {
    const action = kind === 'review' ? 'Review advisory' : kind === 'approve' ? 'Approve advisory' : 'Publish',
      what = kind === 'review' ? 'Recording a review' : kind === 'approve' ? 'Approving' : 'Publishing';
    if (this.endedReason()) return this.endedReason();
    if (kind === 'publish' && this.bundle()?.advisory.state === 'Published') return 'This advisory is already published.';
    if (this.access.viewingAs()) return what + ' uses your own signed-in access; View as cannot do it.';
    if (!this.permission(action))
      return `${what} needs the ${action} permission, which your current access does not include. Someone who has it must do this step.`;
    // Live test 24 Dec 2026 (B5.12): the writer reviews; another person approves.
    if (kind === 'approve' && this.writtenByMe()) return 'Someone else approves what you wrote. You can still review it.';
    // E2E (10 Dec 2026): the server approves only an up-to-date review; say so before Approve is pressed.
    if (kind === 'approve' && this.reviewState() === 'none') return 'Record a review first: tick the three checks and press Record review.';
    if (kind === 'approve' && this.reviewState() !== 'current')
      return `The review is ${this.reviewWords()}. Tick the three checks and press Record review again, then approve.`;
    if (kind === 'publish' && !this.approvedNow())
      return 'Publishing needs a current approval of this content, a current audience and an advisory that is within its issue and expiry times.';
    // Test matrix F2.9 (24 Dec 2026): Publish waits, greyed, while a follow-up is missing; the line above it says where.
    if (kind === 'publish' && !this.publishesFirst() && this.followupNeeds().length)
      return 'Add the follow-up above first; then you can publish.';
    return '';
  }
  /** Why the external push and SMS form is locked, or '' when it is open (Final-QA L-6). */
  sendLock() {
    const b = this.bundle();
    if (!b) return '';
    if (this.endedReason()) return this.endedReason();
    if (!this.permission('Send advisory')) return 'You can’t send it as a phone alert or a text message yourself.';
    if (b.advisory.state !== 'Published')
      return 'Publish the advisory in the app first; push and SMS can only follow a published advisory.';
    if (!this.approvedNow())
      return 'Sending needs a current approval, a current audience and an advisory that is within its issue and expiry times.';
    if (this.conflict() || this.requiresReload()) return 'The advisory changed. Reload the current advisory first.';
    if (this.busy() || this.writing()) return 'Wait for the current request to finish.';
    return '';
  }
  /** Owner (14 Dec 2026): the Advisories & alerts list, which took over Advisory operations; back links fall back to it. */
  readonly board = '/sakuna/advisories-and-alerts';
  link(view: string, id?: string) {
    return ['/sakuna/advisories-and-alerts', view, ...(id ? [id] : [])];
  }
  private clear() {
    this.typed.keep();
    this.epoch++;
    this.started = false;
    this.listSequence++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.keys.clear();
    this.currentId.set('');
    this.context.set(null);
    this.rows.set([]);
    this.cursor.set(null);
    this.communities.set([]);
    this.communitiesRead.set(false);
    this.communitiesLost.set(false);
    this.listLost.set('');
    this.communityCursor.set(null);
    this.bundle.set(null);
    this.lastRead = null;
    this.draft.set(emptyAlertContent());
    this.starter.set('');
    this.reason.set('');
    this.reviewSource.set('');
    this.latest.set(null);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.history.set([]);
    this.historyDone.set('');
    this.historyDropped.set(false);
    this.historyCursor.set(null);
    this.withheld.set(false);
    this.tasks.set([]);
    this.taskCursor.set(null);
    this.deliveries.set([]);
    this.deliveryCursor.set(null);
    this.selectedDeliveries.set([]);
    this.smsNeeds.set(null);
    this.channels.set([]);
    this.replacement.set('');
    this.outreachDraft.set({ community_id: '', source: '', occurred_at: '' });
    this.followupDraft.set(noFollowup());
    this.ownersSeq++;
    this.owners.set([]);
    this.ownersFor.set('');
    this.ownersLoading.set(false);
    this.ownerError.set('');
    this.followupError.set('');
    this.staleMembers.set({});
    this.ask.set(null);
    this.replacements.set([]);
    this.replacementsReading.set(false);
    this.older.set([]);
    this.allUp.set(false);
    this.allHistory.set(false);
    this.given.set({});
    this.replacementError.set('');
    this.completionSource.set('');
    this.completeTried.set(false);
    this.outreachTried.set(false);
    this.justPublished.set(false);
    this.madeFollowup.set(false);
    this.centres.set([]);
    this.centresReading.set(false);
    this.centresLost.set(false);
    this.centresAgain.set(false);
    this.error.set('');
    this.missing.set('');
    this.notice.set('');
    this.savedDraft.set('');
    this.more.set(this.step === 'Withdraw');
    this.supportingError.set('');
    for (const lost of [this.historyLost, this.tasksLost, this.deliveriesLost, this.smsLost]) lost.set(false);
    this.writing.set(false);
    this.busy.set(false);
    this.resetChecks();
  }
  private resetChecks() {
    this.checks.set({ audience: false, action: false, equivalence: false });
    this.confirmed.set(false);
    for (const m of this.models()) if (String(m.name).startsWith('review-check-')) m.control.setValue(false);
  }
  private clock(iso: string) {
    this.offset = Date.parse(iso) - Date.now();
    this.now.set(Date.now() + this.offset);
  }
  private handle(e: unknown, labels?: FieldLabels) {
    // An advisory hidden while the connection was down was open too.
    const opened = !!(this.bundle() ?? this.lastRead);
    // N18: an id the server can't read never opened anything, so no "Id: enter a valid ID" with a Retry that can't help.
    if (this.id() && !opened && badRecordId(e)) {
      this.missing.set('It may have been removed, or the link may be wrong.');
      return;
    }
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
      // N29: a refused save on Compose reads the page again under the access held now and puts what was typed back.
      const typing = this.view === 'compose' && e.status !== 401 && this.typed.dirty(),
        saved = this.currentId();
      this.clear();
      this.listLost.set('refused');
      if (typing && this.canView()) {
        this.error.set(describeError(e, labels) + ' What you typed is still here.');
        // A draft first saved on this page has no id in its link: without it, Save would make a second advisory.
        void this.load(saved);
        return;
      }
      // N17: an advisory link that can't be opened (gone, or refused before it ever opened) says so in place of the
      // page; the line above it would repeat it. A refused action on an open advisory keeps its own line.
      if (this.id() && (e.status === 404 || (e.status === 403 && !opened))) {
        this.missing.set(e.status === 404 ? 'It may have been removed, or the link may be wrong.' : describeError(e));
        return;
      }
    }
    this.error.set(describeError(e, labels));
  }
  private uuid(action: string, payload: unknown) {
    const text = JSON.stringify(payload),
      old = this.keys.get(action);
    if (old?.payload === text) return old.uuid;
    const uuid = crypto.randomUUID();
    this.keys.set(action, { payload: text, uuid });
    return uuid;
  }
  /**
   * Why the button just pressed did nothing. The line is at the top of a long page, so the reader is taken to it (25 Dec
   * 2026: Save draft at the end of the form looked dead). Only for the person's own press, never a read or a refresh.
   */
  private refuse(why: string) {
    this.error.set(why);
    revealAlert(this.host, this.injector);
  }
  private allowed(action: string) {
    // Test matrix F1.8 (24 Dec 2026): a second press while the first is still on its way is ignored. It was reported as
    // "Someone saved a newer version", and a duty officer took it for someone else's change.
    if (this.busy() || this.writing()) return false;
    if (
      !this.access.signedIn() ||
      this.access.signedIn()?.id !== this.access.current().id ||
      this.access.viewingAs() ||
      !this.permission(action) ||
      this.busy() ||
      this.writing() ||
      this.conflict() ||
      this.requiresReload()
    ) {
      this.refuse(
        'Someone saved a newer version, or you don’t have access to this. Your changes are kept; reload or compare before saving again.',
      );
      return false;
    }
    return true;
  }
  /** The advisory as it is saved now. What is being typed beside it stays unsaved, but for what was just `sent`. */
  private apply(b: AlertBundle, sent: TypedBeside[] = []) {
    const before = this.bundle(),
      stillTyped = this.typed.carry(TYPED_BESIDE.filter((k) => !sent.includes(k)));
    this.lastRead = null;
    this.currentId.set(b.advisory.id);
    this.bundle.set(structuredClone(b));
    this.clock(b.server_time);
    this.draft.set(structuredClone(b.advisory.content));
    this.latest.set(null);
    this.conflict.set(false);
    // Flow 04 (10 Dec 2026): the three checks stay ticked after Record review, so Approve can follow at once; the
    // server takes the same checks for both. A change of content or audience needs them ticked again.
    const same =
      before?.advisory.id === b.advisory.id &&
      before.advisory.content_revision === b.advisory.content_revision &&
      before.audience.fingerprint === b.audience.fingerprint;
    if (!same) this.resetChecks();
    this.selectedDeliveries.set([]);
    this.ownerError.set('');
    this.typed.settled();
    stillTyped();
  }
  async load(at = '') {
    const epoch = this.epoch,
      id = this.id() || at;
    this.busy.set(true);
    this.started = false;
    this.listLost.set('');
    try {
      const ctx = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.context.set(ctx);
      this.clock(ctx.server_time);
      // QA (10 Dec 2026): the office starts on "Choose office" unless the person has only one.
      this.draft.update((d) => ({ ...d, office_id: d.office_id || (ctx.offices.length === 1 ? ctx.offices[0].id : '') }));
      await this.loadCommunities();
      if (epoch !== this.epoch) return;
      if (id) {
        const b = await this.api.get(id, this.controller?.signal);
        if (epoch !== this.epoch) return;
        this.apply(b);
        void this.nameCommunities(b.advisory.content.community_ids);
        await this.supporting();
        if (epoch !== this.epoch) return;
        if (this.view === 'review') await this.readReplacing(false);
        if (epoch !== this.epoch) return;
        if (this.view !== 'compose' && this.typed.bringBack() && !this.error()) this.notice.set('What you typed before is back.');
        this.startFollowup();
      } else if (this.view === 'registry') await this.loadList();
      if (this.view === 'compose') {
        const kept = this.stash.take<AlertContent>('api:' + (this.id() ?? ''));
        if (kept) {
          // 25 Dec 2026: someone may have saved it meanwhile. The whole kept draft went over their words on the newer
          // version, without a word. Only the boxes changed here go on it now, as with "Keep what I typed".
          const now = this.bundle(),
            was = kept.saved,
            newer = !!now && !!was && !sameBoxes(was, now.advisory.content),
            closed = !!now && !this.keepable(now);
          this.typed.settled();
          // Published or ended meanwhile, its boxes are closed: they show what residents read, never words that weren't saved.
          this.draft.set(
            closed ? structuredClone(now.advisory.content) : newer ? joinDraft(was, kept.draft, now.advisory.content) : kept.draft,
          );
          this.reason.set(closed ? '' : kept.reason);
          if (kept.typed && !closed) this.typed.touch();
          if (closed && kept.typed)
            this.notice.set(
              (this.isEnded(now.advisory.state)
                ? 'This advisory ended while you were away'
                : 'Someone else published this advisory while you were away') +
                ', so its words can’t be changed any more. What you typed wasn’t saved. This is what it says now.',
            );
          else if (newer)
            this.notice.set(
              kept.typed && !closed
                ? 'Someone else saved this advisory while you were away. What you typed is kept on the newer version. Check it, then save it.'
                : 'This is the advisory as it is saved now. Someone else saved it while you were away.',
            );
        }
        // QA (10 Dec 2026): a new advisory starts now and runs 24 hours, so it can be reviewed and approved at once
        // (the server reviews only between the issue and expiry times). Both stay editable.
        if (!id && !kept) {
          // 30 Dec 2026: what was typed while the page was still loading is not the page's own: no ready-made draft takes its place.
          const typed = this.typed.dirty() ? this.draft() : emptyAlertContent();
          if (this.replacesParam()) {
            await this.readReplacing(true);
            if (epoch !== this.epoch) return;
          } else this.prefillFromBarangay(ctx);
          const start = Math.floor(this.now() / 60_000) * 60_000;
          this.draft.update((d) => ({
            ...d,
            issued_at: d.issued_at || new Date(start).toISOString(),
            expires_at: d.expires_at || new Date(start + 24 * 3_600_000).toISOString(),
          }));
          this.given.set(this.filled(typed));
        }
        if (!kept && this.typed.bringBack() && !this.error()) this.notice.set('What you typed before is back. Check it, then save it.');
        // Browser run (25 Dec 2026): a draft kept from before can still be for the whole municipality, which this person can't choose.
        const wide = !!this.ownArea() && this.draft().audience === 'municipality_public';
        if (wide) this.setAudience('communities');
        if (!id && (!kept || wide)) this.startWithOwnBarangay();
        for (const id of this.draft().community_ids) void this.loadStale(id);
        void this.loadCentres();
      }
      this.started = true;
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e);
        this.listNotRead();
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private listNotRead() {
    if (!this.listLost()) this.listLost.set('failed');
  }
  /**
   * FI-35 (24 Dec 2026): the evacuation centers residents can go to, from the list the app shows them
   * (`GET /staff/evacuation-centres`): name, barangay, status and places left. Read on Compose for people who can view
   * Evacuation centres; anyone else simply sees no picker.
   */
  readonly centres = signal<{ id: string; name: string; barangay: string; status: string; left: number | null }[]>([]);
  /** 30 Dec 2026: "No center is open here yet" is said only once they were read; one that could not be read may be open. */
  readonly centresReading = signal(false);
  readonly centresLost = signal(false);
  /** Someone pressed Try again: from then on the line stays and says what came of it, also when no center is open. */
  readonly centresAgain = signal(false);
  async loadCentres() {
    const me = this.access.current();
    if (!canOpenSub(me, 'sakuna', 'evacuation-centres') || !can(me, 'sakuna', 'Evacuation centres', 'View')) return;
    const epoch = this.epoch;
    this.centresReading.set(true);
    this.centresLost.set(false);
    await Promise.all([this.loadManagedCentres(epoch), this.loadListedCentres(epoch)]);
    if (epoch === this.epoch) this.centresReading.set(false);
  }
  /** What to do can still be typed by hand. A center this person may not see is not a failed read. */
  private centreUnread(e: unknown, epoch: number): null {
    if (epoch === this.epoch && !(e instanceof ApiError && [401, 403, 404].includes(e.status))) this.centresLost.set(true);
    return null;
  }
  private async loadListedCentres(epoch: number) {
    try {
      const r = await this.content.list('/staff/evacuation-centres');
      if (epoch !== this.epoch) return;
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      this.addCentres(
        r.items.map((x) => {
          const cap = n(x['total_capacity']),
            inside = n(x['current_occupancy']) ?? 0;
          return {
            id: x.id,
            name: String(x['name'] ?? ''),
            barangay: String(x['barangay'] ?? ''),
            status: String(x['status'] ?? ''),
            left: cap === null ? null : Math.max(0, cap - inside),
          };
        }),
      );
    } catch (e) {
      this.centreUnread(e, epoch);
    }
  }
  private addCentres(more: { id: string; name: string; barangay: string; status: string; left: number | null }[]) {
    this.centres.update((all) => [...all.filter((c) => !more.some((m) => m.id === c.id)), ...more]);
  }
  /**
   * 28 Dec 2026: the list above leaves out every center made with "Add center", so an advisory could never point to one. These come
   * from their own records. An open one is offered with its free places once its readiness says that check-in takes people;
   * until then, or when that can't be read, it is named as not open yet, so that nobody stands before a closed door.
   */
  private async loadManagedCentres(epoch: number) {
    try {
      const profiles = this.injector.get(CentreProfilesApi),
        readiness = this.injector.get(CentreReadinessApi);
      const found: ManagedCentre[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await profiles.list(cursor);
        found.push(...r.items);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      const names = new Map((await profiles.barangays()).items.map((b) => [b.id, b.name]));
      if (epoch !== this.epoch) return;
      const rows = found.map(({ id, state: { profile: p } }) => ({
        id,
        name: p.name,
        barangay: names.get(p.barangay_id) ?? '',
        status: p.reported_status === 'Open' ? 'Standby' : p.reported_status,
        left: null as number | null,
      }));
      this.addCentres(rows);
      const open = rows.filter((c) => found.some((f) => f.id === c.id && f.state.profile.reported_status === 'Open'));
      for (let i = 0; i < open.length; i += 6) {
        const read = await Promise.all(
          open.slice(i, i + 6).map(async (c) => {
            const desk = await readiness.get(c.id).then(deskOf, (e) => this.centreUnread(e, epoch));
            return desk?.open ? [{ ...c, status: 'Open', left: desk.free }] : [];
          }),
        );
        if (epoch !== this.epoch) return;
        this.addCentres(read.flat());
      }
    } catch (e) {
      this.centreUnread(e, epoch);
    }
  }
  /**
   * FI-35: the centers with places left in the audience's barangays (every barangay for the whole municipality), the
   * roomiest first. 28 Dec 2026: "Point residents to an open center" offered one on standby too, and residents would have
   * stood before a closed door. Only open ones can be picked; those on standby are named apart, as not open yet.
   */
  private readonly nearCentres = computed(() => {
    const d = this.draft(),
      key = (s: string) =>
        s
          .toLowerCase()
          .replace(/^barangay\s+/, '')
          .trim();
    const names =
      d.audience === 'municipality_public'
        ? null
        : new Set(
            d.community_ids
              .map((id) => this.communities().find((c) => c.id === id)?.barangay_id)
              .map((b) => (this.context()?.barangays ?? []).find((x) => x.id === b)?.name ?? '')
              .filter(Boolean)
              .map(key),
          );
    return this.centres()
      .filter((c) => c.left !== 0 && (!names || names.has(key(c.barangay))))
      .sort((a, b) => (b.left ?? 0) - (a.left ?? 0));
  });
  readonly openCentres = computed(() =>
    this.nearCentres()
      .filter((c) => c.status === 'Open')
      .slice(0, 6),
  );
  /** "Sample school, Tawad · Sample hall, Tawad": on standby, so nobody is sent there yet. */
  readonly standbyCentres = computed(() =>
    this.nearCentres()
      .filter((c) => c.status === 'Standby')
      .slice(0, 6)
      .map((c) => c.name + (c.barangay ? ', ' + c.barangay : ''))
      .join(' · '),
  );
  /** Why the center just pressed was not added; gone once What to do is changed. */
  private readonly centreAsked = signal<{ why: string; text: string } | null>(null);
  readonly centreNote = computed(() => {
    const asked = this.centreAsked();
    return asked && asked.text === (this.draft().protective_action ?? '').trim() ? asked.why : '';
  });
  /** FI-35: a picked center adds "Go to <center>, <barangay>." to What to do, once; a press that adds nothing says why. */
  addCentre(c: { name: string; barangay: string }) {
    const line = `Go to ${c.name}${c.barangay ? ', ' + c.barangay : ''}.`,
      now = (this.draft().protective_action ?? '').trim(),
      next = (now ? now + '\n' : '') + line;
    const why = now.includes(line)
      ? c.name + ' is already in What to do.'
      : next.length > 2000
        ? 'What to do has no room left. Shorten it, then press the center again.'
        : '';
    this.centreAsked.set(why ? { why, text: now } : null);
    if (!why) this.setField('protective_action', next);
  }
  /**
   * Sakuna review (23 Dec 2026): "Draft advisory" on a barangay's preparedness page opens Compose with
   * ?barangay=&hazard=. The title names the hazard and barangay, and that barangay's active audiences are ticked.
   * Everything stays editable; nothing is saved until the person saves the draft.
   */
  prefillFromBarangay(ctx: AlertContext) {
    const q = this.route.snapshot.queryParamMap;
    // Connected modules (23 Dec 2026): "Publish an advisory" on a disaster's page names the disaster in the title.
    const disaster = (q?.get('disaster') ?? '').trim().slice(0, 80);
    // Test matrix B5.5: through setField, so the push and SMS text take the title as typing it would.
    if (disaster && !this.draft().title) this.setField('title', `${disaster} advisory`);
    const barangay = q?.get('barangay');
    if (!barangay) return;
    const name = ctx.barangays.find((b) => b.id === barangay)?.name;
    const hazard = (q?.get('hazard') ?? '').trim();
    // Edge matrix K7 (24 Dec 2026): the title fits its box (140 characters), however long the hazard in the link is.
    const tail = ` advisory for ${name ? 'Barangay ' + name : 'the barangay'}`;
    if (!this.draft().title) this.setField('title', (hazard || 'Preparedness').slice(0, 140 - tail.length).trim() + tail);
    this.tickLinked();
  }
  /** The lists of the barangay named in the link, while nothing is ticked yet. */
  private tickLinked() {
    const barangay = this.route.snapshot.queryParamMap?.get('barangay');
    if (!barangay || this.draft().community_ids.length) return;
    const ids = this.communities()
      .filter((c) => c.barangay_id === barangay && this.usable(c))
      .map((c) => c.id);
    if (ids.length) this.draft.update((d) => ({ ...d, audience: 'communities', community_ids: ids }));
  }
  /** The names of an advisory's lists of residents: they may stand on a later page of the directory (30 Dec 2026). */
  private async nameCommunities(ids: string[]) {
    const epoch = this.epoch,
      known = (id: string) => this.communities().some((c) => c.id === id);
    for (let i = 0; i < 20 && this.communityCursor() && !ids.every(known); i++) {
      const before = this.communityCursor();
      await this.loadCommunities(true);
      if (epoch !== this.epoch || this.communityCursor() === before) return;
    }
  }
  /** The page's start was read to its end: offices, lists and the advisory. Cut off before that, it starts again (30 Dec 2026). */
  private started = false;
  /** Not started, and nothing typed on an advisory that was open already: that one is read again beside what was typed. */
  private unstarted() {
    return !this.started && !(this.lastRead && this.typed.dirty());
  }
  /** Reads of the lists of residents that are out now. */
  private listsOut = 0;
  async loadCommunities(more = false) {
    const epoch = this.epoch;
    this.communitiesLost.set(false);
    this.listsOut++;
    try {
      const r = await this.api.communities(more ? (this.communityCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch) {
        // Two reads of the same page (Load more, and the names of an advisory's lists) never show a list twice.
        const have = new Set(this.communities().map((c) => c.id));
        this.communities.set(more ? [...this.communities(), ...r.items.filter((c) => !have.has(c.id))] : r.items);
        this.communitiesRead.set(true);
        this.communityCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          // Refused: the page was cleared (a new epoch), its own line says why, and there is nothing to read again.
          this.handle(e);
          if (epoch !== this.epoch) return this.communitiesRead.set(true);
        }
        // 30 Dec 2026: the lists have a line of their own, where they are used. A bare "The service is not available right
        // now." at the top named nothing and had no way on.
        this.communitiesLost.set(true);
      }
    } finally {
      this.listsOut--;
    }
  }
  /** The lists this page needs could not all be read: none to tick, or a chosen one without its name (30 Dec 2026). */
  listsLost() {
    if (!this.communitiesLost()) return false;
    const chosen = this.view === 'compose' ? this.draft() : this.bundle()?.advisory.content;
    if (chosen?.audience !== 'communities') return false;
    const known = new Set(this.communities().map((c) => c.id));
    return (this.view === 'compose' && !known.size) || chosen.community_ids.some((id) => !known.has(id));
  }
  async readListsAgain() {
    const epoch = this.epoch,
      ids = (this.view === 'compose' ? this.draft() : this.bundle()?.advisory.content)?.community_ids ?? [];
    await this.loadCommunities();
    if (epoch !== this.epoch) return;
    await this.nameCommunities(ids);
    // A new advisory whose lists came late starts as it would have: the link's barangay, or the person's own, is ticked.
    if (epoch !== this.epoch || this.view !== 'compose' || this.bundle() || this.draft().audience !== 'communities') return;
    this.tickLinked();
    this.startWithOwnBarangay();
  }
  /** What the page says about a list that could not be read; it goes with the next good one. */
  private listSaid = '';
  async loadList(more = false) {
    const epoch = this.epoch,
      sequence = ++this.listSequence;
    if (this.listSaid && this.error() === this.listSaid) this.error.set('');
    this.listSaid = '';
    this.listLost.set('');
    this.busy.set(true);
    try {
      const r = await this.api.list(
        {
          state: this.filter() || undefined,
          office_id: this.office() || undefined,
          level: this.level() || undefined,
          cursor: more ? (this.cursor() ?? undefined) : undefined,
        },
        this.controller?.signal,
      );
      if (epoch === this.epoch && sequence === this.listSequence) {
        this.rows.set(more ? [...this.rows(), ...r.items] : r.items);
        this.cursor.set(r.next_cursor);
        this.listLost.set('');
      }
    } catch (e) {
      if (epoch === this.epoch) {
        const newest = sequence === this.listSequence;
        this.handle(e);
        this.listSaid = this.error();
        if (newest) this.listNotRead();
      }
    } finally {
      if (epoch === this.epoch && sequence === this.listSequence) this.busy.set(false);
    }
  }
  /** "Try again" under the list: when the page's own start could not be read either, all of it is read again. */
  readListAgain() {
    if (this.context()) return this.loadList();
    this.error.set('');
    return this.load();
  }
  /** DR-57: the ready-made drafts, grouped by hazard, and the one this draft started from. */
  protected readonly draftGroups = advisoryDraftGroups();
  readonly starter = signal('');
  protected readonly starterName = computed(() => {
    const s = ADVISORY_DRAFTS.find((x) => x.key === this.starter());
    return s ? s.hazard + ', ' + s.name : '';
  });
  /**
   * WA2 and S2.7 (25 Dec 2026): what the page itself put in the message, and nobody typed: the title from a link, the copy
   * of an advisory being replaced, a ready-made draft. Opened from a disaster, "Typhoon Dante advisory" in the title greyed
   * the ready-made drafts out, and so did the copy of the Signal no. 2 advisory when Signal no. 3 was raised.
   */
  private readonly given = signal<Partial<AlertContent>>({});
  /** The boxes the page filled by itself: those that differ from what stood there before. */
  private filled(before: AlertContent): Partial<AlertContent> {
    return Object.fromEntries(Object.entries(this.draft()).filter(([k, v]) => v !== before[k as keyof AlertContent]));
  }
  /** Something in this box that the page did not put there. */
  private own(key: 'title' | 'body' | 'protective_action' | 'assistance' | 'push_text' | 'sms_text') {
    const now = this.draft()[key] ?? '';
    return !!now.trim() && now !== this.given()[key];
  }
  /** A ready-made draft takes the place of an empty title and message, or of what the page filled in: nothing typed is lost. */
  readonly starterBlocked = computed(() => this.own('title') || this.own('body') || this.own('protective_action'));
  /** The disaster this is about, when the page knows it: from the disaster's own page, or the title of the one replaced. */
  private disasterName() {
    const asked = (this.route.snapshot.queryParamMap?.get('disaster') ?? '').trim().slice(0, 80);
    return asked || disasterInTitle(this.replacing()?.title ?? '');
  }
  /**
   * DR-57: fills the title (the disaster's name first, WA2), severity, message, what to do and assistance; the push and
   * text follow the message.
   */
  useStarter(key: string) {
    const s = ADVISORY_DRAFTS.find((x) => x.key === key);
    if (!s || this.starterBlocked()) return;
    const typed = (['assistance', 'push_text', 'sms_text'] as const).filter((k) => this.own(k)),
      before = this.given();
    this.setField('level', s.level);
    this.setField('title', draftTitle(s, this.disasterName()));
    this.setField('body', s.body);
    this.setField('protective_action', s.protective_action);
    if (!typed.includes('assistance')) this.setField('assistance', s.assistance);
    // A copied advisory's own push and text still name the old signal: they follow the new message too.
    const auto = autoChannelText(this.draft());
    if (!typed.includes('push_text')) this.setField('push_text', auto.push_text);
    if (!typed.includes('sms_text')) this.setField('sms_text', auto.sms_text);
    this.given.set({ ...this.draft(), ...Object.fromEntries(typed.map((k) => [k, before[k] ?? ''])) });
    this.starter.set(key);
  }
  setField<K extends keyof AlertContent>(key: K, value: AlertContent[K]) {
    this.draft.update((d) => {
      const next = { ...d, [key]: value };
      // Owner (14 Dec 2026): Issued by follows the office until staff change it.
      if (key === 'office_id' && (!d.authority.trim() || d.authority === this.officeName(d.office_id)))
        next.authority = this.officeName(value as string);
      // Owner (13 Dec 2026): the push and SMS text follow the title and message until staff change them.
      if (key === 'title' || key === 'body') {
        const was = autoChannelText(d),
          now = autoChannelText(next);
        if (d.push_text === was.push_text) next.push_text = now.push_text;
        if (d.sms_text === was.sms_text) next.sms_text = now.sms_text;
      }
      return next;
    });
    this.resetChecks();
  }
  setTime(key: 'issued_at' | 'expires_at', value: string) {
    this.setField(key, reliefTimeFromPHT(value));
  }
  chooseCommunity(id: string, value: boolean) {
    const d = this.draft();
    this.setField('community_ids', value ? [...new Set([...d.community_ids, id])] : d.community_ids.filter((x) => x !== id));
    if (value) void this.loadStale(id);
  }
  /**
   * Final run (11 Dec 2026): Compose reads a chosen audience's members (the list Audiences shows) to count the residents
   * whose membership needs a new check; only for people who can manage audiences (the server's rule for that list).
   */
  private async loadStale(id: string) {
    if (this.view !== 'compose' || !this.permission('Manage advisory targeting') || id in this.staleMembers()) return;
    const epoch = this.epoch;
    try {
      let stale = 0,
        cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await this.api.members(id, cursor, this.controller?.signal);
        if (epoch !== this.epoch) return;
        stale += r.items.filter((m) => !m.current).length;
        if (!r.next_cursor) {
          this.staleMembers.update((s) => ({ ...s, [id]: stale }));
          return;
        }
        cursor = r.next_cursor;
      }
    } catch {
      // Not known: the audience reads "list checked", never "up to date".
    }
  }
  /**
   * Residents of an audience whose membership needs a new check, or null when not known: from Compose's read of its
   * members, else from this advisory's audience (its active members, the list's count, less the current ones it reaches
   * now; a membership that needs a new check reaches no one). Only while the audience's own source list is current.
   */
  needsCheck(communityId: string): number | null {
    const read = this.staleMembers()[communityId];
    if (read !== undefined) return read;
    const coverage = this.bundle()?.audience.communities?.find((c) => c.community_id === communityId),
      listed = this.communities().find((c) => c.id === communityId)?.member_count;
    if (!coverage?.current || listed === undefined) return null;
    return Math.max(0, listed - coverage.known_registered_eligible);
  }
  /** "1 resident in Sample creekside needs a new check under Audiences; …", or '' when none is known to. */
  staleWords(ids: string[]) {
    // E2E (11 Dec 2026): a withdrawn or replaced advisory reaches no one again, so its audience checks no longer matter.
    if (this.isEnded(this.bundle()?.advisory.state ?? '')) return '';
    const rows = ids.map((id) => ({ id, n: this.needsCheck(id) ?? 0 })).filter((x) => x.n > 0),
      total = rows.reduce((s, x) => s + x.n, 0);
    if (!total) return '';
    return `${rows.map((x) => people(x.n) + ' in ' + this.communityName(x.id)).join(', ')} ${total === 1 ? 'needs' : 'need'} a new check under Audiences; the advisory doesn't reach ${total === 1 ? 'that resident' : 'them'} until then.`;
  }
  /** The summary's "Audience lists" line: never "Up to date" while a member needs a new check. */
  audienceListWords(b: AlertBundle) {
    if (!b.audience.current) return 'A source list has expired; update it under Audiences';
    return this.staleWords((b.audience.communities ?? []).map((c) => c.community_id)) || 'Up to date';
  }
  /** One audience's source list on Coverage, with its members that need a new check. */
  listWords(c: AlertCoverage) {
    // E2E (11 Dec 2026): once withdrawn or replaced, the list's state only, with nothing to update or check.
    if (this.isEnded(this.bundle()?.advisory.state ?? ''))
      return c.current ? 'Source list current' : 'Source list expired or the audience is switched off';
    if (!c.current) return 'Source list expired or the audience is switched off: update it under Audiences, or choose another audience';
    const n = this.needsCheck(c.community_id);
    return n ? `Source list current; ${people(n)} ${n === 1 ? 'needs' : 'need'} a new check under Audiences` : 'Source list up to date';
  }
  /** An audience in Compose's checklist: switched off, check ran out, how many need a new check, or checked. */
  communityCheck(c: AlertCommunity) {
    if (!c.active) return 'switched off';
    if (this.now() >= this.parseTime(c.provenance.expires_at)) return 'check ran out';
    const n = this.needsCheck(c.id);
    return n ? `${num(n)} ${n === 1 ? 'needs' : 'need'} a new check` : n === 0 ? 'checked' : 'list checked';
  }
  /** The level as the app's advisory row and page show it (a tinted label), for the preview. */
  levelLook(level: string) {
    return LEVEL_LOOK[level] ?? null;
  }
  /** The state word the app shows once it is published (remote_citizen_advisories_screen.dart): "Not yet in effect" before
   *  the issue time, when the app swaps What to do and Available assistance for a note, else "Current". */
  previewState(d: AlertContent) {
    const later = !!d.issued_at && this.parseTime(d.issued_at) > this.now();
    return later ? { current: false, word: 'Not yet in effect' } : { current: true, word: 'Current' };
  }
  /**
   * Owner (14 Dec 2026, moved from the board): the reach figure, named for what it counts. A published advisory went to
   * the residents it reached at publication (later audience changes don't change it); before that, the residents with
   * the app who are in its audience now.
   */
  reachOf(b: AlertBundle) {
    const pub = b.advisory.publication;
    return pub
      ? { label: 'Sent at publication', n: pub.recipient_count }
      : { label: 'In the audience, with the app', n: b.audience?.known_registered_eligible ?? 0 };
  }
  /** The barangays it reaches, as the server last counted them (none when it sent no count). */
  reachCommunities(b: AlertBundle) {
    return b.audience?.communities ?? [];
  }
  /** Notifications the provider confirmed delivered, out of the residents it reaches; null when nothing proves it. */
  deliveredOf(b: AlertBundle) {
    if (b.provider.state === 'unavailable') return null;
    const parts = this.reachCommunities(b).map((c) => c.provider_delivered);
    if (!parts.length || parts.some((p) => p === null)) return null;
    const count = parts.reduce<number>((t, p) => t + (p ?? 0), 0),
      of = this.reachOf(b).n;
    return { count, pct: of ? Math.round((count / of) * 100) : 0 };
  }
  fmt(n: number) {
    return num(n);
  }
  /** Owner (14 Dec 2026): the phone beside the form, from the form's own values. */
  phoneDraft(d: AlertContent): AdvisoryPhoneView {
    return this.phoneView(d, this.previewState(d).current ? 'current' : 'later');
  }
  /** Owner (14 Dec 2026): the phone beside the advisory's page: current while it is in effect, ended once withdrawn,
   *  replaced or past its expiry, otherwise not yet in effect. */
  phoneOf(b: AlertBundle): AdvisoryPhoneView {
    const a = b.advisory,
      // be alerts/push.ts advisoryRoute: with the advisory push template paused only Danger still reaches the lock screen.
      noLockNotice = !!b.audience?.template_paused && a.content.level !== 'danger';
    if (this.isEnded(a.state))
      return { ...this.phoneView(a.content, 'ended', a.state === 'Withdrawn' ? 'withdrawn' : 'superseded'), noLockNotice };
    if (a.published_at && this.now() >= Date.parse(a.content.expires_at))
      return { ...this.phoneView(a.content, 'ended', 'expired'), noLockNotice };
    return { ...this.phoneView(a.content, a.published_at && this.validNow() ? 'current' : 'later'), noLockNotice };
  }
  private phoneView(d: AlertContent, phase: AdvisoryPhoneView['phase'], ended?: AdvisoryPhoneView['ended']): AdvisoryPhoneView {
    const area = this.affectedArea(d);
    return {
      title: d.title,
      body: d.body,
      level: d.level,
      action: d.protective_action,
      help: d.assistance,
      authority: d.authority,
      area: area.line,
      areaNote: area.note,
      issued: d.issued_at ? this.when(d.issued_at) : '',
      expires: d.expires_at ? this.when(d.expires_at) : '',
      sms: d.sms_text,
      phase,
      ended,
    };
  }
  setAudience(value: AlertContent['audience']) {
    this.setField('audience', value);
    this.setField('community_ids', []);
  }
  toggleAudience() {
    this.whenOpen.set(false);
    this.audOpen.set(!this.audOpen());
    if (this.audOpen()) this.focusCard('#cf-aud input:checked', '#cf-aud input');
  }
  /** A card that opens takes the focus, so the keyboard and a screen reader land in it. */
  private focusCard(...first: string[]) {
    const find = () => first.map((s) => this.host.nativeElement.querySelector<HTMLElement>(s)).find((e) => !!e);
    afterNextRender(() => find()?.focus(), { injector: this.injector });
  }
  pickAudience(value: AlertContent['audience']) {
    if (this.draft().audience !== value) this.setAudience(value);
  }
  /**
   * Browser run (25 Dec 2026): staff of one barangay were offered "Whole municipality", and the server refused the advisory
   * (OUT_OF_SCOPE: only for those who cover the whole town) once everything was typed. The barangays such a person writes
   * for, in words; '' for whole-town staff, who alone have the choice.
   */
  readonly ownArea = computed(() => limitedArea(this.access.current()));
  /** Someone who covers one barangay writes for it: a new advisory starts with that barangay's audiences ticked. */
  private startWithOwnBarangay() {
    const p = this.access.current();
    if (!this.ownArea() || p.scope.length !== 1 || this.draft().community_ids.length) return;
    const own = this.context()?.barangays.find((b) => b.name === p.scope[0])?.id,
      ids = this.communities()
        .filter((c) => this.usable(c) && (!own || c.barangay_id === own))
        .map((c) => c.id);
    if (ids.length) this.draft.update((d) => ({ ...d, audience: 'communities', community_ids: ids }));
  }
  /** In use, its check has not run out, and of the advisory's own office: the server takes no other (25 and 27 Dec 2026). */
  usable(c: AlertCommunity) {
    return c.active !== false && this.now() < this.parseTime(c.provenance?.expires_at) && !this.otherOffice(c);
  }
  /** The office an audience belongs to, when it isn't the one that writes the advisory; '' otherwise. */
  otherOffice(c: AlertCommunity) {
    const mine = this.draft().office_id;
    return mine && c.office_id && c.office_id !== mine
      ? (this.context()?.offices.find((o) => o.id === c.office_id)?.name ?? 'another office')
      : '';
  }
  /** How many of the communities read can't be used now. */
  readonly notUsable = computed(() => this.communities().filter((c) => !this.usable(c)).length);
  /** Every community the page has read that can be used is ticked. */
  allChosen(d: AlertContent) {
    const list = this.communities().filter((c) => this.usable(c));
    return list.length > 0 && list.every((c) => d.community_ids.includes(c.id));
  }
  /** All communities: not the ones switched off or whose check ran out, which only stopped the approval later. */
  chooseAll(value: boolean) {
    if (!value) return this.setField('community_ids', []);
    const ids = this.communities()
      .filter((c) => this.usable(c))
      .map((c) => c.id);
    this.setField('community_ids', [...new Set([...this.draft().community_ids, ...ids])]);
    for (const id of ids) void this.loadStale(id);
  }
  /** The ticked communities no advisory can be approved with, said while it is written; '' when there are none. */
  offWords(ids: string[]) {
    const chosen = this.communities().filter((c) => ids.includes(c.id)),
      others = chosen.filter((c) => this.otherOffice(c)),
      off = chosen.filter((c) => !this.usable(c) && !this.otherOffice(c)),
      them = off.length === 1 ? 'it' : 'them';
    if (others.length) {
      const offices = [...new Set(others.map((c) => this.otherOffice(c)))];
      return `${others.map((c) => c.name).join(', ')} ${others.length === 1 ? 'belongs' : 'belong'} to ${offices.join(' and ')}. An advisory can only go to audiences of its own office: change the Advisory office, or untick ${others.length === 1 ? 'it' : 'them'}.`;
    }
    if (!off.length) return '';
    const list = off.map((c) => `${c.name} (${this.communityCheck(c)})`).join(', ');
    return `The advisory can’t be approved with ${list}. Untick ${them}, or put ${them} right under Audiences first.`;
  }
  /** What the Audience field shows: the whole municipality, or the ticked communities and their residents. */
  audienceSummary(d: AlertContent) {
    if (d.audience === 'municipality_public') return 'Whole municipality, including guests';
    const chosen = this.chosenCommunities(d);
    if (!chosen.length) return 'Choose communities';
    if (chosen.length === 1) return chosen[0].name + this.residentsWords(chosen);
    const count = (chosen.length === this.communities().length ? 'All ' : '') + `${chosen.length} communities`;
    return `${count}${this.residentsWords(chosen)}: ${chosen.map((c) => c.name).join(', ')}`;
  }
  private residentsWords(chosen: { residents: number | null }[]) {
    if (chosen.some((c) => c.residents === null)) return '';
    const n = chosen.reduce((s, c) => s + (c.residents ?? 0), 0);
    if (!n) return '';
    return ` · up to ${num(n)} ${n === 1 ? 'resident' : 'residents'}`;
  }
  /** The range as Manila wall-clock parts: start and end day ("YYYY-MM-DD") and time ("HH:mm"). */
  range(d: AlertContent) {
    const a = this.localTime(d.issued_at),
      b = this.localTime(d.expires_at);
    return { sd: a.slice(0, 10), st: a.slice(11, 16), ed: b.slice(0, 10), et: b.slice(11, 16) };
  }
  rangeBad(d: AlertContent) {
    return !!d.issued_at && !!d.expires_at && Date.parse(d.expires_at) <= Date.parse(d.issued_at);
  }
  /** "14 Dec, 1:09 PM to 15 Dec, 1:09 PM · 1 day" (the year only when it is not this one), what the field shows. */
  whenSummary(d: AlertContent) {
    if (!d.issued_at || !d.expires_at) return 'Choose the issue and expiry';
    const now = this.now();
    return `${dayTime(d.issued_at, now)} to ${dayTime(d.expires_at, now)}${this.rangeBad(d) ? '' : ' · ' + this.span(d)}`;
  }
  /** How long it runs: "6 hours", "1 day 2 hours", "3 days". */
  span(d: AlertContent) {
    const h = Math.round((Date.parse(d.expires_at) - Date.parse(d.issued_at)) / 3_600_000);
    if (!(h > 0)) return '';
    const days = Math.floor(h / 24),
      hours = h % 24,
      words = [days ? `${days} ${days === 1 ? 'day' : 'days'}` : '', hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : ''];
    return words.filter(Boolean).join(' ') || 'under an hour';
  }
  toggleWhen() {
    this.audOpen.set(false);
    if (this.whenOpen()) return this.whenOpen.set(false);
    const start = this.range(this.draft()).sd || this.localTime(new Date(this.now()).toISOString()).slice(0, 10);
    this.calMonth.set(start.slice(0, 7));
    this.pickingEnd.set(false);
    this.whenOpen.set(true);
    this.focusCard('#cf-when .cday.start');
  }
  shiftMonth(by: number) {
    const [y, m] = this.calMonth().split('-').map(Number),
      next = new Date(Date.UTC(y, m - 1 + by, 1));
    this.calMonth.set(next.toISOString().slice(0, 7));
  }
  /** A day's place in the range, for its look: the start, the end, between them, or none. */
  dayRole(d: AlertContent, day: string) {
    const r = this.range(d);
    if (day === r.sd) return 'start';
    if (day === r.ed) return 'end';
    return r.sd && r.ed && day > r.sd && day < r.ed ? 'in' : '';
  }
  /**
   * The first day picked is the issue day, and the range keeps its length from it; the next is the expiry day (a day
   * before the issue day starts again).
   */
  pickDay(day: string) {
    const d = this.draft(),
      r = this.range(d),
      st = r.st || '08:00';
    if (!this.pickingEnd() || day < r.sd) {
      const length = Date.parse(d.expires_at) - Date.parse(d.issued_at),
        start = reliefTimeFromPHT(day + 'T' + st);
      this.setField('issued_at', start);
      this.setField('expires_at', new Date(Date.parse(start) + (length > 0 ? length : 24 * 3_600_000)).toISOString());
      this.pickingEnd.set(true);
    } else {
      this.setTime('expires_at', day + 'T' + (r.et || st));
      this.pickingEnd.set(false);
    }
  }
  setRangeTime(which: 'start' | 'end', time: string) {
    if (!/^\d{2}:\d{2}$/.test(time)) return;
    const r = this.range(this.draft());
    if (which === 'start') this.setTime('issued_at', r.sd + 'T' + time);
    else this.setTime('expires_at', r.ed + 'T' + time);
  }
  /** A quick length from the issue time. */
  preset(hours: number) {
    const d = this.draft();
    if (!d.issued_at) return;
    this.setField('expires_at', new Date(Date.parse(d.issued_at) + hours * 3_600_000).toISOString());
    this.calMonth.set(this.range(this.draft()).ed.slice(0, 7));
    this.pickingEnd.set(false);
  }
  isPreset(d: AlertContent, hours: number) {
    return !!d.issued_at && Date.parse(d.expires_at) - Date.parse(d.issued_at) === hours * 3_600_000;
  }
  /** Save draft pressed with boxes empty: they turn red and one line names them as the form labels them (test matrix B5.2). */
  readonly draftTried = signal(false);
  private readonly draftMissing = computed(() => {
    const d = this.draft();
    const all: [string, string, boolean][] = [
      ['title', 'Title', !d.title.trim()],
      ['office', 'Advisory office', !d.office_id],
      ['authority', 'Issued by', !d.authority.trim()],
      ['body', 'Message text', !d.body.trim()],
      // The push and SMS text follow the title and message, so they are named only once those are filled.
      ['push', 'Push text', !d.push_text.trim() && !!d.body.trim()],
      ['sms', 'SMS text', !d.sms_text.trim() && !!(d.title.trim() || d.body.trim())],
    ];
    return all.filter((m) => m[2]);
  });
  readonly draftBad = computed<ReadonlySet<string>>(() => new Set(this.draftTried() ? this.draftMissing().map((m) => m[0]) : []));
  async save() {
    // N17 (24 Dec 2026): an advisory link that did not load is never saved as a new advisory.
    if (this.id() && !this.bundle()) {
      this.refuse('This advisory couldn’t be loaded, so nothing was saved. Go back to Advisories & alerts and open it again.');
      return;
    }
    // I45: a draft first saved on this page has no id in its link. While its saved copy is hidden, Save would make a
    // second advisory, so it is read again first.
    if (this.currentId() && !this.bundle()) {
      await this.refreshAuthority();
      if (!this.bundle()) {
        if (!this.conflict())
          this.error.set('The saved draft couldn’t be read just now, so nothing was saved. What you typed is kept. Try again in a moment.');
        // Or the card that compares the two versions, which is at the top as well.
        revealAlert(this.host, this.injector);
        return;
      }
    }
    if (!this.allowed('Edit advisory')) return;
    const miss = this.draftMissing();
    if (miss.length) {
      this.draftTried.set(true);
      if (miss.some((m) => m[0] === 'push' || m[0] === 'sms')) this.pushOpen.set(true);
      this.refuse('Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.');
      return;
    }
    this.draftTried.set(false);
    const b = this.bundle(),
      reason = this.reason().trim(),
      payload = {
        content: structuredClone(this.draft()),
        ...(b ? { expected_version: b.advisory.version, ...(reason && this.needsCorrectionReason() ? { reason } : {}) } : {}),
      };
    await this.run(
      'save',
      'Edit advisory',
      payload,
      (key, guard) =>
        b
          ? this.api.edit(
              b.advisory.id,
              { ...key, content: payload.content, ...('reason' in payload ? { reason: payload.reason } : {}) },
              guard,
            )
          : this.api.create({ client_uuid: key.client_uuid, content: payload.content }, guard),
      true,
    );
  }
  async run(
    kind: string,
    action: string,
    payload: object,
    task: (key: AlertKey, guard: () => boolean) => Promise<AlertBundle>,
    creating = false,
    labels?: FieldLabels,
    /** No toast: the review that an approval follows at once (one toast for both, from the state it ends in). */
    quiet = false,
  ) {
    if (!this.allowed(action)) return;
    const b = this.bundle();
    // N17: only a page with no advisory in its link creates one.
    if (!b && (!creating || this.id())) return;
    const epoch = this.epoch,
      key = {
        expected_version: b?.advisory.version ?? 0,
        client_uuid: this.uuid(kind, { expected_version: b?.advisory.version ?? 0, ...payload }),
      };
    const actor = this.actor(),
      reviewed = JSON.stringify([
        b,
        this.draft(),
        this.reason(),
        this.checks(),
        this.reviewSource(),
        this.followupDraft(),
        this.outreachDraft(),
        this.replacement(),
      ]);
    const guard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      this.permission(action) &&
      (kind !== 'publish' || this.approvedNow()) &&
      !this.conflict() &&
      !this.requiresReload() &&
      reviewed ===
        JSON.stringify([
          this.bundle(),
          this.draft(),
          this.reason(),
          this.checks(),
          this.reviewSource(),
          this.followupDraft(),
          this.outreachDraft(),
          this.replacement(),
        ]);
    this.writing.set(true);
    this.error.set('');
    let saved: AlertBundle | null = null;
    try {
      const r = await task(key, guard);
      if (epoch !== this.epoch || actor !== this.actor()) return;
      this.apply(r, SENT_WITH[kind]);
      this.notice.set(this.nextStep(kind, r));
      if (kind === 'save' && this.view === 'compose') this.savedDraft.set(r.advisory.id);
      if (kind === 'followup') {
        this.madeFollowup.set(true);
        // It is saved and in the list below: a form still filled with it would make it a second time.
        this.followupDraft.set(noFollowup());
      }
      saved = r;
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e, labels);
        if (isStaleWrite(e)) {
          this.conflict.set(true);
          // I2: the card says it, with both ways on; "Reload it and try again" above it would lose the typing.
          if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') this.error.set('');
        }
        // QA (10 Dec 2026): the message is at the top of a long form; take the reader to it.
        revealAlert(this.host, this.injector);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
    if (!saved || epoch !== this.epoch) return;
    // QA (1 Dec 2026): read the advisory again on its own after a saved action, so the next step is ready without a
    // manual reload. Test matrix F2.4 (24 Dec 2026): quietly, with no "Loading…" and no "Saved. Reload the advisory"
    // beside the next step; that line and its Reload button show only when this read fails.
    const fresh = await this.reload(false, true);
    if (epoch !== this.epoch) return;
    if (!fresh) this.requiresReload.set(true);
    // Test matrix F2.5 (24 Dec 2026): the toast and the next step follow the state the advisory is in now, as read
    // again, never the button that was pressed ("moved to In review" while it was really Approved).
    const now = this.bundle() ?? saved;
    if (fresh) this.notice.set(this.nextStep(kind, now));
    if (!quiet) {
      const title = now.advisory.content.title || 'Advisory';
      this.toasts.success(
        !b
          ? title + ' saved as a draft.'
          : b.advisory.state !== now.advisory.state
            ? title +
              ' moved to ' +
              this.stageLabel(now.advisory.state) +
              '.' +
              (now.advisory.state === 'In_review' ? ' Someone else approves it next.' : '')
            : title + ' saved.',
      );
    }
    // FI-35 (24 Dec 2026): once published, the page stays on the advisory with its next steps (send push and SMS now,
    // back to the disaster it was written for), in place of going back to Advisories & alerts.
    if (kind === 'publish') this.justPublished.set(true);
  }
  /**
   * What a saved action means and what comes next; Approve and Publish say when the next step can't happen yet (flow 04).
   * Test matrix F2.5: a review the server answered with an approval (the reviewer may approve) says Approved.
   */
  nextStep(kind: string, r: AlertBundle) {
    const missing = this.publishesFirst() ? [] : this.followupMissing(),
      open = !r.advisory.published_at && !this.isEnded(r.advisory.state),
      approved = open && (r.advisory.state === 'Approved' || (kind === 'approve' && r.approval_current));
    if ((kind === 'approve' || kind === 'review') && approved && missing.length)
      return `Approved. Before publishing, add a follow-up for residents it can't reach in ${missing.join(', ')} (Coverage & outreach › Follow-up).`;
    if (kind === 'review' && approved) return NEXT_STEP['approve'];
    if (kind === 'withdraw' && !this.wasOut(r.advisory)) return 'Withdrawn. It was never published, so no resident saw it.';
    if (kind === 'approve' && open && !approved)
      return 'Review recorded, but it is not approved yet. ' + (this.actionReason('approve') || 'Approve it again.');
    if (kind === 'publish' && (r.advisory.publication?.recipient_count ?? r.audience.known_registered_eligible) === 0)
      return 'Published. No residents in this audience can receive it yet. See Coverage & outreach.';
    const todo = this.followupTodo().map((n) => n.name);
    if (kind === 'followup' && todo.length) return `Follow-up created. Still to do: a follow-up for ${todo.join(', ')}.`;
    // FI-37: the follow-up that was the last one needed says publishing is next.
    if (kind === 'followup' && !this.publishesFirst() && !r.advisory.published_at && !this.isEnded(r.advisory.state) && !missing.length)
      return 'Follow-up created. No other follow-up is needed before publishing.';
    // WA2 (25 Dec 2026): publishing ends no other advisory, so the person who published reads which ones residents still see.
    const old = this.replacing(),
      up = this.stillUp().length + (old && !old.ended ? 1 : 0);
    if (kind === 'publish' && up)
      return (
        NEXT_STEP['publish'] +
        (up === 1
          ? ' An older advisory is still in effect beside it: end it below if this one takes its place.'
          : ` ${up} older advisories are still in effect beside it: end below each one this takes the place of.`)
      );
    return NEXT_STEP[kind] ?? 'Saved.';
  }
  /** FI-35: the advisory was published on this page just now, so its next steps show beside it. */
  readonly justPublished = signal(false);
  /** FI-37: a follow-up was made on this page, so Coverage offers the way back to publishing once none is still needed. */
  readonly madeFollowup = signal(false);
  /** FI-37: Coverage's "Back to publish": a follow-up was made or completed here, the advisory is not published, none is still needed. */
  backToPublish() {
    const a = this.bundle()?.advisory;
    return !!a && this.madeFollowup() && !a.published_at && !this.isEnded(a.state) && !this.followupNeeds().length;
  }
  /**
   * F2.2 and FI-35 (24 Dec 2026): the disaster an advisory was written from (`?event=<id>&disaster=<name>` from the
   * disaster's page). Compose's back link and the advisory's "Back to <disaster>" open that disaster.
   */
  readonly fromDisaster = (() => {
    const q = this.route.snapshot.queryParamMap,
      id = (q?.get('event') ?? '').trim(),
      name = (q?.get('disaster') ?? '').trim().slice(0, 80);
    return id ? { id, name: name || 'the disaster', link: ['/sakuna/disasters', id] } : null;
  })();
  /** The query that carries the disaster along from Compose to the advisory's page. */
  disasterQuery() {
    const d = this.fromDisaster;
    return d ? { event: d.id, disaster: d.name } : null;
  }
  /**
   * Matrix S S2.75 (25 Dec 2026): a signal change took compose, approval, publish, then a return to the old advisory to
   * replace it, and the Signal no. 2 advisory stayed up all night. "Write its replacement" on an advisory in effect opens
   * Compose filled in from it (`?replaces=<id>`). The server keeps no link between the two, so the link travels in the
   * address to the new advisory's page, which offers the old one's Replace once the new one is published.
   */
  readonly replacing = signal<{ id: string; title: string; ended: boolean; how?: string } | null>(null);
  readonly replacingError = signal('');
  /** The read dropped, so it can be tried again; a refused or missing advisory stays as it is (30 Dec 2026). */
  readonly replacingDropped = signal(false);
  private replacesParam() {
    return (this.route.snapshot.queryParamMap?.get('replaces') ?? '').trim();
  }
  /** The query from an advisory to Compose for its replacement or a corrected one: the disaster it came from goes along. */
  replaceQuery(id: string) {
    return { ...this.disasterQuery(), replaces: id };
  }
  /** How an advisory ended, for the copy that starts from it: "was withdrawn (wrong barangay)". */
  private howEnded(a: CanonicalAlert) {
    if (a.state === 'Superseded') return 'was already replaced by a newer advisory';
    const why = (a.withdrawal_reason ?? '').trim().replace(/[.\s]+$/, '');
    return 'was withdrawn' + (why ? ` (${why})` : '');
  }
  /** The query from Compose to the advisory's page: the disaster it came from and the advisory it replaces. */
  reviewQuery() {
    const replaces = this.replacesParam();
    return replaces ? { ...this.disasterQuery(), replaces } : this.disasterQuery();
  }
  private async readReplacing(fill: boolean) {
    const id = this.replacesParam(),
      epoch = this.epoch;
    this.replacing.set(null);
    this.replacingError.set('');
    this.replacingDropped.set(false);
    if (!id || id === this.id()) return;
    try {
      const old = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      const c = old.advisory.content;
      const ended = this.isEnded(old.advisory.state);
      this.replacing.set({ id, title: c.title, ended, ...(ended ? { how: this.howEnded(old.advisory) } : {}) });
      // The issue and expiry times are new; the staff-only sources older advisories carry are no longer asked.
      if (fill) {
        const d = this.draft(),
          copy: AlertContent = {
            ...d,
            office_id: c.office_id || d.office_id,
            title: c.title,
            authority: c.authority,
            level: c.level,
            audience: c.audience,
            community_ids: [...c.community_ids],
            body: c.body,
            protective_action: c.protective_action,
            assistance: c.assistance,
            push_text: c.push_text,
            sms_text: c.sms_text,
            ...(c.source_url ? { source_url: c.source_url } : {}),
          },
          { office_id, authority, issued_at, expires_at } = d;
        // A copy that comes late goes into the boxes left alone; what was typed meanwhile stays.
        this.draft.set(
          this.typed.dirty() ? joinDraft({ ...emptyAlertContent(), office_id, authority, issued_at, expires_at }, d, copy) : copy,
        );
      }
    } catch (e) {
      if (epoch !== this.epoch || !fill) return;
      const dropped = !(e instanceof ApiError && [401, 403, 404].includes(e.status));
      this.replacingDropped.set(dropped);
      this.replacingError.set(
        dropped
          ? 'The advisory being replaced couldn’t be read just now, so this one is still empty.'
          : 'The advisory being replaced couldn’t be read, so this one starts empty. Write it in full.',
      );
    }
  }
  /** 30 Dec 2026: on a weak signal the page told staff to write the whole advisory again. The copy is read once more instead. */
  async readReplacingAgain() {
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch,
      before = this.draft();
    this.busy.set(true);
    await this.readReplacing(true);
    if (epoch !== this.epoch) return;
    this.busy.set(false);
    if (!this.replacing()) return;
    this.given.set(this.filled(before));
    for (const id of this.draft().community_ids) void this.loadStale(id);
  }
  /** FI-35: "Send push and SMS now" after publishing: only when a channel can carry it and the person may send. */
  canSendNow() {
    const b = this.bundle();
    return !!b && b.advisory.state === 'Published' && !this.sendLock() && this.sendChannels(b).length > 0;
  }
  /**
   * The channels a send can use once a provider is connected: text messages, and push unless the provider is text-only.
   * With none connected there is nothing to send now (push already went out at publication when advisory push is on).
   */
  private sendChannels(b: AlertBundle): ('push' | 'sms')[] {
    const p = b.provider.state;
    if (p === 'unavailable') return [];
    return [...(isSmsProvider(p) ? [] : ['push' as const]), ...(this.smsTooLong(b.advisory.content.sms_text) ? [] : ['sms' as const])];
  }
  /** Test matrix F2.19 (24 Dec 2026): Withdraw or replace opens its section and takes the reader to the reason box. */
  openWithdraw() {
    this.more.set(true);
    afterNextRender(
      () => {
        const fold = this.host.nativeElement.querySelector<HTMLDetailsElement>('#rv-more');
        fold?.scrollIntoView({ block: 'nearest' });
        fold?.querySelector<HTMLElement>('textarea')?.focus();
      },
      { injector: this.injector },
    );
  }
  /** FI-35: one press sends on every channel that can carry it. */
  sendNow() {
    const b = this.bundle();
    if (!b) return;
    this.channels.set(this.sendChannels(b));
    void this.send();
  }
  /**
   * QA (10 Dec 2026): review and approval only work between the issue and expiry times; say so before anyone tries.
   * E2E (11 Dec 2026): not for a withdrawn or replaced advisory, which can't be reviewed at any time (nor its draft edited).
   */
  readonly reviewNotYet = computed(() => {
    const a = this.bundle()?.advisory,
      c = a?.content;
    if (!a || this.isEnded(a.state) || !c?.issued_at || this.now() >= Date.parse(c.issued_at)) return '';
    return dateTime(c.issued_at);
  });
  readonly reviewTooLate = computed(() => {
    const a = this.bundle()?.advisory,
      c = a?.content;
    return !!a && !this.isEnded(a.state) && !!c?.expires_at && this.now() >= Date.parse(c.expires_at);
  });
  /**
   * Owner's pick (14 Dec 2026, one-screen review): one confirmation stands for the three checks the server asks for
   * (audience; What to do and assistance; app and text the same, issuer, end time).
   */
  readonly confirmed = signal(false);
  confirm(value: boolean) {
    this.confirmed.set(value);
    this.checks.set({ audience: value, action: value, equivalence: value });
  }
  /**
   * Live test 24 Dec 2026 (B5.12, F2.5): the server says the signed-in person wrote this advisory (`written_by_me`), so
   * another person approves it (403 ADVISORY_SELF_APPROVAL). An older server neither says it nor refuses (25 Dec 2026: the
   * writer could approve and publish alone), so there it is worked out from the advisory's history, by the same rule.
   */
  writtenByMe() {
    return this.bundle()?.written_by_me ?? !!this.wroteByHistory();
  }
  /** The history names the signed-in person as the one who 'made' it, or whose edit 'changed' it to its current wording. */
  private readonly wroteByHistory = computed(() => {
    const a = this.bundle()?.advisory;
    return a ? wroteHow(this.history(), this.me()?.id, a.content_revision) : '';
  });
  /**
   * WA3 (25 Dec 2026): this approver didn't write it, but changed it last. The next change by someone else makes the words
   * theirs, and this person can approve it again: said, because they may be the only approver awake.
   */
  private changedLast() {
    return this.writtenByMe() && this.wroteByHistory() === 'changed' && !this.withheld();
  }
  /**
   * An older server, where the history read so far doesn't say whether this approver wrote it: Approve waits for the rest.
   * A history the server refuses, or hides a part of, leaves Approve as it was, so no advisory is ever stuck. One that got
   * no answer is read again first (`writerUnread`): that server takes the writer's own approval.
   */
  private readonly writerUnknown = computed(() => {
    const b = this.bundle();
    return (
      !!b &&
      b.written_by_me === undefined &&
      (this.view === 'review' || this.view === 'compose') &&
      this.permission('Approve advisory') &&
      !this.wroteByHistory() &&
      this.historyDone() !== this.versionKey(b)
    );
  });
  /** 30 Dec 2026: "Nothing recorded yet" only once the history was really read. */
  readonly historySaid = computed(() => {
    const b = this.bundle();
    if (this.historyDropped() || this.historyLost()) return 'It couldn’t be read just now.';
    return !!b && this.historyDone() === this.versionKey(b) ? 'Nothing recorded yet.' : 'Reading…';
  });
  /** Round 3 check of D5 (25 Dec 2026): one dropped request must not open Approve to the writer. Try again reads it once more. */
  readonly writerUnread = computed(() => this.writerUnknown() && this.historyDropped());
  private versionKey(b: AlertBundle) {
    return b.advisory.id + ':' + b.advisory.version;
  }
  /** Approving is a separate permission, and needs the signed-in person (not View as), who didn't write it. */
  canApprove() {
    return this.permission('Approve advisory') && !this.access.viewingAs() && !this.writtenByMe();
  }
  /** Reviewed, and this person can't approve: someone else does the next step. */
  waitingForApprover() {
    return this.reviewed() && !this.bundle()?.approval_current && !this.canApprove();
  }
  /**
   * Before the press: the writer, who could otherwise approve, reads that the button only marks it reviewed and that
   * someone else approves (no surprise refusal after the tick).
   */
  selfWrittenNote() {
    if (!this.writtenByMe() || !this.permission('Approve advisory') || this.reviewed() || !this.permission('Review advisory')) return '';
    return this.changedLast()
      ? `${CHANGED_LAST} You can still review it now: Mark reviewed.`
      : 'Someone else approves what you wrote. You can still check it first: press Mark reviewed.';
  }
  /**
   * WA3 (25 Dec 2026): on Compose an approver reads, before they change or write anything, that someone else then approves
   * it. The night's only approver corrected one word and could not approve the advisory any more.
   */
  approverNote() {
    if (this.view !== 'compose' || this.access.viewingAs() || !this.permission('Approve advisory') || !this.permission('Edit advisory'))
      return '';
    const b = this.bundle();
    if (!b) return 'Someone else approves what you write. If you are the only one here who can approve, let another person write it.';
    if (b.advisory.published_at || this.isEnded(b.advisory.state) || (this.writerUnknown() && !this.writerUnread())) return '';
    if (this.writtenByMe()) return this.changedLast() ? CHANGED_LAST : '';
    return 'If you change this, someone else must approve it. To approve it yourself, ask the writer to make the change.';
  }
  /** Past its end time, it needs new times before anyone can approve it; an approver asks the writer for them (WA3). */
  lateWords() {
    const late = "This advisory has expired, so it can't be approved.";
    if (!this.permission('Edit advisory')) return late + ' Someone who can edit it gives it new times first.';
    return this.canApprove()
      ? late + ' Ask its writer to give it new times. If you change them yourself, someone else must approve it.'
      : late + ' Edit the draft to give it new times.';
  }
  /** Why the one Approve (or Mark reviewed) button can't run, or '' when it can. */
  signOffReason() {
    if (this.endedReason()) return this.endedReason();
    if (this.access.viewingAs()) return 'Reviewing and approving use your own signed-in access; View as cannot do them.';
    // While the page loads, saves or asks to be reloaded, its buttons wait anyway.
    if (this.writerUnknown() && !(this.busy() || this.writing() || this.requiresReload()))
      return this.writerUnread()
        ? 'Who wrote this advisory could not be checked just now, and nobody approves their own.'
        : 'Checking who wrote this advisory…';
    if (this.waitingForApprover())
      return this.writtenByMe() && this.permission('Approve advisory')
        ? this.changedLast()
          ? 'Reviewed. ' + CHANGED_LAST
          : 'Reviewed. Someone else approves what you wrote.'
        : 'Reviewed. Someone else approves it next.';
    if (!this.reviewed() && !this.permission('Review advisory'))
      return !this.permission('Approve advisory')
        ? 'You can only read this advisory. Someone marks it reviewed first, and then it is approved.'
        : this.writtenByMe()
          ? 'Someone marks it reviewed first; then another person approves what you wrote.'
          : 'Someone marks it reviewed first; then you can approve it.';
    return '';
  }
  /** The step that is somebody else's now, for their names under the reason (28 Dec 2026); there is nothing to tick then. */
  signOffBy(): 'approve' | 'review' | '' {
    if (
      this.endedReason() ||
      this.access.viewingAs() ||
      (this.writerUnknown() && !(this.busy() || this.writing() || this.requiresReload()))
    )
      return '';
    if (this.waitingForApprover()) return 'approve';
    return !this.reviewed() && !this.permission('Review advisory') ? 'review' : '';
  }
  /** The track's two steps: done, now (this step is next) or waiting. */
  stepLook(step: 'approve' | 'publish') {
    const b = this.bundle();
    if (!b) return '';
    const a = b.advisory;
    if (step === 'approve')
      return b.approval_current || a.published_at || (this.isEnded(a.state) && a.approval) ? 'done' : this.isEnded(a.state) ? '' : 'now';
    return a.published_at ? 'done' : !this.isEnded(a.state) && this.approvedNow() ? 'now' : '';
  }
  stepWords(step: 'approve' | 'publish') {
    const look = this.stepLook(step);
    return look === 'done' ? ', done' : look === 'now' ? ', next' : ', not yet';
  }
  /** Review, then approve when this person may; Mark reviewed when they can only review. */
  async signOff() {
    if (!this.confirmed() || this.signOffReason()) return;
    if (!this.reviewed()) {
      // Test matrix F2.5 (24 Dec 2026): when Approve follows, the review step makes no toast of its own ("moved to In
      // review"); the approval's toast and next step say the state the advisory ends in.
      await this.review(false, this.canApprove());
      if (!this.reviewed() || !this.canApprove() || this.writerUnknown()) return;
      // The server may have approved it with the review: then it is done, and nothing more is sent.
      const now = this.bundle();
      if (now && (now.approval_current || now.advisory.state === 'Approved')) {
        this.toasts.success((now.advisory.content.title || 'Advisory') + ' moved to Approved.');
        return;
      }
      this.confirm(true);
    }
    await this.review(true);
  }
  /** The header's audience chip. */
  audienceChip(c: AlertContent) {
    if (c.audience === 'municipality_public') return 'Whole municipality';
    return c.community_ids.length === 1 ? this.communityName(c.community_ids[0]) : `${c.community_ids.length} communities`;
  }
  /** Owner (14 Dec 2026): a draft nobody has reviewed yet saves without a correction reason. */
  needsCorrectionReason() {
    const a = this.bundle()?.advisory;
    return !!a && !!(a.review || a.approval);
  }
  review(approve = false, quiet = false) {
    const b = this.bundle();
    if (!b) return;
    if (this.endedReason()) {
      this.refuse(this.endedReason());
      return;
    }
    if (!Object.values(this.checks()).every(Boolean)) {
      this.refuse('First tick that you checked the audience, the wording, and when it starts and ends.');
      return;
    }
    const source = this.reviewSource().trim(),
      payload = { checks: structuredClone(this.checks()) as AlertChecks, ...(source ? { source } : {}) };
    return this.run(
      approve ? 'approve' : 'review',
      approve ? 'Approve advisory' : 'Review advisory',
      payload,
      (key, guard) =>
        approve
          ? this.api.approve(b.advisory.id, { ...key, ...payload }, guard)
          : this.api.review(b.advisory.id, { ...key, ...payload }, guard),
      false,
      undefined,
      quiet,
    );
  }
  /**
   * E2E (10 Dec 2026): Publish, Withdraw and Replace take effect at once and can't be undone, so each asks first
   * (`<app-confirm-dialog>`, as Balita's Publish now and Archive do). A missing reason or replacement is said here,
   * before the dialog opens.
   */
  askDecision(kind: 'publish' | 'withdraw' | 'supersede') {
    this.error.set('');
    const missing = this.endedReason()
      ? this.endedReason()
      : kind !== 'publish' && !this.reason().trim()
        ? 'Write the reason for withdrawing or replacing first.'
        : kind === 'supersede' && !this.replacement()
          ? 'Choose the advisory that replaces this one first.'
          : kind === 'publish' && !this.approvedNow()
            ? 'Publishing needs a current approval of this content, a current audience and an advisory that is within its issue and expiry times.'
            : // Test matrix F2.9 (24 Dec 2026): the missing follow-up is said before the confirmation, not after it.
              kind === 'publish' && this.followupNeedWords()
              ? this.followupNeedWords()
              : '';
    if (missing) {
      this.error.set(missing);
      revealAlert(this.host, this.injector);
      return;
    }
    this.ask.set(kind);
  }
  /**
   * R5 (25 Dec 2026): "goes to the inbox of 214 residents" reads the same for one coast and for the whole town. The places
   * are said in words before the number, for every kind of audience.
   */
  publishTo(b: AlertBundle) {
    const c = b.advisory.content,
      ids = c.community_ids;
    if (c.audience === 'municipality_public') return 'the whole municipality';
    // One the page hasn't read has no name to say: then only their number is certain.
    const known = ids.every((id) => this.communities().some((x) => x.id === id)),
      where = known ? this.barangaysOf(ids) : '';
    return (
      (known && ids.length <= 3 ? listed(ids.map((id) => this.communityName(id))) : `${num(ids.length)} communities`) +
      (where ? `, in ${where}` : '')
    );
  }
  /** The inboxes it reaches, after the places. An advisory for the whole municipality is also read without an account. */
  publishReach(b: AlertBundle) {
    const n = b.audience.known_registered_eligible;
    return (
      (n ? `goes to the app inbox of ${people(n)} now` : 'reaches no resident’s app inbox yet') +
      (b.advisory.content.audience === 'municipality_public' ? ', and anyone can read it in the app without an account' : '')
    );
  }
  /** The confirmed action; the dialog closes when it is sent. */
  confirmDecision() {
    const kind = this.ask();
    this.ask.set(null);
    if (kind === 'supersede') this.supersede();
    else if (kind) this.decide(kind);
  }
  decide(action: 'publish' | 'withdraw') {
    const b = this.bundle();
    if (!b) return;
    if (action === 'publish' && !this.approvedNow()) {
      this.refuse(
        'Nothing was published. It needs a current approval, audience lists that are up to date, and a time between its start and end.',
      );
      return;
    }
    // Owner (14 Dec 2026): publishing takes no reason; withdrawing does.
    const payload = action === 'publish' ? {} : { reason: this.reason() };
    void this.run(action, 'Publish', payload, (key, guard) => this.api.decision(b.advisory.id, action, { ...key, ...payload }, guard));
  }
  supersede() {
    const b = this.bundle();
    if (b) {
      const payload = { reason: this.reason(), replacement_id: this.replacement() };
      void this.run('supersede', 'Publish', payload, (key, guard) => this.api.supersede(b.advisory.id, { ...key, ...payload }, guard));
    }
  }
  /** The chosen replacement's title for the confirmation, from the picker's own list. */
  replacementTitle() {
    return this.replacements().find((r) => r.id === this.replacement())?.content.title ?? '';
  }
  /**
   * WA2 (25 Dec 2026): the older advisories of this office still in effect beside this one. Publishing ends none of them:
   * the head opened the Signal no. 3 advisory from the board, published it and saw nothing, and residents read "prepare to
   * evacuate" beside "evacuate now" all night. Shown to whoever can end them, while this one is in effect itself (the
   * server takes no other as a replacement); those naming another signal come first.
   */
  private readonly older = signal<CanonicalAlert[]>([]);
  readonly stillUp = computed(() => {
    const a = this.bundle()?.advisory,
      now = this.now();
    if (!a || a.state !== 'Published' || Date.parse(a.content.issued_at) > now || Date.parse(a.content.expires_at) <= now) return [];
    const mine = signalsNamed(a.content.title);
    return this.older()
      .filter((x) => x.id !== this.replacing()?.id && Date.parse(x.content.expires_at) > now)
      .map((x) => {
        const names = signalsNamed(x.content.title);
        return {
          id: x.id,
          title: x.content.title,
          published: x.published_at ?? x.content.issued_at,
          otherSignal: !!mine.length && !!names.length && !names.some((n) => mine.includes(n)),
        };
      })
      .sort((x, y) => Number(y.otherSignal) - Number(x.otherSignal));
  });
  /** A long list shows its first three until asked for the rest: what to do next stays near the top. */
  readonly allUp = signal(false);
  /**
   * E2E (10 Dec 2026): the advisories the server accepts as a replacement (REPLACEMENT_NOT_CURRENT otherwise): published,
   * from the same issuing office, in effect now, and not this one. Read for the picker instead of a typed ID.
   * WA2 (25 Dec 2026): only newer ones. The older one was offered too, and choosing it ended the new advisory.
   */
  async loadReplacements() {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b || !this.permission('Publish') || this.isEnded(b.advisory.state)) return;
    this.replacementError.set('');
    this.replacementsReading.set(true);
    try {
      // Every published one is read: the list starts with the oldest, and the one that replaces this is the newest.
      const all = await everyAdvisory(this.api, { state: 'Published', office_id: b.advisory.office_id }, this.controller?.signal);
      if (epoch !== this.epoch || this.bundle()?.advisory.id !== b.advisory.id) return;
      const now = this.now(),
        mine = shownFrom(b.advisory),
        up = all
          .filter((x) => x.id !== b.advisory.id && Date.parse(x.content.issued_at) <= now && Date.parse(x.content.expires_at) > now)
          .sort((x, y) => shownFrom(y) - shownFrom(x)),
        fit = up.filter((x) => shownFrom(x) >= mine);
      this.replacements.set(fit);
      this.older.set(up.filter((x) => shownFrom(x) < mine));
      // Matrix S S2.75: from the new advisory's page, the old one opens with the new one chosen and the reason written.
      const wanted = (this.route.snapshot.queryParamMap?.get('replacement') ?? '').trim(),
        found = wanted ? fit.find((x) => x.id === wanted) : undefined;
      if (wanted) this.more.set(true);
      if (found && !this.replacement()) {
        this.replacement.set(found.id);
        if (!this.reason().trim()) this.reason.set(`Replaced by “${found.content.title}”.`);
      }
      if (this.replacement() && !this.replacements().some((x) => x.id === this.replacement())) this.replacement.set('');
    } catch (e) {
      if (epoch === this.epoch) this.replacementError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.replacementsReading.set(false);
    }
  }
  /**
   * Test matrix F2.14 (24 Dec 2026): Record focal confirmation with boxes empty, or a time that can't be right, turns
   * those boxes red and names them as the form does ("Target community", never "Community id … valid ID" or "UTC
   * offset"); nothing is sent. The server's own rules still apply after (the time must be after the advisory was issued).
   */
  readonly outreachTried = signal(false);
  readonly outreachMissing = computed(() => {
    const d = this.outreachDraft(),
      at = Date.parse(d.occurred_at || '');
    const all: [string, string, boolean][] = [
      ['community', 'Target community', !d.community_id],
      ['time', 'Actual confirmation time', !d.occurred_at || Number.isNaN(at)],
      ['source', 'Confirmation source', !d.source.trim()],
    ];
    return all.filter((m) => m[2]);
  });
  readonly outreachBad = computed<ReadonlySet<string>>(() => {
    if (!this.outreachTried()) return new Set();
    const bad = new Set(this.outreachMissing().map((m) => m[0]));
    if (this.outreachFuture()) bad.add('time');
    return bad;
  });
  /** A confirmation time later than now (the server refuses it: INVALID_OUTREACH_TIME). */
  private outreachFuture() {
    const at = Date.parse(this.outreachDraft().occurred_at || '');
    return !Number.isNaN(at) && at > this.now() + 60_000;
  }
  /** Sets one box of the outreach form (the draft is a signal, so the red boxes follow what is typed). */
  setOutreach(key: 'community_id' | 'source' | 'occurred_at', value: string) {
    this.outreachDraft.update((d) => ({ ...d, [key]: value }));
  }
  outreach() {
    const b = this.bundle();
    if (!b) return;
    const miss = this.outreachMissing();
    if (miss.length || this.outreachFuture()) {
      this.outreachTried.set(true);
      this.error.set(
        miss.length
          ? 'Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.'
          : 'Actual confirmation time: it can’t be later than now. Nothing was saved.',
      );
      revealAlert(this.host, this.injector);
      return;
    }
    this.outreachTried.set(false);
    const payload = structuredClone(this.outreachDraft());
    void this.run(
      'outreach',
      'Record outreach',
      payload,
      (key, guard) => this.api.outreach(b.advisory.id, { ...key, ...payload }, guard),
      false,
      OUTREACH_LABELS,
    );
  }
  /**
   * Final run (11 Dec 2026): what the follow-up form still needs, named by its visible labels, as the server's own rules
   * (every field required, a due date that is not before today in Manila) would refuse it.
   */
  followupProblems() {
    const d = this.followupDraft(),
      today = manilaDay(this.now());
    return [
      !d.community_id ? 'Follow-up community: choose one.' : '',
      !d.owner_person_id ? 'Owner: choose who follows it up.' : '',
      !d.finding.trim() ? 'Finding: fill this in.' : '',
      !d.action.trim() ? 'Action: fill this in.' : '',
      !d.due_on ? 'Due date: fill this in.' : d.due_on < today ? 'Due date: choose today or a later day.' : '',
    ].filter(Boolean);
  }
  /** Edge check R10 (25 Dec 2026): an open follow-up whose due day has passed is marked, as the board counts it. */
  taskLate(t: Pick<AlertTask, 'state' | 'due_on'>) {
    return t.state === 'open' && !!t.due_on && t.due_on < manilaDay(this.now());
  }
  followup() {
    const b = this.bundle(),
      d = this.followupDraft(),
      problems = this.followupProblems();
    this.followupError.set(problems.length ? 'Some details need fixing. ' + problems.join(' ') : '');
    if (problems.length || !b) return;
    const payload = structuredClone(d);
    void this.run(
      'followup',
      'Manage advisory followup',
      payload,
      (key, guard) => this.api.followup(b.advisory.id, { ...key, ...payload }, guard),
      false,
      FOLLOWUP_LABELS,
    );
  }
  /**
   * Final run (11 Dec 2026): start a follow-up for a community that needs one for the current wording. An open follow-up
   * set there for an earlier wording fills the form (owner, finding, action, a due date not yet past), since the server
   * can't carry it over; it is created only when Create is pressed.
   * Owner (28 Dec 2026): without an earlier one it comes filled in too: who isn't reached, what to do, due today. The
   * signed-in person is suggested as its owner when they can be (`loadOwners`). Everything can be changed.
   */
  addFollowupFor(communityId: string) {
    const need = this.followupNeeds().find((n) => n.id === communityId),
      earlier = need?.earlier ?? null,
      today = manilaDay(this.now());
    const typed = this.typed.dirty();
    this.followupError.set('');
    this.followupDraft.set({
      community_id: communityId,
      owner_person_id: earlier?.owner_person_id ?? '',
      finding: earlier?.finding ?? (need ? `The advisory can’t reach ${people(need.residents)} in ${need.name}.` : ''),
      action: earlier?.action ?? 'Tell them in person, through the barangay.',
      due_on: earlier && earlier.due_on >= today ? earlier.due_on : today,
    });
    // The page filled this in, though a press asked for it: leaving asks only about what the person typed (28 Dec 2026).
    if (!typed) this.typed.settled();
    void this.loadOwners(communityId).then(() => {
      const owner = this.followupDraft().owner_person_id;
      if (this.ownersFor() === communityId && owner && !this.owners().some((o) => o.person_id === owner))
        this.followupDraft.update((x) => ({ ...x, owner_person_id: '' }));
    });
    this.host.nativeElement.querySelector<HTMLElement>('select[name="followup-community"]')?.focus();
  }
  /**
   * Owner (28 Dec 2026): "Create the follow-up" on the advisory's page and in the list names the community
   * (`?step=Follow-up&for=<id>`), so the form is filled in when it opens. Nothing typed is replaced, and one that somebody
   * created meanwhile says so.
   */
  private startFollowup() {
    if (this.view !== 'coverage' || !this.followupFor || !this.permission('Manage advisory followup')) return;
    if (this.followupTodo().some((n) => n.id === this.followupFor)) {
      if (!this.followupDraft().community_id) this.addFollowupFor(this.followupFor);
    } else if (this.bundle()?.advisory.state === 'Published' && this.tasks().some((t) => t.community_id === this.followupFor))
      this.notice.set(`The follow-up for ${this.communityName(this.followupFor)} was created already. It is in the list below.`);
  }
  /** Why outreach and new follow-ups no longer apply on Coverage, or '' while they do. */
  coverageClosed() {
    const s = this.bundle()?.advisory.state;
    return s === 'Withdrawn' || s === 'Superseded'
      ? `This advisory was ${this.endedHow()}, so outreach and new follow-ups no longer apply. Open follow-ups can still be completed.`
      : '';
  }
  /** A new follow-up community: its owner is chosen again from that community's own list. */
  chooseFollowupCommunity(communityId: string) {
    this.followupDraft.update((d) => ({ ...d, community_id: communityId, owner_person_id: '' }));
    void this.loadOwners(communityId);
  }
  setFollowupOwner(personId: string) {
    this.followupDraft.update((d) => ({ ...d, owner_person_id: personId }));
    this.ownerError.set('');
  }
  /**
   * E2E (10 Dec 2026): the staff who may own a follow-up for this community, to pick from (the by-ID lookup asked with an
   * empty ID and answered 400). No request without a community. The signed-in person is picked when they are listed.
   */
  async loadOwners(communityId: string) {
    const epoch = this.epoch,
      seq = ++this.ownersSeq;
    this.owners.set([]);
    this.ownersFor.set('');
    this.ownerError.set('');
    this.ownersLoading.set(!!communityId);
    if (!communityId) return;
    try {
      const r = await this.api.owners(communityId, this.controller?.signal);
      if (epoch !== this.epoch || seq !== this.ownersSeq) return;
      this.owners.set(r.items);
      this.ownersFor.set(communityId);
      const me = this.me()?.id;
      if (!this.followupDraft().owner_person_id && me && r.items.some((o) => o.person_id === me)) this.setFollowupOwner(me);
    } catch (e) {
      if (epoch === this.epoch && seq === this.ownersSeq) this.ownerError.set(describeError(e));
    } finally {
      if (epoch === this.epoch && seq === this.ownersSeq) this.ownersLoading.set(false);
    }
  }
  /** What the owner field says under it: loading, nobody to pick, or nothing. */
  ownerNote() {
    const d = this.followupDraft();
    if (!d.community_id) return 'Choose the follow-up community first; its owners are listed then.';
    if (this.ownersLoading()) return 'Loading the staff who can own it…';
    if (this.ownersFor() === d.community_id && !this.owners().length)
      return 'Nobody can take this follow-up yet. Ask the Super Admin to give somebody View on Advisories & alerts, for this advisory’s office and this barangay. Then choose them here.';
    return '';
  }
  /** Test matrix F1.4 (24 Dec 2026): Complete pressed with no evidence: the box turns red and is named; nothing is sent. */
  readonly completeTried = signal(false);
  readonly completeBad = computed(() => this.completeTried() && !this.completionSource().trim());
  /**
   * Test matrix F1.5, F1.6 and F1.8 (24 Dec 2026): a completed follow-up clears the earlier error, says so in plain words,
   * and the list reads it again on its own, so the task shows Completed without pressing Reload. A second press while
   * the first is on its way is ignored.
   */
  async complete(t: AlertTask) {
    const b = this.bundle();
    if (!b || this.busy() || this.writing()) return;
    if (!this.completionSource().trim()) {
      this.completeTried.set(true);
      this.error.set('Fill in the boxes in red: Completion evidence. Nothing was saved.');
      revealAlert(this.host, this.injector);
      return;
    }
    if (!this.allowed('Manage advisory followup')) return;
    this.completeTried.set(false);
    const epoch = this.epoch,
      payload = { expected_version: t.version, advisory_expected_version: b.advisory.version, source: this.completionSource() };
    this.writing.set(true);
    this.error.set('');
    let done = false;
    try {
      await this.api.complete(t.id, { ...payload, client_uuid: this.uuid('complete:' + t.id, payload) });
      if (epoch !== this.epoch) return;
      done = true;
      this.completionSource.set('');
      this.notice.set('Follow-up marked done: ' + t.finding);
      this.toasts.success('Follow-up marked done.');
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e, COMPLETE_LABELS);
        revealAlert(this.host, this.injector);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
    if (!done || epoch !== this.epoch) return;
    if (!(await this.reload(false, true)) && epoch === this.epoch) this.requiresReload.set(true);
  }
  async send(retry = false) {
    const b = this.bundle();
    if (!b || !this.allowed('Send advisory')) return;
    if (!this.approvedNow() || b.advisory.state !== 'Published') {
      this.refuse('Only a published advisory can be sent. Check that it is still published.');
      return;
    }
    const ticked = this.selectedDeliveries().length;
    if (retry && ticked > RETRY_MAX) {
      this.refuse(`Retry takes ${RETRY_MAX} at a time and ${num(ticked)} are ticked. Untick ${num(ticked - RETRY_MAX)}. Nothing was sent.`);
      return;
    }
    const payload = {
        expected_version: b.advisory.version,
        channels: [...this.channels()],
        ...(retry ? { delivery_ids: [...this.selectedDeliveries()] } : {}),
      },
      epoch = this.epoch;
    this.writing.set(true);
    let sent = false;
    try {
      const r = await this.api.send(b.advisory.id, { ...payload, client_uuid: this.uuid(retry ? 'retry' : 'send', payload) }, retry);
      if (epoch !== this.epoch) return;
      sent = true;
      this.justPublished.set(false);
      // The reply lists 200 at most, so the count is the server's own; an older server lists them all.
      const count = sentCount(r),
        over = r.over_daily_limit_count ?? 0;
      this.toasts.success('Sending requested for ' + num(count) + (count === 1 ? ' delivery.' : ' deliveries.'));
      this.notice.set(
        [
          'Sending was requested for ' + num(count) + '.',
          over ? `About ${num(over)} won’t go out today: the daily text limit is reached. ${this.restWords(over, 'the rest')}` : '',
          skippedNote(r.skipped),
          'Each attempt is in the Delivery log.',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      if (epoch === this.epoch) {
        this.handle(e);
        revealAlert(this.host, this.injector);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
    // F2.4: the delivery log reads the attempts again on its own.
    if (sent && epoch === this.epoch && !(await this.reload(false, true)) && epoch === this.epoch) this.requiresReload.set(true);
  }
  /**
   * Reads the advisory again. `quiet` (after a saved action, test matrix F2.4): the controls wait as while saving, with
   * no "Loading…" line, and a failed read leaves the saved copy with the Reload line instead of an error. True when read.
   */
  async reload(compare = false, quiet = false): Promise<boolean> {
    const id = this.currentId() || this.bundle()?.advisory.id || this.id(),
      epoch = this.epoch,
      wait = quiet ? this.writing : this.busy;
    if (!id || this.busy() || this.writing()) return false;
    wait.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return false;
      if (compare) this.latest.set(b);
      else {
        this.apply(b);
        this.requiresReload.set(false);
        this.keys.clear();
        this.error.set('');
        await this.supporting();
      }
      return true;
    } catch (e) {
      if (epoch === this.epoch && (!quiet || (e instanceof ApiError && [401, 403, 404].includes(e.status)))) this.handle(e);
      return false;
    } finally {
      if (epoch === this.epoch) wait.set(false);
    }
  }
  /**
   * I45 (25 Dec 2026): the advisory as it was last read, kept while the page hides it (offline, a read that failed, a
   * newer version to compare). Without it, every short drop of the connection read as someone else's change.
   */
  private lastRead: AlertBundle | null = null;
  /** Hides the advisory until it is read again; what was typed stays, and so does the copy to compare it with. */
  private hideBundle() {
    this.lastRead = this.bundle() ?? this.lastRead;
    this.bundle.set(null);
    this.history.set([]);
    this.historyDone.set('');
    this.tasks.set([]);
    this.deliveries.set([]);
  }
  async refreshAuthority() {
    const id = this.currentId() || this.bundle()?.advisory.id || this.id(),
      epoch = this.epoch;
    if (!id || this.busy() || this.writing() || !this.canView()) return;
    // A newer version is already being compared: it stays open until the person chooses.
    if (this.conflict() && this.latest()) return;
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      const hidden = !this.bundle(),
        known = this.bundle() ?? this.lastRead,
        moved = !!known && (known.advisory.version !== b.advisory.version || known.audience.fingerprint !== b.audience.fingerprint);
      if (!known || (moved && this.view === 'compose' && sameBoxes(this.draft(), b.advisory.content))) {
        // Never read before, or saved just before the connection dropped: nothing typed differs, so nothing to compare.
        this.apply(b);
        this.error.set('');
        if (moved) this.notice.set('This is the advisory as it is saved now.');
        void this.supporting();
      } else if (moved) {
        this.hideBundle();
        this.latest.set(b);
        this.conflict.set(true);
        this.error.set('');
        this.notice.set('');
      } else {
        this.bundle.set(b);
        this.clock(b.server_time);
        if (hidden) {
          this.error.set('');
          void this.supporting();
        } else {
          // Back on this page the next day, the texts left are the new day's.
          void this.loadSmsNeeds();
        }
      }
    } catch (e) {
      if (epoch === this.epoch) {
        this.hideBundle();
        this.handle(e);
      }
    }
  }
  /**
   * 30 Dec 2026: the page's own start could not be read. One box says what, why, and has "Try again". It used to be two boxes
   * on an advisory, and a bare "The service is not available right now." over a new one's form, which could not be saved.
   */
  startLost() {
    if (!this.error() || this.busy() || this.bundle() || this.missing() || this.conflict()) return false;
    return !!this.id() || (this.view === 'compose' && !this.context() && this.listLost() !== 'refused');
  }
  startWords() {
    // After a refused action the line says why, and the button beside it opens the advisory again.
    if (!this.startLost() || this.listLost() === 'refused' || this.error().startsWith('This advisory')) return '';
    return this.id() ? 'This advisory couldn’t be loaded. ' : 'This form isn’t ready yet: its offices and lists couldn’t be read. ';
  }
  startAgain() {
    if (!this.unstarted()) return this.readAgain();
    this.error.set('');
    return this.load(this.currentId());
  }
  /** "Try again" where the advisory could not be shown: read again beside what was typed, never over it. */
  readAgain() {
    return this.lastRead ? this.refreshAuthority() : this.reload();
  }
  /** What was typed can still be saved: the newer version is not published or ended. */
  keepable(b: AlertBundle) {
    return this.view !== 'compose' || (!b.advisory.published_at && !this.isEnded(b.advisory.state));
  }
  /**
   * I2, I45 (25 Dec 2026): what this person changed, put on the advisory as it is saved now. Boxes they left alone take
   * the other person's words. The reason, the outreach and the follow-up being written stay as they are. Nothing is saved
   * until they press the button again.
   */
  async keepMine() {
    const b = this.latest(),
      was = this.bundle() ?? this.lastRead;
    if (!b || !was || !this.keepable(b) || this.busy() || this.writing()) return;
    const content = joinDraft(was.advisory.content, this.draft(), b.advisory.content),
      stillTyped = this.typed.carry(TYPED_BESIDE);
    this.apply(b);
    this.draft.set(content);
    stillTyped();
    if (!sameBoxes(content, b.advisory.content)) this.resetChecks();
    this.requiresReload.set(false);
    this.keys.clear();
    this.savedDraft.set('');
    this.error.set('');
    this.notice.set('What you typed is kept on the latest saved advisory. Check it, then save or continue.');
    await this.supporting();
  }
  async adopt() {
    const b = this.latest();
    if (!b) return;
    this.apply(b);
    this.requiresReload.set(false);
    this.keys.clear();
    this.error.set('');
    this.notice.set('Latest advisory loaded; your draft was replaced.');
    await this.supporting();
  }
  /**
   * The line above the history, about the history only (30 Dec 2026). The follow-ups, the delivery log and the texts a send
   * needs each say it at their own place: under "Advisory history" nobody looked for them.
   */
  readonly supportingLost = computed(() =>
    this.historyLost() ? (this.history().length ? 'Part of the history' : 'The history') + ' couldn’t be read.' : '',
  );
  async supporting() {
    this.supportingError.set('');
    await Promise.all([
      this.loadHistory(),
      this.loadTasks(),
      ...(this.permission('Send advisory') ? [this.loadDeliveries(), this.loadSmsNeeds()] : []),
      ...(this.view === 'review' && this.permission('Publish') ? [this.loadReplacements()] : []),
    ]);
  }
  async loadHistory(more = false) {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b) return;
    const turn = ++this.historyTurn;
    if (!more) this.historyDone.set('');
    this.historyDropped.set(false);
    this.historyLost.set(false);
    let rows = more ? this.history() : [],
      cursor = more ? this.historyCursor() : null,
      dropped = false,
      asked: string | null;
    try {
      // The oldest entries come first, a page at a time: the edit that made the current wording may be on a later one.
      do {
        asked = cursor;
        const r: Awaited<ReturnType<AlertsApi['history']>> = await this.api.history(
          b.advisory.id,
          cursor ?? undefined,
          this.controller?.signal,
        );
        if (epoch !== this.epoch || turn !== this.historyTurn || this.bundle()?.advisory.version !== b.advisory.version) return;
        rows = [...rows, ...r.items];
        cursor = r.next_cursor;
        this.history.set(rows);
        this.historyCursor.set(cursor);
        this.withheld.set(r.withheld_scopes);
      } while (cursor && cursor !== asked && this.writerUnknown());
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.handle(e);
        else if (turn === this.historyTurn) {
          this.historyLost.set(true);
          this.supportingError.set(describeError(e));
          dropped = noAnswer(e);
        }
      }
    }
    if (epoch !== this.epoch || turn !== this.historyTurn) return;
    if (dropped) this.historyDropped.set(true);
    else this.historyDone.set(this.versionKey(b));
  }
  async loadTasks(more = false) {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b) return;
    this.tasksLost.set(false);
    try {
      const r = await this.api.tasks(b.advisory.id, more ? (this.taskCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.advisory.version === b.advisory.version) {
        this.tasks.set(more ? [...this.tasks(), ...r.items] : r.items);
        this.taskCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.handle(e);
        else this.tasksLost.set(true);
      }
    }
  }
  /** The delivery log could not be read, which is not "No sends yet". */
  readonly deliveriesLost = signal(false);
  async loadDeliveries(more = false) {
    const b = this.bundle(),
      epoch = this.epoch;
    if (!b || !this.permission('Send advisory')) return;
    this.deliveriesLost.set(false);
    try {
      const r = await this.api.deliveries(b.advisory.id, more ? (this.deliveryCursor() ?? undefined) : undefined, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.advisory.version === b.advisory.version) {
        this.deliveries.set(more ? [...this.deliveries(), ...r.items] : r.items);
        this.deliveryCursor.set(r.next_cursor);
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.handle(e);
        else this.deliveriesLost.set(true);
      }
    }
  }
  /** Reads the texts a send needs and those left today, while this person can send this advisory by text. */
  async loadSmsNeeds() {
    const b = this.bundle(),
      epoch = this.epoch;
    if (
      !b ||
      this.view !== 'review' ||
      !this.permission('Send advisory') ||
      b.advisory.state !== 'Published' ||
      !this.approvedNow() ||
      !this.sendChannels(b).includes('sms')
    ) {
      this.smsNeeds.set(null);
      this.smsLost.set(false);
      return;
    }
    this.smsLost.set(false);
    try {
      const r = await this.api.audience(b.advisory.id, this.controller?.signal);
      if (epoch === this.epoch && this.bundle()?.advisory.version === b.advisory.version) this.smsNeeds.set(r.sms ?? null);
    } catch (e) {
      if (epoch === this.epoch) {
        this.smsNeeds.set(null);
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) this.handle(e);
        else this.smsLost.set(true);
      }
    }
  }
  chooseChannel(channel: 'push' | 'sms', value: boolean) {
    this.channels.update((rows) => (value ? [...new Set([...rows, channel])] : rows.filter((c) => c !== channel)));
  }
  chooseDelivery(id: string, value: boolean) {
    this.selectedDeliveries.update((rows) => (value ? [...new Set([...rows, id])] : rows.filter((c) => c !== id)));
  }
  /** FE-24: the header's "Audiences" (owner, 14 Dec 2026; was "Manage audiences") keeps this draft for the way back; the audiences are read again on return. */
  keepDraft() {
    // 25 Dec 2026: a draft first saved on this page has no id in its link. It came back as a new one, and Save made a second advisory.
    const saved = (this.bundle() ?? this.lastRead)?.advisory.content ?? null;
    this.stash.keep('api:' + (this.id() || this.currentId()), this.draft(), this.reason(), this.typed.dirty(), saved);
    this.typed.settled();
  }
  /**
   * E2E (10 Dec 2026): who the advisory reaches, each figure named for what it counts. The server's
   * `known_registered_eligible` is the residents with the app who are current members of a chosen audience (a resident in
   * two counts once), and `unresolved_registered` is the other residents with the app in the same barangays (not a member,
   * or a membership that needs a new check): together they are every resident with the app there ("eligible 1 ·
   * unresolved 5" for a 2-member audience was 6 residents in the barangay, one member waiting for a new check). These
   * totals count each resident once; each community's own figures are in `coverageWords`.
   */
  reachWords(b: AlertBundle) {
    const n = b.audience.known_registered_eligible,
      u = b.audience.unresolved_registered ?? 0;
    const inAudience = `${people(n)} with the app ${n === 1 ? 'is' : 'are'} in the audience`;
    if (b.advisory.content.audience === 'municipality_public') return inAudience + ' (the whole municipality).';
    if (!u) return `${inAudience}. Every resident with the app in ${this.audienceBarangays(b)} is in it.`;
    return `${inAudience}. ${people(u)} with the app in ${this.audienceBarangays(b)} ${u === 1 ? 'is' : 'are'} not reached: not in the audience, or a membership that needs a new check under Audiences.`;
  }
  /**
   * E2E (10 Dec 2026): one community's figures. Its `unresolved_registered` is now its own: the residents with the app in
   * its barangay whom none of the advisory's communities reaches (communities in one barangay share it). A community
   * with any needs a follow-up before publishing.
   */
  coverageWords(c: AlertCoverage) {
    const inIt = `${people(c.known_registered_eligible)} with the app in this audience`;
    if (c.unresolved_registered === null) return inIt;
    const where = this.communityBarangay(c.community_id);
    return c.unresolved_registered
      ? `${inIt} · ${people(c.unresolved_registered)} with the app in ${where} not reached`
      : `${inIt} · every resident with the app in ${where} is reached`;
  }
  private communityBarangay(id: string) {
    const barangay = this.communities().find((c) => c.id === id)?.barangay_id;
    return barangaysText((this.context()?.barangays ?? []).filter((x) => x.id === barangay).map((x) => x.name)) || 'its barangay';
  }
  /** The barangays these communities are in, in words; '' when none is known. */
  private barangaysOf(communityIds: string[]) {
    const ids = new Set(communityIds.map((id) => this.communities().find((c) => c.id === id)?.barangay_id));
    return barangaysText((this.context()?.barangays ?? []).filter((x) => ids.has(x.id)).map((x) => x.name));
  }
  private audienceBarangays(b: AlertBundle) {
    return this.barangaysOf(b.advisory.content.community_ids) || 'the same barangays';
  }
  communityName(id: string) {
    const name = this.communities().find((c) => c.id === id)?.name;
    return name ?? `A list of residents (its name ${this.communitiesLost() ? 'couldn’t be read just now' : 'isn’t read yet'})`;
  }
}
