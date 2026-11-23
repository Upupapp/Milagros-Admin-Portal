import { detectForm, docxXmlToText, readDocument, toKey, unzipEntry } from './service-def';

const SCHOLARSHIP = `Republic of the Philippines
Municipality of Milagros
MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION FORM

I. APPLICANT
Name: ______________________
Address: ___________________
Date of Birth: ________  Age: ____
Contact Number: ____________

II. SCHOOL INFORMATION
Name of School: ______________________
Course: ____________  Year Level: ______
General Average: ________
Type of school: ( ) Public ( ) Private
Are you a 4Ps beneficiary? Yes / No

III. FAMILY
Monthly Family Income: __________
Reason for applying: _______________________________

Requirements:
1. Certificate of Enrollment
2. Copy of grades from the last semester
3. Barangay Certificate of Indigency

Signature of Applicant: ____________
Approved by: ____________
Date Received: ____________`;

describe('reading a form document', () => {
  it('turns a scholarship form into steps, fields and requirements', () => {
    const d = detectForm(SCHOLARSHIP);
    expect(d.title).toBe('MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION');
    expect(d.steps.map((s) => s.label)).toEqual(['School information', 'Family']);
    const school = d.steps[0].fields;
    expect(school.map((f) => f.label)).toEqual([
      'Name of School',
      'Course',
      'Year Level',
      'General Average',
      'Type of school',
      'Are you a 4Ps beneficiary?',
    ]);
    expect(school.find((f) => f.label === 'Type of school')).toMatchObject({ type: 'select', options: ['Public', 'Private'] });
    expect(school.find((f) => f.label.startsWith('Are you'))).toMatchObject({ type: 'select', options: ['Yes', 'No'] });
    expect(school.find((f) => f.label === 'General Average')!.type).toBe('number');
    expect(d.steps[1].fields.map((f) => [f.label, f.type])).toEqual([
      ['Monthly Family Income', 'number'],
      ['Reason for applying', 'textarea'],
    ]);
    expect(d.requirements).toEqual([
      'Certificate of Enrollment',
      'Copy of grades from the last semester',
      'Barangay Certificate of Indigency',
    ]);
  });

  it('leaves out what the profile already has and what the office fills, and says why', () => {
    const d = detectForm(SCHOLARSHIP);
    const why = Object.fromEntries(d.skipped.map((s) => [s.label, s.why]));
    expect(why['Name']).toContain('profile');
    expect(why['Date of Birth']).toContain('profile');
    expect(why['Contact Number']).toContain('profile');
    expect(why['Signature of Applicant']).toBe('Filled by the office');
    expect(why['Approved by']).toBe('Filled by the office');
    expect(d.steps.flatMap((s) => s.fields).some((f) => /signature|approved/i.test(f.label))).toBe(false);
  });

  it('gives every field a unique key', () => {
    const d = detectForm('DETAILS\nRemarks: ____\nRemarks: ____');
    expect(d.steps[0].fields.map((f) => f.key)).toEqual(['remarks', 'remarks_2']);
    expect(toKey('Año ng Pag-aaral!')).toBe('ano_ng_pag_aaral');
  });

  it('reads text out of a Word file, stored or compressed', async () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Name of School:</w:t></w:r><w:r><w:t xml:space="preserve"> ____</w:t></w:r></w:p><w:p><w:r><w:t>Tom &amp; Co</w:t></w:r></w:p></w:body></w:document>';
    expect(docxXmlToText(xml)).toBe('Name of School: ____\nTom & Co\n');

    // A minimal zip with one stored entry, built by hand.
    const name = new TextEncoder().encode('word/document.xml');
    const data = new TextEncoder().encode(xml);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, 0, true);
    central.set(name, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length, true);
    const zip = new Uint8Array([...local, ...central, ...end]);
    const out = await unzipEntry(zip.buffer, 'word/document.xml');
    expect(new TextDecoder().decode(out!)).toBe(xml);

    const read = await readDocument(new File([zip], 'Scholarship.docx'));
    expect(read.problem).toBe('');
    expect(detectForm(read.text).steps[0].fields[0].label).toBe('Name of School');
  });

  it('says plainly when a file type cannot be read', async () => {
    const worker =
      'file://' +
      (globalThis as unknown as { process: { cwd(): string } }).process.cwd() +
      '/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
    const pdf = await readDocument(new File([new Uint8Array([37, 80, 68, 70])], 'form.pdf', { type: 'application/pdf' }), worker);
    expect(pdf.text).toBe('');
    expect(pdf.problem).toContain('This PDF could not be opened');
    const photo = await readDocument(new File([new Uint8Array([1, 2, 3])], 'form.jpg', { type: 'image/jpeg' }));
    expect(photo.problem).toContain('cannot be read by the portal yet');
    const txt = await readDocument(new File(['Course: ____'], 'form.txt', { type: 'text/plain' }));
    expect(txt.text).toBe('Course: ____');
  });
});
