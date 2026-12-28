/**
 * FE-13: what the confirmation dialog of a request decision says, and the remarks it suggests. One place, so the
 * office can change the wording without touching the pages (`pages/action-dialog.ts` renders it).
 *
 * The resident reads every remark here: in the app's timeline, on the Remarks row of the request, and (a rejection)
 * on the rejection card with "What you can do". Keep them plain and polite, and never state a fact the request does
 * not hold (no amounts, dates, office hours or places).
 *
 * In a template:
 * - `{program}`, `{reference}`, `{noun}` ("application" for Tulong, "request" for Dokyu), `{requirement}` (the one
 *   being flagged) and `{days}` (the appeal period) are filled in from the request.
 * - `[words in square brackets]` are left for the staff member to replace. The dialog will not confirm while any
 *   remain, so a template can never reach a resident half-written.
 *
 * The limits are the backend's (`POST /staff/requests/:id/transition`, Milagros-Backend `src/modules/requests/`):
 * a rejection reason of at least 10 characters, a flag reason of at least 5, an appeal decision of at least 10, and
 * at most 1000 for remarks, reason and guidance. Remarks on an approval may be left empty.
 */

export type DecisionKind = 'approve' | 'reject' | 'withdraw' | 'flag' | 'grant' | 'deny';

/** A suggested text: the short name on its chip, and the text that replaces the field when it is chosen. */
export interface Suggestion {
  name: string;
  text: string;
}

export interface DecisionCopy {
  /** The dialog's heading, after the noun is filled in. */
  title: string;
  /** The confirm button. */
  confirm: string;
  /** A destructive decision: the confirm button is the solid danger style. */
  danger: boolean;
  /** What happens, in one line. */
  happens: string;
  /** The main text field. */
  text: { label: string; min: number; max: number; hint: string; suggestions: Suggestion[] };
  /** Reject and withdraw only: "What they can do next". Optional; the server writes its own line when it is left empty. */
  guidance?: { label: string; max: number; hint: string; suggestions: Suggestion[] };
}

/** At most this many characters in remarks, reason and guidance (the server's own limit). */
const REMARK_MAX = 1000;

