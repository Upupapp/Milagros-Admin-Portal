import { detectForm, readDocument } from './service-def';
import { linesFromPieces } from './pdf-text';

/** A one-page PDF with Helvetica text at the given points, written by hand so the test needs no fixture file. */
function makePdf(texts: [number, number, string][]): Uint8Array {
  const stream = 'BT /F1 11 Tf ' + texts.map(([x, y, t]) => `1 0 0 1 ${x} ${y} Tm (${t.replace(/[()\\]/g, '\\$&')}) Tj`).join(' ') + ' ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

// In a test run the worker is loaded from disk; in the browser it is served beside the app.
const WORKER =
  'file://' +
  (globalThis as unknown as { process: { cwd(): string } }).process.cwd() +
  '/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';

describe('reading a PDF form', () => {
  it('puts text pieces back into lines, and writes a wide gap as a blank', () => {
    const lines = linesFromPieces([
      { str: 'Year Level:', x: 320, y: 700, width: 60 },
      { str: 'Course:', x: 72, y: 701, width: 40 },
      { str: 'SCHOLARSHIP FORM', x: 72, y: 740, width: 120 },
      { str: 'Name of', x: 72, y: 680, width: 42 },
      { str: 'School:', x: 117, y: 680, width: 38 },
      { str: '  ', x: 400, y: 680, width: 5 },
    ]);
    expect(lines).toEqual(['SCHOLARSHIP FORM', 'Course: ____ Year Level:', 'Name of School:']);
  });

  it('reads a real PDF and builds the form from it', async () => {
    const pdf = makePdf([
      [72, 740, 'MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION FORM'],
      [72, 700, 'Name of School:'],
      [72, 680, 'Course:'],
      [330, 680, 'Year Level:'],
      [72, 660, 'Type of school: ( ) Public ( ) Private'],
      [72, 630, 'Requirements:'],
      [72, 612, '1. Certificate of Enrollment'],
      [72, 594, '2. Copy of grades'],
    ]);
    const { pdfToText } = await import('./pdf-text');
    const { text, pages, read } = await pdfToText(pdf.buffer as ArrayBuffer, WORKER);
    expect([pages, read]).toEqual([1, 1]);
    expect(text.split('\n')).toEqual([
      'MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION FORM',
      'Name of School:',
      'Course: ____ Year Level:',
      'Type of school: ( ) Public ( ) Private',
      'Requirements:',
      '1. Certificate of Enrollment',
      '2. Copy of grades',
    ]);
    const found = detectForm(text);
    expect(found.steps.flatMap((s) => s.fields.map((f) => f.label))).toEqual(['Name of School', 'Course', 'Year Level', 'Type of school']);
    expect(found.requirements).toEqual(['Certificate of Enrollment', 'Copy of grades']);
  });

  it('says so when a PDF is a scan with no text', async () => {
    const file = new File([makePdf([]) as BlobPart], 'scan.pdf', { type: 'application/pdf' });
    const read = await readDocument(file, WORKER);
    expect(read.text).toBe('');
    expect(read.readAs).toBe('Scanned PDF');
    expect(read.problem).toContain('This PDF is a scan, so it has no text to read.');
  });

  for (const order of ['scan then text', 'text then scan']) {
    it('extracts actual PDFs in order: ' + order, async () => {
      const scan = new File([makePdf([]) as BlobPart], 'scan.pdf', { type: 'application/pdf' });
      const text = new File(
        [
          makePdf([
            [72, 740, 'SYNTHETIC APPLICATION FORM'],
            [72, 700, 'Name of School:'],
          ]) as BlobPart,
        ],
        'text.pdf',
        { type: 'application/pdf' },
      );
      const files = order === 'scan then text' ? [scan, text] : [text, scan];
      for (const file of files) {
        const result = await readDocument(file, WORKER);
        if (file === scan) {
          expect(result.readAs).toBe('Scanned PDF');
          expect(result.problem).toContain('This PDF is a scan');
        } else {
          expect(result.readAs).toBe('PDF');
          expect(result.problem).toBe('');
          expect(result.text).toContain('Name of School:');
        }
      }
    });
  }
});
