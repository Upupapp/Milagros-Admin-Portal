import { ApiError, describeError } from './api-client';
import { plainRuleWords } from './relief-operation-projections';
import { REASON_FALLBACK, giveLapsed, openingTime, programStopped, reasonDetailTexts, reasonText, reasonTexts } from './relief-reason-text';

describe('relief reason text', () => {
  it('turns a known code into a plain sentence that says who can fix it', () => {
    expect(reasonText('RULE_ACTION_REQUIRED')).toBe(
      'You need the relief Approve permission and a review assignment for this program. Ask the Super Admin.',
    );
    expect(reasonText('RULE_PUBLISH_UNAVAILABLE')).toBe('Save the allowance and check it before publishing.');
    expect(reasonText('COVERAGE_ALREADY_ALLOCATED')).toContain('already got what the program gives in this relief operation');
  });

  it('N3 (25 Dec 2026): a passed “Check again by” is named wherever it stops the work, never "choose it again"', () => {
    const server = 'Where this reference came from cannot be confirmed. Reload the page and choose it again.',
      code = 'RELIEF_SOURCE_NOT_CURRENT';
    for (const said of [describeError(new ApiError(422, code, server)), reasonText(code), plainRuleWords(server)]) {
      expect(said).toContain('past its “Check again by” day');
      expect(said).toContain('Ask whoever manages the relief catalogue to check it again');
    }
    // 26 Dec 2026: the passed day is only a reminder, so it no longer stops an approved pack.
    expect(reasonText('APPROVED_SOURCE_CHANGED')).not.toContain('Check again by');
    // 26 Dec 2026: an archived or paused program is named, with what to do.
    expect(reasonText('APPROVED_PROGRAM_ARCHIVED')).toContain('Cancel the approved relief with a reason');
    expect(reasonText('APPROVED_PROGRAM_PAUSED')).toContain('until it is resumed. The approval stays.');
    expect(reasonText('RELIEF_PROGRAM_PAUSED')).toContain('This program is paused');
    expect(programStopped([{ code: 'PROGRAMME_WINDOW_CLOSED' }, { code: 'RELIEF_PROGRAM_ARCHIVED' }])).toBe('archived');
    expect(programStopped([{ code: 'APPROVED_PROGRAM_PAUSED' }])).toBe('paused');
    expect([programStopped([{ code: 'APPROVED_SOURCE_CHANGED' }]), programStopped([]), programStopped(null)]).toEqual(['', '', '']);
  });

  it('26 Dec 2026: says why What to give has to be chosen again, and never for a program that is only paused', () => {
    const read = (code: string | null, ended = false) => ({
      mapping: {},
      operation: { ended },
      evaluation: { reasons: code ? [{ code: 'COVERAGE_REVIEW_REQUIRED' }, { code }] : [] },
    });
    expect(giveLapsed(read('MAPPING_OR_PUBLICATION_CHANGED'))).toBe('changed');
    expect(giveLapsed(read('RELIEF_PROGRAM_ARCHIVED'))).toBe('archived');
    expect(giveLapsed(read('MAPPING_OR_PUBLICATION_CHANGED', true))).toBe('ended');
    for (const holds of [
      read('RELIEF_PROGRAM_PAUSED'),
      read(null),
      // Nothing chosen yet, or already decided: there is nothing to choose again.
      { ...read('MAPPING_OR_PUBLICATION_CHANGED'), mapping: null },
      { ...read(null, true), evaluation: null },
      null,
    ])
      expect(giveLapsed(holds)).toBe('');
    // The operation opens on a later day: nothing changed, so nothing is chosen again.
    const opens = (at: string) => ({
      ...read('MAPPING_OR_PUBLICATION_CHANGED'),
      mapping: { cycle: { opens_at: at } },
      server_time: '2026-12-26T01:00:00.000Z',
    });
    expect(giveLapsed(opens('2026-12-27T00:00:00+08:00'))).toBe('early');
    expect(giveLapsed(opens('2026-12-26T00:00:00+08:00'))).toBe('changed');
    // Chosen a moment ago and still not taken: asking for it once more would go round in circles.
    const chosen = (at: string, family = 'as it was') => ({
      ...opens('2026-12-01T00:00:00+08:00'),
      mapping: { recorded_at: at, identity_fingerprint: 'as it was' },
      identity: { fingerprint: family },
    });
    expect(giveLapsed(chosen('2026-12-26T00:55:00.000Z'))).toBe('stuck');
    expect(giveLapsed(chosen('2026-12-26T00:45:00.000Z'))).toBe('changed');
    // The family corrected its record in those minutes: choosing it again is exactly what helps.
    expect(giveLapsed(chosen('2026-12-26T00:55:00.000Z', 'corrected'))).toBe('changed');
  });

  it('names the hour an operation opens, unless it opens at midnight', () => {
    expect(openingTime('2026-12-26T18:00:00+08:00')).toBe('26 Dec 2026, 6:00 PM');
    expect(openingTime('2026-12-26T16:00:00.000Z')).toBe('27 Dec 2026');
  });

  it('never shows the server message or the code for an unknown code', () => {
    expect(reasonText('SOMETHING_NEW')).toBe(REASON_FALLBACK);
    expect(reasonText('constructor')).toBe(REASON_FALLBACK);
    expect(REASON_FALLBACK).not.toMatch(/[A-Z]{2,}_/);
  });

  it('names the missing permission when the page knows it', () => {
    expect(reasonText('MISSING_ACTION', 'Release relief')).toBe(
      'You need the Release relief permission for this step. Ask the Super Admin.',
    );
    expect(reasonText('MISSING_ACTION')).toContain('Ask the Super Admin.');
  });

  it('shows each sentence once, in order', () => {
    expect(
      reasonTexts([
        { code: 'IDENTITY_VERIFICATION_REQUIRED' },
        { code: 'RULE_ACTION_REQUIRED' },
        { code: 'IDENTITY_VERIFICATION_REQUIRED' },
      ]),
    ).toEqual([reasonText('IDENTITY_VERIFICATION_REQUIRED'), reasonText('RULE_ACTION_REQUIRED')]);
  });

  it('uses none of the internal words staff found hard to read', () => {
    const words = /\b(?:canonical|lineage|projection|generation|authoritative|material|binding|scoped|B1|S0\d)\b/i;
    const codes = [
      'RULE_ACTION_REQUIRED',
      'COVERAGE_REVIEW_REQUIRED',
      'PHYSICAL_RECEIVE_UNAVAILABLE',
      'LEGACY_RELIEF_ALLOCATION_UNAVAILABLE',
    ];
    for (const code of codes) expect(reasonText(code)).not.toMatch(words);
  });
  it('reads a stock reason by the codes in its detail, so the real cause shows', () => {
    expect(reasonDetailTexts({ code: 'PHYSICAL_STOCK_UNAVAILABLE', detail: 'WAREHOUSE_REFERENCE_CHANGED' })).toEqual([
      reasonText('WAREHOUSE_REFERENCE_CHANGED'),
    ]);
    expect(reasonDetailTexts({ code: 'PHYSICAL_STOCK_UNAVAILABLE', detail: 'LOT_EXPIRED, STOCK_INSUFFICIENT' })).toEqual([
      reasonText('LOT_EXPIRED'),
      reasonText('STOCK_INSUFFICIENT'),
    ]);
    expect(reasonDetailTexts({ code: 'PHYSICAL_STOCK_UNAVAILABLE', detail: 'Current reserve capability required' })).toEqual([
      reasonText('PHYSICAL_STOCK_UNAVAILABLE'),
    ]);
    expect(reasonText('WAREHOUSE_REFERENCE_CHANGED')).toContain('out of date');
  });
});
