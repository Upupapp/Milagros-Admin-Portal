import { TestBed } from '@angular/core/testing';
import { ConfigurationSummary } from './configuration-summary';
import { CentreConfigurationStore, blankEvidence, ConfigSnapshot } from '../core/centre-configuration';
import { Person } from '../core/access';
const actor: Person = {
  id: 'actual-synthetic-recorder',
  name: 'Synthetic recorder',
  role: 'Exercise',
  superAdmin: true,
  scope: 'lgu',
  tabs: {},
};
function snapshot() {
  const s = new CentreConfigurationStore();
  return {
    ...s.read(actor)!,
    zones: [{ id: 'zone-stable', name: 'Zone display', archived: false }],
    rooms: [
      {
        id: 'room-stable',
        zone_id: 'zone-stable',
        name: 'Room display',
        people: null,
        accessible: 'Unknown' as const,
        restrictions: '',
        archived: false,
      },
    ],
  };
}
function render(s: ConfigSnapshot) {
  TestBed.configureTestingModule({ imports: [ConfigurationSummary] });
  const f = TestBed.createComponent(ConfigurationSummary);
  f.componentRef.setInput('snapshot', s);
  f.detectChanges();
  return f;
}
const evidence = (kind: 'capacity' | 'assessment' | 'service') => ({
  ...blankEvidence(kind),
  subject: 'Synthetic saved ' + kind,
  source: 'Synthetic source',
  source_revision: 'source-v1',
  effective: '2026-01-01T00:00:00Z',
  expires: '2099-01-01T00:00:00Z',
  finding: 'Synthetic finding',
  action: 'Synthetic corrective action',
  entered_by: actor.id,
});
describe('UX-S05-O-001 saved configuration is reviewable', () => {
  it('renders proposed zero as zero and Unknown separately with person units and stable room scope', () => {
    const s = snapshot();
    s.evidence = [{ ...evidence('capacity'), room_id: 'room-stable', limit: 0 }];
    const f = render(s);
    expect(f.nativeElement.textContent).toContain('0 people');
    expect(f.nativeElement.textContent).toContain('Zone display / Room display');
    expect(f.nativeElement.textContent).toContain('room-stable');
    f.componentRef.setInput('snapshot', { ...s, evidence: [{ ...s.evidence[0], limit: null }] });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Unknown people');
  });
  it('renders service state and unset requirement without a readiness approval', () => {
    const s = snapshot();
    s.evidence = [{ ...evidence('service'), subject: 'Water', status: 'Attention' }];
    const f = render(s);
    expect(f.nativeElement.textContent).toContain('Attention');
    expect(f.nativeElement.textContent).toContain('requirement Unset');
    expect(f.nativeElement.textContent).toContain('Synthetic corrective action');
  });
  it('distinguishes claimed assessor/qualification from actual recorder and shows source/date applicability', () => {
    const s = snapshot();
    s.evidence = [
      { ...evidence('assessment'), claimed_assessor: 'Claimed synthetic assessor', qualification_source: 'Claimed synthetic credential' },
    ];
    const f = render(s),
      t = f.nativeElement.textContent;
    for (const value of [
      'Claimed synthetic assessor',
      'Claimed synthetic credential',
      actor.id,
      'Synthetic source',
      'source-v1',
      'Within proposed period only',
      'Unverified',
    ])
      expect(t).toContain(value);
    expect(t).toContain('distinct from claimed assessor');
  });
  it('renders immutable historical field values after later room edits without replacing old snapshots', () => {
    const store = new CentreConfigurationStore(),
      s = snapshot();
    store.commit(actor, crypto.randomUUID(), 1, 'rooms', { zones: s.zones, rooms: [{ ...s.rooms[0], people: 0 }] });
    const old = store.history(actor)[0].snapshot;
    store.commit(actor, crypto.randomUUID(), 2, 'rooms', {
      zones: s.zones,
      rooms: [{ ...s.rooms[0], people: 7, name: 'Changed later room' }],
    });
    const f = render(old);
    f.componentRef.setInput('mode', 'snapshot');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Room display');
    expect(f.nativeElement.textContent).toContain('Proposed limit: 0 people');
    expect(f.nativeElement.textContent).not.toContain('Changed later room');
    expect(f.nativeElement.textContent).toContain('profile revision 1');
  });
  it('does not reveal redacted private evidence in reusable summary or unauthorized history', () => {
    const store = new CentreConfigurationStore();
    store.commit(actor, crypto.randomUUID(), 1, 'evidence', {
      ...evidence('assessment'),
      claimed_assessor: 'PRIVATE CLAIM',
      qualification_source: 'PRIVATE QUAL',
      source: 'PRIVATE SOURCE',
    });
    const limited = {
      ...actor,
      superAdmin: false,
      tabs: { sakuna: { subs: ['evacuation-centres'], items: { 'Centre configuration': ['View'] } } },
    };
    const f = render(store.read(limited)!);
    expect(f.nativeElement.textContent).toContain('Withheld');
    for (const value of ['PRIVATE CLAIM', 'PRIVATE QUAL', 'PRIVATE SOURCE']) expect(f.nativeElement.textContent).not.toContain(value);
    expect(store.history(limited)).toEqual([]);
  });
});
