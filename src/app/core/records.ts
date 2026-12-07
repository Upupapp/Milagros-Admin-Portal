import { Injectable, inject, signal } from '@angular/core';
import { load, save } from './persist';
import { WorkflowStore } from './workflow';

/** Reads a row's cell by its column key. */
export type Get = (key: string) => string;

/** One thing a person can do to a record from its own page. */
export interface RecordAction {
  label: string;
  /** The status it moves to; the same status when it only records something. */
  to: string;
  /** The action the person must hold on the record's item. */
  action: string;
  danger?: boolean;
  /** What the person must type first. */
  ask?: { label: string; min: number; placeholder?: string; number?: boolean };
  /** Column the typed answer is stored in. */
  set?: string;
  /** Other columns the step sets, so the row does not contradict its new status. */
  also?: Record<string, string>;
  /** How the step reads in the record's activity. */
  says: (answer: string) => string;
}

/**
 * A list page whose rows are records with a page of their own, at /<tab>/<sub>/<id>.
 * Statuses are the ones the list already uses; none is invented here.
 */
export interface RecordSpec {
  /** Column that names a record. */
  id: string;
  noun: string;
  icon: string;
  title: (g: Get) => string;
  subtitle: (g: Get) => string;
  /** The access item actions are checked against; the sub function when left out. */
  item?: (g: Get) => string;
  /** Where the status is kept, when another page shares it. */
  statusKey?: (g: Get) => string;
  stages?: string[];
  facts: (g: Get) => [string, string][];
  steps: (status: string, g: Get) => RecordAction[];
  /** The resident the record is about, to link to their page. */
  resident?: (g: Get) => string;
  /** The request it belongs to: [tab, reference]. */
  request?: (g: Get) => [string, string] | null;
  /** Other pages worth opening from here. */
  links?: { label: string; path: string }[];
  first: (g: Get) => string;
  note?: string;
}

const refOf = (text: string) => text.split(' · ')[1] ?? '';
const nameOf = (text: string) => text.split(' · ')[0];