export const DECISION_COPY: Record<DecisionKind, DecisionCopy> = {
  approve: {
    title: 'Approve this {noun}',
    confirm: 'Approve',
    danger: false,
    happens: 'The {noun} moves to Approved. The resident gets a notice and reads these remarks in the app.',
    text: {
      label: 'Remarks the resident will read (Optional)',
      min: 0,
      max: REMARK_MAX,
      hint: 'You can change or clear this. Left empty, the resident sees only the new status.',
      suggestions: [
        {
          name: 'Approved, wait for notice',
          text: 'Your {noun} for {program} is approved. We will tell you in the app when it is ready to claim.',
        },
        {
          name: 'Requirements complete',
          text: 'We checked your requirements and they are complete. Your {noun} for {program} is approved.',
        },
        {
          name: 'Keep the reference',
          text: 'Your {noun} {reference} is approved. Please keep this reference number for when you claim it.',
        },
      ],
    },
  },
  reject: {
    title: 'Reject this {noun}',
    confirm: 'Reject',
    danger: true,
    happens: 'The {noun} moves to Rejected. The resident reads the reason and what to do next, and can appeal once within {days} days.',
    text: {
      label: 'Reason the resident will read',
      min: 10,
      max: REMARK_MAX,
      hint: 'Required, at least 10 characters. Say exactly what is wrong.',
      suggestions: [
        { name: 'Requirement not accepted', text: 'The [name the requirement] you sent cannot be accepted because [say why].' },
        { name: 'Not eligible', text: 'Your {noun} for {program} cannot be approved because [say which rule is not met].' },
        { name: 'Details do not match ID', text: 'The details in your {noun} do not match your valid ID: [say which details].' },
      ],
    },
    guidance: {
      label: 'What they can do next',
      max: REMARK_MAX,
      hint: 'Optional. Left empty, the resident reads: Submit a new {program} {noun}.',
      suggestions: [
        {
          name: 'Appeal or apply again',
          text: 'If you think this decision is wrong, you can appeal it once in the app within {days} days. You can also submit a new {program} {noun}.',
        },
        {
          name: 'Apply again with the document',
          text: 'Prepare a clear copy of [name the requirement], then submit a new {program} {noun}.',
        },
        { name: 'Apply when complete', text: 'Submit a new {program} {noun} when you have all the requirements.' },
      ],
    },
  },
  // Kim, 28 Dec 2026: after an approval the office withdraws it; Reject is for a request that was never approved.
  withdraw: {
    title: 'Withdraw the approval of this {noun}',
    confirm: 'Withdraw approval',
    danger: true,
    happens:
      'The {noun} moves to Rejected, and the resident is told the approval was withdrawn. They read the reason and what to do next, and can appeal once within {days} days.',
    text: {
      label: 'Reason the resident will read',
      min: 10,
      max: REMARK_MAX,
      hint: 'Required, at least 10 characters. Say what changed after the approval.',
      suggestions: [
        { name: 'Approved by mistake', text: 'Your {noun} for {program} was approved by mistake because [say what was missed].' },
        { name: 'Not paid or claimed', text: 'Your {noun} for {program} was approved, but it was not [paid or claimed] by [date].' },
        {
          name: 'New information',
          text: 'After the approval we found that [say what was found], so your {noun} for {program} cannot go on.',
        },
      ],
    },
    guidance: {
      label: 'What they can do next',
      max: REMARK_MAX,
      hint: 'Optional. Left empty, the resident reads: Submit a new {program} {noun}.',
      suggestions: [
        {
          name: 'Appeal or apply again',
          text: 'If you think this decision is wrong, you can appeal it once in the app within {days} days. You can also submit a new {program} {noun}.',
        },
        { name: 'Apply again', text: 'You can submit a new {program} {noun} when you are ready.' },
      ],
    },
  },
  flag: {
    title: 'Flag a requirement',
    confirm: 'Flag requirement',
    danger: false,
    happens: 'The {noun} moves to Under Review. The resident is asked in the app to upload this requirement again.',
    text: {
      label: 'What is wrong with it',
      min: 5,
      max: REMARK_MAX,
      hint: 'Required, at least 5 characters. The resident reads this beside the requirement.',
      suggestions: [
        { name: 'Hard to read', text: 'Please upload a clearer copy of your {requirement}. The current file is hard to read.' },
        { name: 'Expired', text: 'Your {requirement} has expired. Please upload a copy that is still valid.' },
        {
          name: 'Name does not match',
          text: 'The name on your {requirement} does not match your {noun}. Please upload the correct document.',
        },
        { name: 'Could not verify', text: 'We could not verify your {requirement}. Please upload a clearer or updated copy.' },
      ],
    },
  },
  grant: {
    title: 'Grant the appeal',
    confirm: 'Grant the appeal',
    danger: false,
    happens: 'The {noun} goes back to Under Verification. The resident reads why.',
    text: {
      label: 'Why the appeal is granted',
      min: 10,
      max: REMARK_MAX,
      hint: 'Required, at least 10 characters. The resident reads this.',
      suggestions: [
        {
          name: 'Back to verification',
          text: 'We checked your appeal and the documents you sent. Your {noun} goes back to verification, and we will tell you the result in the app.',
        },
        {
          name: 'Checked again',
          text: 'Your appeal is granted. We will check your {noun} for {program} again and tell you the result in the app.',
        },
      ],
    },
  },
  deny: {
    title: 'Deny the appeal',
    confirm: 'Deny the appeal',
    danger: true,
    happens: 'The rejection becomes final. There is no second appeal; the resident may submit a new {noun}.',
    text: {
      label: 'Why the appeal is denied. The resident reads this.',
      min: 10,
      max: REMARK_MAX,
      hint: 'Required, at least 10 characters.',
      suggestions: [
        { name: 'Decision stands', text: 'We checked your appeal again. The decision stands because [say why].' },
        { name: 'Still missing', text: 'Your appeal does not show [say what is still missing], so the decision stands.' },
      ],
    },
  },
};

