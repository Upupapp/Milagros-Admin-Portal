import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AccessService } from '../../core/access';
import { CommandApi } from '../../core/command-api';
import { OriginalViewer } from '../../core/original-viewer';
import { CommandClosure, CommandFields } from '../../core/command-api';
import {
  CommandClosureSummary,
  CommandFieldsEditor,
  CommandFieldsSummary,
  queuePeople,
  queueWaiting,
  sinceDispatch,
} from './command-fields';

/** QA-04 M7: the Validate and closure review screens show a report as fields staff read, never as stored data. */
describe('command report summaries', () => {
  const fields: CommandFields = {
    type: 'flood',
    title: 'SAMPLE flooded road',
    reported_urgency: 'moderate',
    description: 'Synthetic: water over the road.',
    people: 4,
    households: null,
    location: { mode: 'manual', description: 'Near the SAMPLE chapel', lat: null, lng: null, accuracy_m: null, observed_at: null },
    relation: { kind: 'none', reported_id: '', source: '' },
    evidence_ids: ['f1'],
  };
  it('words the report a resident sent', () => {
    const f = TestBed.createComponent(CommandFieldsSummary);
    f.componentRef.setInput('value', fields);
    f.detectChanges();
    const t = Array.from((f.nativeElement as HTMLElement).querySelectorAll('dl > div'))
      .map((d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent)
      .join(' · ')
      .replace(/\s+/g, ' ');
    expect(t).toContain('Urgency Moderate');
    expect(t).toContain('People · households 4 · not given');
    expect(t).toContain('Near the SAMPLE chapel (typed by the reporter, not confirmed)');
    expect(t).toContain('Photos or files 1 photo or file');
    expect(t).not.toMatch(/[{}"]|reported_urgency|moderate\b/);
    // Without the incident and its files the summary only counts them, as before.
    expect((f.nativeElement as HTMLElement).querySelector('app-command-original')).toBeNull();
  });
  it('lets staff open each photo or file it counts (E2E 10 Dec 2026)', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AccessService, useValue: { current: signal({ id: 'staff' }) } },
        { provide: CommandApi, useValue: {} },
        { provide: OriginalViewer, useValue: { open: vi.fn(), revoke: vi.fn() } },
      ],
    });
    const f = TestBed.createComponent(CommandFieldsSummary);
    f.componentRef.setInput('value', fields);
    f.componentRef.setInput('incident', 'case-a');
    f.componentRef.setInput('files', [
      { id: 'f1', mime: 'image/jpeg', size: 2048, sha256: 'x', available: true, original_name: 'flood.jpg', representation: 'original' },
    ]);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-command-original')).toHaveLength(1);
    const buttons = Array.from(el.querySelectorAll('button')).map((b) => b.textContent!.trim());
    expect(buttons).toContain('Open original flood.jpg (full report)');
    expect(el.textContent).toContain('flood.jpg · JPEG image · 2 KB');
  });
  it('words a closure proposal', () => {
    const c: CommandClosure = {
      outcome: 'resolved',
      summary: 'Synthetic: road cleared.',
      people: 4,
      evidence_ids: [],
      exception: '',
      handoff_required: false,
      no_handoff_reason: 'Handled by the team on site.',
      followup_owner_person_id: null,
      followup: '',
      response_revision: 2,
      proposed_by_user_id: 'u',
      proposed_at: '2026-11-17T02:00:00Z',
    };
    const f = TestBed.createComponent(CommandClosureSummary);
    f.componentRef.setInput('value', c);
    f.detectChanges();
    const t = Array.from((f.nativeElement as HTMLElement).querySelectorAll('dl > div'))
      .map((d) => d.querySelector('dt')!.textContent + ' ' + d.querySelector('dd')!.textContent)
      .join(' · ')
      .replace(/\s+/g, ' ');
    expect(t).toContain('Outcome Resolved');
    expect(t).toContain('Files attached to the closure None');
    expect(t).toContain('Handed to another office No · Handled by the team on site.');
    expect(t).not.toMatch(/[{}"]|handoff_required/);
  });
  it('J5 (edge check, 25 Dec 2026): a position far from Milagros is pointed out beside its boxes, and never refused', () => {
    const f = TestBed.createComponent(CommandFieldsEditor);
    const say = (lat: number | null, lng: number | null) => {
      f.componentRef.setInput('value', { ...fields, location: { ...fields.location, lat, lng } });
      f.detectChanges();
      return (f.nativeElement as HTMLElement).querySelector('p.note.warn')?.textContent ?? '';
    };
    expect(say(null, null)).toBe('');
    expect(say(12.2, 123.49)).toBe('');
    expect(say(12.2, null)).toBe('');
    expect(say(14.5995, 120.9842)).toBe(
      'This position is outside Milagros. Check the numbers, or leave them if the report is about another place.',
    );
    expect(say(123.49, 12.2)).toContain('Latitude and longitude look swapped.');
  });
  it('K3 (edge check, 25 Dec 2026): what a resident wrote keeps its lines', () => {
    const f = TestBed.createComponent(CommandFieldsSummary);
    f.componentRef.setInput('value', { ...fields, description: 'Water at the knee.\nTwo elders upstairs.' });
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('dd.said')!.textContent).toBe('Water at the knee.\nTwo elders upstairs.');
  });
});

