/** The 27 barangays of Milagros, Masbate. Population: PSA 2020 census (PhilAtlas, checked against the LGU site). */
export interface Barangay {
  name: string;
  population: number;
}

export const BARANGAYS: Barangay[] = (
  [
    ['Bacolod', 3350],
    ['Bangad', 5033],
    ['Bara', 2079],
    ['Bonbon', 826],
    ['Calasuche', 2816],
    ['Calumpang', 1954],
    ['Capaculan', 1828],
    ['Cayabon', 2211],
    ['Guinluthangan', 837],
    ['Jamorawon', 4114],
    ['Magsalangi', 2701],
    ['Matagbac', 1637],
    ['Matanglad', 495],
    ['Matiporon', 1315],
    ['Moises R. Espinosa', 1049],
    ['Narangasan', 2650],
    ['Pamangpangon', 984],
    ['Paraiso', 3590],
    ['Poblacion East', 2642],
    ['Poblacion West', 4006],
    ['San Antonio', 974],
    ['San Carlos', 910],
    ['Sawmill', 1327],
    ['Tagbon', 1806],
    ['Tawad', 1646],
    ['Tigbao', 3593],
    ['Tinaclipan', 1165],
  ] as [string, number][]
).map(([name, population]) => ({ name, population }));

/**
 * How a barangay is written (standards batch 2, owner, 6 Dec 2026). "Barangay Tawad" in sentences, headings, titles,
 * detail fields, notices and toasts; "Brgy. Tawad" only where space is tight (table cells, chips, dropdown options,
 * " · " subtitles, chart labels, map pins); its hall is "Barangay Tawad Hall" everywhere. Each takes a bare name and also
 * accepts one already written "Brgy. Tawad", "Brgy Tawad" or "Barangay Tawad".
 */
export const bareBarangay = (name: string) => name.replace(/^\s*(?:barangay|brgy\.?)\s+/i, '').trim();
/** "Barangay Tawad". */
export const barangayName = (name: string) => 'Barangay ' + bareBarangay(name);
/** "Brgy. Tawad", for tight places only. */
export const barangayShort = (name: string) => 'Brgy. ' + bareBarangay(name);
/** "Barangay Tawad Hall". */
export const barangayHall = (name: string) => 'Barangay ' + bareBarangay(name) + ' Hall';
/** "Barangay Tawad", or "Barangays Tawad, Bacolod and Bara" in a sentence. */
export function barangaysText(names: readonly string[]): string {
  const xs = names.map(bareBarangay).filter(Boolean);
  if (xs.length <= 1) return xs.length ? 'Barangay ' + xs[0] : '';
  return 'Barangays ' + xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
}
/**
 * A family's or a place's address in one line. What the address already says (the purok, the barangay) isn't said a second
 * time (29 Dec 2026: "Tawad · Purok 2, Barangay Tawad, Milagros, Masbate · Purok 2"). A detail says what is missing; the line
 * under a title (`missing` false) names only what is known.
 */
export function placeLine(at: { barangay: string; address?: string | null; purok?: string | null }, missing = true): string {
  const address = at.address?.trim() ?? '';
  const purok = at.purok?.trim() ?? '';
  const said = (words: string) =>
    new RegExp('(^|[^\\p{L}\\p{N}])' + words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}])', 'iu').test(address);
  const barangay = bareBarangay(at.barangay);
  return [
    !barangay || said(barangay) ? '' : barangayShort(barangay),
    address || (missing ? 'Address not supplied' : ''),
    purok ? (said(purok) ? '' : purok) : !missing || /purok|sitio/i.test(address) ? '' : 'Purok not supplied',
  ]
    .filter(Boolean)
    .join(' · ');
}
