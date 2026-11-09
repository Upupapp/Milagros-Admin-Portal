import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { PageData } from '../core/page-data';
import { pageFor } from '../core/pages';
import { until } from '../../testing/until';

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('sample request page: requirement files', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('shows a synthetic placeholder file under each requirement, and fetches nothing', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('no network in sample mode')));
    vi.stubGlobal('fetch', fetch);
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    TestBed.inject(AccessService).signIn('sa');
    const page = pageFor('dokyu', 'request-queue')!;
    const ref = page.cols!.findIndex((c) => c.key === 'ref');
    const id = String(TestBed.inject(PageData).rows('dokyu', 'request-queue')[0]!.cells[ref]);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/requests/dokyu/' + id);
    const body = harness.routeNativeElement!.ownerDocument.body;
    const tab = () =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('[role=tab]')).find((b) =>
        text(b).startsWith('Requirements'),
      );
    await until(
      () => !!tab(),
      () => harness.detectChanges(),
    );
    // Not on the details panel.
    expect(body.querySelector('app-request-files')).toBeNull();

    tab()!.click();
    harness.detectChanges();
    const labels = Array.from(body.querySelectorAll('.req label span')).map(text);
    expect(labels.length).toBeGreaterThan(0);
    await until(
      () => body.querySelectorAll('app-request-files .file').length === labels.length,
      () => harness.detectChanges(),
    );
    const lists = Array.from(body.querySelectorAll('app-request-files ul.files'));
    expect(lists.map((l) => l.getAttribute('aria-label'))).toEqual(
      labels.map((l) => 'Files uploaded for ' + l),
    );
    for (const list of body.querySelectorAll('app-request-files')) {
      expect(text(list)).toContain('Sample data');
      expect(text(list)).toContain('a synthetic placeholder with no file to open');
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
