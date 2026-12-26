import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { fakeBackend } from '../../testing/fake-api';
import { STAFF_ME } from '../../testing/staff-me.fixtures';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { AccessTabs } from './access-tabs';

/**
 * B18 (26 Dec 2026): one name for one thing. The three pages were "Staff permissions", "Office access" and "Emergency
 * contacts" in this row, and "What they can do", "Offices" and "Emergency contacts" on the person's own page.
 */
describe('the tabs of Access control', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    sessionStorage.clear();
  });

  /** The tabs' place on Permissions, for someone who has only these pages of Access control. */
  async function row(items: Record<string, string[]>, ...subs: string[]): Promise<HTMLElement> {
    const entry = STAFF_ME.sa.sidebar.find((t) => t.key === 'access')!;
    const me = {
      ...STAFF_ME.editor1,
      person: { ...STAFF_ME.editor1.person, superAdmin: false, tabs: { access: { subs, items } } },
      sidebar: [{ ...entry, subs: entry.subs.filter((s) => subs.includes(s.slug)) }],
    };
    api.on((c) => (c.path === '/staff/me' ? { status: 200, body: me } : undefined), true);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    await TestBed.inject(AccessService).signInWithPassword('editor1@milagros-admin.test', 'demo');
    const f = TestBed.createComponent(AccessTabs);
    f.componentRef.setInput('section', 'permissions');
    f.detectChanges();
    return f.nativeElement;
  }

  it('have the names the same pages have on a person’s own page', async () => {
    const el = await row({ Permissions: ['View'] }, 'permissions');
    expect([...el.querySelectorAll('nav a')].map((a) => a.textContent!.trim())).toEqual([
      'What they can do',
      'Offices',
      'Emergency contacts',
    ]);
  });

  it('are left out, with their row, for someone who opens these pages from a person on Admin users', async () => {
    const el = await row({ 'Admin users': ['View'], Permissions: ['View'] }, 'admin-users', 'permissions');
    // Nothing at all may stand in it, not even a space: styles.css takes an empty row away (W3).
    expect([el.childElementCount, el.textContent]).toEqual([0, '']);
  });
});
