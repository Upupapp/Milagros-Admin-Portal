import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService, Person } from '../../core/access';
import { BarangayIds } from '../../core/incident-register-api';
import { SakunaAnalyticsApi } from '../../core/sakuna-analytics-api';
import { until } from '../../../testing/until';
import { EvacueeNeeds } from './evacuee-needs';

/** Board 4 (owner, 30 Nov 2026): the centres now and the families' support needs on Evacuee monitoring. Synthetic only. */
const ok = <T>(data: T) => ({ status: 'available' as const, reasons: [], complete: true, checked_at: '', data });
const CENTRES = {
  contract: 'sakuna-analytics-centres-v1',
  listing: ok({ total: 0, sample: 0, by_reported_status: {}, manual_occupancy: { label: 'x', items: [] } }),
  profiles: ok({ total: 2, by_reported_status: {}, reported_capacity: { label: 'x', people: null, unknown_centres: 0 } }),
  roster: ok({
    scope: 'x',
    present_people: 156,
    by_centre: [
      { centre_id: 'c1', name: 'Sample Center 1', present_people: 96, present_families: 24 },
      { centre_id: 'c2', name: 'Sample Center 2', present_people: 60, present_families: 16 },
    ],
  }),
  managed: ok({
    assigned_centres: 2,
    evaluated_centres: 2,
    reported_open_centres: 2,
    current_approved_centres: 2,
    unknown_centres: 0,
    present_people: 156,
    present_families: 40,
    reserved_people: 0,
    approved_capacity_people: 180,
    capacity_residual_people: 24,
    by_centre: [
      {
        centre_id: 'c1',
        name: 'Sample Center 1',
        barangay: 'Tawad',
        present: 96,
        reserved: 0,
        capacity: 100,
        residual: 4,
        families_present: 24,
      },
      {
        centre_id: 'c2',
        name: 'Sample Center 2',
        barangay: 'Bacolod',
        present: 60,
        reserved: 0,
        capacity: 80,
        residual: 20,
        families_present: 16,
      },
    ],
    excluded: [],
  }),
  flows: ok({ bucket: 'day', basis: 'x', points: [] }),
  not_available: [],
  open_centres: 2,
  families_sheltered: 40,
  support_needs: {
    families_sheltered: 40,
    families_with_record: 36,
    needs: [
      { key: 'senior', label: 'Senior citizen', families: 9 },
      { key: 'infant', label: 'Infant', families: 15 },
      { key: 'assisted_evacuation', label: 'Help to evacuate', families: 4 },
    ],
    by_centre: [
      { centre_id: 'c1', needs: { infant: 10, senior: 5, pwd: 0, medical: 0, mobility: 0, assisted_evacuation: 3 } },
      { centre_id: 'c2', needs: { infant: 5, senior: 4, pwd: 0, medical: 0, mobility: 0, assisted_evacuation: 1 } },
    ],
  },
};
const who = (vulnerability = true): Person => ({
  id: 'p',
  name: 'Synthetic staff',
  role: 'x',
  superAdmin: false,
  scope: 'lgu',
  tabs: {
    sakuna: { subs: ['evacuee-monitoring', 'evacuation-centres', 'centre-profiles'], items: {} },
    ...(vulnerability ? { residents: { subs: ['household-vulnerability'], items: {} } } : {}),
  },
});

async function render(reply: object = CENTRES, person = who()) {
  const centres = vi.fn().mockResolvedValue(reply);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), scopeFilter: signal('ALL'), mode: 'api' } },
      { provide: SakunaAnalyticsApi, useValue: { centres } },
      { provide: BarangayIds, useValue: { byName: async () => new Map() } },
    ],
  });
  const f = TestBed.createComponent(EvacueeNeeds);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  await until(
    () => centres.mock.calls.length > 0 && !el.textContent!.includes('Loading'),
    () => f.detectChanges(),
  );
  return { f, el, centres };
}

