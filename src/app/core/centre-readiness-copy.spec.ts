import {
  centreStop,
  centreStopText,
  readinessActionLabel,
  readinessReasonLabel,
  readinessStateLabel,
  centreAttentionText,
  sendNotes,
  sendProblems,
} from './centre-readiness-copy';
/** EC-4 (25 Dec 2026): one person's need closed check-in for everyone, with "its approval has lapsed" as the reason. */
describe('what stops check-in while the approval still holds', () => {
  const someone = (label: string, needs: object = {}) => ({
    label,
    room_id: 'r1',
    medical: 'none',
    mobility: 'none',
    assisted: 'none',
    ...needs,
  });
  const facts = { centre_limit: 10, rooms: [{ room_id: 'r1', limit: 4, accessible: 'no', medical: 'no', assisted: 'yes' }] } as const;
  const basisOf = (present: object[]) =>
    ({
      rooms: [{ room_id: 'r1', zone_id: 'z1', name: 'Court floor' }],
      present,
      reservations: [],
      counts: { present: present.length, reserved: 0, rooms: [{ room_id: 'r1', present: present.length, reserved: 0 }] },
    }) as never;
  const centre = (reasons: string[], present: object[] = [], over: object = {}) =>
    ({
      declaration: { state: 'approved', material: facts },
      applicability: { available: false, reasons },
      basis: basisOf(present),
      ...over,
    }) as never;
  const stopped = 'Check-in is stopped for now: ',
    opens = ' Check-in then opens by itself.';

  it('names who, in which room and what they need, then what opens check-in again', () => {
    const rosa = someone('Rosa Sample', { medical: 'required' });
    expect(centreStopText(centre(['PERSON_SUPPORT_UNAVAILABLE'], [rosa, someone('Juan Sample')]))).toBe(
      stopped +
        'Rosa Sample needs medical support, which Court floor doesn’t have. Move that person to a center that can help, or check them out and in again to a room here that can.' +
        opens,
    );
    const walkers = ['Ana Sample', 'Ben Sample', 'Caloy Sample', 'Dina Sample'].map((n) => someone(n, { mobility: 'required' }));
    expect(centreStopText(centre(['PERSON_SUPPORT_UNAVAILABLE'], walkers))).toContain(
      'Ana Sample, Ben Sample and 2 more need an accessible room, which Court floor isn’t. Move them to a center',
    );
    expect(centreStopText(centre(['PERSON_NEEDS_UNKNOWN'], [someone('Rosa Sample', { assisted: 'unknown' })]))).toBe(
      stopped + 'the medical, walking or help needs of Rosa Sample are not recorded. Record them in Household vulnerability.' + opens,
    );
    const five = ['A', 'B', 'C', 'D', 'E'].map((n) => someone(n + ' Sample'));
    expect(centreStopText(centre(['ROOM_OVER_CAPACITY'], five))).toBe(
      stopped + 'Court floor has 5 people inside or on their way, more than its limit of 4. Move some of them to another center.' + opens,
    );
    // Both are said: solving one of them opens nothing yet.
    const both = centreStopText(
      centre(['PERSON_SUPPORT_UNAVAILABLE', 'PERSON_NEEDS_UNKNOWN'], [rosa, someone('Ana Sample', { medical: 'unknown' })]),
    );
    expect(both).toContain('Rosa Sample needs medical support');
    expect(both).toContain('Also: the medical, walking or help needs of Ana Sample are not recorded.');
  });
  it('names no one when the list isn’t shown, or when it is someone from another office', () => {
    const rosa = someone('Rosa Sample', { medical: 'required' });
    for (const hidden of [centre(['PERSON_SUPPORT_UNAVAILABLE'], [], { basis: null }), centre(['ROOM_SUPPORT_REVIEW_REQUIRED'], [rosa])])
      expect(centreStopText(hidden)).toContain(stopped + 'someone inside needs help their room can’t give. Move that person');
  });
  // Decided 26 Dec 2026: one person's need no longer closes the door for every next family.
  it('from a newer server: says whom to move while check-in stays open, and stops nothing', () => {
    const rosa = someone('Rosa Sample', { medical: 'required' }),
      open = (attention?: string[], over = {}) =>
        centre([], [rosa], { applicability: { available: true, reasons: [], ...(attention && { attention }), ...over } });
    const v = open(['PERSON_SUPPORT_UNAVAILABLE']);
    expect(centreStop(v)).toBe('');
    expect(centreAttentionText(v)).toBe(
      'Check-in stays open, but Rosa Sample needs medical support, which Court floor doesn’t have. Move that person to a center that can help, or check them out and in again to a room here that can.',
    );
    expect(centreAttentionText(open([]))).toBe('');
    expect(centreAttentionText(open())).toBe('');
    const shut = open(['PERSON_SUPPORT_UNAVAILABLE'], { available: false, reasons: ['SOURCE_ENDED'] });
    expect(centreAttentionText(shut)).toContain('Someone inside needs attention: Rosa Sample needs medical support');
  });
  it('is no such stop when anything else ended the approval too, or when only private details are hidden', () => {
    expect(centreStop(centre(['PERSON_SUPPORT_UNAVAILABLE', 'APPROVED_MATERIAL_CHANGED']))).toBe('');
    expect(centreStopText(centre(['PERSON_SUPPORT_UNAVAILABLE', 'SOURCE_ENDED']))).toBe('');
    expect(centreStop(centre(['READINESS_PRIVATE_REQUIRED']))).toBe('');
    expect(centreStop(centre(['READINESS_PRIVATE_REQUIRED', 'PERSON_NEEDS_UNKNOWN']))).toBe('unknown');
    expect(centreStop(centre(['PERSON_NEEDS_UNKNOWN'], [], { declaration: { state: 'submitted' } }))).toBe('');
  });
  it('says before a center is sent what the server would refuse it for', () => {
    const people = [
      someone('Rosa Sample', { medical: 'required' }),
      someone('Ana Sample', { mobility: 'required' }),
      someone('Ben Sample', { assisted: 'unknown' }),
      someone('Caloy Sample', { assisted: 'required' }),
      someone('Dina Sample'),
    ];
    expect(sendProblems(basisOf(people), facts)).toEqual([
      'Rosa Sample needs medical support, but Court floor isn’t ticked for it. Tick it if the room is ready for that, or move that person first.',
      'Ana Sample needs an accessible room, but Setup says Court floor isn’t one. Correct that in Setup if it is, or move that person first.',
      'The medical, walking or help needs of Ben Sample are not recorded. Record them in Household vulnerability first.',
      'Court floor has 5 people inside or on their way, more than its limit of 4. Move some of them, or correct the limit in Setup.',
    ]);
    const ready = { centre_limit: null, rooms: [{ ...facts.rooms[0], limit: 5, accessible: 'yes', medical: 'yes' }] } as const;
    expect(sendProblems(basisOf([people[0], people[1], people[3], people[4]]), ready)).toEqual([]);
    expect(sendProblems(null, facts)).toEqual([]);
    // A newer server refuses it for the limits only; the people are named beside it.
    expect(sendProblems(basisOf(people), facts, false).join(' ')).not.toContain('needs');
    expect(sendNotes(basisOf(people), facts).length).toBeGreaterThan(0);
  });
  it('28 Dec 2026: never tells anyone to tick a room that isn’t accessible for people who need help', () => {
    const room = { ...facts.rooms[0], assisted: 'no' } as const,
      caloy = [someone('Caloy Sample', { assisted: 'required' })];
    expect(sendNotes(basisOf(caloy), { centre_limit: 10, rooms: [room] })).toEqual([
      'Caloy Sample needs assisted-evacuation support, but Setup says Court floor isn’t accessible. Correct that in Setup if it is, or move that person first.',
    ]);
    expect(sendNotes(basisOf(caloy), { centre_limit: 10, rooms: [{ ...room, accessible: 'yes' }] })[0]).toContain('isn’t ticked for it');
  });
  it('28 Dec 2026: while a newer version waits, the approval in force says what stops check-in', () => {
    const waiting = {
      declaration: { state: 'submitted', material: facts },
      in_force: { centre_limit: 2, rooms: [{ ...facts.rooms[0], name: 'Court floor', usable: true }] },
    };
    const three = ['Ana Sample', 'Ben Sample', 'Caloy Sample'].map((n) => someone(n));
    expect(centreStop(centre(['CENTRE_OVER_CAPACITY'], three, waiting))).toBe('limit');
    expect(centreStopText(centre(['CENTRE_OVER_CAPACITY'], three, waiting))).toContain('more than its limit of 2.');
    expect(centreStop(centre(['CENTRE_OVER_CAPACITY', 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED'], three, waiting))).toBe('');
  });
});
describe('staff readiness guidance', () => {
  it('labels current, historical and decision lifecycle values without changing their wire codes', () => {
    expect(readinessStateLabel('changes_requested')).toBe('Changes requested');
    expect(readinessStateLabel('approved')).toBe('Approved');
    expect(readinessStateLabel('submitted')).toContain('MDRRMO');
    expect(readinessStateLabel(null)).toBe('No declaration');
    expect(readinessStateLabel('future')).toBe('Status unavailable');
    expect(readinessActionLabel('material')).toBe('Readiness details saved');
    expect(readinessActionLabel('decision')).toBe('Decision recorded');
    expect(readinessActionLabel('future')).toBe('History entry');
  });
  it('gives actionable changes and approval guidance and preserves honest unknown fallback', () => {
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED')).toContain('MDRRMO approval required');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'changes_requested')).toContain('then send it for approval again');
    expect(readinessReasonLabel('OPENING_NOT_FULLY_RECONCILED')).toContain('all people and reservations');
    // E2E 10 Dec 2026: after a save or a submission the reasons say what comes next, not "submit a new revision".
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'submitted')).toBe('Submitted. Waiting for the MDRRMO decision.');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'draft')).toContain('hasn’t been sent yet');
    expect(readinessReasonLabel('EXPLICIT_MDRRMO_APPROVAL_REQUIRED', 'approved')).toContain('has to be approved again');
    for (const state of ['draft', 'submitted']) {
      expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', state)).toBe(
        'The earlier approval no longer applies: newer details were saved.',
      );
      expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', state)).not.toContain('send them for approval again');
    }
    expect(readinessReasonLabel('APPROVED_MATERIAL_CHANGED', 'approved')).toContain('send them for approval again');
    // The newer server's refusals this page has no words of its own for read as in every other message (D1, 25 Dec 2026).
    expect(readinessReasonLabel('READINESS_SELF_DECISION')).toBe(
      'You sent this center for approval, so another approver decides it. You can still save a new revision.',
    );
    expect(readinessReasonLabel('READINESS_DESIGNATION_CHANGED')).toContain('Ask the Super Admin');
    const unknown = readinessReasonLabel('FUTURE_NOT_READY');
    expect(unknown).toContain('could not be confirmed');
    expect(unknown).not.toContain('FUTURE_NOT_READY');
  });
  // Live test D1.19/D1.21/D3.0 (24 Dec 2026): "opening reconciliation", "source bindings", "reconcile a new generation".
  it('words the reasons a person reads without office terms, naming the page’s own choices', () => {
    for (const code of [
      'READINESS_NOT_APPLICABLE',
      'READINESS_OPENING_EXISTS',
      'READINESS_OPENING_UNKNOWN',
      'READINESS_RECONCILIATION_REQUIRED',
      'EVIDENCE_NOT_CURRENT',
      'EVIDENCE_BINDING_CHANGED',
      'OPENING_NOT_FULLY_RECONCILED',
      'OPENING_GENERATION_CHANGED',
      'EXPLICIT_MDRRMO_APPROVAL_REQUIRED',
      'ROOM_SUPPORT_REVIEW_REQUIRED',
    ])
      expect(readinessReasonLabel(code)).not.toMatch(/reconcil|generation|binding|explicit|designated|could not be confirmed/i);
    expect(readinessReasonLabel('READINESS_OPENING_EXISTS')).toContain('“Keep the opening count on record”');
    expect(readinessReasonLabel('SOURCE_NOT_EFFECTIVE')).toContain('Applies from');
  });
});
