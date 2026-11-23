import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessService, Person } from '../core/access';
import { CentreConfigurationPage } from './centre-configuration';
const p: Person = { id: 'synthetic-editor', name: 'Synthetic editor', role: 'Exercise', superAdmin: true, scope: 'lgu', tabs: {} };
function setup(view = 'overview', mode = 'local') {
  const actor = signal(structuredClone(p)),
    as = signal(false),
    params = new BehaviorSubject(convertToParamMap({ view }));
  TestBed.configureTestingModule({
    imports: [CentreConfigurationPage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params } },
      { provide: AccessService, useValue: { mode, current: actor, viewingAs: as } },
    ],
  });
  const fixture = TestBed.createComponent(CentreConfigurationPage);
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, actor, as, params };
}
describe('S05-O scoped synthetic screen state safety', () => {
  it('withholds all synthetic records in API mode rather than presenting a fake backend success', () => {
    const { fixture, c } = setup('overview', 'api');
    expect(c.current()).toBeNull();
    expect(c.canEdit()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Configuration integration unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('Sample configuration centre');
  });
  it('clears private and unsaved inputs on actual actor change and blocks writes before effects run', () => {
    const { fixture, c, actor } = setup('rooms');
    c.addRoom();
    c.rooms[0].name = 'Private draft';
    actor.set({ ...p, id: 'other' });
    expect(c.canEdit()).toBe(false);
    fixture.detectChanges();
    expect(c.rooms).toEqual([]);
    expect(c.dirty()).toBe(false);
  });
  it('blocks all replacement saves after ambiguous write and unknown receipt; current GET is not a replay', () => {
    const { fixture, c } = setup('rooms');
    c.addZone();
    c.zones[0].name = 'Synthetic zone';
    c.addRoom();
    c.rooms[0].zone_id = c.zones[0].id;
    c.rooms[0].name = 'Synthetic room';
    const commit = vi.spyOn(c.store, 'commit').mockImplementation(() => {
      throw Error('delivery uncertain');
    });
    c.save();
    fixture.detectChanges();
    expect(c.pending()).toBeTruthy();
    expect(c.canEdit()).toBe(false);
    c.recover();
    c.save();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(c.pending()).toBeTruthy();
    expect(c.notice()).toContain('unresolved');
  });
  it('retains inputs on version conflict and presents current saved content before adoption', () => {
    const { fixture, c } = setup('rooms');
    c.addZone();
    c.zones[0].name = 'Retained zone';
    c.store.commit(p, crypto.randomUUID(), 1, 'rooms', { zones: [], rooms: [] });
    c.save();
    fixture.detectChanges();
    expect(c.conflict()).toBe(true);
    expect(c.zones[0].name).toBe('Retained zone');
    expect(c.latest()?.version).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('Current saved room configuration');
  });
  it('keeps approval unavailable even for Super Admin with draft policy proposals populated', () => {
    const { fixture, c } = setup('policy');
    c.policy.source = 'Synthetic source';
    c.policy.revision = 'r1';
    c.policy.proposed_roles = 'Synthetic role';
    c.save();
    expect(c.current()?.policy.approver_policy).toBe('Unconfigured');
    const { params } = {
      params: TestBed.inject(ActivatedRoute).paramMap as unknown as BehaviorSubject<ReturnType<typeof convertToParamMap>>,
    };
    params.next(convertToParamMap({ view: 'review' }));
    fixture.detectChanges();
    const approval = [...fixture.nativeElement.querySelectorAll('button')].find((b: any) =>
      b.textContent.includes('Configuration approval'),
    );
    expect(approval?.disabled).toBe(true);
  });
});
