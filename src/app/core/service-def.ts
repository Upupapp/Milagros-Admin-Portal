/**
 * A service an admin adds in the portal. The shape follows the mobile app's
 * `CatalogItem` + `ServiceFormSpec` (lib/models/service_form_spec.dart), so the app's
 * request wizard can render it without new code: Applicant Info → each step here →
 * Requirements & Attachments → Review & Submit.
 */
export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'multiselect' | 'checkbox' | 'derivedAge';

export interface FormField {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  hint?: string;
  options?: string[];
  /** For derivedAge: the key of the date field the age comes from. */
  derivedFromKey?: string;
  /** Show this question only while another question holds one of these answers (the app's visibleWhen). */
  visibleWhenKey?: string;
  visibleWhenValueIn?: string[];
}

export interface FormStep {
  label: string;
  description?: string;
  fields: FormField[];
}

export interface ServiceDefinition {
  key: string;
  kind: 'dokyu' | 'tulong';
  name: string;
  /** Dokyu section or Tulong group, as shown in the app's catalogue. */
  group: string;
  office: string;
  description: string;
  /** "Free", an amount such as "₱50.00", or "Assessed by the office". */
  fee: string;
  payment: { required: boolean; amount: number | null; methods: string[] };
  days: string;
  requirements: string[];
  process: string[];
  /** Who handles requests: the resident's barangay, or the municipal office. */
  handledBy: 'barangay' | 'lgu';
  formSpec: { steps: FormStep[] };
  source: { fileName: string; readAs: string } | null;
  /** Draft: only its author sees it. Published: open. Paused: listed but closed to new requests. Archived: gone from the app, kept for the record. */
  status: 'Draft' | 'Published' | 'Paused' | 'Archived';
  createdBy: string;
  /** Goes up each time a published service is changed. Requests keep the version they started with. */
  version: number;
  /** Dokyu: what the resident receives and where. */
  output: { what: string; validity: string; pickup: string };
  /** Tulong: what help is given. Residents never pay for Tulong. */
  assistance: { form: 'Cash' | 'Goods' | 'Service'; amount: string };
  /** When requests are accepted. */
  window: { mode: 'always' | 'dates'; from: string; to: string; slots: number | null };
  /** Who may apply, beyond being a verified resident. */
  eligibility: { minAge: number | null; maxAge: number | null; barangays: string[]; oncePer: 'none' | 'year' | 'ever' };
  /** Reasons staff can pick when rejecting, each shown to the resident. */
  rejectionReasons: string[];
  /** Staff given this service when it is published, with what they may do. */
  staff: { personId: string; actions: string[] }[];
  /** People the last publish gave this service to, so a later publish can take it back from those dropped. */
  granted?: string[];
  history: { version: number; by: string; note: string }[];
}

export const STATUS_IN_CATALOGUE: Record<ServiceDefinition['status'], string> = {
  Draft: 'Draft',
  Published: 'Open',
  Paused: 'Closed',
  Archived: 'Archived',
};

/** The app's fallback rejection reason, and a common one, as starting points. */
export const DEFAULT_REJECTION_REASONS = [
  'The information you submitted did not match the information shown on your valid ID. Please review your details and submit the correct information.',
  'The stated purpose requires supporting documentation that was not included with your request. Please attach the required supporting document and resubmit.',
];

export function blankService(kind: 'dokyu' | 'tulong', by: string, group: string): ServiceDefinition {
  return {
    key: '',
    kind,
    name: '',
    group,
    office: kind === 'tulong' ? 'MSWDO' : 'Barangay hall',
    description: '',
    fee: 'Free',
    payment: { required: false, amount: null, methods: ['GCash', 'Maya', 'Onsite'] },
    days: '',
    requirements: [],
    process: ['Submit Request', 'Verification', 'Approval', 'Release'],
    handledBy: kind === 'tulong' ? 'lgu' : 'barangay',
    formSpec: { steps: [] },
    source: null,
    status: 'Draft',
    createdBy: by,
    version: 1,
    output: { what: '', validity: '', pickup: kind === 'dokyu' ? 'Barangay hall' : 'Municipal office' },
    assistance: { form: 'Cash', amount: '' },
    window: { mode: 'always', from: '', to: '', slots: null },
    eligibility: { minAge: null, maxAge: null, barangays: [], oncePer: 'none' },
    rejectionReasons: [...DEFAULT_REJECTION_REASONS],
    staff: [],
    history: [],
  };
}

