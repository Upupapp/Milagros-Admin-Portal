import { addField, conditionOf, conditionsFor, editField, publishIssues, removeField, removeStep } from './form-edit';
import { FormStep, blankService } from './service-def';

const form = (): FormStep[] => [
  {
    label: 'School',
    fields: [
      { key: 'type', label: 'Type of school', type: 'select', required: true, options: ['Public', 'Private'] },
      { key: 'born', label: 'Date of birth', type: 'date', required: true },
    ],
  },
  {
    label: 'More',
    fields: [
      { key: 'tuition', label: 'Tuition', type: 'number', required: true, visibleWhenKey: 'type', visibleWhenValueIn: ['Private'] },
      { key: 'age', label: 'Age', type: 'derivedAge', required: false, derivedFromKey: 'born' },
    ],
  },
];

describe('editing a form', () => {
  it('offers a question only the choices of earlier "choose one" questions', () => {
    expect(conditionsFor(form(), 'tuition').map((c) => c.value)).toEqual(['type=Public', 'type=Private']);
    expect(conditionsFor(form(), 'type')).toEqual([]);
    expect(conditionOf(form()[1].fields[0])).toBe('type=Private');
  });

  it('frees questions that depended on a removed step or question', () => {
    const a = form();
    removeStep(a, 0);
    expect(a[0].fields[0].visibleWhenKey).toBeUndefined();
    expect(a[0].fields[1].derivedFromKey).toBeUndefined();
    const b = form();
    removeField(b, 0, 0);
    expect(b[1].fields[0].visibleWhenKey).toBeUndefined();
    expect(b[1].fields[1].derivedFromKey).toBe('born');
  });

  it('gives a new question a key no other has, and keeps a question consistent with its type', () => {
    const s = form();
    addField(s, 0);
    addField(s, 0);
    expect(new Set(s.flatMap((x) => x.fields.map((f) => f.key))).size).toBe(6);
    const f = s[0].fields[0];
    editField(f, 'type', 'text');
    expect(f.options).toBeUndefined();
    editField(f, 'when', 'born=a=b'); // a choice may hold '='
    expect(f).toMatchObject({ visibleWhenKey: 'born', visibleWhenValueIn: ['a=b'] });
    editField(f, 'when', '');
    expect(f.visibleWhenKey).toBeUndefined();
  });
});

describe('before publishing', () => {
  const ready = () => ({
    ...blankService('dokyu', 'Super Admin', 'Barangay'),
    name: 'Sample Clearance',
    days: 'Same day',
    requirements: ['Valid ID'],
  });

  it('passes a complete service and names each thing missing from an incomplete one', () => {
    expect(publishIssues(ready(), false)).toEqual([]);
    expect(publishIssues(ready(), true)).toEqual(['That name is already in use.']);
    expect(publishIssues({ ...ready(), name: 'x', days: '', requirements: [] }, false)).toEqual([
      'Give it a name.',
      'Add at least one question or one document to attach.',
      'Say how long processing takes.',
    ]);
  });

  it('wants an amount for a fixed fee but not for an assessed one, and a way to pay for both', () => {
    const paid = { required: true, amount: 0 as number | null, methods: ['Onsite'] };
    expect(publishIssues({ ...ready(), payment: paid }, false)).toEqual(['Set the fee amount.']);
    expect(publishIssues({ ...ready(), payment: { ...paid, amount: null } }, false)).toEqual([]);
    expect(publishIssues({ ...ready(), payment: { ...paid, amount: 75, methods: [] } }, false)).toEqual([
      'Choose at least one way to pay.',
    ]);
  });
});
