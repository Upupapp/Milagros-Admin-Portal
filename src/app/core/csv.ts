/** Rows as CSV text, quoted where needed. */
export function toCsv(heads: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [heads, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Saves text as a file from the browser. */
export function download(name: string, text: string) {
  const type = name.endsWith('.json') ? 'application/json' : 'text/csv;charset=utf-8';
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