describe('Evacuee monitoring: centers now and family support needs (board 4)', () => {
  it('shows four figures: open centers, families sheltered, people in centers and capacity left', async () => {
    const { el } = await render();
    const text = Array.from(el.querySelectorAll('app-kpi-card')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
    expect(text.length).toBe(4);
    expect(text[0]).toMatch(/^Centers in use\s?2/);
    expect(text[1]).toMatch(/^Families sheltered\s?40/);
    expect(text[2]).toMatch(/^People in centers\s?156/);
    expect(text[3]).toMatch(/^Capacity left\s?24/);
    // FI-19 (24 Dec 2026): each figure opens the list it counts.
    expect(Array.from(el.querySelectorAll('app-kpi-card a')).map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuation-centres?status=in-use',
      '/sakuna/evacuee-monitoring?status=inside',
      '/sakuna/evacuee-monitoring?status=inside',
      '/sakuna/evacuation-centres?status=can-take',
    ]);
  });

  it('each need is a tile, most first; a group opens the families in the centers, assisted evacuation its registry filter', async () => {
    const { el } = await render();
    const tiles = Array.from(el.querySelectorAll<HTMLAnchorElement>('.needs a'));
    expect(tiles.map((a) => a.querySelector('.l')!.textContent)).toEqual(['Infant', 'Senior citizen', 'Help to evacuate']);
    // FI-19 (24 Dec 2026): infants and senior citizens open the families list on them (FI-51's group filter).
    expect(tiles.map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuee-monitoring?status=inside&group=infant',
      '/sakuna/evacuee-monitoring?status=inside&group=senior',
      '/residents/household-vulnerability/assisted',
    ]);
    // Owner, 16 Dec 2026: one link for the card, and no tile for a need no family has.
    expect(Array.from(el.querySelectorAll('.bhead a')).map((a) => a.textContent)).toEqual(['Open the vulnerability registry']);

    expect(el.textContent).toContain('Recorded needs of the 40 families in the centers');
    expect(el.textContent).toContain('families without a record count as not recorded (4)');
  });

  it('leaves out a need no family has (owner, 16 Dec 2026)', async () => {
    const none = { key: 'pwd', label: 'Person with disability', families: 0 };
    const { el } = await render({ ...CENTRES, support_needs: { ...CENTRES.support_needs, needs: [...CENTRES.support_needs.needs, none] } });
    expect(Array.from(el.querySelectorAll('.needs .l')).map((l) => l.textContent)).toEqual([
      'Infant',
      'Senior citizen',
      'Help to evacuate',
    ]);
  });

  it('lists the needs per center, with present over capacity and families', async () => {
    const { el } = await render();
    expect(Array.from(el.querySelectorAll('table.pc thead th')).map((t) => t.textContent!.trim())).toEqual([
      'Center',
      'Present / capacity',
      'Families',
      'Infant',
      'Senior citizen',
      'Help to evacuate',
    ]);
    const rows = Array.from(el.querySelectorAll('table.pc tbody tr')).map((r) =>
      Array.from(r.querySelectorAll('td')).map((d) => d.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(rows[0]).toEqual(['Sample Center 1Brgy. Tawad', '96 / 100', '24', '10', '5', '3']);
  });

  // E2E 10 Dec 2026 (MSWDO Staff): the table said "1 / Not recorded" while the tile said capacity was not in their access.
  it('without the readiness block, the table leaves capacity out and says it is not in your access, like the tile', async () => {
    const { el } = await render({ ...CENTRES, managed: { status: 'denied', reasons: [], complete: false, checked_at: '', data: null } });
    expect(Array.from(el.querySelectorAll('table.pc thead th')).map((t) => t.textContent!.trim())[1]).toBe('Present');
    const row = Array.from(el.querySelectorAll('table.pc tbody tr')[0].querySelectorAll('td')).map((d) => d.textContent!.trim());
    expect(row[1]).toBe('96');
    expect(el.textContent).not.toContain('Not recorded');
    expect(el.textContent).toContain('Capacity per center is not in your access.');
    const capacityTile = Array.from(el.querySelectorAll('app-kpi-card'))[3].textContent!;
    expect(capacityTile).toContain('Not in your access');
  });

  it('a server that could not read capacity says it is not available, in the table and the tile', async () => {
    const { el } = await render({
      ...CENTRES,
      managed: { status: 'unavailable', reasons: [], complete: false, checked_at: '', data: null },
    });
    expect(el.textContent).toContain('Capacity per center is not available right now.');
    expect(Array.from(el.querySelectorAll('app-kpi-card'))[3].textContent).toContain('Not available');
  });

  it('says "1 family", never "1 families"', async () => {
    const one = { ...CENTRES.support_needs, families_sheltered: 1, families_with_record: 1 };
    const { el } = await render({ ...CENTRES, support_needs: one });
    expect(el.textContent).toContain('Recorded needs of the 1 family in the centers');
    expect(el.textContent).not.toContain('1 families');
  });

  it('without the vulnerability registry in access only the groups are links, to the families list (no dead end)', async () => {
    const { el } = await render(CENTRES, who(false));
    expect(Array.from(el.querySelectorAll('.needs a .l')).map((l) => l.textContent)).toEqual(['Infant', 'Senior citizen']);
    expect(el.querySelectorAll('.needs li').length).toBe(3);
  });

  it('FI-19: each center row opens the families checked in there', async () => {
    const { el } = await render();
    expect(Array.from(el.querySelectorAll('table.pc tbody a')).map((a) => a.getAttribute('href'))).toEqual([
      '/sakuna/evacuee-monitoring?center=c1&status=inside',
      '/sakuna/evacuee-monitoring?center=c2&status=inside',
    ]);
  });

  it('without "View evacuee needs" (NEEDS_NOT_GRANTED) the needs are left out; the four figures stay', async () => {
    const { el } = await render({ ...CENTRES, support_needs: null, support_needs_reason: 'NEEDS_NOT_GRANTED' });
    expect(el.querySelectorAll('app-kpi-card').length).toBe(4);
    expect(el.textContent).not.toContain('Family support needs');
    expect(el.querySelector('table.pc')).toBeNull();
  });

  it('an older server says the needs need the latest server, and the figures it has still show', async () => {
    const { support_needs: _n, open_centres: _o, families_sheltered: _f, ...older } = CENTRES;
    const { el } = await render(older);
    expect(el.textContent).toContain('Family support needs are not shown: this needs the latest server.');
    const text = Array.from(el.querySelectorAll('app-kpi-card')).map((c) => c.textContent!.replace(/\s+/g, ' ').trim());
    expect(text[0]).toContain('Not available');
    expect(text[0]).toContain('This needs the latest server');
    // Families sheltered from the managed block's own present families.
    expect(text[1]).toMatch(/^Families sheltered\s?40/);
    expect(text[2]).toMatch(/^People in centers\s?156/);
  });
});
