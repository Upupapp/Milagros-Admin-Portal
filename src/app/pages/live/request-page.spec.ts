import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { FilesApi, FileMeta } from '../../core/files-api';
import { RequestDetail, ServicesApi } from '../../core/services-api';
import { until } from '../../../testing/until';
import { LiveRequestPage } from './request-page';

const IMG = 'b0000000-0000-4000-8000-000000000001';
const PDF = 'b0000000-0000-4000-8000-000000000002';
const META: Record<string, FileMeta> = {
  [IMG]: { id: IMG, purpose: 'requirement', mime: 'image/jpeg', size: 40_960, original_name: 'Synthetic sample ID.jpg' },
  [PDF]: { id: PDF, purpose: 'requirement', mime: 'application/pdf', size: 2_048, original_name: 'Synthetic indigency.pdf' },
};
const person: Person = { id: 'mswdo2', name: 'MSWDO Staff 2', role: 'MSWDO staff', superAdmin: false, scope: ['Tawad'], tabs: { tulong: { subs: ['applications'], items: { 'Financial AICS': ['View', 'Process', 'Approve'] } } } };
const step = (label: string, action: string, to: string) => ({ label, action, to, danger: false, allowed: true, blocked: '' });
const detail = (status = 'Under Verification', version = 3) => ({
  id: 'request-files', reference_no: 'AR-2026-0099', kind: 'tulong', service_key: 'tulong_financial', item: 'Financial AICS', type_name: 'Financial AICS',
  applicant_name: 'Synthetic Resident', barangay: 'Tawad', status, stage: 1, submitted_at: '2026-11-09T01:00:00Z', source: 'Mobile App', handled_by: 'municipal',
  claimed_by_user_id: null, claimed_by_name: null, open_flags: 0, requires_payment: false, paid: false, appeal_state: null, can_work: true, version,
  answers: [], history: [], missing_actions: [], wrong_level: false, appeal: null, release: null, rejection: null,
  payment: { required: false, fee: 'Free', needs_fee: false, paid: false, method: null, reference: null },
  requirements: [
    { label: 'One (1) valid government-issued ID', mandatory: true, received: true, flag: null, file_ids: [IMG] },
    { label: 'Barangay Certificate of Indigency', mandatory: true, received: true, flag: null, file_ids: [PDF] },
    { label: 'Brief interview / social case study', mandatory: true, received: false, flag: null, file_ids: [] },
  ],
  steps: status === 'Approved' ? [] : [step('Approve', 'Approve', 'Approved')],
}) as unknown as RequestDetail;

function setup() {
  const services = { request: vi.fn().mockResolvedValue(detail()), transition: vi.fn().mockResolvedValue(detail('Approved', 4)) };
  const files = { sample: false, meta: vi.fn(async (id: string) => META[id]), bytes: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ tab: 'tulong', id: 'request-files' })) } },
      { provide: ServicesApi, useValue: services },
      { provide: FilesApi, useValue: files },
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://fixture.test/api/v1' } },
    ],
  });
  const fixture = TestBed.createComponent(LiveRequestPage);
  const el = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, el, tick, button, services, files };
}

describe('live request page attachments (P2-TUL-02)', () => {
  it('shows the resident\'s files under each requirement on the Requirements panel only', async () => {
    const { el, tick, button, files } = setup();
    await until(() => !!button('Requirements'), tick);
    expect(files.meta).not.toHaveBeenCalled();
    button('Requirements')!.click();
    await until(() => el.textContent!.includes('Synthetic indigency.pdf'), tick);
    expect(el.textContent).toContain('Synthetic sample ID.jpg');
    expect(el.textContent).toContain('JPEG image · 40 KB');
    expect(el.textContent).toContain('PDF · 2 KB');
    expect(el.textContent).toContain('No file uploaded for this requirement.');
    expect(el.textContent).toContain('Open each file the resident uploaded before you tick it as received.');
    expect(button('Preview')).toBeTruthy();
    expect(button('Open PDF')).toBeTruthy();
    expect(files.bytes).not.toHaveBeenCalled();
  });

  it('still approves the request', async () => {
    const { el, tick, button, services } = setup();
    await until(() => !!button('Approve'), tick);
    button('Approve')!.click();
    tick();
    // FE-13: the approval waits for its confirmation dialog; clearing the suggested remark sends none.
    await until(() => !!el.querySelector('[role=dialog]'), tick);
    expect(services.transition).not.toHaveBeenCalled();
    const box = el.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
    box.value = '';
    box.dispatchEvent(new Event('input'));
    tick();
    el.querySelector<HTMLButtonElement>('[role=dialog] button.go')!.click();
    await until(() => el.textContent!.includes('Approve done.') && !el.querySelector('[role=dialog]'), tick);
    expect(services.transition).toHaveBeenCalledWith('request-files', { to: 'Approved', version: 3 }, expect.any(Function));
  });
});
