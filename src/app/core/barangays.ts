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
