import { TestBed } from '@angular/core/testing';
import { AccessService } from './access';
import { SearchService } from './search-service';

/** What staff look for can be a person's name, and the municipality's computers are shared (25 Dec 2026). A sample name only. */
describe('recent searches', () => {
  const NAME = 'Sample Resident';
  const forget = () => {
    localStorage.clear();
    sessionStorage.clear();
  };
  beforeEach(forget);
  afterEach(forget);

  function signedInAs(id: string) {
    const access = TestBed.inject(AccessService);
    access.signIn(id);
    return { access, searches: TestBed.inject(SearchService) };
  }
  const stored = () => JSON.stringify([...Object.entries(localStorage), ...Object.entries(sessionStorage)]);

  it('are offered while the person works, and never kept in the browser', () => {
    const { access, searches } = signedInAs('sa');
    searches.remember(NAME);
    searches.remember('ayuda');
    expect(searches.recent()).toEqual(['ayuda', NAME]);
    // Their access checked again, as the portal does every few minutes: still the same person.
    access.update('sa', (p) => ({ ...p }));
    TestBed.tick();
    expect(searches.recent()).toEqual(['ayuda', NAME]);
    expect(stored()).not.toContain(NAME);
  });

  it('are forgotten at sign-out, whoever signs in next', () => {
    const { access, searches } = signedInAs('sa');
    for (const next of ['sa', 'mswdo2']) {
      searches.remember(NAME);
      access.signOut();
      TestBed.tick();
      access.signIn(next);
      expect(searches.recent()).toEqual([]);
    }
  });

  it('what the Super Admin looks for while viewing the portal as someone is not offered to that person', async () => {
    const { access, searches } = signedInAs('sa');
    await access.viewAs('mswdo2');
    searches.remember(NAME);
    expect(searches.recent()).toEqual([NAME]);
    access.signOut();
    access.signIn('mswdo2');
    expect(searches.recent()).toEqual([]);
  });

  it('those an earlier version kept in the browser are taken away', () => {
    localStorage.setItem('milagros-admin.searches.v1', JSON.stringify([NAME]));
    localStorage.setItem('milagros-admin.searches.v2', JSON.stringify({ sa: [NAME] }));
    const { searches } = signedInAs('sa');
    expect(searches.recent()).toEqual([]);
    expect(stored()).not.toContain(NAME);
  });
});