/** What can be wrong with details the resident typed (Purpose): they correct the words, not a file (X05). */
const TEXT_FLAG: Pick<DecisionCopy, 'happens'> & { suggestions: Suggestion[] } = {
  happens: 'The {noun} moves to Under Review. The resident is asked in the app to correct these details.',
  suggestions: [
    {
      name: 'Name or date is missing',
      text: 'Some details are missing. Please write the full name and the date on the record you are requesting.',
    },
    {
      name: 'Not clear',
      text: 'These details are not clear. Please write the full name, date and place of the record you are requesting.',
    },
    {
      name: 'Record not found',
      text: 'We could not find a record with these details. Please check the full name, date and place, then correct them.',
    },
  ],
};
/** One appeal per request: a second rejection never offers another (T05). */
const REJECT_AFTER_APPEAL = {
  happens: {
    reject:
      'The {noun} moves to Rejected. The resident reads the reason and what to do next. Their one appeal was already used, so they can only submit a new {noun}.',
    withdraw:
      'The {noun} moves to Rejected, and the resident is told the approval was withdrawn. Their one appeal was already used, so they can only submit a new {noun}.',
  },
  suggestion: {
    name: 'Apply again',
    text: 'The one appeal for this {noun} was already used. You can submit a new {program} {noun}.',
  },
};

/** The copy of a decision for this request: {@link DECISION_COPY}, or its wording for typed details or a used appeal. */
export function decisionCopy(kind: DecisionKind, on: { appealUsed?: boolean; typed?: boolean } = {}): DecisionCopy {
  const c = DECISION_COPY[kind];
  if (kind === 'flag' && on.typed) return { ...c, happens: TEXT_FLAG.happens, text: { ...c.text, suggestions: TEXT_FLAG.suggestions } };
  if ((kind === 'reject' || kind === 'withdraw') && on.appealUsed && c.guidance)
    return {
      ...c,
      happens: REJECT_AFTER_APPEAL.happens[kind],
      guidance: { ...c.guidance, suggestions: [REJECT_AFTER_APPEAL.suggestion, ...c.guidance.suggestions.slice(1)] },
    };
  return c;
}

/** What a template is filled in from. */
export interface DecisionContext {
  program: string;
  reference: string;
  noun: 'application' | 'request';
  /** The requirement being flagged; empty for the other decisions. */
  requirement?: string;
  days: number;
  /** Reject or withdraw: the request already had its one appeal. */
  appealUsed?: boolean;
}

/** A template with the request's own words put in. `[…]` parts stay for the staff member. */
export function fillRemark(template: string, c: DecisionContext): string {
  const v: Record<string, string> = {
    program: c.program,
    reference: c.reference,
    noun: c.noun,
    requirement: c.requirement || '[name the requirement]',
    days: String(c.days),
  };
  return template.replace(/\{(program|reference|noun|requirement|days)\}/g, (_, k: string) => v[k]);
}

/** The first `[…]` still in a text, as [start, end), or null. */
export function placeholderAt(text: string): [number, number] | null {
  const m = /\[[^\]\n]*\]/.exec(text);
  return m ? [m.index, m.index + m[0].length] : null;
}

/** Why a text cannot be sent ('' when it can), by the rules above. */
export function remarkProblem(text: string, rule: { min: number; max: number }): string {
  const t = text.trim();
  if (rule.min > 0 && !t) return 'Write this before you confirm. It cannot be empty.';
  if (t.length < rule.min) return 'Write at least ' + rule.min + ' characters (now ' + t.length + ').';
  if (t.length > rule.max) return 'Use ' + rule.max + ' characters or fewer (now ' + t.length + ').';
  if (placeholderAt(t)) return 'Replace the words in [square brackets] with the real details.';
  return '';
}