export const RECORD_SPECS: Record<string, RecordSpec> = {
  'sakuna/incident-reports': {
    id: 'ref',
    noun: 'Incident report',
    icon: 'alert',
    title: (g) => g('title'),
    subtitle: (g) => g('ref') + ' · Brgy. ' + g('barangay') + ' · ' + g('when'),
    stages: ['New', 'Acknowledged', 'Closed'],
    facts: (g) => [
      ['Report', g('title')],
      ['Reference', g('ref')],
      ['Barangay', g('barangay')],
      ['Where', g('place')],
      ['Reported', g('when')],
      ['Sent from', 'The Sakuna tab of the mobile app'],
      ['Photo', 'None kept in this demo'],
    ],
    steps: (s) =>
      s === 'New'
        ? [
            {
              label: 'Acknowledge',
              to: 'Acknowledged',
              action: 'Respond',
              ask: { label: 'Who is responding', min: 5, placeholder: 'MDRRMO team sent to the covered court' },
              says: (a) => 'Acknowledged. Responding: ' + a,
            },
          ]
        : s === 'Acknowledged'
          ? [
              {
                label: 'Add an update',
                to: 'Acknowledged',
                action: 'Respond',
                ask: { label: 'Update', min: 5 },
                says: (a) => 'Update: ' + a,
              },
              {
                label: 'Close the report',
                to: 'Closed',
                action: 'Respond',
                ask: { label: 'What was done', min: 10, placeholder: 'Road cleared at 6:10 AM. No injuries.' },
                says: (a) => 'Closed. ' + a,
              },
            ]
          : [],
    links: [
      { label: 'Send an advisory', path: '/sakuna/advisories-and-alerts' },
      { label: 'Evacuation centers', path: '/sakuna/evacuation-centres' },
    ],
    first: (g) => 'Reported in the app, ' + g('when'),
  },
  'sakuna/evacuation-centres': {
    id: 'centre',
    noun: 'Evacuation center',
    icon: 'home',
    title: (g) => g('centre'),
    subtitle: (g) => 'Brgy. ' + g('barangay') + ' · room for ' + g('cap') + ' people · ' + g('occ') + ' occupied',
    facts: (g) => [
      ['Center', g('centre')],
      ['Barangay', g('barangay')],
      ['Capacity', g('cap') + ' people'],
      ['Occupied', g('occ')],
      ['Shown in the app as', g('status')],
    ],
    steps: (s) => {
      const count: RecordAction = {
        label: 'Update how full it is',
        to: s === 'Full' ? 'Open' : s,
        action: 'Respond',
        set: 'occ',
        ask: { label: 'Percent occupied, 0 to 100', min: 1, number: true },
        says: (a) => 'Occupancy updated to ' + a + '%',
      };
      if (s === 'Standby')
        return [
          {
            label: 'Open the center',
            to: 'Open',
            action: 'Respond',
            ask: { label: 'Why it is being opened', min: 5, placeholder: 'Flood watch in Tawad' },
            says: (a) => 'Opened. ' + a,
          },
        ];
      if (s === 'Open')
        return [
          count,
          { label: 'Mark as full', to: 'Full', action: 'Respond', also: { occ: '100' }, says: () => 'Marked as full' },
          {
            label: 'Close the center',
            to: 'Standby',
            action: 'Respond',
            danger: true,
            also: { occ: '0' },
            ask: { label: 'Why it is being closed', min: 5 },
            says: (a) => 'Closed, back on standby. ' + a,
          },
        ];
      if (s === 'Full')
        return [
          count,
          { label: 'Reopen with space', to: 'Open', action: 'Respond', says: () => 'Reopened with space' },
          {
            label: 'Close the center',
            to: 'Standby',
            action: 'Respond',
            danger: true,
            also: { occ: '0' },
            ask: { label: 'Why it is being closed', min: 5 },
            says: (a) => 'Closed, back on standby. ' + a,
          },
        ];
      return [];
    },
    links: [{ label: 'Incident reports', path: '/sakuna/incident-reports' }],
    first: () => 'Listed as an evacuation center',
    note: 'Sample list.',
  },
  'sakuna/advisories-and-alerts': {
    id: 'title',
    noun: 'Advisory',
    icon: 'megaphone',
    title: (g) => g('title'),
    subtitle: (g) => 'To ' + g('aud') + ' · ' + (g('status') === 'Sent' ? 'sent ' + g('when') : 'not sent yet'),
    stages: ['Draft', 'Sent'],
    facts: (g) => [
      ['Advisory', g('title')],
      ['Sent to', g('aud')],
      ['When', g('when')],
      ['How residents get it', 'A notification they cannot mute, and a banner in the Sakuna tab'],
    ],
    steps: (s) =>
      s === 'Draft'
        ? [
            {
              label: 'Send it now',
              to: 'Sent',
              action: 'Publish',
              also: { when: 'Just now' },
              ask: { label: 'Type SEND to confirm', min: 4, placeholder: 'SEND' },
              says: () => 'Sent to residents',
            },
          ]
        : [],
    links: [{ label: 'Delivery log', path: '/notifications/delivery-log' }],
    first: () => 'Written as a draft',
    note: 'A sent advisory cannot be taken back.',
  },
  'payments/transactions': {
    id: 'ref',
    noun: 'Payment',
    icon: 'peso',
    title: (g) => g('ref'),
    subtitle: (g) => g('item') + ' · ' + g('amount') + ' · ' + g('method') + ' · Brgy. ' + g('barangay'),
    stages: ['Pending', 'Paid'],
    facts: (g) => [
      ['Reference number', g('ref')],
      ['Service', g('item')],
      ['Amount', g('amount')],
      ['Receipt type', g('method')],
      ['Barangay', g('barangay')],
      ['Status', g('status')],
    ],
    steps: (s) =>
      s === 'Pending'
        ? [
            {
              label: 'Mark as paid',
              to: 'Paid',
              action: 'Reconcile',
              ask: { label: 'Official receipt number', min: 3 },
              says: (a) => 'Marked as paid. Official receipt ' + a,
            },
          ]
        : s === 'Paid'
          ? [
              {
                label: 'Refund',
                to: 'Refunded',
                action: 'Refund',
                danger: true,
                ask: { label: 'Reason for the refund', min: 10, placeholder: 'The resident paid twice for the same request.' },
                says: (a) => 'Refunded. ' + a,
              },
            ]
          : [],
    links: [{ label: 'Reconciliation', path: '/payments/reconciliation' }],
    first: () => 'Payment started by the resident',
    note: 'Sample fees. Only Dokyu requests are paid for.',
  },
  'payments/reconciliation': {
    id: 'day',
    noun: 'Reconciliation',
    icon: 'check',
    title: (g) => 'Reconciliation: ' + g('day'),
    subtitle: (g) => g('n') + ' payments · ' + g('matched') + ' matched',
    facts: (g) => [
      ['Day', g('day')],
      ['Payments', g('n')],
      ['Matched to a request', g('matched')],
      ['Unmatched', g('un')],
      ['Result', g('status')],
    ],
    steps: (s, g) =>
      s === 'Unmatched'
        ? [
            {
              label: 'Record what was found',
              to: 'Matched',
              action: 'Reconcile',
              also: { un: '0', matched: g('n') + ' of ' + g('n') },
              ask: {
                label: 'What the unmatched payment was',
                min: 10,
                placeholder: 'Paid onsite and encoded a day late under DOK-2026-1160.',
              },
              says: (a) => 'Resolved. ' + a,
            },
          ]
        : [],
    links: [{ label: 'Transactions', path: '/payments/transactions' }],
    first: () => 'Compared the payments received with the requests paid for',
    note: 'A payment is unmatched when money was received with no paid request to pair it with, or the other way round.',
  },
  'dokyu/release-and-pickup': {
    id: 'doc',
    noun: 'Document for pickup',
    icon: 'box',
    title: (g) => nameOf(g('doc')),
    subtitle: (g) => refOf(g('doc')) + ' · ' + g('name') + ' · pickup at ' + g('where'),
    item: (g) => nameOf(g('doc')),
    statusKey: (g) => 'dokyu/request-queue/' + refOf(g('doc')),
    stages: ['Mark to Release', 'Released'],
    facts: (g) => [
      ['Document', nameOf(g('doc'))],
      ['Request', refOf(g('doc'))],
      ['Resident', g('name')],
      ['Pickup at', g('where')],
      [g('status') === 'Released' ? 'Released' : 'Waiting', g('since')],
    ],
    steps: (s) =>
      s === 'Mark to Release'
        ? [
            {
              label: 'Release',
              to: 'Released',
              action: 'Release',
              ask: { label: 'Released to', min: 3, placeholder: 'Name of the person who received it' },
              says: (a) => 'Released to ' + a,
            },
          ]
        : [],
    resident: (g) => g('name'),
    request: (g) => ['dokyu', refOf(g('doc'))],
    first: () => 'Approved and marked for release',
    note: 'Check the Resident ID of whoever collects the document before handing it over.',
  },
  'tulong/payouts': {
    id: 'program',
    noun: 'Payout',
    icon: 'heart',
    title: (g) => nameOf(g('program')),
    subtitle: (g) => refOf(g('program')) + ' · ' + g('name') + ' · Brgy. ' + g('barangay'),
    item: (g) => nameOf(g('program')),
    statusKey: (g) => 'tulong/applications/' + refOf(g('program')),
    stages: ['Approved', 'Mark to Release', 'Released'],
    facts: (g) => [
      ['Program', nameOf(g('program'))],
      ['Application', refOf(g('program'))],
      ['Resident', g('name')],
      ['Barangay', g('barangay')],
      ['Amount', g('amount')],
    ],
    steps: (s) =>
      s === 'Approved'
        ? [{ label: 'Mark to release', to: 'Mark to Release', action: 'Process', says: () => 'Marked for release' }]
        : s === 'Mark to Release'
          ? [
              {
                label: 'Record the payout',
                to: 'Released',
                action: 'Release',
                ask: { label: 'Received by', min: 3, placeholder: 'Name of the person who received it' },
                says: (a) => 'Released to ' + a,
              },
            ]
          : [],
    resident: (g) => g('name'),
    request: (g) => ['tulong', refOf(g('program'))],
    first: () => 'Application approved',
    note: 'Residents never pay for Tulong. Amounts are set by each program and are not shown in this sample.',
  },
  'notifications/delivery-log': {
    id: 'msg',
    noun: 'Delivery',
    icon: 'send',
    title: (g) => g('msg'),
    subtitle: (g) => 'To ' + g('aud') + ' · ' + g('when'),
    facts: (g) => [
      ['Message', g('msg')],
      ['Audience', g('aud')],
      ['Sent', g('when')],
      ['Delivered', g('del')],
      ['Status', g('status')],
    ],
    steps: () => [],
    links: [
      { label: 'Broadcasts', path: '/notifications/broadcasts' },
      { label: 'Templates', path: '/notifications/templates' },
    ],
    first: (g) => (g('status') === 'Scheduled' ? 'Scheduled for ' : 'Sent ') + g('when'),
    note: 'Notifications here are samples.',
  },
  'support/problem-reports': {
    id: 'name',
    noun: 'Problem report',
    icon: 'help',
    title: (g) => g('about'),
    subtitle: (g) => 'From ' + g('name') + ' · Brgy. ' + g('barangay'),
    stages: ['New', 'Replied', 'Closed'],
    facts: (g) => [
      ['From', g('name')],
      ['Barangay', g('barangay')],
      ['About', g('about')],
      ['Message', g('text')],
    ],
    steps: (s) => {
      const reply: RecordAction = {
        label: s === 'New' ? 'Reply' : 'Reply again',
        to: 'Replied',
        action: 'Reply',
        ask: { label: 'Your reply to the resident', min: 10 },
        says: (a) => 'Replied: ' + a,
      };
      const close: RecordAction = { label: 'Close the report', to: 'Closed', action: 'Close', says: () => 'Closed' };
      // FE-29 (owner, 18 Nov 2026): a new report can be closed before anyone replied; the closing note is then the answer
      // the resident reads, so it is asked for.
      const closeNew: RecordAction = {
        label: 'Close without a reply',
        to: 'Closed',
        action: 'Close',
        ask: { label: 'Closing note: the resident reads it as the answer', min: 5, placeholder: 'Already fixed in the latest app update' },
        says: (a) => 'Closed: ' + a,
      };
      return s === 'New' ? [reply, closeNew] : s === 'Replied' ? [reply, close] : [];
    },
    resident: (g) => g('name'),
    links: [{ label: 'Help & FAQ', path: '/support/help-and-faq' }],
    first: () => 'Sent from Help and support in the app',
  },
  'support/privacy-requests': {
    id: 'name',
    noun: 'Privacy request',
    icon: 'shield',
    title: (g) => g('type'),
    subtitle: (g) => 'From ' + g('name') + ' · received ' + g('when') + ' · handled by ' + g('by'),
    stages: ['Pending Review', 'Under Verification', 'Released'],
    facts: (g) => [
      ['Resident', g('name')],
      ['Request', g('type')],
      ['Received', g('when')],
      ['Handled by', g('by')],
    ],
    steps: (s) =>
      s === 'Pending Review'
        ? [
            {
              label: "Confirm the resident's identity",
              to: 'Under Verification',
              action: 'Reply',
              also: { by: 'In progress' },
              ask: { label: 'How it was confirmed', min: 5, placeholder: 'Resident ID checked at the municipal hall' },
              says: (a) => 'Identity confirmed. ' + a,
            },
          ]
        : s === 'Under Verification'
          ? [
              {
                label: 'Record what was done',
                to: 'Released',
                action: 'Close',
                ask: { label: 'What was done and how the resident was told', min: 10 },
                says: (a) => 'Completed. ' + a,
              },
              {
                label: 'Decline',
                to: 'Rejected',
                action: 'Close',
                danger: true,
                ask: { label: 'Reason the resident will read', min: 10 },
                says: (a) => 'Declined. ' + a,
              },
            ]
          : [],
    resident: (g) => g('name'),
    links: [{ label: 'Data retention', path: '/settings/data-retention' }],
    first: (g) => 'Requested by the resident, ' + g('when'),
    note: 'Requests under the Data Privacy Act of 2012 (RA 10173).',
  },
};

