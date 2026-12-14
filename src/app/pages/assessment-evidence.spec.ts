import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from '../core/access';
import { AssessmentEvidence, AssessmentReviewStore } from '../core/assessment-review';
import { until } from '../../testing/until';
import { AssessmentEvidenceView } from './assessment-evidence';

// Tester (14 Dec 2026): "when opening ... any other image please just have a pop up, dont open another tab". Local
// (sample-data) evidence: an image opens in the pop-up; a PDF still opens its local bytes in a new tab.
const person: Person = { id: 'staff', name: 'Synthetic staff', role: 'Test', superAdmin: false, scope: 'lgu', tabs: {} };
const evidence = (type: string, name: string): AssessmentEvidence => ({ id: 'ev-1', name, type, size: 2048, source: 'Synthetic upload' });

async function setup(e: AssessmentEvidence) {
  const store = { evidenceAvailable: () => true, media: new Map([['ev-1', { file: null, url: 'blob:http://localhost/local-evidence' }]]) };
  TestBed.configureTestingModule({
    imports: [AssessmentEvidenceView],
    providers: [
      { provide: AssessmentReviewStore, useValue: store },
      { provide: AccessService, useValue: { current: signal(person), signedIn: signal(person) } },
    ],
  });
  const f = TestBed.createComponent(AssessmentEvidenceView);
  f.componentRef.setInput('evidence', e);
  f.componentRef.setInput('context', 'Review');
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, dialog: () => el.querySelector<HTMLElement>('[role="dialog"]') };
}

describe('AssessmentEvidenceView opens an image in a pop-up, not a new tab (tester, 14 Dec 2026)', () => {
  afterEach(() => (document.documentElement.style.overflow = ''));

  it('opens the image in the pop-up and keeps its URL when the pop-up closes (the store owns it)', async () => {
    const revoke = vi.fn();
    const before = URL.revokeObjectURL;
    Object.assign(URL, { revokeObjectURL: revoke });
    try {
      const { f, el, dialog } = await setup(evidence('image/jpeg', 'synthetic.jpg'));
      expect(el.querySelector('a[target="_blank"]')).toBeNull();
      const open = Array.from(el.querySelectorAll('button')).find((b) => b.textContent!.includes('Open synthetic.jpg (Review)'))!;
      open.click();
      await until(
        () => !!dialog()?.querySelector('img'),
        () => f.detectChanges(),
      );
      expect(dialog()!.querySelector('img')!.getAttribute('src')).toBe('blob:http://localhost/local-evidence');
      expect(dialog()!.querySelector('h2')!.textContent).toBe('synthetic.jpg');
      expect(dialog()!.textContent).toContain('Review · JPEG image');
      dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await until(
        () => !dialog(),
        () => f.detectChanges(),
      );
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      Object.assign(URL, { revokeObjectURL: before });
    }
  });

  it('still opens a PDF’s local bytes in a new tab', async () => {
    const { el, dialog } = await setup(evidence('application/pdf', 'synthetic.pdf'));
    const a = el.querySelector<HTMLAnchorElement>('a[target="_blank"]')!;
    expect(a.textContent).toContain('Open synthetic.pdf (Review)');
    expect(a.rel).toBe('noopener noreferrer');
    expect(dialog()).toBeNull();
  });
});
