import { ApiError, describeError } from './api-client';
import { DISASTER_ENDED, SERVER_COPY, grantLeftover, serverCopy } from './error-copy';
import { RECEIVING_CENTRES_WHERE } from './normal-transfer-presentation';
import { FAQ_ITEMS } from './sakuna-faq';

describe('plain wording for server errors (owner, 20 Dec 2026)', () => {
  const refused = (code: string, message: string, details?: unknown) => describeError(new ApiError(400, code, message, details));

  it('says which leftover in an access stops a save, by the tab name staff know (live: a removed Tulong program)', () => {
    expect(
      refused('INVALID_GRANT', 'Unknown item "SYNTHETIC Relief Rehearsal R2" on Tulong', {
        tab: 'tulong',
        item: 'SYNTHETIC Relief Rehearsal R2',
      }),
    ).toBe(
      'This access still includes "SYNTHETIC Relief Rehearsal R2" on Tulong, which is no longer in the portal, so it can\'t be saved. Take it off, then try again.',
    );
    expect(grantLeftover('INVALID_GRANT', { tab: 'sakuna', sub: 'old-page' })).toBe('the page "old page" on Sakuna');
    expect(grantLeftover('INVALID_GRANT', { tab: 'tulong', item: 'Food AICS', action: 'Approve' })).toBe(
      'the "Approve" action on "Food AICS" in Tulong',
    );
    expect(grantLeftover('INVALID_GRANT', { tab: 'old_tab' })).toBe('a tab called "old tab"');
    expect(refused('INVALID_GRANT', 'Unknown tab "x"')).toBe(
      "This access includes something that is no longer in the portal, so it can't be saved. Take it off, then try again.",
    );
    expect(grantLeftover('VALIDATION_FAILED', { tab: 'tulong', item: 'x' })).toBeNull();
  });

  it('words a refused field plainly: no API address, and a sentence that starts with a name keeps its capital (live, 20 Dec 2026)', () => {
    const field = (message: string) => [{ path: '/barangays', message }];
    const unknown = field('Unknown barangay "Nowhere-QA"; use one of the 27 (GET /api/v1/barangays)');
    expect(describeError(new ApiError(400, 'VALIDATION_FAILED', 'x', unknown), { '/barangays': 'Barangays' })).toBe(
      'Some details need fixing. Barangays: there is no barangay called "Nowhere-QA".',
    );
    expect(refused('VALIDATION_FAILED', 'x', unknown)).toBe(
      'Some details need fixing. Barangays: there is no barangay called "Nowhere-QA".',
    );
    const lgu = field('Municipal Mayor covers the whole LGU, so it takes no barangays.');
    expect(describeError(new ApiError(400, 'VALIDATION_FAILED', 'x', lgu), { '/barangays': 'Barangays' })).toBe(
      'Some details need fixing. Barangays: Municipal Mayor covers the whole LGU, so it takes no barangays.',
    );
    expect(refused('VALIDATION_FAILED', 'x', field('Look it up (GET /api/v1/x) first.'))).toBe(
      'Some details need fixing. Look it up first.',
    );
  });

  it('says the server’s own limit for Share until when it gives one (25 Dec 2026)', () => {
    const words = (days: number) => `Share until: ${days} days from now at most. Check the year. Nothing was saved.`;
    expect(refused('CENTRE_SHARING_TOO_LONG', 'x', { field: 'expires_at', max_days: 180 })).toBe(words(180));
    expect(refused('CENTRE_SHARING_TOO_LONG', 'x', { field: 'expires_at' })).toBe(words(366));
  });

  it('a family whose record no longer matches its earlier stay is not sent to reload (FA-1, 25 Dec 2026)', () => {
    expect(refused('ARRIVAL_IDENTITY_CHANGED', "The family's members changed. Reload the family and check the members again.")).toBe(
      'This family’s record no longer matches its earlier stay at a center, so they can’t be checked in here yet. Reloading won’t help. Write down who came, and ask the Super Admin to have the record corrected.',
    );
  });

  it("keeps the server's message when the portal has no wording of its own for the code", () => {
    expect(serverCopy('SOMETHING_NEW', {})).toBeNull();
    expect(refused('SOMETHING_NEW', 'Server words')).toBe('Server words');
  });

  it('fills a wording from the error details, and falls back when a detail is missing', () => {
    const templated = Object.entries(SERVER_COPY).filter(
      (e): e is [string, { template: string; else: string }] => typeof e[1] !== 'string',
    );
    for (const [code, copy] of templated) {
      const fields = [...copy.template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(fields.length, code).toBeGreaterThan(0);
      const details = Object.fromEntries(fields.map((f) => [f, 'Bacolod']));
      expect(serverCopy(code, details), code).not.toMatch(/[{}]/);
      expect(serverCopy(code, {}), code).toBe(copy.else);
      expect(serverCopy(code, [{ path: '/x' }]), code).toBe(copy.else);
    }
  });

  it('words the rules from the Sakuna live tests (24 Dec 2026), each with the next step', () => {
    const say = (status: number, code: string, details?: unknown) => describeError(new ApiError(status, code, 'Server words', details));
    expect(say(403, 'DAMAGE_SELF_REVIEW')).toBe(
      'You sent this damage report, so someone else validates it or returns it for correction. Ask another reviewer to open it.',
    );
    expect(say(403, 'ADVISORY_SELF_APPROVAL')).toContain('You wrote this advisory, so someone else approves it. You can still review it');
    expect(say(403, 'READINESS_SELF_DECISION')).toBe(
      'You sent this center for approval, so another approver decides it. You can still save a new revision.',
    );
    // EC-3 (25 Dec 2026): "Material/source/opening changed since submission; explicit revision and review required".
    expect(say(409, 'READINESS_BASIS_CHANGED')).toContain('someone was checked in or out, a need was saved or its setup changed');
    expect(say(409, 'READINESS_BASIS_CHANGED')).toContain('Nothing was sent or approved. It was read again: check it, then try once more.');
    expect(say(422, 'DIRECTORY_AVAILABILITY_NO_PHONE')).toContain('Add a number under Phone, save, then test the line.');
    // The waiting list's refusals were already worded; they still are.
    expect(say(409, 'DECISION_STAGE_REQUIRED')).toContain('Reload the page');
    expect(say(409, 'DECISION_CHANGED')).toContain('Reload it and decide again');
  });

  it('sends staff to the page that gives offices, as the portal names it today (B17, 26 Dec 2026)', () => {
    const say = (code: string) => describeError(new ApiError(403, code, 'Server words'));
    expect(say('RECEIVING_ASSIGNMENT_REQUIRED')).toContain(
      'The Super Admin gives receiving centers on your page: Access control › Admin users › your name › Offices › Evacuees.',
    );
    expect(say('ALERT_OFFICE_UNASSIGNED')).toBe(
      'No advisory office is assigned to you. Ask the Super Admin to add one on your page: Admin users › your name › Offices › Advisories & alerts.',
    );
    // Someone who can open Admin users has no "Office assignments" page of its own any more: it is a person's Offices.
    const all = Object.values(SERVER_COPY).flatMap((c) => (typeof c === 'string' ? [c] : [c.template, c.else]));
    expect(all.filter((t) => /office (assignments|access)/i.test(t))).toEqual([]);
    expect(FAQ_ITEMS.filter(({ item }) => item.a.some((t) => /office (assignments|access)/i.test(t))).map(({ item }) => item.id)).toEqual(
      [],
    );
    expect(RECEIVING_CENTRES_WHERE).toContain('Admin users › your name › Offices › Evacuees');
  });

  it('sends staff to Combine with another household, and leaves "already combined" to the server, which names the head (2 Jan 2027)', () => {
    const say = (code: string) => describeError(new ApiError(409, code, 'The Cruz household was already combined.'));
    expect(say('HEADS_HOUSEHOLD')).toContain('Open that household and use Combine with another household.');
    expect(say('HOUSEHOLD_COMBINED')).toBe('The Cruz household was already combined.');
    // Each of the reasons that stop it says what has to happen first.
    expect(say('COMBINE_RELIEF_LIST')).toContain('ask somebody who approves relief to take them off the list.');
    expect(say('COMBINE_HEAD_LEAVING')).toContain('Choose the other head, or settle that request first.');
    expect(say('COMBINE_INSIDE_CENTER')).toContain('after they check out');
    expect(say('COMBINE_UPDATE_WAITING')).toContain('Settle it in Barangay updates first.');
  });

  it('says an ended disaster in the damage words when the refusal names it, and keeps the event line otherwise (I31)', () => {
    const ended = (details?: unknown) => describeError(new ApiError(409, 'EVENT_ENDED', 'This event has ended', details));
    expect(ended({ event_id: '00000000-0000-4000-8000-000000000001' })).toBe(DISASTER_ENDED);
    expect(DISASTER_ENDED).toContain('Choose a disaster that is still going on');
    // A community event that has ended (Balita) names no disaster.
    expect(ended()).toBe('This event has already ended.');
    expect(ended({ event_id: '' })).toBe('This event has already ended.');
    expect(ended([{ path: '/event_id' }])).toBe('This event has already ended.');
  });

  it('reads as plain sentences: no codes, keys, paths or developer words', () => {
    const texts = Object.entries(SERVER_COPY).flatMap(([code, c]) =>
      typeof c === 'string' ? [[code, c] as const] : [[code, c.template] as const, [code, c.else] as const],
    );
    for (const [code, raw] of texts) {
      // A detail filled in ({withheld_families}) is a number or a name when shown.
      const t = raw.replace(/\{\w+\}/g, '12');
      expect(t, code).toMatch(/^["'A-Z0-9]/);
      expect(t, code).toMatch(/[.?]$/);
      expect(t, code).not.toMatch(/\/api\/|\b[a-z]+_[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b|\b(payload|uuid|slug|enum|null|idempotency|schema)\b/i);
      expect(t.length, code).toBeLessThanOrEqual(220);
    }
  });
});