/** What the resident gets, in a line: the document and its fee, or the kind of help. */
export function describeGets(d: ServiceDefinition): string {
  if (d.kind === 'tulong')
    return (
      (d.assistance.form === 'Cash' ? 'Cash' : d.assistance.form === 'Goods' ? 'Goods' : 'A service') +
      (d.assistance.amount ? ': ' + d.assistance.amount : '')
    );
  return (
    (d.output.what || d.name) +
    (d.output.validity ? ', valid ' + d.output.validity : '') +
    ' · pick up at ' +
    d.output.pickup.toLowerCase() +
    ' · ' +
    d.fee +
    (d.payment.required ? ' by ' + d.payment.methods.join(', ') : '')
  );
}

/** Who can apply, in a line. Being a verified resident always comes first. */
export function describeWho(d: ServiceDefinition): string {
  const e = d.eligibility;
  const parts = ['Verified residents'];
  if (e.barangays.length) parts.push('of ' + e.barangays.join(', '));
  if (e.minAge !== null || e.maxAge !== null)
    parts.push('aged ' + (e.minAge ?? 0) + (e.maxAge !== null ? ' to ' + e.maxAge : ' and above'));
  if (e.oncePer !== 'none') parts.push(e.oncePer === 'year' ? 'once a year' : 'once only');
  return parts.join(', ');
}

/** When requests are taken, in a line. */
export function describeWhen(d: ServiceDefinition): string {
  const w = d.window;
  return (w.mode === 'always' ? 'Always open' : w.from + ' to ' + w.to) + (w.slots !== null ? ' · up to ' + w.slots + ' applicants' : '');
}

