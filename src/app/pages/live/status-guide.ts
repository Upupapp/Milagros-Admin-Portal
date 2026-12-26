import { DistributionPhase, distributionPhaseLabel } from '../../core/relief-distribution-view';
import { incidentState, phaseTone, residentView, statusText, toneOf } from '../../core/status';
import { textHas } from '../../core/text-match';
import { reliefAppWord, reliefStageTone } from '../relief-steps';

/**
 * What each status means (System settings › Status labels, 26 Dec 2026): one kind of record after the other, each status
 * with what it means for the resident, who acts next and whether the resident can still cancel.
 *
 * The words and colours are not written here: they come from where the pages take them (`core/status.ts` for requests,
 * incidents, ID checks and payments; `distributionPhaseLabel`, `reliefStageTone` and `reliefAppWord` for relief). Only the
 * sentences are this file's own. What follows what is the server's: `requests/portal/workflow.ts` and `appeals.ts`,
 * `verification/service.ts`, `payments/service.ts`, `relief-intake`, `relief-coverage`, `barangay-updates`, `support`.
 * `status-labels-live.spec.ts` fails when the app has a word that no kind explains.
 */
export interface StatusRow {
  /** The word staff read. */
  word: string;
  /** The pill's class: the colour the word has on that kind's own pages. */
  tone: string;
  /** Which case the row is about, when one word has two. */
  when?: string;
  /** What the resident's app says, when that is another word. */
  app?: string;
  /** An older name of the same status, for the search only. */
  was?: string;
  means: string;
  /** Who does something now, and what: read as one sentence. */
  who: string;
  does: string;
  /** Whether the resident can still cancel; left out for the kinds nobody can cancel. */
  cancel?: boolean;
}
export interface StatusKind {
  key: string;
  label: string;
  lead: string;
  /** Its own list in the portal, for who may open it (any of `subs`). */
  page: { path: string; tab: string; subs: string[]; text: string };
  /** The usual way, from the first status to the last. */
  way: string[];
  /** The other ways it can go, and when; `steps` when one follows the other. */
  turns: { when: string; words: string[]; steps?: boolean }[];
  know: string[];
  rows: StatusRow[];
}

const NOBODY = 'Nobody.';
const FINISHED = 'It is finished.';
const row = (status: string, means: string, who: string, does: string, more: Partial<StatusRow> = {}): StatusRow => ({
  word: statusText(status),
  tone: 'tone-' + toneOf(status),
  means,
  who,
  does,
  ...more,
});

/** Dokyu and Tulong go the same way; only what is given differs. */
function requestRows(t: { yes: string; prepares: string; ready: string; given: string; cancelled: string }): StatusRow[] {
  const open = { cancel: true },
    past = { cancel: false };
  return [
    row('Submitted', 'The office has it. Nobody has started on it yet.', 'The office', 'starts checking it.', open),
    row(
      'Under Verification',
      'The office is checking the requirements.',
      'The office',
      'approves it, asks for a better requirement, or rejects it.',
      open,
    ),
    row(
      'Under Review',
      'A requirement is missing or can’t be used. The app says which one.',
      'The resident',
      'sends it again in the app, or brings it to the office.',
      { ...open, when: 'for a requirement' },
    ),
    row('Resubmitted', 'The resident sent what was asked for.', 'The office', 'checks it again.', open),
    row('Approved', t.yes, 'The office', t.prepares, past),
    // The one status that the Filipino app translates (app_fil.arb readyForPickup).
    row('Mark to Release', t.ready, 'The resident', 'comes with the claim code or a valid ID.', {
      ...past,
      was: 'Mark to Release',
      app: 'Ready for pickup, in Filipino Handa nang kunin',
    }),
    row('Released', t.given, NOBODY, FINISHED, past),
    row(
      'Rejected',
      'It was not accepted. The app shows the reason and what to do.',
      'The resident',
      'may appeal once, within 30 days, or send a new one.',
      past,
    ),
    row('Under Review', 'The resident appealed the rejection.', 'Another officer', 'decides, never the one who rejected it.', {
      ...open,
      when: 'after an appeal',
    }),
    row('Cancelled', 'The resident took it back.', NOBODY, t.cancelled, past),
  ];
}
const REQUEST_WAY = ['Submitted', 'Under Verification', 'Approved', 'Mark to Release', 'Released'].map(statusText);
const REQUEST_TURNS = [
  { when: 'If a requirement is missing or can’t be used', words: ['Under Review', 'Resubmitted'], steps: true },
  { when: 'If it is rejected and the resident appeals', words: ['Rejected', 'Under Review'], steps: true },
  { when: 'If the resident takes it back', words: ['Cancelled'] },
];
const REQUEST_KNOW = [
  'The resident can cancel it in the app until it is approved.',
  'A rejection can be appealed once, within 30 days.',
  'The app shows the same words as this portal, also in Filipino. Only Ready for pickup is translated there.',
];

