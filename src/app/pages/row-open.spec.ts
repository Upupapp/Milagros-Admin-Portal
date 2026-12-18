import { rowClickButton, rowDoubleClickButton, rowDoubleClickTarget } from './row-open';

describe('rowDoubleClickTarget: a double click on a table row opens what the row links to (owner, 16 Dec 2026)', () => {
  const table = (cells: string) => {
    const t = document.createElement('table');
    t.innerHTML = `<tbody><tr>${cells}</tr></tbody>`;
    document.body.appendChild(t);
    return t;
  };
  afterEach(() => (document.body.innerHTML = ''));

  it('opens the first link inside the portal', () => {
    const t = table(
      '<td class="c">Plain text</td><td><a href="mailto:x@y.test">Mail</a><a href="/requests/dokyu/1">DOK-2026-0001</a></td>',
    );
    expect(rowDoubleClickTarget(t.querySelector('td.c'))).toBe('/requests/dokyu/1');
  });
  it('leaves controls, downloads, new tabs and rows without a link alone', () => {
    const t = table(
      '<td class="c">x</td><td><button>Act</button><a href="/f" download>File</a><a href="/n" target="_blank">New tab</a></td>',
    );
    expect(rowDoubleClickTarget(t.querySelector('td.c'))).toBeNull();
    expect(rowDoubleClickTarget(t.querySelector('button'))).toBeNull();
    const head = document.createElement('div');
    expect(rowDoubleClickTarget(head)).toBeNull();
  });

  it('presses the row’s own Open or View button when the row has no link', () => {
    const t = table('<td class="c">x</td><td><button>Delete</button><button>View details</button></td>');
    expect(rowDoubleClickButton(t.querySelector('td.c'))?.textContent).toBe('View details');
  });

  it('presses the name that opens the record beside the list, as on Admin users (owner, 18 Dec 2026)', () => {
    const t = table(
      '<td><button class="link" aria-pressed="false">Content Editor 1</button><div>editor1@x.test</div></td><td class="c">Content editor</td><td><button class="link">Show everyone</button></td>',
    );
    expect(rowDoubleClickButton(t.querySelector('td.c'))?.textContent).toBe('Content Editor 1');
    // A link-styled button that is not the row's opener (not first, not chosen) is never pressed.
    const u = table('<td class="c">x</td><td><button class="link">Edit</button></td>');
    expect(rowDoubleClickButton(u.querySelector('td.c'))).toBeNull();
  });
});

describe('rowClickButton: a click anywhere on a row opens it beside the list (owner, 18 Dec 2026)', () => {
  const table = (cells: string, cls = '') => {
    const t = document.createElement('table');
    t.innerHTML = `<tbody><tr class="${cls}">${cells}</tr></tbody>`;
    document.body.appendChild(t);
    return t;
  };
  afterEach(() => (document.body.innerHTML = ''));
  it('presses the name button of the row', () => {
    const t = table('<td><button class="link" aria-pressed="false">Content Editor 1</button></td><td class="c">Content editor</td>');
    expect(rowClickButton(t.querySelector('td.c'))?.textContent).toBe('Content Editor 1');
  });
  it('leaves controls, links and rows that open on their own click alone', () => {
    const t = table('<td><button class="link" aria-pressed="false">A</button></td><td><a class="l" href="/x">Open</a></td>');
    expect(rowClickButton(t.querySelector('a.l'))).toBeNull();
    const u = table('<td><button class="link" aria-pressed="false">B</button></td><td class="c">x</td>', 'rowpick');
    expect(rowClickButton(u.querySelector('td.c'))).toBeNull();
  });
});