/** Today as YYYY-MM-DD in the browser's own time, not UTC: a window opens at local midnight. */
export function todayIso(d = new Date()): string {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** What is wrong with a form's "show only when" and "age from a date" links, in plain words. Empty when all are sound. */
export function linkProblems(steps: FormStep[]): string[] {
  const out: string[] = [];
  const order = steps.flatMap((s) => s.fields);
  order.forEach((f, i) => {
    if (f.visibleWhenKey) {
      const j = order.findIndex((x) => x.key === f.visibleWhenKey);
      const on = order[j];
      if (j < 0) out.push('"' + f.label + '" is shown only for an answer to a question that is no longer in the form.');
      else if (j >= i)
        out.push('"' + f.label + '" depends on "' + on.label + '", which comes after it. Move it later, or change "Show only when".');
      else if (on.type !== 'select')
        out.push('"' + f.label + '" depends on "' + on.label + '", which is no longer a "choose one" question.');
      else if (!(f.visibleWhenValueIn ?? []).every((v) => on.options?.includes(v)))
        out.push('"' + f.label + '" is shown for a choice that "' + on.label + '" no longer has.');
    }
    if (f.type === 'derivedAge' && f.derivedFromKey && !order.some((x) => x.key === f.derivedFromKey && x.type === 'date'))
      out.push('"' + f.label + '" is worked out from a date question that is no longer in the form.');
  });
  return out;
}

/** Whether a question is shown, given the answers so far. */
export function isVisible(f: FormField, answers: Record<string, string>, all: FormField[] = []): boolean {
  if (!f.visibleWhenKey) return true;
  // The question it depends on must itself be showing: an answer left behind in a hidden question does not count.
  const on = all.find((x) => x.key === f.visibleWhenKey);
  if (
    on &&
    on !== f &&
    !isVisible(
      on,
      answers,
      all.filter((x) => x !== f),
    )
  )
    return false;
  return (f.visibleWhenValueIn ?? []).includes(answers[f.visibleWhenKey] ?? '');
}

/** Why a service cannot take a new request right now, or '' if it can. */
export function closedReason(d: ServiceDefinition, today: string, openRequests: number): string {
  if (d.status === 'Draft') return 'This is still a draft.';
  if (d.status === 'Paused') return 'This is paused. Resume it to accept requests.';
  if (d.status === 'Archived') return 'This is archived.';
  if (d.window.mode === 'dates') {
    if (d.window.from && today < d.window.from) return 'The window opens on ' + d.window.from + '.';
    if (d.window.to && today > d.window.to) return 'The window closed on ' + d.window.to + '.';
  }
  if (d.window.slots !== null && openRequests >= d.window.slots) return 'All ' + d.window.slots + ' slots are taken.';
  return '';
}

/** Why a resident may not apply, or '' if they may. Being a verified resident is always required. */
export function ineligibleReason(
  d: ServiceDefinition,
  r: { barangay: string; age: number | null; verified: boolean; already: boolean },
): string {
  if (!r.verified) return 'Only verified residents can apply.';
  const e = d.eligibility;
  if (e.barangays.length && !e.barangays.includes(r.barangay)) return 'This is only for residents of ' + e.barangays.join(', ') + '.';
  if (e.minAge !== null && r.age !== null && r.age < e.minAge) return 'Applicants must be at least ' + e.minAge + ' years old.';
  if (e.maxAge !== null && r.age !== null && r.age > e.maxAge) return 'Applicants must be ' + e.maxAge + ' years old or younger.';
  if (e.oncePer !== 'none' && r.already)
    return e.oncePer === 'year' ? 'This resident already applied this year.' : 'This resident already applied before.';
  return '';
}

export const FIELD_TYPES: { type: FieldType; label: string }[] = [
  { type: 'text', label: 'Short text' },
  { type: 'textarea', label: 'Long text' },
  { type: 'number', label: 'Number' },
  { type: 'date', label: 'Date' },
  { type: 'select', label: 'Choose one' },
  { type: 'multiselect', label: 'Choose several' },
  { type: 'checkbox', label: 'Tick box' },
  { type: 'derivedAge', label: 'Age (from a date)' },
];

export const toKey = (label: string) =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40) || 'field';

export interface Detection {
  steps: FormStep[];
  requirements: string[];
  /** Lines that looked like fields but were left out, and why. */
  skipped: { label: string; why: string }[];
  title: string;
}

/** The app's first wizard step already asks for these, from the resident's profile. */
const PROFILE = new RegExp(
  '^(' +
    [
      '((full|complete) )?name( of (the )?applicant)?',
      "applicant'?s? name",
      '(first|middle|last|given|family) ?name',
      'surname',
      'apelyido',
      'pangalan',
      '((complete|home|present|permanent) )?address',
      'tirahan',
      'barangay',
      'purok',
      'sitio',
      '(contact|mobile|cellphone|telephone|phone|cp)( ?(no|number)\\.?)?',
      'e-?mail( address)?',
      '(date of birth|birth ?date|birthday|kapanganakan)',
      'sex',
      'gender',
      'kasarian',
      'civil status',
      'age',
      'edad',
    ].join('|') +
    ')$',
  'i',
);
/** Lines the office fills, not the resident. */
const OFFICE =
  /signature|lagda|approved by|noted by|received by|verified by|prepared by|certified by|recommending|for office use|official use|o\.?r\.? ?(no|number)|control (no|number)|reference (no|number)|date (issued|received|filed|approved)|ctc (no|number)|amount paid|issued (at|on)|remarks by/i;
const REQ_HEAD =
  /^(documentary )?requirements?|^mga kailangan|^attachments?|^supporting documents|^(please )?(attach|submit|bring)\b|^kalakip/i;
const BOX = /\(\s?\)|\[\s?\]|☐|□|◻|⬜|_{1,2}\s(?=[A-Z])/g;

