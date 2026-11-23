import { Injectable, inject, signal } from '@angular/core';
import { Person } from './access';
import { BARANGAYS } from './barangays';
import { CentreReviewStore, ExerciseCentre, canReadCentre, centrePermission, exerciseCentre, profileOf } from './centre-review';
export const INTAKE_COLUMNS = [
  'centre_id',
  'expected_version',
  'name',
  'barangay',
  'address',
  'manager',
  'contact',
  'capacity',
  'status',
  'latitude',
  'longitude',
  'location_source',
] as const;
export type IntakeFields = Record<(typeof INTAKE_COLUMNS)[number], string>;
export interface IntakeRow {
  line: number;
  key: string;
  fields: IntakeFields;
  errors: string[];
  matches: string[];
  decision: 'Create' | 'Update' | 'Skip';
  confirmedUpdate: boolean;
  result?: 'Saved' | 'Failed' | 'Skipped';
  message?: string;
}
export const blankIntake = (): IntakeFields =>
  Object.fromEntries(INTAKE_COLUMNS.map((k) => [k, k === 'status' ? 'Standby' : ''])) as IntakeFields;
export function intakeErrors(f: IntakeFields, p: Person) {
  const e: string[] = [];
  for (const k of ['name', 'barangay', 'address', 'manager'] as const) if (!f[k].trim()) e.push(k + ' is required.');
  if (Object.values(f).some((v) => v.length > 1000)) e.push('Each field must be 1,000 characters or fewer.');
  if (!BARANGAYS.some((b) => b.name === f.barangay)) e.push('Use a registered barangay name.');
  if (!p.superAdmin && p.scope !== 'lgu' && !p.scope.includes(f.barangay)) e.push('Barangay is outside your scope.');
  if (f.capacity !== '' && (!/^\d+$/.test(f.capacity) || !Number.isSafeInteger(Number(f.capacity))))
    e.push('Capacity must be a whole nonnegative number; blank means unknown.');
  if (!['Standby', 'Open', 'Full', 'Closed'].includes(f.status)) e.push('Status must be Standby, Open, Full or Closed.');
  if (Boolean(f.latitude) !== Boolean(f.longitude)) e.push('Supply both coordinates or leave both blank.');
  if (
    f.latitude &&
    (!Number.isFinite(Number(f.latitude)) ||
      Math.abs(Number(f.latitude)) > 90 ||
      !Number.isFinite(Number(f.longitude)) ||
      Math.abs(Number(f.longitude)) > 180)
  )
    e.push('Latitude must be −90…90 and longitude −180…180.');
  if (f.latitude && !f.location_source.trim()) e.push('Coordinate source is required.');
  if (f.centre_id && !/^\d+$/.test(f.expected_version)) e.push('Updates require the reviewed expected_version.');
  return e;
}
// RFC-style quoted CSV fields, including embedded newlines. Strict template avoids ambiguous mapping.
export function parseCentreCsv(text: string): { fields: IntakeFields; line: number }[] {
  if (text.length > 1024 * 1024) throw Error('File limit is 1 MB.');
  const records: { values: string[]; line: number }[] = [];
  let values: string[] = [],
    field = '',
    quoted = false,
    closed = false,
    line = 1,
    start = 1;
  const endField = () => {
    values.push(field.trim());
    field = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else {
        field += c;
        if (c === '\n') line++;
      }
      continue;
    }
    if (c === '"') {
      if (field || closed) throw Error('Unexpected quote at line ' + line);
      quoted = true;
    } else if (c === ',') endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endField();
      if (values.some(Boolean)) records.push({ values, line: start });
      values = [];
      line++;
      start = line;
    } else {
      if (closed && !/\s/.test(c)) throw Error('Unexpected text after closing quote at line ' + line);
      field += c;
    }
  }
  if (quoted) throw Error('Unclosed quoted field.');
  endField();
  if (values.some(Boolean)) records.push({ values, line: start });
  const header = records.shift()?.values.map((v, i) => (i === 0 ? v.replace(/^\uFEFF/, '') : v));
  if (!header || header.join(',') !== INTAKE_COLUMNS.join(',')) throw Error('Use the exact template column headings and order.');
  if (records.length > 200) throw Error('Import at most 200 records per file.');
  return records.map((r) => {
    if (r.values.length !== INTAKE_COLUMNS.length)
      throw Error('Line ' + r.line + ' has ' + r.values.length + ' columns; expected ' + INTAKE_COLUMNS.length + '.');
    return { line: r.line, fields: Object.fromEntries(INTAKE_COLUMNS.map((k, i) => [k, r.values[i]])) as IntakeFields };
  });
}
@Injectable({ providedIn: 'root' })
export class CentreIntakeStore {
  readonly centres = inject(CentreReviewStore);
  readonly locations = signal<
    Record<
      string,
      {
        address: string;
        source: string;
        reviewed: boolean;
        fingerprint: string;
        reviewSource?: string;
        reviewer?: string;
        reviewedAt?: string;
      }
    >
  >({});
  private receipts = new Map<string, { id: string; actor: string; payload: string }>();
  rows(p: Person, input: { fields: IntakeFields; line: number }[]): IntakeRow[] {
    const scoped = this.centres.all().filter((c) => canReadCentre(p, c));
    return input.map(({ fields, line }) => {
      const f = structuredClone(fields),
        errors = intakeErrors(f, p),
        matches = scoped
          .filter((c) => c.name.trim().toLowerCase() === f.name.trim().toLowerCase() && c.barangay === f.barangay)
          .map((c) => c.id);
      if (f.centre_id && !scoped.some((c) => c.id === f.centre_id)) errors.push('Update reference is unavailable in your scope.');
      if (
        input.filter((r) =>
          f.centre_id
            ? r.fields.centre_id === f.centre_id
            : !r.fields.centre_id && r.fields.name.trim().toLowerCase() === f.name.trim().toLowerCase() && r.fields.barangay === f.barangay,
        ).length > 1
      )
        errors.push('Duplicate record in this file; correct or remove it before commit.');
      return {
        line,
        key: crypto.randomUUID(),
        fields: f,
        errors,
        matches,
        decision: f.centre_id ? 'Update' : 'Create',
        confirmedUpdate: false,
      };
    });
  }
  locationCurrent(c: ExerciseCentre) {
    const m = this.locations()[c.id];
    return !!m?.reviewed && m.fingerprint === this.fingerprint(c, c.address);
  }
  reviewLocation(p: Person, id: string, source: string) {
    const c = this.centres.byId(id),
      m = this.locations()[id];
    if (
      !c ||
      !m ||
      !canReadCentre(p, c) ||
      !centrePermission(p, 'Publish') ||
      c.proposed_lat === null ||
      c.proposed_lng === null ||
      !c.location_source.trim() ||
      !source.trim()
    )
      return false;
    this.locations.update((all) => ({
      ...all,
      [id]: {
        ...m,
        reviewed: true,
        fingerprint: this.fingerprint(c, c.address),
        reviewSource: source,
        reviewer: p.id,
        reviewedAt: new Date().toISOString(),
      },
    }));
    return true;
  }
  fingerprint(c: ExerciseCentre, address: string) {
    return JSON.stringify([c.name, c.barangay, address, c.proposed_lat, c.proposed_lng, c.location_source]);
  }
  commit(p: Person, rows: IntakeRow[], failKey?: string) {
    if (!centrePermission(p, 'Publish')) throw Error('Dedicated centre Publish permission is required.');
    for (const row of rows) {
      if (row.result === 'Saved') continue;
      if (row.decision === 'Skip') {
        row.result = 'Skipped';
        row.message = 'Explicitly excluded.';
        continue;
      }
      const fields = row.fields,
        errors = intakeErrors(fields, p);
      const old = fields.centre_id ? this.centres.byId(fields.centre_id) : undefined;
      const receipt = this.receipts.get(row.key);
      if (receipt) {
        if (
          receipt.actor !== p.id ||
          receipt.payload !== JSON.stringify(fields) ||
          !this.centres.byId(receipt.id) ||
          !canReadCentre(p, this.centres.byId(receipt.id)!)
        ) {
          row.result = 'Failed';
          row.message = 'This action was already used by another user or for different details. Reload and try again.';
        } else {
          row.result = 'Saved';
          row.message = 'Already saved as ' + receipt.id + '; no duplicate created.';
        }
        continue;
      }
      if (row.errors.length) errors.push(...row.errors);
      if (
        row.decision === 'Update' &&
        (!old || !canReadCentre(p, old) || !row.confirmedUpdate || old.version !== Number(fields.expected_version))
      )
        errors.push('Review the scoped stable ID/version and explicitly approve this update.');
      if (
        row.decision === 'Create' &&
        (fields.centre_id ||
          this.centres
            .all()
            .some(
              (c) =>
                canReadCentre(p, c) && c.name.trim().toLowerCase() === fields.name.trim().toLowerCase() && c.barangay === fields.barangay,
            ))
      )
        errors.push('Possible existing centre: use its stable ID/version for an explicit update, or skip.');
      if (row.key === failKey) errors.push('Simulated row failure; retry this row only.');
      if (errors.length) {
        row.result = 'Failed';
        row.message = [...new Set(errors)].join(' ');
        continue;
      }
      let c: ExerciseCentre;
      if (row.decision === 'Update') {
        const result = this.centres.saveProfile(p, old!.id, old!.version, {
          ...profileOf(old!),
          name: fields.name,
          barangay: fields.barangay,
          address: fields.address,
          manager: fields.manager,
          contact: fields.contact,
          capacity: fields.capacity === '' ? null : Number(fields.capacity),
          status: fields.status as ExerciseCentre['status'],
          proposed_lat: fields.latitude === '' ? null : Number(fields.latitude),
          proposed_lng: fields.longitude === '' ? null : Number(fields.longitude),
          location_source: fields.location_source,
        });
        if (!result.ok) {
          row.result = 'Failed';
          row.message = result.errors.join(' ');
          continue;
        }
        c = result.centre;
      } else {
        c = {
          ...exerciseCentre(crypto.randomUUID(), fields.name, fields.barangay),
          address: fields.address,
          manager: fields.manager,
          contact: fields.contact,
          capacity: fields.capacity === '' ? null : Number(fields.capacity),
          status: fields.status as ExerciseCentre['status'],
          proposed_lat: fields.latitude === '' ? null : Number(fields.latitude),
          proposed_lng: fields.longitude === '' ? null : Number(fields.longitude),
          location_source: fields.location_source,
        };
        const result = this.centres.create(p, c);
        if (!result.ok) {
          row.result = 'Failed';
          row.message = result.errors.join(' ');
          continue;
        }
        c = result.centre;
      }
      this.locations.update((all) => {
        const previous = all[c.id],
          fingerprint = this.fingerprint(c, c.address);
        return {
          ...all,
          [c.id]:
            previous?.fingerprint === fingerprint
              ? previous
              : { address: c.address, source: 'Administrator supplied', reviewed: false, fingerprint },
        };
      });
      this.receipts.set(row.key, { id: c.id, actor: p.id, payload: JSON.stringify(fields) });
      row.result = 'Saved';
      row.message = 'Saved in this exercise session as ' + c.id + '. Location remains unreviewed.';
    }
  }
}
