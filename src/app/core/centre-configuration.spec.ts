import { CentreConfigurationStore, ConfigRoom, ConfigZone, blankEvidence } from './centre-configuration';
import { Person } from './access';
const actor: Person = {
  id: 'synthetic-config-editor',
  name: 'Synthetic editor',
  role: 'Exercise',
  superAdmin: false,
  scope: ['Bacolod'],
  tabs: {
    sakuna: {
      subs: ['evacuation-centres'],
      items: { 'Centre configuration': ['View', 'Edit', 'Manage evidence', 'View private evidence'] },
    },
  },
};
const zone: ConfigZone = { id: 'zone-1', name: 'Synthetic zone', archived: false };
const room: ConfigRoom = {
  id: 'room-1',
  zone_id: zone.id,
  name: 'Synthetic room',
  people: null,
  accessible: 'Unknown',
  restrictions: '',
  archived: false,
};
const inventory = (rooms = [room], zones = [zone]) => ({ rooms: structuredClone(rooms), zones: structuredClone(zones) });
const command = (s: CentreConfigurationStore, input = inventory(), expected = s.read(actor)!.version) =>
  s.commit(actor, crypto.randomUUID(), expected, 'rooms', input);
describe('S05-O configuration authority and durable-seam design boundaries', () => {
  it('preserves Unknown versus zero, never converts reported capacity or creates approval', () => {
    const s = new CentreConfigurationStore();
    expect(command(s).ok).toBe(true);
    expect(s.read(actor)!.rooms[0].people).toBeNull();
    command(s, inventory([{ ...room, people: 0 }]));
    expect(s.read(actor)).toMatchObject({
      reported_capacity: null,
      review: 'Draft',
      rooms: [{ people: 0 }],
      policy: { approver_policy: 'Unconfigured' },
    });
  });
  it('rejects orphan room/archived parent and ambiguous duplicates without history or version effects', () => {
    const s = new CentreConfigurationStore();
    expect(command(s, inventory([{ ...room, zone_id: 'missing' }])).ok).toBe(false);
    expect(command(s, inventory([room, { ...room, id: 'room-2', name: ' SYNTHETIC ROOM ' }])).ok).toBe(false);
    expect(command(s, inventory([room], [{ ...zone, archived: true }])).ok).toBe(false);
    expect(command(s, inventory([room], [zone, { ...zone, id: 'zone-2', name: ' SYNTHETIC ZONE ' }])).ok).toBe(false);
    expect(s.read(actor)!.version).toBe(1);
    expect(s.history(actor)).toEqual([]);
  });
  it('archives stable room and zone references rather than deleting or inferring vacancies', () => {
    const s = new CentreConfigurationStore();
    command(s);
    expect(command(s, inventory([])).ok).toBe(false);
    expect(command(s, inventory([{ ...room, archived: true }], [{ ...zone, archived: true }])).ok).toBe(true);
    expect(s.history(actor)[0].snapshot.rooms[0].archived).toBe(false);
    expect(s.read(actor)!.rooms[0].id).toBe(room.id);
  });
  it('binds UUID replay to actual actor and exact body and returns original receipt separately from current', () => {
    const s = new CentreConfigurationStore(),
      uuid = crypto.randomUUID(),
      input = inventory();
    const first = s.commit(actor, uuid, 1, 'rooms', input);
    command(s, inventory([{ ...room, people: 3 }]));
    expect(s.commit(actor, uuid, 1, 'rooms', input)).toMatchObject({ ok: true, receipt: { version: 2 }, current: { version: 3 } });
    expect(s.commit({ ...actor, id: 'other' }, uuid, 1, 'rooms', input)).toMatchObject({ ok: false, code: 'conflict' });
    expect(s.commit(actor, uuid, 1, 'rooms', inventory([]))).toMatchObject({ ok: false, code: 'conflict' });
    expect(first.ok).toBe(true);
    expect(s.history(actor).length).toBe(2);
  });
  it('retains exact saved state on stale version and denies scope/action and receipt disclosure', () => {
    const s = new CentreConfigurationStore();
    command(s);
    expect(command(s, inventory([{ ...room, people: 99 }]), 1)).toMatchObject({ ok: false, code: 'conflict' });
    const denied = { ...actor, scope: ['Tawad'] };
    expect(s.read(denied)).toBeNull();
    expect(s.commit(denied, crypto.randomUUID(), 2, 'rooms', inventory())).toMatchObject({ ok: false, code: 'denied' });
    expect(s.receipt(denied, crypto.randomUUID())).toBeNull();
    expect(s.read(actor)!.rooms[0].people).toBeNull();
  });
  it('records actual evidence actor and leaves claimed authorization unverified; hides private body/history', () => {
    const s = new CentreConfigurationStore();
    command(s);
    const e = {
      ...blankEvidence('capacity'),
      subject: 'Synthetic capacity',
      limit: 10,
      source: 'SYNTHETIC PRIVATE evidence',
      source_revision: 'r1',
      effective: '2026-10-16T10:00:00Z',
      expires: '2026-10-17T10:00:00Z',
      finding: 'Synthetic finding',
      entered_by: 'forged',
    };
    expect(s.commit(actor, crypto.randomUUID(), 2, 'evidence', e).ok).toBe(true);
    expect(s.read(actor)!.evidence[0]).toMatchObject({ entered_by: actor.id, authorization: 'Unverified' });
    const readOnly = { ...actor, tabs: { sakuna: { subs: ['evacuation-centres'], items: { 'Centre configuration': ['View'] } } } };
    expect(JSON.stringify(s.read(readOnly))).not.toContain('SYNTHETIC PRIVATE');
    expect(s.history(readOnly)).toEqual([]);
  });
  it('rejects invalid time interval and nonperson capacity without saving evidence', () => {
    const s = new CentreConfigurationStore();
    const e = {
      ...blankEvidence('capacity'),
      subject: 'Synthetic',
      limit: 2,
      unit: 'beds',
      source: 'Synthetic',
      source_revision: 'r1',
      effective: '2026-10-17T10:00:00Z',
      expires: '2026-10-16T10:00:00Z',
      finding: 'Synthetic',
    };
    expect(s.commit(actor, crypto.randomUUID(), 1, 'evidence', e)).toMatchObject({ ok: false, code: 'invalid' });
    expect(s.read(actor)!.evidence).toEqual([]);
  });
  it('invalidates submitted applicability on material edit AND revert without erasing prior snapshots', () => {
    const s = new CentreConfigurationStore();
    command(s);
    const e = {
      ...blankEvidence('assessment'),
      subject: 'Synthetic assessment',
      source: 'Synthetic',
      source_revision: 'r1',
      effective: '2026-10-16T10:00:00Z',
      expires: '2026-10-17T10:00:00Z',
      finding: 'Unverified',
    };
    s.commit(actor, crypto.randomUUID(), 2, 'evidence', e);
    s.commit(actor, crypto.randomUUID(), 3, 'submit', null);
    expect(s.read(actor)!.review).toBe('Submitted');
    command(s, inventory([{ ...room, people: 2 }]));
    command(s);
    expect(s.read(actor)).toMatchObject({ review: 'Draft', dependency_revision: 5 });
    expect(s.history(actor)[2].snapshot.review).toBe('Submitted');
  });
});