export interface Note {
  what: string;
  by: string;
  at: string;
}

/** What was done on each record. Kept in the browser with the statuses (see persist.ts). */
@Injectable({ providedIn: 'root' })
export class RecordStore {
  private readonly flow = inject(WorkflowStore);
  private readonly notes = signal<Record<string, Note[]>>(load('record-notes.v1', {}));
  private readonly fields = signal<Record<string, Record<string, string>>>(load('record-fields.v1', {}));

  notesOf(key: string) {
    return this.notes()[key] ?? [];
  }
  /** Values typed on the record's page that replace a column's sample value. */
  fieldsOf(key: string) {
    return this.fields()[key] ?? {};
  }

  act(key: string, statusKey: string, from: string, step: RecordAction, answer: string, by: string, title: string) {
    const what = step.says(answer);
    this.notes.update((n) => ({ ...n, [key]: [...(n[key] ?? []), { what, by, at: 'Just now' }] }));
    if (step.set || step.also)
      this.fields.update((f) => ({ ...f, [key]: { ...(f[key] ?? {}), ...(step.set ? { [step.set]: answer } : {}), ...step.also } }));
    save('record-notes.v1', this.notes());
    save('record-fields.v1', this.fields());
    const text = what.charAt(0).toLowerCase() + what.slice(1).replace(/\.$/, '') + ' (' + title + ').';
    if (step.to !== from) this.flow.move(statusKey, step.to, by, text);
    else this.flow.note(by, text);
  }
}
