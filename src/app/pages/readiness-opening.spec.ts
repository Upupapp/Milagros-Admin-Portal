import { TestBed } from '@angular/core/testing';
import { ReadinessOpeningPage } from './readiness-opening';

function completed(page: ReadinessOpeningPage) {
  const f = structuredClone(page.form());
  Object.assign(f, {
    source: 'Generated sourced report',
    source_revision: 'r1',
    evidence_ref: 'Generated evidence',
    evidence_revision: 'e1',
    effective: '2026-10-17T12:00',
    centre_limit: '10',
    ready: 'yes',
    remaining_present: '0',
    remaining_reserved: '0',
    basis_reviewed: true,
    non_overlap: true,
    opening_source: 'All generated canonical records reconciled',
  });
  f.rooms = f.rooms.map((r) => ({ ...r, limit: '5', ready: 'yes', accessible: 'yes', medical: 'no', assisted: 'yes' }));
  page.form.set(f);
}

describe('readiness approval preview boundaries', () => {
  it('allows manager preparation but requires the explicitly assigned MDRRMO decision', () => {
    const page = new ReadinessOpeningPage();
    completed(page);
    page.review();
    page.submit();
    expect(page.proposal()?.status).toBe('submitted');
    expect(page.approvalAllowed()).toBe(false);
    page.approve();
    expect(page.proposal()?.status).toBe('submitted');
    page.chooseAssignment('mdrrmo');
    expect(page.approvalAllowed()).toBe(true);
    page.approve();
    expect(page.proposal()?.status).toBe('approved');
    expect(page.operationalExecutionAvailable).toBe(false);
  });
  it('invalidates approval applicability after material or source-basis changes', () => {
    const page = new ReadinessOpeningPage();
    completed(page);
    page.review();
    page.submit();
    page.chooseAssignment('mdrrmo');
    page.approve();
    page.set('source_revision', 'r2');
    expect(page.proposalCurrent()).toBe(false);
    page.review();
    page.submit();
    expect(page.proposal()?.approved_by).toBeNull();
    page.compare();
    expect(page.approvalAllowed()).toBe(false);
    page.adopt();
    expect(page.proposalCurrent()).toBe(false);
    expect(page.form().basis_reviewed).toBe(false);
    expect(page.form().source_revision).toBe('r2');
  });
  it('permits the same explicitly designated MDRRMO actor to prepare and decide without inventing a two-person rule', () => {
    const page = new ReadinessOpeningPage();
    page.chooseAssignment('mdrrmo');
    completed(page);
    page.review();
    page.submit();
    expect(page.approvalAllowed()).toBe(true);
    page.decisionReason.set('Recheck generated source');
    page.returnForChanges();
    expect(page.proposal()?.status).toBe('changes_requested');
    page.set('source_revision', 'r2');
    page.review();
    page.submit();
    expect(page.proposal()?.material_revision).toBe(2);
    expect(page.proposal()?.status).toBe('submitted');
  });
  it('redacts private input after assignment loss and keeps unknown recovery unresolved', () => {
    const page = new ReadinessOpeningPage();
    completed(page);
    page.review();
    page.submit();
    page.chooseAssignment('unassigned');
    expect(page.form().source).toBe('');
    expect(page.proposal()).toBeNull();
    expect(page.canPrepare()).toBe(false);
    page.chooseScenario('recovery');
    page.checkRecovery();
    expect(page.notice()).toContain('remains unresolved');
    expect(page.canApprove()).toBe(false);
  });
  it('renders labelled unknown values and the explicit approval boundary', async () => {
    TestBed.configureTestingModule({ imports: [ReadinessOpeningPage] });
    const fixture = TestBed.createComponent(ReadinessOpeningPage);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('designated MDRRMO approval');
    expect(root.querySelector<HTMLInputElement>('input[placeholder="Unknown"]')?.value).toBe('');
    fixture.componentInstance.chooseScenario('denied');
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Generated member A');
  });
});
