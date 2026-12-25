import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AccessService, Person } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiClient } from '../../core/api-client';
import { until } from '../../../testing/until';
import { RecordHistoryPage, changedFields, valueWords } from './record-history';

describe('Record history: what a change did, field by field (owner, 18 Dec 2026)', () => {
  it('shows only the fields whose value changed, in words, without bookkeeping fields', () => {
    const out = changedFields({
      before: { name: 'Old desk', version: 3, updated_at: '2026-12-17T01:00:00Z', role: 'Content editor' },
      after: { name: 'New desk', version: 4, updated_at: '2026-12-18T01:00:00Z', role: 'Content editor' },
    });
    expect(out).toEqual([{ label: 'Name', before: 'Old desk', after: 'New desk', note: undefined }]);
  });
  it('reads access as section names and lists as words', () => {
    expect(valueWords('tabs', { sakuna: { subs: [], items: {} } })).toBe('Sakuna');
    expect(valueWords('scope', ['Tawad', 'Bara'])).toBe('Tawad, Bara');
    expect(valueWords('disabled', true)).toBe('Yes');
    expect(valueWords('note', null)).toBe('—');
  });
  it('says which sections changed inside when the section list reads the same', () => {
    const out = changedFields({
      before: { tabs: { sakuna: { subs: ['a'], items: {} }, support: { subs: [], items: {} } } },
      after: { tabs: { sakuna: { subs: ['a', 'b'], items: {} }, support: { subs: [], items: {} } } },
    });
    expect(out[0].label).toBe('What they can do');
    expect(out[0].note).toBe('Pages or actions changed in Sakuna');
  });
  it('words the whole LGU and office fills', () => {
    expect(valueWords('scope', 'lgu')).toBe('Whole LGU');
    expect(valueWords('office_access', [{}, {}])).toBe('Set in 2 Sakuna sections');
  });
  it('names the app screen a banner opens, and keeps a web address', () => {
    expect(changedFields({ before: { link: null, alt: 'x' }, after: { link: 'milagros://dokyu', alt: 'x' } })[0]).toMatchObject({
      label: 'When tapped',
      after: 'Dokyu',
    });
    expect(valueWords('link', 'https://example.test/')).toBe('https://example.test/');
  });
  it('tells an app content edit field by field, and a picture as added, changed or taken off (content-21)', () => {
    expect(
      changedFields({
        before: { live: { line_a: 'Hamos', line_b: 'po', photo_file_id: 'f1' }, status: 'Live', sort: 0 },
        after: { live: { line_a: 'Tuloy', line_b: 'po', photo_file_id: null }, status: 'Live', sort: 1 },
      }).map((c) => c.label + ': ' + (c.note ?? c.before + ' → ' + c.after)),
    ).toEqual(['First line: Hamos → Tuloy', 'Picture: Taken off', 'Order: 1 → 2']);
    // An older entry kept no copy from before the edit: only what each field became.
    expect(changedFields({ before: { draft: null }, after: { draft: { line_a: 'Tuloy' } } })[0]).toMatchObject({
      label: 'First line',
      note: 'Tuloy',
    });
    expect(changedFields({ before: { draft: { line_a: 'Tuloy' } }, after: { draft: null } })[0].note).toBe('Discarded');
  });
  it('has nothing to show when the entry kept no before or after', () => {
    expect(changedFields({ before: undefined, after: { name: 'x' } })).toEqual([]);
  });
});

describe('Record history page', () => {
  const admin: Person = {
    id: 'synthetic-admin',
    name: 'Synthetic administrator',
    role: 'Descriptive title',
    superAdmin: false,
    scope: 'lgu',
    tabs: { access: { subs: ['audit-log', 'roles'], items: { 'Audit log': ['View'], Roles: ['View'] } } },
  };
  async function open(roles: string[], deleted?: boolean) {
    const edit = {
      id: 'e1',
      at: '2026-12-19T08:05:00Z',
      actor_user_id: 'u-sa',
      actor_person_id: 'sa',
      actor_name: 'Super Admin',
      viewing_as_person_id: null,
      viewing_as_name: null,
      actor_label: null,
      action: 'role.update',
      entity: 'role',
      entity_id: 'qa-test-role-1604',
      request_id: null,
      before: { title: 'QA Test Role 1604', note: 'a' },
      after: { title: 'QA Test Role 1604', note: 'b' },
      // Backend 1f26626 says whether the role is gone; an older one leaves it out.
      ...(deleted === undefined ? {} : { entity_deleted: deleted }),
    };
    const get = vi
      .fn()
      .mockImplementation(async (path: string) =>
        path === '/staff/roles' ? { items: roles.map((key) => ({ key })) } : { items: [edit], next_cursor: null },
      );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'access/audit-log/history', component: RecordHistoryPage }]),
        { provide: ApiClient, useValue: { get } },
        { provide: AccessService, useValue: { current: signal(admin), signedIn: signal(admin), scopeFilter: signal('ALL') } },
        { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: 'http://api.synthetic/api/v1' } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/access/audit-log/history?entity=role&id=qa-test-role-1604&name=QA%20Test%20Role%201604');
    const el = harness.routeNativeElement as HTMLElement;
    const text = () => (el.textContent ?? '').replace(/\s+/g, ' ');
    const settle = (ready: () => boolean) => until(ready, () => harness.detectChanges());
    await settle(() => text().includes('Changed the role QA Test Role 1604') && get.mock.calls.some((c) => c[0] === '/staff/roles'));
    return { el, text, settle };
  }
  it('offers Open the role only while the role is still there (live test, 19 Dec 2026)', async () => {
    const gone = await open(['tourism']);
    await gone.settle(() => !gone.text().includes('Open the role'));
    expect(gone.el.querySelector('a[href^="/access/roles"]')).toBeNull();
    TestBed.resetTestingModule();
    const here = await open(['tourism', 'qa-test-role-1604']);
    // An older link's name leaves the address; the page still says whose history it is.
    await here.settle(() => TestBed.inject(Router).url === '/access/audit-log/history?entity=role&id=qa-test-role-1604');
    expect(here.el.querySelector('h2')!.textContent).toContain('QA Test Role 1604');
    await here.settle(() => !!here.el.querySelector('a[href="/access/roles?id=qa-test-role-1604"]'));
    expect(here.text()).toContain('Open the role');
  });
  it("follows the server's word on whether the role is gone over the roles list (backend 1f26626, 19 Dec 2026)", async () => {
    const back = await open(['tourism'], false);
    await back.settle(() => !!back.el.querySelector('a[href="/access/roles?id=qa-test-role-1604"]'));
    expect(back.text()).toContain('Open the role');
    TestBed.resetTestingModule();
    const gone = await open(['tourism', 'qa-test-role-1604'], true);
    await gone.settle(() => !gone.text().includes('Open the role'));
    expect(gone.el.querySelector('a[href^="/access/roles"]')).toBeNull();
  });
});
