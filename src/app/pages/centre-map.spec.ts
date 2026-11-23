import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../core/access';
import { profileOf } from '../core/centre-review';
import { CentreMap } from './centre-map';
const person: Person = { id: 'synthetic-admin', name: 'Synthetic admin', role: 'Admin', superAdmin: true, scope: 'lgu', tabs: {} };
function setup() {
  const actor = signal(structuredClone(person));
  TestBed.configureTestingModule({
    imports: [CentreMap],
    providers: [provideRouter([]), { provide: AccessService, useValue: { mode: 'local', current: actor } }],
  });
  const fixture = TestBed.createComponent(CentreMap);
  fixture.detectChanges();
  const page = fixture.componentInstance;
  page.examples();
  fixture.detectChanges();
  return { actor, fixture, page };
}
describe('S05 selected point security boundary', () => {
  it('respects parent unavailable/empty adapter states without writing a review or sample records', () => {
    const { fixture, page } = setup();
    const count = page.store.all().length,
      c = page.selected()!;
    fixture.componentRef.setInput('serviceState', 'unavailable');
    fixture.detectChanges();
    page.reviewSource.set('Retained evidence');
    page.attested.set(true);
    page.review();
    page.examples();
    expect(page.store.all().length).toBe(count);
    expect(page.intake.locationCurrent(c)).toBe(false);
    fixture.componentRef.setInput('serviceState', 'empty');
    fixture.detectChanges();
    expect(page.rows()).toEqual([]);
    expect(page.selected()).toBeNull();
  });
  it('clears point attestation/external consent synchronously on selection before reactive effects run', () => {
    const { page } = setup();
    const a = page.selected()!;
    page.reviewSource.set('Synthetic point evidence');
    page.attested.set(true);
    page.review();
    page.externalConsent.set(true);
    expect(page.canNavigate()).toBe(true);
    const b = page.rows().find((c) => c.id !== a.id && c.name.includes('Sample map B'))!;
    page.providerEnabled.set(true);
    page.select(b.id);
    expect(page.selected()?.id).toBe(b.id);
    expect(page.attested()).toBe(false);
    expect(page.externalConsent()).toBe(false);
    expect(page.providerEnabled()).toBe(false);
    expect(page.mapUrl()).toBeNull();
  });
  it('withdraws old point review and links after a canonical address edit', () => {
    const { fixture, page } = setup();
    const a = page.selected()!;
    page.reviewSource.set('Synthetic point evidence');
    page.attested.set(true);
    page.review();
    page.externalConsent.set(true);
    expect(page.mapUrl()).not.toBeNull();
    const result = page.store.saveProfile(person, a.id, a.version, { ...profileOf(a), address: 'Changed synthetic address' });
    expect(result.ok).toBe(true);
    expect(page.canNavigate()).toBe(false);
    fixture.detectChanges();
    expect(page.externalConsent()).toBe(false);
    expect(page.mapUrl()).toBeNull();
  });
  it('removes protected point data, external imagery and consent when the actor loses View', () => {
    const { actor, fixture, page } = setup();
    page.providerEnabled.set(true);
    page.externalConsent.set(true);
    actor.set({ ...person, superAdmin: false, tabs: {} });
    fixture.detectChanges();
    expect(page.rows()).toEqual([]);
    expect(page.selected()).toBeNull();
    expect(page.providerEnabled()).toBe(false);
    expect(page.externalConsent()).toBe(false);
    expect(page.tiles()).toEqual([]);
    expect(fixture.nativeElement.textContent).not.toContain('Sample map A');
  });
});
