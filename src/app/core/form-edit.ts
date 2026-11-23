import { FieldType, FormField, FormStep, ServiceDefinition, linkProblems } from './service-def';

/**
 * Changes to a service's form, and the checks before it can be published.
 * Plain functions on plain data, so the builder screen only wires them to buttons and they can be tested alone.
 * The functions that change a form change the steps they are given: pass a copy.
 */

/** Removes a step. Questions that depended on its questions are shown always, and ages lose their date. */
export function removeStep(steps: FormStep[], at: number) {
  const gone = new Set(steps.splice(at, 1)[0].fields.map((f) => f.key));
  for (const st of steps)
    for (const f of st.fields) {
      if (f.visibleWhenKey && gone.has(f.visibleWhenKey)) {
        delete f.visibleWhenKey;
        delete f.visibleWhenValueIn;
      }
      if (f.derivedFromKey && gone.has(f.derivedFromKey)) delete f.derivedFromKey;
    }
}

/** Adds a blank question to a step, with a key no other question has. */
export function addField(steps: FormStep[], at: number) {
  const used = new Set(steps.flatMap((x) => x.fields.map((f) => f.key)));
  let key = 'question_' + (steps[at].fields.length + 1);
  while (used.has(key)) key += '_2';
  steps[at].fields.push({ key, label: 'New question', type: 'text', required: true });
}

/** Removes a question. One shown only for an answer to it becomes always shown. */
export function removeField(steps: FormStep[], at: number, i: number) {
  const gone = steps[at].fields.splice(i, 1)[0];
  for (const st of steps)
    for (const f of st.fields)
      if (f.visibleWhenKey === gone.key) {
        delete f.visibleWhenKey;
        delete f.visibleWhenValueIn;
      }
}

/** "Show only when": each choice of every earlier "choose one" question, as "key=choice". */
export function conditionsFor(steps: FormStep[], ownKey: string): { value: string; label: string }[] {
  const order = steps.flatMap((s) => s.fields);
  const own = order.findIndex((f) => f.key === ownKey);
  return order
    .slice(0, Math.max(0, own))
    .filter((f) => f.type === 'select' && (f.options?.length ?? 0) > 0)
    .flatMap((f) => f.options!.map((o) => ({ value: f.key + '=' + o, label: f.label + ' is ' + o })));
}

/** The "key=choice" a question is shown for, or '' when it is always shown. */
export const conditionOf = (f: FormField) => (f.visibleWhenKey ? f.visibleWhenKey + '=' + (f.visibleWhenValueIn?.[0] ?? '') : '');

export type FieldEdit = 'label' | 'type' | 'options' | 'required' | 'derivedFromKey' | 'when';

/** Changes one thing about a question, keeping the rest of it consistent with its new type. */
export function editField(f: FormField, key: FieldEdit, value: string | boolean) {
  if (key === 'label') f.label = String(value).trim() || f.label;
  else if (key === 'required') f.required = !!value;
  else if (key === 'options')
    f.options = String(value)
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
  else if (key === 'derivedFromKey') f.derivedFromKey = String(value) || undefined;
  else if (key === 'when') {
    // Keys never hold '=', choices may: split at the first one only.
    const at = String(value).indexOf('=');
    const [k, v] = at < 0 ? ['', ''] : [String(value).slice(0, at), String(value).slice(at + 1)];
    if (k && v) {
      f.visibleWhenKey = k;
      f.visibleWhenValueIn = [v];
    } else {
      delete f.visibleWhenKey;
      delete f.visibleWhenValueIn;
    }
  } else {
    f.type = value as FieldType;
    if (f.type !== 'select' && f.type !== 'multiselect') delete f.options;
    else f.options ??= [];
    if (f.type !== 'derivedAge') delete f.derivedFromKey;
    else f.required = false;
  }
}

/**
 * Everything that stops a service from being published, in plain words. Empty when it is ready.
 * It repeats each step's own checks, so skipping through the stepper cannot publish something broken.
 */
export function publishIssues(d: ServiceDefinition, nameTaken: boolean): string[] {
  const out: string[] = [];
  const fields = d.formSpec.steps.flatMap((s) => s.fields);
  if (d.name.trim().length < 3) out.push('Give it a name.');
  if (nameTaken) out.push('That name is already in use.');
  if (!fields.length && !d.requirements.length) out.push('Add at least one question or one document to attach.');
  if (fields.some((f) => (f.type === 'select' || f.type === 'multiselect') && (f.options?.length ?? 0) < 2))
    out.push('Every "choose" question needs at least two choices.');
  if (fields.some((f) => f.type === 'derivedAge' && !f.derivedFromKey))
    out.push('Every age question needs the date it is worked out from.');
  if (!d.days.trim()) out.push('Say how long processing takes.');
  if (!d.group.trim()) out.push('Choose its section or group.');
  if (d.kind === 'dokyu' && d.payment.required) {
    if (!d.payment.methods.length) out.push('Choose at least one way to pay.');
    // A fixed fee has an amount; an assessed one is set on each request.
    if (d.payment.amount !== null && !(d.payment.amount > 0)) out.push('Set the fee amount.');
  }
  if (!d.process.length) out.push('List the steps the resident sees.');
  if (!d.rejectionReasons.length) out.push('Give at least one reason staff can pick when rejecting.');
  const labels = fields.map((f) => f.label.trim().toLowerCase());
  if (new Set(labels).size !== labels.length) out.push('Two questions have the same wording. Give each its own.');
  if (new Set(d.requirements.map((r) => r.toLowerCase())).size !== d.requirements.length) out.push('A document is listed twice.');
  out.push(...linkProblems(d.formSpec.steps));
  if (d.eligibility.minAge !== null && d.eligibility.maxAge !== null && d.eligibility.minAge > d.eligibility.maxAge)
    out.push('The youngest age is above the oldest age.');
  if (d.window.mode === 'dates' && !(d.window.from && d.window.to && d.window.from <= d.window.to))
    out.push('Set the opening and closing dates.');
  return out;
}
