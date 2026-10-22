import { describe, it, expect } from 'vitest';
import { ArrivalMarker, ArrivalMarkerStore, parseRemoteArrivalMarker } from './arrival-marker';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
const marker = (): ArrivalMarker => ({
  version: 1,
  api: 'http://127.0.0.1:3017/api/v1',
  cohort_id: id(1),
  actor_user_id: id(2),
  acting_person_id: 'operator',
  root: { kind: 'draft_create', uuid: id(3), aggregate_id: id(4) },
  fences: [],
});
class Storage {
  raw: string | null = null;
  failRead = false;
  failWrite = false;
  failRemove = false;
  removes = 0;
  getItem() {
    if (this.failRead) throw Error('unreadable');
    return this.raw;
  }
  setItem(_k: string, v: string) {
    if (this.failWrite) throw Error('write');
    this.raw = v;
  }
  removeItem() {
    this.removes++;
    if (this.failRemove) throw Error('remove');
    this.raw = null;
  }
}
describe('connected arrival durable minimum marker', () => {
  it('strictly accepts only protocol identifiers and rejects private body/empty/malformed raw', () => {
    const m = marker();
    expect(parseRemoteArrivalMarker(JSON.stringify(m))).toEqual(m);
    for (const raw of [
      '',
      'null',
      '{}',
      JSON.stringify({ ...m, manual_source: 'private' }),
      JSON.stringify({ ...m, root: { ...m.root, room_id: id(9) } }),
    ])
      expect(() => parseRemoteArrivalMarker(raw)).toThrow();
  });
  it('keeps root and nested fence targets as a noncyclic reference graph', () => {
    const m = marker();
    m.fences = [
      {
        kind: 'fence',
        uuid: id(5),
        aggregate_id: id(4),
        target_uuid: m.root.uuid,
        target_kind: m.root.kind,
      },
      { kind: 'fence', uuid: id(6), aggregate_id: id(4), target_uuid: id(5), target_kind: 'fence' },
    ];
    expect(parseRemoteArrivalMarker(JSON.stringify(m))).toEqual(m);
    expect(() =>
      parseRemoteArrivalMarker(
        JSON.stringify({ ...m, fences: [{ ...m.fences[0], target_uuid: id(6) }] }),
      ),
    ).toThrow();
  });
  it('checks write and readback before forwarding eligibility', () => {
    const s = new Storage(),
      store = new ArrivalMarkerStore(s, 'test'),
      m = marker();
    expect(store.write(m, null)).toEqual(m);
    expect(JSON.parse(s.raw!)).toEqual(m);
  });
  for (const rawKind of ['different', 'empty', 'malformed', 'read_failure', 'missing'])
    it('preserves ' + rawKind + ' on known outcome cleanup without erasure or unlock', () => {
      const s = new Storage(),
        store = new ArrivalMarkerStore(s, 'test'),
        m = marker();
      store.write(m, null);
      s.raw =
        rawKind === 'different'
          ? JSON.stringify({ ...m, root: { ...m.root, uuid: id(99) } })
          : rawKind === 'empty'
            ? ''
            : rawKind === 'malformed'
              ? 'broken'
              : rawKind === 'missing'
                ? null
                : s.raw;
      const raw = s.raw;
      s.failRead = rawKind === 'read_failure';
      expect(() => store.clear(m)).toThrow();
      expect(s.removes).toBe(0);
      expect(s.raw).toBe(raw);
      expect(store.locked).toEqual(m);
      expect(store.fault).toBe(true);
    });
  it('doesnot overwrite existing empty raw when starting an operation', () => {
    const s = new Storage();
    s.raw = '';
    const store = new ArrivalMarkerStore(s, 'test');
    expect(() => store.write(marker(), null)).toThrow();
    expect(s.raw).toBe('');
    expect(store.fault).toBe(true);
  });
  it('keeps unresolved root if adding a fence marker fails', () => {
    const s = new Storage(),
      store = new ArrivalMarkerStore(s, 'test'),
      m = marker();
    store.write(m, null);
    s.failWrite = true;
    const next = {
      ...m,
      fences: [
        {
          kind: 'fence' as const,
          uuid: id(5),
          aggregate_id: id(4),
          target_uuid: m.root.uuid,
          target_kind: m.root.kind,
        },
      ],
    };
    expect(() => store.write(next, m)).toThrow();
    expect(store.locked?.root).toEqual(m.root);
    expect(JSON.parse(s.raw!).root).toEqual(m.root);
    expect(store.fault).toBe(true);
  });
  it('retains marker on remove or removal-readback failure', () => {
    const s = new Storage(),
      store = new ArrivalMarkerStore(s, 'test'),
      m = marker();
    store.write(m, null);
    s.failRemove = true;
    expect(() => store.clear(m)).toThrow();
    expect(store.locked).toEqual(m);
  });
});
