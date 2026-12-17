import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessService, Person } from '../core/access';
import { OriginalFile } from '../core/original-viewer';
import { until } from '../../testing/until';
import { ImageViewer, showsPdf } from './image-viewer';

// Tester (14 Dec 2026): "when opening the closure image or any other image please just have a pop up, dont open another
// tab". The pop-up itself; its callers (command and damage originals) are covered next to them.
const person = (id = 'staff'): Person => ({ id, name: 'Synthetic staff', role: 'Test', superAdmin: false, scope: 'lgu', tabs: {} });
const png = (): OriginalFile => ({ mime: 'image/png', name: 'synthetic.png', bytes: new TextEncoder().encode('SYNTHETIC PNG').buffer });

@Component({
  imports: [ImageViewer],
  template: `
    <button id="opener" type="button">Open</button>
    @if (open()) {
      <app-image-viewer
        [name]="name()"
        [detail]="detail()"
        [file]="file()"
        [src]="src()"
        [mime]="mime()"
        [problem]="problem()"
        [download]="download()"
        [tab]="tab()"
        [opener]="opener"
        (closed)="onClosed()"
        (openTab)="tabbed = tabbed + 1"
      />
    }
  `,
})
class Host {
  readonly open = signal(true);
  readonly name = signal('synthetic.png');
  readonly detail = signal('Closure proof · PNG image · 13 B');
  readonly file = signal<OriginalFile | null>(png());
  readonly src = signal<string | null>(null);
  readonly mime = signal('');
  readonly problem = signal('');
  readonly download = signal(true);
  readonly tab = signal(false);
  opener: HTMLElement | null = null;
  closed = 0;
  tabbed = 0;
  onClosed() {
    this.closed++;
    this.open.set(false);
  }
}

async function setup(change?: (h: Host) => void) {
  const current = signal(person()),
    signedIn = signal<Person | null>(person());
  TestBed.configureTestingModule({ imports: [Host], providers: [{ provide: AccessService, useValue: { current, signedIn } }] });
  const f = TestBed.createComponent(Host);
  const host = f.componentInstance,
    el = f.nativeElement as HTMLElement;
  host.opener = el.querySelector<HTMLElement>('#opener');
  change?.(host);
  const dialog = () => el.querySelector<HTMLElement>('[role="dialog"]');
  const shown = () => !!dialog()?.querySelector(host.file() || host.src() ? 'img, a[download]' : '[role="status"], [role="alert"]');
  await until(shown, () => f.detectChanges());
  return { f, host, el, dialog, current, signedIn };
}

