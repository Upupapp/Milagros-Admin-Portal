import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AccessService, Person, canOpenSub } from '../../core/access';
import { canReadDisasters } from '../../core/disasters-api';
import { CheckOutcome, ImportKind, RowOutcome, canImportResidents, canImportSakuna, canImportTulong } from '../../core/imports-api';

/** One kind of import as the wizard shows it. A new kind is one entry here (and its area's `kinds`). */
export interface ImportKindConfig {
  kind: ImportKind;
  title: string;
  description: string;
  /** Asks for the disaster first (sent as `context.event_id` on check and start). */
  needsDisaster?: boolean;
  /** Rows with the same value in this field are sent in the same batch (a household's rows). */
  groupBy?: string;
  /** Where the imported records are listed, for people who can open it. */
  records?: { label: string; link: string; query?: Record<string, string>; opens: (p: Person) => boolean };
}

export const IMPORT_KINDS: Record<ImportKind, ImportKindConfig> = {
  residents: {
    kind: 'residents',
    title: 'Residents',
    groupBy: 'household_no',
    description:
      'People already on a barangay or office list. One row per person; rows with the same household number become one household.',
    records: {
      label: 'See imported residents in the registry',
      link: '/residents/resident-registry',
      query: { imported: 'true' },
      opens: (p) => canOpenSub(p, 'residents', 'resident-registry'),
    },
  },
  tulong_history: {
    kind: 'tulong_history',
    title: 'Past Tulong records',
    description: 'Assistance given before the app: one row per assistance released, or application rejected or cancelled.',
    records: {
      label: 'See imported records in Applications',
      link: '/tulong/applications',
      query: { source: 'Imported' },
      opens: (p) => canOpenSub(p, 'tulong', 'applications'),
    },
  },
  disasters: {
    kind: 'disasters',
    title: 'Past disasters',
    description: 'Disasters recorded before the app, one row per disaster.',
    records: { label: 'See the disasters', link: '/sakuna/disasters', opens: canReadDisasters },
  },
  incidents: {
    kind: 'incidents',
    title: 'Past incident reports',
    description: 'Incident reports from before the app, one row per incident.',
    records: {
      label: 'See the imported incident reports',
      link: '/sakuna/incident-reports',
      opens: (p) => canOpenSub(p, 'sakuna', 'incident-reports') || canOpenSub(p, 'sakuna', 'command-and-response'),
    },
  },
  evacuees: {
    kind: 'evacuees',
    title: 'Evacuee list from the Pre-Disaster Profile form',
    needsDisaster: true,
    description: 'Families and people from the LGU Pre-Disaster Profile form, for one disaster.',
  },
};

/** Where imports live: the page's tab, its list address and who may open it. */
export interface ImportArea {
  key: 'residents' | 'tulong' | 'sakuna';
  tab: string;
  /** The sub function the page sits on (the page frame's crumb). */
  sub: string;
  title: string;
  desc: string;
  base: string;
  /** Where the list leads back to, shown only to people who can open it. */
  back: { label: string; link: string; opens: (p: Person) => boolean };
  kinds: ImportKind[];
  can: (p: Person) => boolean;
}

export const IMPORT_AREAS: Record<ImportArea['key'], ImportArea> = {
  residents: {
    key: 'residents',
    tab: 'residents',
    sub: 'resident-registry',
    title: 'Resident imports',
    base: '/residents/imports',
    kinds: ['residents'],
    can: canImportResidents,
    desc: 'Residents brought in from Excel or CSV files: each import, what it added and what needs fixing.',
    back: {
      label: 'Resident registry',
      link: '/residents/resident-registry',
      opens: (p) => canOpenSub(p, 'residents', 'resident-registry'),
    },
  },
  tulong: {
    key: 'tulong',
    tab: 'tulong',
    sub: 'applications',
    title: 'Past Tulong records',
    base: '/tulong/imports',
    kinds: ['tulong_history'],
    can: canImportTulong,
    desc: 'Assistance records from before the app, brought in from Excel or CSV files.',
    back: { label: 'Applications', link: '/tulong/applications', opens: (p) => canOpenSub(p, 'tulong', 'applications') },
  },
  sakuna: {
    key: 'sakuna',
    tab: 'sakuna',
    sub: 'reports-and-executive',
    title: 'Sakuna imports',
    base: '/sakuna/imports',
    kinds: ['disasters', 'incidents', 'evacuees'],
    can: canImportSakuna,
    desc: 'Past disasters, incident reports and evacuee lists brought in from Excel or CSV files.',
    back: { label: 'Disasters', link: '/sakuna/disasters', opens: canReadDisasters },
  },
};

/** The check's outcome as staff read it. */
export const CHECK_LABEL: Record<CheckOutcome, string> = {
  ok: 'OK',
  linked: 'Will link',
  possible: 'Choose the resident',
  duplicate: 'Already in the system',
  error: 'Needs fixing',
};
export const CHECK_TONE: Record<CheckOutcome, string> = {
  ok: 'tone-green',
  linked: 'tone-blue',
  possible: 'tone-gold',
  duplicate: 'tone-slate',
  error: 'tone-rose',
};
export const CHECK_ORDER: CheckOutcome[] = ['ok', 'linked', 'possible', 'duplicate', 'error'];
/** What happened to a saved row. */
export const ROW_LABEL: Record<RowOutcome, string> = {
  created: 'Added',
  linked: 'Linked',
  duplicate: 'Already in the system',
  failed: 'Needs fixing',
  skipped: 'Left out',
};
export const ROW_TONE: Record<RowOutcome, string> = {
  created: 'tone-green',
  linked: 'tone-blue',
  duplicate: 'tone-slate',
  failed: 'tone-rose',
  skipped: 'tone-slate',
};
export const ROW_ORDER: RowOutcome[] = ['created', 'linked', 'duplicate', 'failed', 'skipped'];

/** Lower case, letters and digits only, accents dropped (as the server compares values): "Brgy. Tawad" → "brgytawad". */
export const squash = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** The imports pages open only for people who may import in that area (`data.area`), even by typed address. */
export const importGuard: CanActivateFn = (route) => {
  const area = IMPORT_AREAS[route.data['area'] as ImportArea['key']];
  return area && area.can(inject(AccessService).current()) ? true : inject(Router).createUrlTree(['/no-access']);
};
