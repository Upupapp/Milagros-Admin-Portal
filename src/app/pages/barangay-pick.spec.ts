import { TestBed } from '@angular/core/testing';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { BarangayPick, noBarangayYet } from './barangay-pick';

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

  it('says so while nobody has set a barangay for this person, never "All my 0 barangays" (26 Dec 2026)', () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    const access = TestBed.inject(AccessService);
    access.signIn('tawad1');
    const person = access.current(),
      nowhere = { ...person, scope: [] };
    vi.spyOn(access, 'current').mockReturnValue(nowhere);
    const f = TestBed.createComponent(BarangayPick);
    f.detectChanges();
    expect([...f.nativeElement.querySelectorAll('option')].map((o: Element) => o.textContent!.trim())).toEqual(['No barangay set yet']);
    expect(noBarangayYet(nowhere)).toContain('Ask the Super Admin to give you your barangays.');
    for (const p of [person, { ...person, scope: 'lgu' as const }, { ...nowhere, superAdmin: true }]) expect(noBarangayYet(p)).toBe('');
  });
});