describe('ImageViewer shows an image in a pop-up on the page (tester, 14 Dec 2026)', () => {
  const blobUrls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let made: Blob[];
  beforeEach(() => {
    made = [];
    let n = 0;
    Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => {
        made.push(b);
        return 'blob:http://localhost/synthetic-' + ++n;
      }),
      revokeObjectURL: vi.fn(),
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(URL, { createObjectURL: blobUrls.create, revokeObjectURL: blobUrls.revoke });
    document.documentElement.style.overflow = '';
  });

  it('is a modal dialog named by the file, with focus on Close, and shows the checked bytes fitted to the screen', async () => {
    const { dialog } = await setup();
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toBe('synthetic.png');
    expect(document.getElementById(d.getAttribute('aria-describedby')!)!.textContent).toBe('Closure proof · PNG image · 13 B');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
    const img = d.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('blob:http://localhost/synthetic-1');
    expect(img.getAttribute('alt')).toBe('synthetic.png (Closure proof · PNG image · 13 B)');
    expect(made[0].type).toBe('image/png');
    expect(made[0].size).toBe(13);
  });

  it('offers Download of the same bytes under the file’s name, with no folder in it', async () => {
    const { dialog } = await setup((h) => h.file.set({ ...png(), name: 'a/b\\synthetic.png' }));
    const a = dialog()!.querySelector<HTMLAnchorElement>('a[download]')!;
    expect(a.textContent!.trim()).toBe('Download');
    expect(a.getAttribute('href')).toBe('blob:http://localhost/synthetic-1');
    expect(a.download).toBe('a_b_synthetic.png');
  });

  it('says it is checking the file until the bytes arrive, with no Download yet', async () => {
    const { f, host, dialog } = await setup((h) => h.file.set(null));
    expect(dialog()!.querySelector('[role="status"]')!.textContent).toContain('Checking the file');
    expect(dialog()!.querySelector('a[download]')).toBeNull();
    expect(dialog()!.querySelector('img')).toBeNull();
    host.file.set(png());
    await until(
      () => !!dialog()!.querySelector('img'),
      () => f.detectChanges(),
    );
  });

  it('says why the file cannot be shown, as an alert', async () => {
    const { dialog } = await setup((h) => {
      h.file.set(null);
      h.problem.set('This file doesn’t match its saved details.');
    });
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain('This file doesn’t match its saved details.');
    expect(dialog()!.querySelector('img')).toBeNull();
  });

  for (const how of ['Escape', 'Close', 'backdrop'] as const)
    it('closes on ' + how + ', revokes its object URL, lets the page scroll again and gives focus back to the opener', async () => {
      const { f, host, el, dialog } = await setup();
      expect(document.documentElement.style.overflow).toBe('hidden');
      if (how === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      else if (how === 'Close') el.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      else el.querySelector<HTMLElement>('.scrim')!.click();
      await until(
        () => !dialog(),
        () => f.detectChanges(),
      );
      expect(host.closed).toBe(1);
      expect(dialog()).toBeNull();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic-1');
      expect(document.documentElement.style.overflow).toBe('');
      expect(document.activeElement?.id).toBe('opener');
    });

  it('keeps Tab inside the dialog', async () => {
    const { dialog } = await setup();
    const [download, close] = Array.from(dialog()!.querySelectorAll<HTMLElement>('a[href], button'));
    close.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(download);
    download.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(close);
  });

  for (const change of ['sign-out', 'a change of access'] as const)
    it('closes and revokes its object URL at once on ' + change, async () => {
      const { f, host, dialog, current, signedIn } = await setup();
      if (change === 'sign-out') signedIn.set(null);
      else current.set(person('other-staff'));
      await until(
        () => !dialog(),
        () => f.detectChanges(),
      );
      expect(host.closed).toBe(1);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic-1');
    });

  it('revokes the old object URL when it is given another file', async () => {
    const { f, host, dialog } = await setup();
    host.file.set({ ...png(), name: 'second.png' });
    await until(
      () => dialog()!.querySelector('img')?.getAttribute('src') === 'blob:http://localhost/synthetic-2',
      () => f.detectChanges(),
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/synthetic-1');
  });

  it('shows a URL the page keeps (sample data) without making or revoking one', async () => {
    const { f, dialog } = await setup((h) => {
      h.file.set(null);
      h.src.set('blob:http://localhost/kept-by-the-page');
      h.mime.set('image/jpeg');
    });
    expect(dialog()!.querySelector('img')!.getAttribute('src')).toBe('blob:http://localhost/kept-by-the-page');
    f.destroy();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('knows which browsers can show a PDF in a page', () => {
    const nav = (pdfViewerEnabled: boolean, userAgent: string, maxTouchPoints = 0) => ({ pdfViewerEnabled, userAgent, maxTouchPoints });
    expect(showsPdf(nav(true, 'Windows NT 10.0'))).toBe(true);
    expect(showsPdf(nav(false, 'Android 14'))).toBe(false);
    expect(showsPdf(nav(true, 'iPhone; CPU iPhone OS 18'))).toBe(false);
    expect(showsPdf(nav(true, 'Macintosh; Intel Mac OS X', 5))).toBe(false);
    expect(showsPdf(nav(true, 'Macintosh; Intel Mac OS X'))).toBe(true);
  });

  it('sends a PDF to its own tab on a press when the page allows it', async () => {
    const { host, dialog } = await setup((h) => {
      h.file.set({ ...png(), mime: 'application/pdf', name: 'synthetic.pdf' });
      h.tab.set(true);
    });
    expect(dialog()!.querySelector('img')).toBeNull();
    expect(dialog()!.textContent).toContain('This PDF opens in its own tab.');
    Array.from(dialog()!.querySelectorAll('button'))
      .find((b) => b.textContent!.includes('Open PDF in a new tab'))!
      .click();
    expect(host.tabbed).toBe(1);
  });

  it('offers any other type as a download only', async () => {
    const { dialog } = await setup((h) => h.file.set({ ...png(), mime: 'text/csv', name: 'synthetic.csv' }));
    expect(dialog()!.textContent).toContain('This file type cannot be shown here. Download it to open it.');
    expect(dialog()!.querySelector('a[download]')).not.toBeNull();
    expect(dialog()!.querySelector('img')).toBeNull();
    expect(dialog()!.textContent).not.toContain('Open PDF');
  });
});
