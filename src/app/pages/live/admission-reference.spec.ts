import { TestBed } from '@angular/core/testing';
import { until } from '../../../testing/until';
import { AdmissionReference } from './admission-reference';

// Live test E2.26 (24 Dec 2026): the arrival's reference was shown nowhere, and the transfer's only in a read-only box.
describe('admission reference with a Copy button', () => {
  const ref = 'ARRIVAL:00000000-0000-4000-8000-000000000001';
  function render(reference = ref) {
    TestBed.configureTestingModule({ imports: [AdmissionReference] });
    const f = TestBed.createComponent(AdmissionReference);
    f.componentRef.setInput('reference', reference);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    return { f, el, text: () => el.textContent!.replace(/\s+/g, ' '), button: () => el.querySelector('button')! };
  }
  const clipboard = (writeText: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  afterEach(() => Reflect.deleteProperty(navigator, 'clipboard'));
  it('shows the reference plainly and copies it in one press', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    const { f, el, text, button } = render();
    expect(el.querySelector('.value')!.textContent).toBe(ref);
    expect(text()).toContain('Admission reference');
    expect(text()).toContain('“Passengers and center admission”');
    expect(button().textContent!.trim()).toBe('Copy');
    button().click();
    await until(
      () => text().includes('Copied. Paste it in the incident’s admission step.'),
      () => f.detectChanges(),
    );
    expect(writeText).toHaveBeenCalledWith(ref);
    expect(button().textContent!.trim()).toBe('Copied');
    // A new reference starts without the old message.
    f.componentRef.setInput('reference', 'TRANSFER:00000000-0000-4000-8000-000000000002');
    f.detectChanges();
    expect(button().textContent!.trim()).toBe('Copy');
    expect(text()).not.toContain('Copied.');
  });
  it('when the browser refuses, selects the reference and says to press Ctrl+C', async () => {
    clipboard(vi.fn().mockRejectedValue(Error('Denied')));
    const { f, el, text, button } = render();
    // A selection needs the reference in the page.
    const attached = el.isConnected;
    if (!attached) document.body.appendChild(el);
    button().click();
    await until(
      () => text().includes('press Ctrl+C'),
      () => f.detectChanges(),
    );
    expect(window.getSelection()!.toString()).toBe(ref);
    if (!attached) el.remove();
  });
});
