import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { until } from '../../../testing/until';
import { AccessService, Person } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { DamageApi } from '../../core/damage-api';
import type { DamageEvent } from '../../core/damage-api';
import { EvacuationApi } from '../../core/evacuation-api';
import { IncidentRegisterApi } from '../../core/incident-register-api';
import { ReliefDistributionApi } from '../../core/relief-distribution-api';
import { DamageBarangayRecords } from './damage-barangay-records';

/** FI-34 (24 Dec 2026): the damage review shows the barangay's other records, each opening its own record. */
const grant = (subs: string[], items: Record<string, string[]> = {}): Person => ({
  id: 'synthetic-reviewer',
  name: 'MDRRMO Staff 1',
  role: 'Staff',
  superAdmin: false,
  scope: 'lgu',
  tabs: { sakuna: { subs: ['damage-and-needs', ...subs], items: { 'Damage & needs': ['View'], ...items } } },
});
const everything = grant(['incident-reports', 'command-and-response', 'evacuee-monitoring', 'reports-and-executive'], {
  'Reports & executive': ['View'],
});
const event = (id: string, name: string, started_on: string): DamageEvent => ({
  id,
  version: 1,
  name,
  started_on,
  source: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const events = [
  event('ev-now', 'Typhoon Sample', '2026-12-01'),
  event('ev-old', 'Flood Sample', '2026-10-05'),
  event('ev-later', 'Later Sample', '2027-01-10'),
];
const incident = (id: string, kind: 'command' | 'legacy', barangay_id = 'brgy-1') => ({
  kind,
  id,
  ref: id.toUpperCase(),
  title: 'Flooded road',
  barangay_id,
  phase: kind === 'command' ? 'responding' : null,
  legacy_status: kind === 'legacy' ? 'Resolved' : null,
  open: null,
});
const family = (id: string, barangay_id: string, states: string[]) => ({
  aggregate: { id, barangay_id, state: { stays: states.map((state) => ({ state })), transfers: [] } },
  display: { family_name: `Sample ${id} family` },
});

function setup(person: Person, over: { incidents?: () => Promise<unknown>; relief?: () => Promise<unknown> } = {}) {
  const register = {
    list: vi.fn(
      over.incidents ??
        (async () => ({
          items: [incident('ir-1', 'command'), incident('ir-2', 'legacy'), incident('ir-9', 'command', 'brgy-2')],
          next_cursor: null,
        })),
    ),
  };
  const evacuation = {
    list: vi.fn(async () => ({
      items: [
        family('fam-1', 'brgy-1', ['present', 'present', 'left']),
        family('fam-2', 'brgy-1', ['left']),
        family('fam-3', 'brgy-2', ['present']),
      ],
      next_cursor: null,
    })),
  };
  const damage = {
    list: vi.fn(async (id: string) => ({
      items:
        id === 'ev-old'
          ? [
              {
                id: 'old-report',
                status: 'validated',
                barangay_id: 'brgy-1',
                data: { families: 12, people: 40, houses_total: 1, houses_partial: 3 },
              },
            ]
          : [],
      next_cursor: null,
    })),
  };
  const relief = {
    get: vi.fn(
      over.relief ??
        (async () => ({
          test_data: true,
          by_barangay: [{ barangay_id: 'brgy-1', barangay: 'Tawad', releases: 3, families: 2, items: [] }],
        })),
    ),
  };
  TestBed.configureTestingModule({
    imports: [DamageBarangayRecords],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person) } },
      { provide: IncidentRegisterApi, useValue: register },
      { provide: EvacuationApi, useValue: evacuation },
      { provide: DamageApi, useValue: damage },
      { provide: ReliefDistributionApi, useValue: relief },
    ],
  });
  const fixture = TestBed.createComponent(DamageBarangayRecords);
  fixture.componentRef.setInput('eventId', 'ev-now');
  fixture.componentRef.setInput('barangayId', 'brgy-1');
  fixture.componentRef.setInput('barangay', 'Tawad');
  fixture.componentRef.setInput('events', events);
  const el = fixture.nativeElement as HTMLElement,
    page = fixture.componentInstance;
  const text = () => el.textContent!.replace(/\s+/g, ' ').trim();
  const part = (title: string) => Array.from(el.querySelectorAll('.parts > li')).find((li) => li.querySelector('b')?.textContent === title);
  const links = (title: string) =>
    Array.from(part(title)?.querySelectorAll('a') ?? []).map((a) => [a.textContent!.trim(), a.getAttribute('href')]);
  const settle = (ready: () => boolean) => until(ready, () => fixture.detectChanges());
  return { fixture, el, page, text, part, links, settle, register, evacuation, damage, relief };
}

