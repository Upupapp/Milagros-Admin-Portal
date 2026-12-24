import { fileDate, type When } from './dates';

/**
 * Export file names (standards batch 4, owner, 6 Dec 2026): `milagros-<what>[-<barangay>]-<YYYY-MM-DD>.<ext>`, lowercase
 * with hyphens, the Manila day of `core/dates.ts`, and the barangay only when the file covers one barangay. Templates have
 * no date: `milagros-centers-template.csv`. The backend's `src/lib/file-names.ts` does the same; a file the backend sends
 * keeps the backend's name (`fileNameOf`), and these names are for files the portal makes and for the fallback when a
 * reply carries no name.
 */

/** A part of a file name: lowercase letters and digits with single hyphens ("Typhoon Kristine (2026)" → "typhoon-kristine-2026"). */
export function fileSlug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "milagros-residents-tawad-2026-12-07.csv". Empty parts are left out. */
export function exportFileName(what: string, ext: string, opts: { date?: When; barangay?: string | null } = {}): string {
  const parts = ['milagros', fileSlug(what), opts.barangay ? fileSlug(opts.barangay) : '', fileDate(opts.date ?? Date.now())];
  return parts.filter(Boolean).join('-') + '.' + ext;
}

/** "milagros-centers-template.csv". */
export function templateFileName(what: string, ext: string): string {
  return 'milagros-' + fileSlug(what) + '-template.' + ext;
}

/** The one barangay a list is limited to, for a file name; none when it covers more than one or the whole LGU. */
export function oneBarangay(allowed: readonly string[] | null | undefined): string | null {
  return allowed?.length === 1 ? allowed[0] : null;
}

/**
 * P4 (25 Dec 2026): the disaster a file is for, put into the name it came with, before the day:
 * "milagros-relief-distribution-typhoon-ben-2026-12-25.pdf". A name that already says it is left as it is.
 */
export function nameFor(file: string, disaster: string): string {
  const slug = fileSlug(disaster);
  return !slug || file.includes(slug) ? file : file.replace(/(-\d{4}-\d{2}-\d{2})?(\.[a-z0-9]+)$/i, `-${slug}$1$2`);
}
