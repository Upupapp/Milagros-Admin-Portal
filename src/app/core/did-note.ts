import { Directive, input } from '@angular/core';

/**
 * Messages that say an action was done: they start with it ("Saved.", "Sent for municipal review."). Anything else
 * ("Saved, but…", "Nothing was saved again.", "The latest version is loaded.") only informs, so it never shows a check.
 */
const DONE = new RegExp(
  '^(?:' +
    [
      'Saved(?:[.;:]| (?!draft loaded|results loaded|response))',
      'Done: [1-9](?!.*not saved)',
      '(?:Access|Draft|Contacts area|Readiness draft) saved',
      '(?:Warehouse|Item|Round) saved(?: as|[.;:])',
      'Submitted|Sent for|Sent\\.|Reviewed\\.|Validated|Returned for correction|Changes requested\\.|Approved|Readiness approved|Recorded\\.',
      'Published|Withdrawn|Replaced by|Shared with residents|Public sharing withdrawn',
      '(?:Review|Outreach|Administrative review|Task completion|Actual receiving acknowledgment) recorded|Follow-up created|Follow-up marked done',
      'Sending was requested|Older-app incident adopted|The batch was created|The account was created without',
      'Removed|Added|Moved|Exported|Downloaded|Brought back',
    ].join('|') +
    ')|” again\\.$',
);
export const saysDone = (text: string) => DONE.test(text.trim());

/** The shared message card (`.did-note` in styles.css): a check when the text says something was done, an i when it informs. */
@Directive({ selector: '[appDidNote]', host: { class: 'did-note', '[class.info]': '!done()' } })
export class DidNote {
  readonly appDidNote = input.required<string>();
  protected done = () => saysDone(this.appDidNote());
}
