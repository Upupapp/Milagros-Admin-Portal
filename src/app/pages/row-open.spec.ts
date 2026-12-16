import { rowDoubleClickButton, rowDoubleClickTarget } from './row-open';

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
});
