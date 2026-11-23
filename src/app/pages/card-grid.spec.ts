import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CardGrid, initialsOf } from './card-grid';
import { pageFor } from '../core/pages';

describe('card grid placeholders (official LGU files only)', () => {
  it('makes initials without titles, middle initials or suffixes', () => {
    expect(initialsOf('Hon. Natividad Isabel R. Magbalon')).toBe('NM');
    expect(initialsOf('Hon. Oscar P. Alba, Jr.')).toBe('OA');
    expect(initialsOf('MSWDO')).toBe('M');
  });

  it('shows initials or an office icon instead of portraits, and never the retired portrait files', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = TestBed.createComponent(CardGrid);
    const officials = pageFor('directory', 'elected-officials')!.cards!;
    f.componentRef.setInput('cards', [
      ...officials,
      { title: 'Old saved card', img: 'img/mayor.jpg' },
      { title: "Mayor's Office", placeholder: 'office' },
    ]);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    const ph = Array.from(el.querySelectorAll('.ph'));
    expect(ph.map((p) => p.textContent!.trim()).slice(0, 2)).toEqual(['NM', 'OA']);
    expect(ph[0].getAttribute('aria-label')).toBe('No official portrait yet for Hon. Natividad Isabel R. Magbalon');
    expect(ph.at(-2)!.textContent!.trim()).toBe('OC'); // a saved card still naming mayor.jpg
    expect(ph.at(-1)!.querySelector('app-icon')).not.toBeNull(); // The Sangguniang Bayan card gets the same picture area with a people icon, so the row heights match.
    expect(ph[2].getAttribute('aria-label')).toBe('No official photo yet for Sangguniang Bayan members');
    expect(ph[2].querySelector('app-icon')).not.toBeNull();
  });
});
