import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { centrePermission } from '../core/centre-review';
import { CentreIntakeStore, INTAKE_COLUMNS, IntakeFields, IntakeRow, blankIntake, parseCentreCsv } from '../core/centre-intake';
import { templateFileName } from '../core/file-names';
@Component({
  selector: 'app-centre-intake',
  imports: [FormsModule, RouterLink],
  templateUrl: './centre-intake.html',
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class CentreIntakePage {
  readonly access = inject(AccessService);
  readonly store = inject(CentreIntakeStore);
  readonly fields = signal(blankIntake());
  readonly rows = signal<IntakeRow[]>([]);
  readonly mode = signal('single');
  readonly filename = signal('');
  readonly error = signal('');
  readonly committed = signal(false);
  readonly reviewed = signal(false);
  readonly unavailable = signal(false);
  readonly simulateFailure = signal(false);
  readonly canWrite = computed(() => this.access.mode === 'local' && centrePermission(this.access.current(), 'Publish'));
  readonly columns = INTAKE_COLUMNS;
  readonly barangays = computed(() =>
    BARANGAYS.filter(
      (b) =>
        this.access.current().superAdmin ||
        this.access.current().scope === 'lgu' ||
        (this.access.current().scope as string[]).includes(b.name),
    ).map((b) => b.name),
  );
  readonly summary = computed(() => ({
    valid: this.rows().filter((r) => !r.errors.length).length,
    errors: this.rows().filter((r) => r.errors.length).length,
    duplicates: this.rows().filter((r) => r.matches.length).length,
    saved: this.rows().filter((r) => r.result === 'Saved').length,
    failed: this.rows().filter((r) => r.result === 'Failed').length,
    skipped: this.rows().filter((r) => r.result === 'Skipped' || r.decision === 'Skip').length,
  }));
  readonly labels: Record<keyof IntakeFields, string> = {
    centre_id: 'Center ID (updates only)',
    expected_version: 'Expected version (updates only)',
    name: 'Center name',
    barangay: 'Barangay',
    address: 'Location / address',
    manager: 'Accountable manager',
    contact: 'Contact details',
    capacity: 'People capacity (blank unknown)',
    status: 'Operating status',
    latitude: 'Supplied latitude (optional)',
    longitude: 'Supplied longitude (optional)',
    location_source: 'Coordinate source',
  };
  constructor() {
    effect(() => {
      this.access.current();
      this.fields.set(blankIntake());
      this.rows.set([]);
      this.filename.set('');
      this.error.set('');
      this.reviewed.set(false);
      this.committed.set(false);
    });
  }
  setField(key: keyof IntakeFields, value: string) {
    this.fields.update((f) => ({ ...f, [key]: value }));
  }
  switchMode(mode: string) {
    this.mode.set(mode);
    this.rows.set([]);
    this.reviewed.set(false);
    this.committed.set(false);
    this.error.set('');
  }
  preview() {
    if (!this.canWrite()) return;
    this.rows.set(this.store.rows(this.access.current(), [{ fields: this.fields(), line: 1 }]));
    this.reviewed.set(false);
    this.committed.set(false);
  }
  async upload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.rows.set([]);
    this.error.set('');
    this.reviewed.set(false);
    this.committed.set(false);
    this.filename.set(file.name);
    const actor = this.access.current().id;
    try {
      if (file.size > 1024 * 1024) throw Error('File limit is 1 MB.');
      const text = await file.text();
      if (actor !== this.access.current().id) return;
      this.rows.set(this.store.rows(this.access.current(), parseCentreCsv(text)));
      if (!this.rows().length) this.error.set('The file has no data records.');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'File could not be read.');
    }
  }
  template() {
    const blob = new Blob([INTAKE_COLUMNS.join(',') + '\r\n,,,,,,,,Standby,,,\r\n'], { type: 'text/csv;charset=utf-8' }),
      url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = templateFileName('centers', 'csv');
    a.click();
    URL.revokeObjectURL(url);
  }
  commit() {
    if (!this.canWrite() || !this.reviewed() || this.unavailable()) {
      this.error.set('Review the rows and wait for the exercise service; input is retained.');
      return;
    }
    try {
      const rows = structuredClone(this.rows());
      const failed = this.simulateFailure() ? rows.find((r) => r.result !== 'Saved' && r.decision !== 'Skip')?.key : undefined;
      this.store.commit(this.access.current(), rows, failed);
      this.rows.set(rows);
      this.committed.set(true);
      this.error.set('');
    } catch (e) {
      this.error.set(String(e));
    }
  }
  cancel() {
    this.rows.set([]);
    this.reviewed.set(false);
    this.committed.set(false);
    this.filename.set('');
    this.error.set('');
  }
}
