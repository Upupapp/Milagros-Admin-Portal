import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService } from '../core/access';
import { ScopeNote, scopeWords } from './scope-note';

@Component({
  imports: [ScopeNote],
  template: `<p id="w"><app-scope-note /></p><p id="a"><app-scope-note mode="applied" /></p><p id="p"><app-scope-note partial="requests only" /></p>`,
})
class Host {}

describe('the top barangay filter is never ignored silently (matrix G M11)', () => {
  it('says nothing while every barangay is shown', () => {
    expect(scopeWords('ALL', 'whole')).toBe('');
    expect(scopeWords('', 'applied')).toBe('');
  });

  it('names what the page does with the chosen barangay', () => {
    expect(scopeWords('Tawad', 'whole')).toBe('Whole town: this page doesn’t filter by barangay');
    expect(scopeWords('Tawad', 'applied')).toBe('Barangay Tawad only');
    expect(scopeWords('Tawad', 'whole', 'requests only')).toBe('Barangay Tawad: requests only');
    // Staff with two barangays never had the whole town (25 Dec 2026).
    expect(scopeWords('Tawad', 'whole', '', true)).toBe('All your barangays: this page doesn’t filter by barangay');
  });

  it('shows beside the title once a barangay is chosen, and goes when the filter is back on all', () => {
    // A person left signed in by another spec would read as staff limited to their barangays.
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    const access = TestBed.inject(AccessService);
    access.scopeFilter.set('ALL');
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.snote')).toBeNull();
    access.scopeFilter.set('Tawad');
    f.detectChanges();
    expect(el.querySelector('#w')!.textContent!.trim()).toBe('Whole town: this page doesn’t filter by barangay');
    expect(el.querySelector('#a')!.textContent!.trim()).toBe('Barangay Tawad only');
    expect(el.querySelector('#p')!.textContent!.trim()).toBe('Barangay Tawad: requests only');
    expect(el.querySelector('#w [role="note"]')).not.toBeNull();
    access.scopeFilter.set('ALL');
    f.detectChanges();
    expect(el.querySelector('.snote')).toBeNull();
  });
});
