import { describe, expect, it } from 'vitest';
import { centresInside, placesOf } from './centres-inside';
import type { CentreAnalytics } from './sakuna-analytics-api';

/** E1 and EC-1 (25 Dec 2026): the people inside the evacuation centers, and what the count leaves out. Sample data only. */
const block = (data: object | null) => ({
  status: data ? 'available' : 'denied',
  reasons: [],
  complete: !!data,
  checked_at: '',
  data,
});
const row = (id: string, name: string, present: number, capacity: number) => ({
  centre_id: id,
  name,
  present,
  reserved: 0,
  capacity,
  residual: capacity - present,
});
/** Tawad Covered Court's approval ended: the approved count holds the gym alone, and names the court. */
const managed = (over: object = {}) => ({
  basis: 'lgu_wide',
  assigned_centres: 2,
  evaluated_centres: 2,
  reported_open_centres: 2,
  current_approved_centres: 1,
  unknown_centres: 1,
  present_people: 40,
  present_families: 9,
  reserved_people: 0,
  approved_capacity_people: 60,
  capacity_residual_people: 20,
  by_centre: [row('gym', 'Sample Gym', 40, 60)],
  excluded: [{ centre_id: 'court', label: 'Tawad Covered Court', reasons: ['SOURCE_ENDED'] }],
  ...over,
});
const at = (id: string, name: string, people: number, families: number) => ({
  centre_id: id,
  name,
  present_people: people,
  present_families: families,
});
const roster = (...rows: ReturnType<typeof at>[]) => ({
  scope: 'your_evacuation_offices_and_barangays',
  present_people: rows.reduce((n, r) => n + r.present_people, 0),
  by_centre: rows,
});
const GYM = at('gym', 'Sample Gym', 40, 9),
  COURT = at('court', 'Tawad Covered Court', 60, 14);
const read = (m: object | null, r: object | null, extra: object = {}) =>
  ({ contract: 'c', managed: block(m), roster: block(r), ...extra }) as unknown as CentreAnalytics;
const ALL = { everyOffice: true },
  OWN = { everyOffice: false };

const IN_COURT = 'Includes 60 people in Tawad Covered Court, which can’t take new families now. Its places are not counted.';

