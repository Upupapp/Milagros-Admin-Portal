import { TestBed } from '@angular/core/testing';
import { CommandClosure, CommandFields } from '../../core/command-api';
import { CommandClosureSummary, CommandFieldsSummary } from './command-fields';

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
    expect(t).toContain('Reported urgency Moderate');
    expect(t).toContain('People / households 4 / Not recorded');
    expect(t).toContain('Near the SAMPLE chapel (typed by the reporter, not confirmed)');
    expect(t).toContain('Evidence files 1');
    expect(t).not.toMatch(/[{}"]|reported_urgency|moderate\b/);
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
    expect(t).toContain('Handed to another office No · Handled by the team on site.');
    expect(t).not.toMatch(/[{}"]|handoff_required/);
  });
});
