import { TestBed } from '@angular/core/testing';
import type { CoordinationAudit, CoordinationHistory } from '../../core/coordination-api';
import { ContactTimeline } from './contact-timeline';

/** A saved version of the Tawad desk whose private location is `where`. */
function version(v: number, where: string): CoordinationHistory {
  return {
    id: 'h' + v,
    version: v,
    created_at: '2026-12-17T00:00:00Z',
    updated_at: '2026-12-17T00:00:00Z',
    contact_id: 'c1',
    action: 'edit',
    actor_user_id: 'u1',
    recorded_at: '2026-12-17T00:00:00Z',
    reason: null,
    snapshot: {
      id: 'c1',
      version: v,
      created_at: '2026-12-17T00:00:00Z',
      updated_at: '2026-12-17T00:00:00Z',
      state: { data: { name: 'Tawad evacuation desk', private_location: where } },
      verification_current: false,
      publication_current: false,
      server_time: '2026-12-17T00:00:00Z',
    } as unknown as CoordinationHistory['snapshot'],
  };
}
const edit = (id: string, at: string, v: number): CoordinationAudit => ({
  id,
  at,
  actor_user_id: 'u1',
  acting_person_id: 'p1',
  actor_name: 'Super Admin',
  action: 'coordination_contact.edit',
  revision: { version: v },
});

describe('Emergency contacts history: a read that failed', () => {
  it('says so and offers Try again, and never reads as an empty history', async () => {
    const f = TestBed.createComponent(ContactTimeline);
    const el = f.nativeElement as HTMLElement;
    const shows = async (failed: boolean, busy: boolean) => {
      f.componentRef.setInput('failed', failed);
      f.componentRef.setInput('busy', busy);
      f.detectChanges();
      await f.whenStable();
      return el.textContent!.replace(/\s+/g, ' ').trim();
    };
    expect(await shows(false, false)).toBe('Nothing recorded yet.');
    expect(await shows(true, false)).toContain('The history could not be read.');
    expect(el.textContent).not.toContain('Nothing recorded yet.');
    let again = 0;
    f.componentInstance.retry.subscribe(() => again++);
    el.querySelector('button')!.click();
    expect(again).toBe(1);
    // While it reads again, only that is said.
    expect(await shows(true, true)).toBe('Reading the history…');
  });
});

describe('Emergency contacts history: Put back', () => {
  it('offers Put back only on the newest change of a field', async () => {
    const f = TestBed.createComponent(ContactTimeline);
    f.componentRef.setInput('versions', [
      version(1, 'Covered court'),
      version(2, 'Barangay Hall'),
      version(3, 'Barangay Hall, MDRRMO desk'),
    ]);
    f.componentRef.setInput('entries', [edit('a1', '2026-12-16T01:00:00Z', 2), edit('a2', '2026-12-17T04:00:00Z', 3)]);
    f.componentRef.setInput('canPutBack', true);
    f.detectChanges();
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const changes = Array.from(el.querySelectorAll('.change'));
    expect(changes.length).toBe(2);
    expect(changes[0].textContent).toContain('Barangay Hall, MDRRMO desk');
    expect(changes[0].querySelector('button')?.textContent?.trim()).toBe('Put back the old value');
    // The older change was changed again since, so it has no Put back.
    expect(changes[1].textContent).toContain('Covered court');
    expect(changes[1].querySelector('button')).toBeNull();
    let sent: unknown = null;
    f.componentInstance.putBack.subscribe((e) => (sent = e.changes.map((c) => [c.key, c.from])));
    changes[0].querySelector<HTMLButtonElement>('button')!.click();
    expect(sent).toEqual([['private_location', 'Barangay Hall']]);
  });
});