function inferType(label: string): { type: FieldType; options?: string[] } {
  const l = label.toLowerCase();
  if (/\b(date|petsa|kailan|when)\b/.test(l)) return { type: 'date' };
  if (/\b(sex|gender|kasarian)\b/.test(l)) return { type: 'select', options: ['Male', 'Female'] };
  if (/civil status/.test(l)) return { type: 'select', options: ['Single', 'Married', 'Widowed', 'Separated'] };
  if (
    /\b(amount|income|kita|sahod|salary|number of|no\. of|how many|ilan|bilang|grade|average|year level|units|quantity|magkano)\b/.test(l)
  )
    return { type: 'number' };
  if (/\b(reason|purpose|layunin|dahilan|describe|explain|details|remarks|statement|plans|involvement|paliwanag)\b/.test(l))
    return { type: 'textarea' };
  return { type: 'text' };
}

/**
 * Turns the text of a form document into wizard steps, fields and requirements.
 * It is a set of plain rules, not a model: it reads labels followed by a colon or a blank,
 * tick-box choices, headings and requirement lists. The admin reviews the result before publishing.
 */
export function detectForm(text: string): Detection {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const steps: FormStep[] = [];
  const requirements: string[] = [];
  const skipped: Detection['skipped'] = [];
  const used = new Set<string>();
  let title = '';
  let inReq = false;
  let current: FormStep | null = null;

  const step = (label: string) => {
    current = { label, fields: [] };
    steps.push(current);
  };
  const add = (rawLabel: string, forced?: { type: FieldType; options?: string[] }) => {
    const label = rawLabel
      .replace(/[:_.\s]+$/g, '')
      .replace(/^[\d.)\-•*\s]+/, '')
      .trim();
    if (label.length < 2 || label.length > 80) return;
    if (OFFICE.test(label)) {
      skipped.push({ label, why: 'Filled by the office' });
      return;
    }
    if (PROFILE.test(label)) {
      skipped.push({ label, why: "Already known from the resident's profile" });
      return;
    }
    let key = toKey(label);
    while (used.has(key)) key += '_2';
    used.add(key);
    if (!current) step('Details');
    current!.fields.push({ key, label, required: true, ...(forced ?? inferType(label)) });
  };

  for (const line of lines) {
    const bare = line.replace(/^[\d.)\-•*\s]+/, '');
    if (
      !title &&
      !/[:_]/.test(line) &&
      line.length > 5 &&
      line.length < 90 &&
      !/republic|province|municipality|office of|barangay\b/i.test(line)
    ) {
      title = line.replace(/\s+form$/i, '').trim();
      continue;
    }
    if (REQ_HEAD.test(bare)) {
      inReq = true;
      const rest = bare.split(':')[1]?.trim();
      if (rest) requirements.push(rest);
      continue;
    }

    // Tick-box choices: "Purpose: ( ) School ( ) Work" or "[ ] Yes [ ] No".
    const boxes = line.match(BOX);
    if (boxes && boxes.length >= 2) {
      const first = line.search(BOX);
      const label = line.slice(0, first).trim();
      const options = line
        .slice(first)
        .split(BOX)
        .map((o) => o.replace(/[_:]+/g, '').trim())
        .filter((o) => o && o.length < 40);
      if (options.length >= 2) {
        inReq = false;
        add(label || 'Choose one', { type: /check all|all that apply|lahat/i.test(line) ? 'multiselect' : 'select', options });
        continue;
      }
    }
    if (/\byes\s*\/\s*no\b|\boo\s*\/\s*hindi\b/i.test(line)) {
      inReq = false;
      add(line.replace(/[:(]?\s*(yes\s*\/\s*no|oo\s*\/\s*hindi)\s*\)?.*/i, ''), { type: 'select', options: ['Yes', 'No'] });
      continue;
    }

    const isField = /:\s*(_{2,}.*)?$/.test(line) || /_{3,}/.test(line);
    if (isField) {
      inReq = false;
      // One line can hold several blanks: "Course: ____ Year Level: ____".
      const parts = line
        .split(/_{2,}/)
        .map((p) => p.trim())
        .filter((p) => p && /[A-Za-z]/.test(p));
      for (const p of parts.length ? parts : [line]) add(p);
      continue;
    }
    if (inReq) {
      const item = bare.replace(/[;.]$/, '').trim();
      if (item.length > 3) requirements.push(item);
      continue;
    }

    // A short line with no colon or blank is a heading: start a new step.
    if (
      line.length <= 60 &&
      !/[.?!]$/.test(line) &&
      /^[A-Z0-9 ,&/'()-]+$/.test(line.replace(/^[IVX\d.]+\s*/, '')) &&
      /[A-Z]{3}/.test(line)
    ) {
      const label = line
        .replace(/^[IVX\d.)\s]+/, '')
        .toLowerCase()
        .replace(/\b\w/, (c) => c.toUpperCase());
      if (!OFFICE.test(label)) step(label);
    }
  }

  // An "Age" beside a date of birth becomes a computed age, as the app's form rule says.
  return { title, requirements, skipped, steps: steps.filter((s) => s.fields.length) };
}