/** A phase of an incident report, with the word the resident's app has for it. */
const incident = (phase: string, means: string, who: string, does: string, outcome?: 'not_actionable' | 'duplicate'): StatusRow => {
  const state = incidentState(phase, outcome);
  return { word: state.label, tone: 'tone-' + state.tone, app: residentView(phase, outcome)?.status, means, who, does };
};
/** A report from an older app keeps its own three words. */
const older = (status: string, means: string, does: string): StatusRow => ({
  word: status,
  tone: 'tone-' + phaseTone(status),
  means,
  who: 'The MDRRMO',
  does,
});

/** A stage of a relief request, with the word the family's app has for it. */
const relief = (
  stage: DistributionPhase,
  means: string,
  who: string,
  does: string,
  app: string | undefined = reliefAppWord(stage),
): StatusRow => {
  const word = distributionPhaseLabel(stage);
  return { word, tone: reliefStageTone(stage), ...(app === word ? {} : { app }), means, who, does };
};
const reliefWords = (...stages: DistributionPhase[]) => stages.map(distributionPhaseLabel);

export const STATUS_KINDS: StatusKind[] = [
  {
    key: 'dokyu',
    label: 'Dokyu requests',
    lead: 'A document or a permit that a resident asks for.',
    page: { path: '/dokyu/request-queue', tab: 'dokyu', subs: ['request-queue'], text: 'Open the request queue' },
    way: REQUEST_WAY,
    turns: REQUEST_TURNS,
    know: REQUEST_KNOW,
    rows: requestRows({
      yes: 'The answer is yes. The document is not ready yet.',
      prepares: 'gets it ready. If there is a fee, it has to be paid first.',
      ready: 'The document can be collected. The app shows where, and the claim code.',
      given: 'The resident has the document.',
      cancelled: 'A fee already paid is given back.',
    }),
  },
  {
    key: 'tulong',
    label: 'Tulong applications',
    lead: 'Assistance that a resident applies for.',
    page: { path: '/tulong/applications', tab: 'tulong', subs: ['applications'], text: 'Open the applications' },
    way: REQUEST_WAY,
    turns: REQUEST_TURNS,
    know: REQUEST_KNOW,
    rows: requestRows({
      yes: 'The assistance is granted, but not given yet.',
      prepares: 'gets it ready to be claimed.',
      ready: 'The assistance can be claimed. The app shows where, and the claim code.',
      given: 'The resident has received the assistance.',
      cancelled: FINISHED,
    }),
  },
  {
    key: 'id',
    label: 'ID checks',
    lead: 'Whether staff have checked who the resident is.',
    page: { path: '/residents/verification-queue', tab: 'residents', subs: ['verification-queue'], text: 'Open the verification queue' },
    way: ['Unverified', 'Pending Review', 'Verified'],
    turns: [
      { when: 'If staff need something more', words: ['Info requested', 'Resubmitted'], steps: true },
      { when: 'If the ID is not accepted', words: ['Rejected', 'Resubmitted'], steps: true },
      { when: 'If it is taken back later', words: ['Revoked', 'Resubmitted'], steps: true },
      { when: 'If the account is closed', words: ['Blocked'] },
    ],
    know: [
      'An app that isn’t updated yet says Unverified in the Menu while staff still have to check an ID. Look in the verification queue before you ask for an ID again.',
      'Asking for documents and assistance needs a verified account. Reporting an emergency does not.',
      'There is no appeal. The resident corrects what was wrong and sends the ID again.',
    ],
    rows: [
      row(
        'Unverified',
        'No ID was sent yet. They can report an emergency, but not ask for documents or assistance.',
        'The resident',
        'sends a photo of an ID and of their face in the app.',
      ),
      // Until 26 Dec 2026 the app's Menu knew only Verified, Rejected, Revoked and Unverified (milagros_masbate_drawer.dart).
      row('Pending Review', 'They sent their ID for the first time.', 'Staff', 'check it in the verification queue.', {
        app: 'Pending Review. An app that isn’t updated yet says Unverified in the Menu',
      }),
      // An account that waits for an answer is Rejected on the server (verification/service.ts); only the ID page says more.
      row('Info requested', 'Staff need something more before they decide.', 'The resident', 'answers in the app.', {
        app: 'More info needed. An app that isn’t updated yet says Rejected in the Menu, Profile and Settings',
      }),
      row('Resubmitted', 'They sent the ID again, or answered the question.', 'Staff', 'check it again.', {
        app: 'Resubmitted. An app that isn’t updated yet says Unverified in the Menu',
      }),
      row('Verified', 'The ID was accepted (Approved in the queue). They can ask for documents and assistance.', NOBODY, FINISHED),
      row('Rejected', 'The ID was not accepted. The app shows what to correct.', 'The resident', 'sends it again.'),
      row(
        'Revoked',
        'The ID had been accepted, and that was taken back with a reason.',
        'The resident',
        'sends the ID again, or goes to the barangay hall.',
      ),
      row(
        'Blocked',
        'The account is closed: it was a second one of the same person, or they asked to have it deleted.',
        NOBODY,
        'They use their other account, if they have one.',
      ),
    ],
  },
  {
    key: 'relief',
    label: 'Relief requests',
    lead: 'Relief that a family asks for in a disaster.',
    page: {
      path: '/sakuna/relief-and-logistics/needs',
      tab: 'sakuna',
      subs: ['relief-and-logistics'],
      text: 'Open the relief requests',
    },
    way: reliefWords('under_review', 'approved', 'reserved', 'released', 'received'),
    turns: [
      { when: 'If the family got a pack not long ago', words: reliefWords('waiting') },
      { when: 'If staff ask for an extra pack', words: reliefWords('make_up_pending') },
      { when: 'If it is declined and the family appeals', words: reliefWords('declined', 'appeal_under_review'), steps: true },
      { when: 'If staff cancel what was approved', words: reliefWords('cancelled') },
    ],
    know: [
      'A family can’t cancel a request in the app, and has one open request at a time.',
      'A decline can be appealed once, within 30 days.',
      'The app has words of its own. They stand under each status below.',
    ],
    rows: [
      relief(
        'under_review',
        'The family asked for relief. Staff are looking at what to give.',
        'Relief staff',
        'choose what to give, check past relief and decide.',
        reliefAppWord('requested') + ', then ' + reliefAppWord('under_review'),
      ),
      relief(
        'waiting',
        'The family got a pack not long ago. The app shows the day of the next one.',
        NOBODY,
        'On that day it comes back to review by itself.',
      ),
      relief(
        'make_up_pending',
        'Staff asked for an extra pack for this family.',
        'A second person',
        'approves or refuses it, never the one who asked.',
      ),
      relief('approved', 'The family will get relief. The app shows what.', 'Relief staff', 'set the stock aside for them.'),
      relief('reserved', 'The relief is set aside for the family.', 'The family', 'collects it with the relief QR.'),
      relief(
        'released',
        'It has left the stock for this family.',
        'Relief staff',
        'record what the family got.',
        reliefAppWord('released') + ', then ' + reliefAppWord('delivery_recorded'),
      ),
      relief('received', 'The family has the relief.', NOBODY, FINISHED),
      relief('declined', 'No relief this time. The app shows the reason.', 'The family', 'may appeal once, within 30 days.'),
      relief('appeal_under_review', 'The family appealed the decline.', 'Relief staff', 'read the appeal and decide again.'),
      relief('cancelled', 'Staff cancelled relief that was approved.', 'The family', 'can send a new request.'),
    ],
  },
  {
    key: 'incidents',
    label: 'Incident reports',
    lead: 'An emergency or an SOS, sent from the app or entered by staff.',
    page: {
      path: '/sakuna/incident-reports',
      tab: 'sakuna',
      subs: ['incident-reports', 'command-and-response'],
      text: 'Open the incident reports',
    },
    way: ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'].map((p) => incidentState(p).label),
    turns: [
      {
        when: 'If no team is needed',
        words: [incidentState('received', 'not_actionable').label, incidentState('received', 'duplicate').label],
      },
      { when: 'If an older app sent it', words: ['New', 'Acknowledged', 'Closed'], steps: true },
      { when: 'If it was closed long ago', words: [incidentState('legacy_closed').label] },
    ],
    know: [
      'A resident can’t cancel a report they sent.',
      'A second officer always checks before a report is closed.',
      'The app has words of its own. They stand under each status below.',
    ],
    rows: [
      incident('received', 'The MDRRMO has the report. Nobody has checked it yet.', 'The MDRRMO', 'checks it (Validate).'),
      incident('validated', 'The report is checked. No team is on it yet.', 'The MDRRMO', 'sends a response team (Dispatch).'),
      incident('dispatched', 'A response team is assigned.', 'The MDRRMO', 'records when the team starts (Response).'),
      incident('responding', 'The team is working on it.', 'The MDRRMO', 'asks to close it, with proof (Closure).'),
      incident('closure_review', 'The response is finished.', 'A second MDRRMO officer', 'checks the proof and closes it (Approval).'),
      incident('closed', 'The report is closed.', NOBODY, FINISHED),
      incident(
        'received',
        'Staff found nothing a response team can act on, so no team is sent. The app says so.',
        'The MDRRMO',
        'asks to close it, and a second officer approves.',
        'not_actionable',
      ),
      incident(
        'received',
        'It is about an incident already reported and is followed up there. The app says so.',
        'The MDRRMO',
        'asks to close it, and a second officer approves.',
        'duplicate',
      ),
      older('New', 'It came from an older app. Nobody has opened it yet.', 'acknowledges it.'),
      older('Acknowledged', 'It came from an older app. The LGU is on it.', 'closes it when it is done.'),
      incident('legacy_closed', 'An old report. It was closed before this system.', NOBODY, FINISHED),
    ],
  },
  {
    key: 'payments',
    label: 'Payments',
    lead: 'The fee a resident pays for a document.',
    page: { path: '/payments/transactions', tab: 'payments', subs: ['transactions'], text: 'Open the transactions' },
    way: ['Pending', 'Paid'],
    turns: [
      { when: 'If the online payment doesn’t work out', words: ['Failed', 'Expired'] },
      { when: 'If the request ends after it was paid', words: ['Refund due', 'Refunded'], steps: true },
    ],
    know: [
      'A payment at the cashier waits until it is paid. An online one expires when it isn’t finished in time.',
      'Money that arrives late is still counted.',
      'The app doesn’t list an online payment that failed or expired. While the request is open, it shows the fee as Not paid yet.',
    ],
    rows: [
      row('Pending', 'The fee is not paid yet.', 'The resident', 'pays in the app or at the cashier.', {
        app: 'Not paid yet, but Payment pending in My requests',
      }),
      row('Paid', 'The money arrived. The receipt is in the app.', 'The office', 'goes on with the request.'),
      row('Failed', 'The online payment did not go through.', 'The resident', 'tries again, or pays at the cashier.'),
      row(
        'Expired',
        'It was not paid in time, or its request had ended.',
        'The resident',
        'starts a new payment, if the request is still open.',
      ),
      // A mark beside Paid on the Transactions list, in its colour there.
      row(
        'Refund due',
        'The request was cancelled or rejected after the fee was paid.',
        'The cashier',
        'gives the money back and records it.',
        { tone: 'tone-gold', app: 'To be refunded' },
      ),
      row('Refunded', 'The whole fee was given back.', NOBODY, 'If the request goes on, the fee has to be paid again.'),
    ],
  },
  {
    key: 'barangay',
    label: 'Barangay updates',
    lead: 'A birth, a death or a move that a barangay hall reports. Residents don’t see these.',
    page: { path: '/residents/barangay-updates', tab: 'residents', subs: ['barangay-updates'], text: 'Open the barangay updates' },
    way: ['Pending Review', 'Approved'],
    turns: [{ when: 'If something is wrong', words: ['Rejected'] }],
    know: [
      'Nobody decides on an update they sent themselves.',
      'A death needs the death certificate, or a barangay certification with one more document.',
    ],
    rows: [
      row(
        'Pending Review',
        'The barangay sent it. The registry has not changed yet.',
        'The Civil Registrar’s office',
        'decides on births and deaths, the planning office (MPDC) on moves.',
      ),
      row('Approved', 'The registry was changed.', NOBODY, 'Only a family that moved in still has to be registered by the barangay.'),
      row('Rejected', 'The registry stays as it was. The barangay reads the reason.', 'The barangay', 'sends a corrected one, if needed.'),
    ],
  },
  {
    key: 'privacy',
    label: 'Privacy requests',
    lead: 'A resident asks to see, to correct or to delete their data.',
    page: { path: '/support/privacy-requests', tab: 'support', subs: ['privacy-requests'], text: 'Open the privacy requests' },
    way: ['Pending Review', 'Under Verification', 'Released'],
    turns: [{ when: 'If it can’t be done', words: ['Rejected'] }],
    know: [
      'Staff check who is asking before anything else.',
      'Each request has a due date.',
      'There is no appeal, but the resident can ask again.',
    ],
    rows: [
      row('Pending Review', 'The request arrived.', 'Staff', 'check who is asking.', { app: 'Submitted' }),
      row('Under Verification', 'It is clear who is asking. Staff are working on it.', 'Staff', 'complete it or decline it.'),
      row('Released', 'It was done as asked.', NOBODY, FINISHED, { app: 'Completed' }),
      row('Rejected', 'It was declined, with a reason.', 'The resident', 'can ask again.', { app: 'Cancelled' }),
    ],
  },
  {
    key: 'problems',
    label: 'Problem reports',
    lead: 'A problem with the app that a resident wrote about.',
    page: { path: '/support/problem-reports', tab: 'support', subs: ['problem-reports'], text: 'Open the problem reports' },
    way: ['New', 'Replied', 'Closed'],
    turns: [{ when: 'If the resident writes back', words: ['New'] }],
    know: ['The reply and the closing note are read in the app.', 'When the resident writes back, the report is New again.'],
    rows: [
      row('New', 'Nobody has answered it yet.', 'Staff', 'reply, or close it with a note.', { app: 'Sent' }),
      row('Replied', 'The resident has an answer in the app.', 'Staff', 'close it when the problem is solved.'),
      row('Closed', 'It is finished, with a note.', 'The resident', 'can still write back.', { app: 'Completed' }),
    ],
  },
];

/** One status found by the search, with the kind it belongs to. */
export interface FoundStatus {
  kind: StatusKind;
  row: StatusRow;
}
/**
 * The statuses a search finds, in every kind: the ones staff or the app call that; when there is none, the ones it is
 * written about ("appeal", "claim code"). One word can mean several things, so each is shown with its kind.
 */
export function findStatuses(query: string): FoundStatus[] {
  const all = STATUS_KINDS.flatMap((kind) => kind.rows.map((r) => ({ kind, row: r })));
  const called = all.filter((x) => textHas([x.row.word, x.row.when, x.row.app, x.row.was].filter(Boolean).join(' · '), query));
  if (called.length) return called;
  return all.filter((x) => textHas([x.kind.label, x.row.means, x.row.who + ' ' + x.row.does].join(' · '), query));
}
