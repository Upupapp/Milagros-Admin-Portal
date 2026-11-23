/** A piece of text on a PDF page, with where it starts. PDF y runs upward. */
export interface TextPiece {
  str: string;
  x: number;
  y: number;
  width: number;
}

/**
 * Puts a page's text pieces back into lines, top to bottom and left to right.
 * A wide empty stretch on a line is a blank drawn as a rule, so it is written as underscores:
 * "Course:        Year Level:" becomes "Course: ____ Year Level: ____", which the form detection understands.
 */
export function linesFromPieces(pieces: TextPiece[]): string[] {
  const rows: { y: number; items: TextPiece[] }[] = [];
  for (const p of pieces) {
    if (!p.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - p.y) <= 3);
    if (row) row.items.push(p);
    else rows.push({ y: p.y, items: [p] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let line = '';
    let end = 0;
    r.items.forEach((p, i) => {
      if (i > 0) line += p.x - end > 36 ? ' ____ ' : ' ';
      line += p.str.trim();
      end = p.x + p.width;
    });
    return line.replace(/\s+/g, ' ').trim();
  });
}

/** Where the PDF library's worker file is served from (copied there by angular.json). */
const PDF_WORKER = 'pdf.worker.min.mjs';

/**
 * The text of a PDF, page by page. A scanned PDF has no text and returns ''.
 * The library is loaded only when a PDF is chosen, so it costs nothing otherwise.
 */
export async function pdfToText(data: ArrayBuffer, workerSrc: string = PDF_WORKER): Promise<{ text: string; pages: number; read: number }> {
  // The legacy build carries its own polyfills, so it also runs in browsers a few years old.
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as typeof import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  const lines: string[] = [];
  const pages = doc.numPages;
  try {
    for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const pieces: TextPiece[] = [];
      for (const item of content.items) {
        if ('str' in item) pieces.push({ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width });
      }
      lines.push(...linesFromPieces(pieces));
    }
  } finally {
    await task.destroy();
  }
  return { text: lines.join('\n'), pages, read: Math.min(pages, 20) };
}
