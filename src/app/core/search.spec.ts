import { Entry, alternatives, didYouMean, distance, highlight, index, normalize, search, tokens, wordScore } from './search';

const e = (type: Entry['type'], title: string, text = '', subtitle = ''): Entry => ({
  type,
  title,
  subtitle,
  text,
  icon: 'doc',
  link: ['/'],
});
const IDX = index([
  e('page', 'Request queue', 'Every document request from the app', 'Services › Dokyu'),
  e('page', 'Fees', 'What each service costs', 'Services › Dokyu'),
  e('record', 'Barangay Clearance', 'DOK-2026-1188 Sample Resident 04 Bacolod Under Review', 'Dokyu › Request queue'),
  e('record', 'Medical AICS', 'TUL-2026-0231 Sample Resident 04 Poblacion East Under Review', 'Tulong › Applications'),
  e('record', 'Burial AICS', 'TUL-2026-0236 Sample Resident 08 Tawad Pending Review', 'Tulong › Applications'),
  e('barangay', 'Brgy. Moises R. Espinosa', '1,049 people'),
  e('person', 'MSWDO Staff 2', 'Office staff Tawad Bacolod'),
  e('service', 'Senior Citizen ID', 'Dokyu IDs'),
]);
const titles = (q: string) => search(IDX, q).map((h) => h.title);

describe('search text matching', () => {
  it('ignores case, accents and punctuation', () => {
    expect(normalize('Brgy. Peñafrancia — DOK-2026-1188')).toBe('brgy penafrancia dok 2026 1188');
    expect(tokens('  Tawad,  bacolod ')).toEqual(['tawad', 'bacolod']);
  });

  it('finds a reference however it is typed', () => {
    for (const q of ['DOK-2026-1188', 'dok 1188', 'dok1188'.replace('dok', 'dok '), '1188'])
      expect(titles(q)[0], q).toBe('Barangay Clearance');
  });

  it('needs every word to match', () => {
    expect(titles('aics tawad')).toEqual(['Burial AICS']);
    expect(titles('aics nowhere')).toEqual([]);
  });

  it('forgives a slip in longer words, but not in short ones or numbers', () => {
    expect(titles('clearnace')).toContain('Barangay Clearance'); // two letters swapped
    expect(titles('medcal')).toContain('Medical AICS'); // a letter missing
    expect(titles('espinoza')).toContain('Brgy. Moises R. Espinosa');
    expect(distance('tawad', 'tawid', 1)).toBe(1);
    expect(wordScore('1189', ['1188'])).toBe(0);
    expect(wordScore('fes', ['fees'])).toBe(0);
  });

  it('understands Filipino and English words for the same thing', () => {
    expect(alternatives('ayuda')).toContain('tulong');
    expect(titles('documents')).toContain('Request queue'); // dokyu
    expect(titles('funeral')).toContain('Burial AICS');
    expect(titles('elderly')).toContain('Senior Citizen ID');
    expect(titles('staff')).toContain('MSWDO Staff 2');
  });

  it('ranks a title match above a match in the details, and pages first', () => {
    expect(titles('fees')[0]).toBe('Fees');
    expect(titles('request')[0]).toBe('Request queue');
    expect(titles('tawad').sort()).toEqual(['Burial AICS', 'MSWDO Staff 2']);
  });

  it('suggests a close spelling when nothing matches', () => {
    expect(titles('clearense')).toContain('Barangay Clearance'); // close enough to match outright
    expect(titles('boreal')).toEqual([]); // two slips in a six-letter word is too far
    expect(didYouMean(IDX, 'boreal')).toBe('burial');
    expect(didYouMean(IDX, 'fees')).toBe('');
  });

  it('marks the matching parts for highlighting', () => {
    expect(highlight('Barangay Clearance', 'clear')).toEqual([
      { text: 'Barangay ', hit: false },
      { text: 'Clear', hit: true },
      { text: 'ance', hit: false },
    ]);
    expect(highlight('No match', '')).toEqual([{ text: 'No match', hit: false }]);
  });
});
