import { TestBed } from '@angular/core/testing';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { BarangayPick } from './barangay-pick';

function mount(as: string) {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({});
  const access = TestBed.inject(AccessService);
  access.signIn(as);
  access.scopeFilter.set('ALL');
  const f = TestBed.createComponent(BarangayPick);
  f.detectChanges();
  const select = f.nativeElement.querySelector('select') as HTMLSelectElement;
  const options = () => Array.from(select.options).map((o) => o.textContent!.trim());
  return { f, access, select, options };
}

describe('BarangayPick (Kim, 20 Dec 2026)', () => {
  it('offers every barangay to a whole-LGU person, and is the same choice as the top bar', () => {
    const { f, access, select, options } = mount('sa');
    expect(options()[0]).toBe('All barangays');
    expect(options().length).toBe(BARANGAYS.length + 1);
    select.value = 'Tawad';
    select.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(access.scopeFilter()).toBe('Tawad');
    expect(f.nativeElement.querySelector('.bp').classList).toContain('on');
    access.scopeFilter.set('ALL');
    f.detectChanges();
    expect(select.value).toBe('ALL');
  });

  it('offers only their own barangays to barangay staff', () => {
    const { options } = mount('tawad1');
    expect(options()).toEqual(['My barangay', 'Brgy. Tawad']);
  });
});
