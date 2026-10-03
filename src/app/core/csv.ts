/** Rows as CSV text, quoted where needed. */
export function toCsv(heads: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    // A cell that starts like a formula is given a leading quote, so a spreadsheet shows it as text.
    const s = /^[=+\-@]/.test(String(v)) && typeof v !== 'number' ? "'" + String(v) : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [heads, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Saves text as a file from the browser. */
export function download(name: string, text: string) {
  const type = name.endsWith('.json') ? 'application/json' : 'text/csv;charset=utf-8';
  // The mark at the start tells Excel the file is UTF-8, so ₱ and ñ show correctly.
  const url = URL.createObjectURL(new Blob([name.endsWith('.csv') ? '\uFEFF' + text : text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
