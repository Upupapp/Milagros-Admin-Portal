import { recallPages, rememberPages } from './address-filters';

// Edge matrix O2 (25 Dec 2026). What the pages do with it is in each list's own spec.
describe('the pages of a server list, kept for this tab', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('gives back the cursors up to a page this tab opened, for that list only', () => {
    rememberPages('a', [null, 'c2', 'c3']);
    expect(recallPages('a', 2)).toEqual([null, 'c2']);
    expect(recallPages('a', 3)).toEqual([null, 'c2', 'c3']);
    // The first page needs none, and a page never opened here opens the first.
    for (const page of [0, 1, 4, 1.5, NaN]) expect(recallPages('a', page), String(page)).toBeNull();
    expect(recallPages('b', 2)).toBeNull();
  });

  it('never keeps the words of a search: they can be a name', () => {
    const list = JSON.stringify(['incident-reports', 'staff-1', { q: 'Sample Resident' }]);
    rememberPages(list, [null, 'c2']);
    expect(recallPages(list, 2)).toEqual([null, 'c2']);
    expect(recallPages(list.replace('Resident', 'Residenz'), 2)).toBeNull();
    expect(sessionStorage.getItem('milagros-admin.list-pages.v1')).not.toMatch(/Sample|Resident|staff-1/);
  });

  it('keeps the last lists only, and reads broken storage as nothing kept', () => {
    for (let i = 0; i < 21; i++) rememberPages('list-' + i, [null, 'c' + i]);
    expect(recallPages('list-0', 2)).toBeNull();
    expect(recallPages('list-20', 2)).toEqual([null, 'c20']);
    sessionStorage.setItem('milagros-admin.list-pages.v1', 'not json');
    expect(recallPages('list-20', 2)).toBeNull();
  });
});