// ----- reading the uploaded file

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Pulls one file out of a zip (a .docx is a zip). Supports stored and deflated entries. */
export async function unzipEntry(buf: ArrayBuffer, name: string): Promise<Uint8Array | null> {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return null;
  let p = v.getUint32(eocd + 16, true);
  const count = v.getUint16(eocd + 10, true);
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const entry = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (entry === name) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      return method === 0 ? data : method === 8 ? inflate(data) : null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** The text of a Word document, one paragraph per line. Tabs and line breaks are kept. */
export function docxXmlToText(xml: string): string {
  return xml
    .split(/<\/w:p>/)
    .map((para) => {
      const marked = para.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>');
      return Array.from(marked.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g))
        .map((m) => decodeXml(m[1]))
        .join('');
    })
    .join('\n');
}

/** `problem` means nothing could be read; `note` is something to know about what was read. */
export interface ReadResult {
  text: string;
  readAs: string;
  problem: string;
  note?: string;
}

/** Reads what it can from an uploaded form. Word and text files give text; others need typing in by hand. */
export async function readDocument(file: File, pdfWorkerSrc?: string): Promise<ReadResult> {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.docx')) {
      const xml = await unzipEntry(await file.arrayBuffer(), 'word/document.xml');
      if (!xml)
        return { text: '', readAs: 'Word document', problem: 'This Word file could not be opened. Save it again as .docx and retry.' };
      return { text: docxXmlToText(new TextDecoder().decode(xml)), readAs: 'Word document', problem: '' };
    }
    if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.csv') || file.type.startsWith('text/')) {
      return { text: await file.text(), readAs: 'Text file', problem: '' };
    }
    if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      const { pdfToText } = await import('./pdf-text');
      const { text, pages, read } = await pdfToText(await file.arrayBuffer(), pdfWorkerSrc);
      // A scan is a picture of a page: it has no text to read.
      if (text.replace(/\s/g, '').length < 20)
        return {
          text: '',
          readAs: 'Scanned PDF',
          problem:
            'This PDF is a scan, so it has no text to read. Only its name is kept, as the source. Upload the Word (.docx) version, or add the questions yourself in the Form questions step.',
        };
      return {
        text,
        readAs: 'PDF',
        problem: '',
        note:
          pages > read
            ? 'Only the first ' + read + ' of ' + pages + ' pages were read. Add any questions from the later pages yourself.'
            : '',
      };
    }
  } catch {
    if (name.endsWith('.pdf'))
      return {
        text: '',
        readAs: 'PDF',
        problem:
          'This PDF could not be opened. It may be damaged or locked with a password. Only its name is kept, as the source; add the questions yourself in the Form questions step.',
      };
    return { text: '', readAs: 'File', problem: 'The file could not be read. Try another copy.' };
  }
  const kind = file.type.startsWith('image/') ? 'Photo or scan' : name.endsWith('.doc') ? 'Old Word format (.doc)' : 'File';
  return {
    text: '',
    readAs: kind,
    problem:
      kind +
      ' files cannot be read by the portal yet; only the name of the file is kept, as the source. Upload the Word (.docx) version to build the form automatically, or add the fields by hand in the next step.',
  };
}