// DR-17 (Sakuna data review, 24 Dec 2026): queue rows show people and how long each report has waited. Sample data only.
describe('DR-17: people and waiting time on a queue row', () => {
  it('names people and households, and nothing when the report gives neither', () => {
    expect(queuePeople({ people: 4, households: 1 })).toBe('4 people · 1 household');
    expect(queuePeople({ people: 1, households: null })).toBe('1 person');
    expect(queuePeople({ people: null, households: 2 })).toBe('2 households');
    expect(queuePeople({ people: null, households: null })).toBe('');
  });

  it('counts the wait from arrival while it waits for review, from validation while it waits for a team, and stops once a team is on it', () => {
    const now = Date.parse('2026-12-24T10:00:00Z');
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    expect(queueWaiting({ phase: 'received', created_at: at(23) }, now)).toEqual({ text: 'waiting 23 min', minutes: 23 });
    expect(queueWaiting({ phase: 'received', created_at: at(0) }, now)!.text).toBe('waiting under a minute');
    expect(queueWaiting({ phase: 'received', created_at: at(80) }, now)!.text).toBe('waiting 1 h 20 min');
    expect(queueWaiting({ phase: 'received', created_at: at(5 * 60 + 10) }, now)!.text).toBe('waiting 5 h');
    expect(queueWaiting({ phase: 'received', created_at: at(3 * 24 * 60) }, now)!.text).toBe('waiting 3 days');
    expect(queueWaiting({ phase: 'validated', created_at: at(120), triage: { recorded_at: at(15) } }, now)!.text).toBe('waiting 15 min');
    expect(queueWaiting({ phase: 'dispatched', created_at: at(120) }, now)).toBeNull();
  });
  it('CMD-3 (25 Dec 2026): a team that was sent and has posted nothing shows since when', () => {
    const now = Date.parse('2026-12-24T10:00:00Z');
    const line = (phase: string, min: number) => {
      const at = new Date(now - min * 60_000).toISOString();
      return { phase, message: '', occurred_at: at, recorded_at: at } as never;
    };
    const wait = (phase: string, ...public_updates: never[]) =>
      queueWaiting({ phase, created_at: '2026-12-24T01:00:00Z', public_updates }, now);
    const sent = [line('received', 90), line('validated', 60), line('dispatched', 40)];
    expect(wait('dispatched', ...sent)).toEqual({ text: 'sent 40 min ago, no update yet', minutes: 40 });
    // A handover asked for meanwhile is no update of the team; a team called back and sent again counts from the second time.
    expect(wait('dispatched', ...sent, line('dispatched', 5))!.minutes).toBe(40);
    expect(wait('dispatched', ...sent, line('validated', 20), line('dispatched', 3))!.text).toBe('sent 3 min ago, no update yet');
    // Without that line nothing is said, nor once the team posted something.
    expect(wait('dispatched')).toBeNull();
    expect(wait('dispatched', line('validated', 60))).toBeNull();
    expect(wait('responding', ...sent, line('responding', 10))).toBeNull();
  });
  it('CMD-6 (25 Dec 2026): the team updates count from the last time a team was sent, as the server counts them', () => {
    const line = (phase: string, kind?: string) =>
      ({ phase, message: '', occurred_at: '', recorded_at: '', ...(kind ? { kind } : {}) }) as never;
    const first = [line('received'), line('dispatched'), line('responding', 'en_route'), line('responding', 'arrived')];
    expect(sinceDispatch({ public_updates: first })).toEqual(['en_route', 'arrived']);
    // Closed, reopened and a team sent again: nothing was posted yet. A line of a handover names no kind.
    const again = [...first, line('closed'), line('received'), line('dispatched')];
    expect(sinceDispatch({ public_updates: again })).toEqual([]);
    expect(sinceDispatch({ public_updates: [...again, line('responding'), line('responding', 'en_route')] })).toEqual(['en_route']);
    expect(sinceDispatch({})).toEqual([]);
  });
});