describe('The people inside the evacuation centers', () => {
  it('counts everyone for the Super Admin, and names the center whose approval ended', () => {
    const c = centresInside(read(managed(), roster(COURT, GYM)), ALL)!;
    expect([c.people, c.families, c.open, c.left, c.places, c.placed]).toEqual([100, 23, 2, 20, 60, 40]);
    expect(c.centres.map((x) => [x.name, x.present, placesOf(x)])).toEqual([
      ['Tawad Covered Court', 60, 'Can’t take new families now'],
      ['Sample Gym', 40, '60'],
    ]);
    expect(c.notes).toEqual([IN_COURT]);
    expect(c.printNotes).toEqual([IN_COURT]);
    expect([c.mixed, c.floor, c.complete]).toEqual([true, false, true]);
  });

  it('counts the people when no center at all can take families now, and says where they are', () => {
    const none = managed({
      current_approved_centres: 0,
      present_people: null,
      present_families: null,
      approved_capacity_people: null,
      capacity_residual_people: null,
      by_centre: [],
      excluded: [
        { centre_id: 'court', label: 'Tawad Covered Court', reasons: ['SOURCE_ENDED'] },
        { centre_id: 'gym', label: 'Sample Gym', reasons: ['CENTRE_OVER_CAPACITY'] },
      ],
    });
    const c = centresInside(read(none, roster(COURT, GYM)), ALL)!;
    expect([c.people, c.families, c.left]).toEqual([100, 23, null]);
    expect(c.notes).toEqual([
      'Includes 100 people in 2 centers that can’t take new families now: Tawad Covered Court (60) and Sample Gym (40). Their places are not counted.',
    ]);
  });

  it('says nothing more when everyone is in an approved center; an empty one that isn’t is only listed', () => {
    const c = centresInside(read(managed(), roster(GYM)), ALL)!;
    expect([c.people, c.families]).toEqual([40, 9]);
    expect(c.notes).toEqual([]);
    expect([c.mixed, c.floor, c.complete]).toEqual([false, false, true]);
    expect(c.centres.map((x) => [x.name, x.present])).toEqual([
      ['Sample Gym', 40],
      ['Tawad Covered Court', 0],
    ]);
  });

  it('never names a practice center, nor one with no rooms set up yet, as not counted', () => {
    const excluded = [
      { centre_id: 't', label: 'Practice center', reasons: ['SYNTHETIC_SOURCE'] },
      { centre_id: 'n', label: 'New center', reasons: ['READINESS_CONFIGURATION_REQUIRED', 'EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
    ];
    const c = centresInside(read(managed({ excluded }), null), OWN)!;
    expect([c.people, c.floor, c.complete]).toEqual([40, false, true]);
    expect(c.notes).toEqual([]);
    expect(c.centres.map((x) => x.name)).toEqual(['Sample Gym', 'New center']);
  });

  it('says "at least" to other staff, whose check-ins hold only the families of their evacuation offices', () => {
    const c = centresInside(read(managed(), roster(COURT, GYM)), OWN)!;
    expect([c.people, c.floor, c.complete]).toEqual([100, true, false]);
    expect(c.notes).toEqual([
      'Includes at least 60 people in Tawad Covered Court, which can’t take new families now. Its places are not counted.',
      'Only families of your evacuation offices are counted there.',
    ]);
    // The Mayor reads the sheet, not the person who printed it.
    expect(c.printNotes[1]).toBe('Only families of the office that printed this page are counted there.');
  });

  it('takes the server’s own count of a left-out center, when it sends one, before the check-ins', () => {
    const excluded = [
      { centre_id: 'court', label: 'Tawad Covered Court', reasons: ['SOURCE_ENDED'], present: 72, present_families: 17 },
      { centre_id: 'hall', label: 'Sample Hall', reasons: ['SOURCE_ENDED'], present: 0, present_families: 0 },
    ];
    const c = centresInside(read(managed({ excluded }), roster(COURT)), OWN)!;
    expect([c.people, c.families, c.floor, c.complete]).toEqual([112, 26, false, true]);
    expect(c.notes).toEqual(['Includes 72 people in Tawad Covered Court, which can’t take new families now. Its places are not counted.']);
  });

  it('without the check-ins, names each center it leaves out and why, and never says 0', () => {
    const excluded = [
      { centre_id: 'a', label: 'Center A', reasons: ['EXPLICIT_MDRRMO_APPROVAL_REQUIRED'] },
      { centre_id: 'b', label: 'Center B', reasons: ['SOURCE_ENDED'] },
      { centre_id: 'c', label: 'Center C', reasons: ['PERSON_NEEDS_UNKNOWN'] },
      { centre_id: 'd', label: 'Center D', reasons: ['OPENING_GENERATION_CHANGED'] },
      // Its approval stands: families of another evacuation office are inside.
      { centre_id: 'e', label: 'Center E', reasons: ['READINESS_MEMBER_SCOPE'] },
      { centre_id: 'f', label: 'Center F', reasons: ['READINESS_SOURCE_UNAVAILABLE'] },
    ];
    const some = centresInside(read(managed({ excluded }), null), OWN)!;
    expect(some.people).toBe(40);
    expect(some.uncounted).toEqual(['Center A', 'Center B', 'Center C', 'Center D', 'Center E', 'Center F']);
    expect(some.notes).toEqual([
      '4 centers that can’t take new families now are not counted here, so more people may be inside: Center A, Center B, Center C and 1 more.',
      'Center E is not in your access and is not counted here, so more people may be inside.',
      'Center F could not be read and is not counted here, so more people may be inside.',
    ]);
    expect(some.printNotes[1]).toBe(
      'Center E is not in the access of the person who printed this page and is not counted here, so more people may be inside.',
    );
    const empty = centresInside(read(managed({ excluded, present_people: 0, present_families: 0 }), null), OWN)!;
    expect([empty.people, empty.families, empty.complete]).toEqual([null, null, false]);
  });

  it('with only the check-ins readable, counts them and says whose they are', () => {
    const c = centresInside(read(null, roster(COURT), { families_sheltered: 14 }), OWN)!;
    expect([c.people, c.families, c.open, c.left, c.complete]).toEqual([60, 14, null, null, false]);
    expect(c.notes).toEqual(['Only families of your evacuation offices are counted, so more people may be inside.']);
    expect(c.centres.map((x) => [x.name, x.present, placesOf(x)])).toEqual([['Tawad Covered Court', 60, 'Not shown']]);
    // The Super Admin's check-ins are everyone's.
    expect(centresInside(read(null, roster(COURT)), ALL)!.notes).toEqual([]);
  });

  it('says it when the count covers only the centers assigned to the person, or one barangay’s families', () => {
    const mine = centresInside(read(managed({ basis: 'assigned', excluded: [] }), null), OWN)!;
    expect(mine.notes).toEqual(['Only the centers assigned to you are counted.']);
    expect(mine.printNotes).toEqual(['Only the centers assigned to the person who printed this page are counted.']);
    expect(mine.complete).toBe(false);
    const tawad = centresInside(read(managed(), roster(COURT)), { everyOffice: true, area: 'Tawad' })!;
    expect(tawad.notes).toEqual([IN_COURT.replace('60', 'at least 60'), 'Only families from Barangay Tawad are counted there.']);
  });

  it('gives nothing when neither count can be read', () => {
    expect(centresInside(read(null, null), ALL)).toBeNull();
    expect(centresInside(null, ALL)).toBeNull();
  });
});
