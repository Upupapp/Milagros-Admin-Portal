import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSheet, printSheet, printedLine } from './print';

/** FE-27: a printed Sakuna list is plain text in a table, says when and by which role, and leaves the page as it was. */
describe('printed lists', () => {
  afterEach(() => {
    document.querySelectorAll('body > .print-sheet').forEach((n) => n.remove());
    document.body.classList.remove('printing');
    vi.restoreAllMocks();
  });
  const at = new Date('2026-11-18T05:30:00Z');

  it('names the time in Manila and the role, and says confidential only for personal data', () => {
    expect(printedLine('MDRRMO staff', false, at)).toBe('Printed 18 Nov 2026, 1:30 PM by MDRRMO staff');
    expect(printedLine('MDRRMO staff', true, at)).toBe('Printed 18 Nov 2026, 1:30 PM by MDRRMO staff — confidential');
  });

  it('builds the title, lines, sample line, header row, rows and a footer that repeats on every page', () => {
    const el = buildSheet(
      document,
      {
        title: 'Evacuee roster',
        lines: ['Sample Center A · Tawad', ''],
        heads: ['Family', 'Members present'],
        rows: [['Sample family', '<b>Sample head</b> (head)\nSample child']],
        empty: 'none',
        by: 'Super Admin',
        confidential: true,
        sample: true,
        codes: [1],
      },
      at,
    );
    expect(el.querySelector('h1')!.textContent).toBe('Evacuee roster');
    expect(Array.from(el.querySelectorAll('.ps-line')).map((p) => p.textContent)).toEqual(['Sample Center A · Tawad']);
    expect(el.querySelector('.ps-sample')!.textContent).toBe('Sample data, not live LGU records');
    expect(Array.from(el.querySelectorAll('thead th')).map((t) => t.textContent)).toEqual(['Family', 'Members present']);
    // Row text is never parsed as HTML.
    expect(el.querySelector('tbody td:nth-child(2)')!.textContent).toBe('<b>Sample head</b> (head)\nSample child');
    expect(el.querySelector('tbody b')).toBeNull();
    expect(Array.from(el.querySelectorAll('tbody td')).map((td) => td.className)).toEqual(['', 'ps-code']);
    const foot = el.querySelector('tfoot td') as HTMLTableCellElement;
    expect(foot.colSpan).toBe(2);
    expect(foot.textContent).toBe('Printed 18 Nov 2026, 1:30 PM by Super Admin — confidential');
    expect(foot.classList.contains('conf')).toBe(true);
  });

  it('is a Sakuna sheet unless it says whose it is (2 Jan 2027: a household’s sheet)', () => {
    const sheet = { title: 'Santos household', heads: ['Name'], rows: [['Maria']], empty: 'none', by: 'x' };
    expect(buildSheet(document, sheet, at).querySelector('.ps-org')!.textContent).toBe('Milagros, Masbate · Sakuna');
    const people = buildSheet(document, { ...sheet, org: 'Milagros, Masbate · People & services' }, at);
    expect(people.querySelector('.ps-org')!.textContent).toBe('Milagros, Masbate · People & services');
  });

  it('says so when there is no row', () => {
    const el = buildSheet(
      document,
      { title: 'Hotlines', heads: ['#', 'Contact', 'Number'], rows: [], empty: 'No public contact yet.', by: 'MDRRMO staff' },
      at,
    );
    const td = el.querySelector('tbody td') as HTMLTableCellElement;
    expect(td.textContent).toBe('No public contact yet.');
    expect(td.colSpan).toBe(3);
    expect(el.querySelector('.ps-sample')).toBeNull();
    expect(el.querySelector('tfoot td')!.textContent).not.toContain('confidential');
  });

  it('prints several parts under one title, each with its heading and table, and closes with the printed line once', () => {
    const el = buildSheet(
      document,
      {
        title: 'Situation now',
        lines: ['Sample disaster'],
        heads: [],
        rows: [],
        empty: '',
        by: 'MDRRMO staff',
        sections: [
          { title: 'Incidents', lines: ['2 open'], heads: ['Phase', 'Count'], rows: [['Received', 2]], empty: 'None' },
          { title: 'Advisories in effect', heads: ['Title'], rows: [], empty: 'No advisory in effect.' },
        ],
      },
      at,
    );
    expect(Array.from(el.querySelectorAll('.ps-section h2')).map((h) => h.textContent)).toEqual(['Incidents', 'Advisories in effect']);
    expect(el.querySelectorAll('table').length).toBe(2);
    expect(el.querySelector('.ps-section .ps-line')!.textContent).toBe('2 open');
    expect(el.querySelector('.ps-section:nth-of-type(2) .ps-empty')!.textContent).toBe('No advisory in effect.');
    expect(el.querySelector('tfoot')).toBeNull();
    expect(el.querySelectorAll('.ps-foot').length).toBe(1);
    expect(el.querySelector('.ps-foot')!.textContent).toBe('Printed 18 Nov 2026, 1:30 PM by MDRRMO staff');
  });

  it('prints only the sheet, then takes it away; a second print replaces a sheet still waiting', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const sheet = { title: 'Advisories in effect', heads: ['Level'], rows: [['Danger']], empty: 'none', by: 'x' };
    printSheet(sheet);
    printSheet({ ...sheet, title: 'Second' });
    expect(print).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll('body > .print-sheet').length).toBe(1);
    expect(document.querySelector('body > .print-sheet h1')!.textContent).toBe('Second');
    expect(document.body.classList.contains('printing')).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('body > .print-sheet')).toBeNull();
    expect(document.body.classList.contains('printing')).toBe(false);
  });
});
