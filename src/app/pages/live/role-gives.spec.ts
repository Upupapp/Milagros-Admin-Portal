import { TestBed } from '@angular/core/testing';
import { RoleGives, roleContactsText, roleSectionsText } from './role-gives';

describe('What a role gives, shown the same everywhere (owner, 19 Dec 2026)', () => {
  const names = new Map([
    ['o1', 'Municipal Disaster Risk Reduction Management Office'],
    ['b1', 'Tawad'],
  ]);
  const grant = {
    dashboard: { subs: ['my-work-queue'], items: {} },
    sakuna: {
      subs: ['command-and-response', 'damage-and-needs', 'coordination-directory'],
      items: { 'Command & response': ['View'], 'Damage & needs': ['View'], 'Coordination directory': ['View'] },
    },
  };
  it('words the contacts the role gives, or the ones a person keeps', () => {
    const r = { office: 'Municipal Disaster Risk Reduction Management Office', scope: 'lgu' as const, grant };
    expect(roleContactsText({ ...r, contacts: { lgu: false, office_ids: ['o1'], barangay_ids: ['b1'] } }, names)).toBe(
      'See contacts only (view only); Municipal Disaster Risk Reduction Management Office in Tawad.',
    );
    expect(roleContactsText(r, names)).toBe(
      'See contacts only (view only); the contacts of Municipal Disaster Risk Reduction Management Office.',
    );
    expect(roleContactsText(r, names, 'All contacts (whole LGU)')).toBe(
      'See contacts only (view only); the contacts they see now stay: All contacts (whole LGU).',
    );
    expect(roleContactsText({ grant: {} }, names)).toBe("Can't open emergency contacts.");
    expect(roleSectionsText(grant)).toBe('Dashboard, Sakuna');
    expect(roleSectionsText({})).toBe('Nothing yet (set it in Roles)');
  });
  it('shows what they can do, their offices and their contacts as three cards', async () => {
    const fixture = TestBed.createComponent(RoleGives);
    fixture.componentRef.setInput('role', {
      office: 'Municipal Disaster Risk Reduction Management Office',
      grant,
      offices: { damage: { mode: 'all', office_ids: [] } },
    });
    fixture.componentRef.setInput('names', names);
    fixture.detectChanges();
    const cards = [...(fixture.nativeElement as HTMLElement).querySelectorAll('dl > div')].map(
      (d) => d.querySelector('dt')!.textContent!.trim() + ': ' + d.querySelector('dd')!.textContent!.trim(),
    );
    expect(cards).toEqual([
      'What they can do: Dashboard, Sakuna',
      'Offices: Municipal Disaster Risk Reduction Management Office, except Damage & needs: every office',
      'Emergency contacts: See contacts only (view only); the contacts of Municipal Disaster Risk Reduction Management Office.',
    ]);
  });
});
