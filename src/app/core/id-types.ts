/**
 * The 14 government ID types a resident can add to their wallet in the mobile app
 * (lib/models/government_id_type.dart). `short` is the name the portal's lists and access items use.
 */
export interface IdType {
  key: string;
  short: string;
  label: string;
  agency: string;
  numberLabel: string;
  hint: string;
  expires: boolean;
  minAge: number | null;
  /** Extra details the app asks for, with a star on the required ones. */
  extra: string[];
}

export const ID_TYPES: IdType[] = [
  {
    key: 'philsys',
    short: 'PhilSys',
    label: 'PhilSys National ID',
    agency: 'Philippine Statistics Authority',
    numberLabel: 'PCN',
    hint: 'PhilSys Card Number (PCN), 16 digits',
    expires: false,
    minAge: null,
    extra: ['Date of issue', 'Blood type'],
  },
  {
    key: 'drivers_license',
    short: "Driver's License",
    label: "Driver's License",
    agency: 'Land Transportation Office',
    numberLabel: 'License No.',
    hint: 'License no., e.g. N01-12-345678',
    expires: true,
    minAge: null,
    extra: ['DL codes (restrictions) *', 'Conditions', 'Blood type', 'Weight (kg)', 'Height (m)', 'Eyes color'],
  },
  {
    key: 'philhealth',
    short: 'PhilHealth',
    label: 'PhilHealth ID',
    agency: 'PhilHealth',
    numberLabel: 'PIN',
    hint: 'PhilHealth ID Number (PIN), 12 digits',
    expires: false,
    minAge: null,
    extra: ['Membership category'],
  },
  {
    key: 'tin',
    short: 'TIN',
    label: 'TIN ID',
    agency: 'Bureau of Internal Revenue',
    numberLabel: 'TIN',
    hint: 'TIN, 9 digits plus branch code (3 or 5)',
    expires: false,
    minAge: null,
    extra: ['Date of issue'],
  },
  {
    key: 'prc',
    short: 'PRC',
    label: 'PRC ID',
    agency: 'Professional Regulation Commission',
    numberLabel: 'Registration No.',
    hint: 'Registration no., 7 digits',
    expires: true,
    minAge: null,
    extra: ['Profession *', 'Registration date *'],
  },
  {
    key: 'senior',
    short: 'Senior Citizen',
    label: 'Senior Citizen ID',
    agency: 'Office for Senior Citizens Affairs (OSCA)',
    numberLabel: 'OSCA ID No.',
    hint: 'OSCA ID no.',
    expires: false,
    minAge: 60,
    extra: ['Date issued'],
  },
  {
    key: 'pwd',
    short: 'PWD',
    label: 'PWD ID',
    agency: 'Persons with Disability Affairs Office (PDAO)',
    numberLabel: 'ID No.',
    hint: 'PWD ID no., 16 digits (RR-PPMM-BBB-NNNNNNN)',
    expires: true,
    minAge: null,
    extra: ['Type of disability *', 'Blood type'],
  },
  {
    key: 'nbi',
    short: 'NBI Clearance',
    label: 'NBI Clearance',
    agency: 'National Bureau of Investigation',
    numberLabel: 'NBI ID No.',
    hint: 'NBI ID / reference no.',
    expires: true,
    minAge: null,
    extra: ['Purpose', 'Remarks'],
  },
  {
    key: 'umid',
    short: 'UMID',
    label: 'UMID',
    agency: 'SSS / GSIS',
    numberLabel: 'CRN',
    hint: 'Common Reference Number (CRN), 12 digits',
    expires: false,
    minAge: null,
    extra: [],
  },
  {
    key: 'sss',
    short: 'SSS',
    label: 'SSS ID',
    agency: 'Social Security System',
    numberLabel: 'SS No.',
    hint: 'SSS number, 10 digits',
    expires: false,
    minAge: null,
    extra: [],
  },
  {
    key: 'pagibig',
    short: 'Pag-IBIG',
    label: 'Pag-IBIG ID',
    agency: 'Pag-IBIG Fund (HDMF)',
    numberLabel: 'MID No.',
    hint: 'Pag-IBIG MID, 12 digits',
    expires: false,
    minAge: null,
    extra: [],
  },
  {
    key: 'passport',
    short: 'Passport',
    label: 'Philippine Passport',
    agency: 'Department of Foreign Affairs',
    numberLabel: 'Passport No.',
    hint: 'Passport no., e.g. P1234567A',
    expires: true,
    minAge: null,
    extra: ['Date of issue *', 'Issuing authority'],
  },
  {
    key: 'postal',
    short: 'Postal',
    label: 'Postal ID',
    agency: 'PHLPost',
    numberLabel: 'PRN',
    hint: 'PRN, 12 digits and a letter, e.g. 100141234567 P',
    expires: true,
    minAge: null,
    extra: ['Issuing post office *'],
  },
  {
    key: 'voters',
    short: "Voter's",
    label: "Voter's ID / Certification",
    agency: 'COMELEC',
    numberLabel: 'VIN',
    hint: 'VIN, e.g. 7501-0019A-C145BCD',
    expires: false,
    minAge: null,
    extra: ['Precinct no. *'],
  },
];

export const idTypeByKey = (key: string) => ID_TYPES.find((t) => t.key === key);
export const idTypeByShort = (short: string) => ID_TYPES.find((t) => t.short === short);