describe('damage review: the barangay’s other records (FI-34)', () => {
  it('shows its incidents, families inside, earlier reports and relief, each opening its record', async () => {
    const t = setup(everything);
    await t.settle(
      () =>
        t.page.incidents().state === 'read' &&
        t.page.evacuees().state === 'read' &&
        t.page.earlier().state === 'read' &&
        t.page.relief().state === 'read',
    );
    t.fixture.detectChanges();
    expect(t.el.querySelector('h2')!.textContent).toBe('Other records for Barangay Tawad');
    // The register is asked for this disaster and barangay; a row from another barangay is left out anyway.
    expect(t.register.list).toHaveBeenCalledWith(
      { event_id: 'ev-now', barangay_id: 'brgy-1', from: '2026-12-01', to: expect.any(String) },
      null,
      10,
      expect.anything(),
    );
    expect(t.links('Incidents in this disaster')).toEqual([
      ['IR-1', '/sakuna/command-and-response/incident/ir-1'],
      ['IR-2', '/sakuna/incident-reports/ir-2'],
    ]);
    expect(t.part('Incidents in this disaster')!.textContent).toContain('Flooded road');
    // Only families from this barangay with someone checked in now; the count is people inside, not members.
    expect(t.part('In evacuation centres now')!.textContent).toContain('1 family');
    expect(t.part('In evacuation centres now')!.textContent).toContain('2 people checked in');
    expect(t.links('In evacuation centres now')).toEqual([['Sample fam-1 family', '/sakuna/evacuee-monitoring/family/fam-1']]);
    // Earlier disasters only (never a later one), and a validated report opens on its review.
    expect(t.damage.list.mock.calls.map((c) => c[0])).toEqual(['ev-old']);
    expect(t.links('Its reports in earlier disasters')).toEqual([['Flood Sample', '/sakuna/damage-and-needs/review/old-report']]);
    expect(t.part('Its reports in earlier disasters')!.textContent).toContain('12 families, 40 people, houses 1 totally, 3 partly damaged');
    // Relief: the hand-outs for this disaster and barangay, opening Reports on the same days and place.
    expect(t.relief.get).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-12-01', barangay_ids: 'brgy-1', event_id: 'ev-now' }),
      expect.anything(),
    );
    expect(t.part('Relief in this disaster')!.textContent).toContain('Handed out 3 times');
    // Live run X5: no test wording on the page, whatever the server marks.
    expect(t.text()).not.toContain('test data');
    const [words, href] = t.links('Relief in this disaster')[0];
    expect(words).toBe('See these hand-outs in Reports');
    expect(href).toContain('/sakuna/reports-and-executive?period=custom&from=2026-12-01');
    expect(href).toContain('event=ev-now');
    expect(href).toContain('barangay=Tawad');
  });

  it('shows only what the person can open: a damage reviewer sees earlier reports, and nothing else is read', async () => {
    const t = setup(grant([]));
    await t.settle(() => t.page.earlier().state === 'read');
    t.fixture.detectChanges();
    expect(t.part('Its reports in earlier disasters')).toBeTruthy();
    expect(t.part('Incidents in this disaster')).toBeUndefined();
    expect(t.part('In evacuation centres now')).toBeUndefined();
    expect(t.part('Relief in this disaster')).toBeUndefined();
    expect(t.register.list).not.toHaveBeenCalled();
    expect(t.evacuation.list).not.toHaveBeenCalled();
    expect(t.relief.get).not.toHaveBeenCalled();
  });

  it('shows a case as plain text to someone who can open incident reports but not Command & response', async () => {
    const t = setup(grant(['incident-reports']));
    await t.settle(() => t.page.incidents().state === 'read');
    t.fixture.detectChanges();
    expect(t.links('Incidents in this disaster')).toEqual([['IR-2', '/sakuna/incident-reports/ir-2']]);
    expect(t.part('Incidents in this disaster')!.textContent).toContain('IR-1');
  });

  it('says when a part couldn’t be read, and Try again reads it again', async () => {
    let fail = true;
    const t = setup(grant(['incident-reports']), {
      incidents: async () => {
        if (fail) throw new ApiError(503, 'UNAVAILABLE', 'down');
        return { items: [], next_cursor: null };
      },
    });
    await t.settle(() => t.page.incidents().state === 'failed');
    t.fixture.detectChanges();
    expect(t.part('Incidents in this disaster')!.textContent).toContain('Couldn’t be read.');
    fail = false;
    (t.part('Incidents in this disaster')!.querySelector('button') as HTMLButtonElement).click();
    await t.settle(() => t.page.incidents().state === 'read');
    t.fixture.detectChanges();
    expect(t.part('Incidents in this disaster')!.textContent).toContain('No incident recorded for this barangay in this disaster.');
  });

  it('a part the server refuses says "Not in your access", with no Try again (live run H2.TGT.2, 25 Dec 2026)', async () => {
    const t = setup(everything, {
      relief: async () => {
        throw new ApiError(403, 'NO_ACCESS', 'Relief is not in your access');
      },
    });
    await t.settle(() => t.page.relief().state === 'denied');
    t.fixture.detectChanges();
    const relief = t.part('Relief in this disaster')!;
    expect(relief.textContent).toContain('Not in your access.');
    expect(relief.textContent).not.toContain('Try again');
    expect(relief.querySelector('button')).toBeNull();
  });

  it('D2 (25 Dec 2026): none handed out from the person’s own warehouses is said as theirs; the Super Admin reads that there is none', async () => {
    const said = async (who: Person) => {
      const t = setup(who, { relief: async () => ({ test_data: true, by_barangay: [] }) });
      await t.settle(() => t.page.relief().state === 'read');
      t.fixture.detectChanges();
      return t.part('Relief in this disaster')!.textContent!;
    };
    expect(await said(everything)).toContain('No relief handed out from your warehouses in this barangay for this disaster yet.');
    TestBed.resetTestingModule();
    expect(await said({ ...everything, superAdmin: true })).toContain('No relief handed out in this barangay for this disaster yet.');
  });

  it('hides relief from someone the server keeps relief figures from', async () => {
    const t = setup(everything, {
      relief: async () => {
        throw new ApiError(403, 'RELIEF_OFFICE_UNASSIGNED', 'no office');
      },
    });
    await t.settle(() => t.page.earlier().state === 'read' && !t.page.reliefShown());
    t.fixture.detectChanges();
    expect(t.part('Relief in this disaster')).toBeUndefined();
  });
});
