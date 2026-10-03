import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { TAB_ITEMS } from '../core/nav';
import { SearchService } from '../core/search-service';
import { ServiceStore } from '../core/service-store';

const FORM = `MUNICIPAL SCHOLARSHIP PROGRAM APPLICATION FORM
I. APPLICANT
Name: ________
Date of Birth: ________
II. SCHOOL INFORMATION
Name of School: ______________
Course: ________ Year Level: ____
Type of school: ( ) Public ( ) Private
Requirements:
1. Certificate of Enrollment
2. Copy of grades
Signature of Applicant: ________`;

async function start(as = 'sa') {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body().querySelectorAll<T>('main ' + sel));
  const settle = async (ms = 60) => { await new Promise((r) => setTimeout(r, ms)); harness.detectChanges(); };
  const click = (el: Element) => { (el as HTMLElement).click(); harness.detectChanges(); };
  const type = (el: Element, value: string) => { (el as HTMLInputElement).value = value; el.dispatchEvent(new Event('input')); harness.detectChanges(); };
  const go = async (u: string) => { await harness.navigateByUrl(u); harness.detectChanges(); };
  const next = () => click(q('.nav .btn.primary')[0]);
  return { harness, q, settle, click, type, go, next, access, router: TestBed.inject(Router), store: TestBed.inject(ServiceStore) };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('adding a Tulong program from its form document', () => {
  it('builds the form from the upload, publishes it, and makes it part of the portal', async () => {
    const t = await start();
    await t.go('/tulong/programs');
    t.click(t.q('.toolbar .btn.primary')[0]); // Add a program
    await t.settle();
    expect(t.router.url).toBe('/tulong/add-program');

    // Step 1: basics. Next stays disabled until there is a name.
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true);
    t.type(t.q('.field.wide input')[0], 'Municipal Scholarship Program');
    t.next();

    // Step 2: upload. The portal reads the document.
    const input = t.q<HTMLInputElement>('.drop input')[0];
    Object.defineProperty(input, 'files', { value: [new File([FORM], 'Scholarship Form.txt', { type: 'text/plain' })] });
    input.dispatchEvent(new Event('change'));
    await t.settle(80);
    expect(text(t.q('.note.ok')[0])).toContain('found 4 fields in 1 steps and 2 requirements');
    expect(text(t.q('main')[0] ?? document.body)).toContain('Filled by the office');
    t.next();

    // Step 3: the fields can be checked and changed.
    const labels = t.q<HTMLInputElement>('tbody td:first-child input').map((i) => i.value);
    expect(labels).toEqual(['Name of School', 'Course', 'Year Level', 'Type of school']);
    t.next();

    // Step 4: requirements came from the document; processing time and a fee are set here.
    expect(t.q<HTMLTextAreaElement>('textarea')[0].value).toBe('Certificate of Enrollment\nCopy of grades');
    t.type(t.q('.field input[type=text]')[0], '5 working days');
    t.next();
    t.next(); // approval steps keep their defaults

    // Step 6: review, with the form as the app will show it.
    expect(text(t.q('.facts')[0])).toContain('4 questions in 1 steps, built from Scholarship Form.txt');
    expect(t.q('.phone .chips button').map(text)).toEqual(['1. Applicant Info', '2. School information', '3. Requirements & Attachments', '4. Review & Submit']);
    t.click(t.q('.nav .btn.primary')[0]); // Publish
    await t.settle();
    expect(t.router.url).toBe('/services/tulong_municipal_scholarship_program');

    const def = t.store.byKey('tulong_municipal_scholarship_program')!;
    expect(def.status).toBe('Published');
    expect(def.formSpec.steps[0].fields.find((f) => f.label === 'Type of school')).toMatchObject({ type: 'select', options: ['Public', 'Private'] });

    // It is in the catalogue, searchable, and an item access can be granted on.
    await t.go('/tulong/programs');
    expect(text(t.q('tbody tr')[0])).toContain('Municipal Scholarship Program');
    expect(TestBed.inject(SearchService).search('scholarship').some((h) => h.type === 'service')).toBe(true);
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).toContain('Municipal Scholarship Program');

    // Staff without a grant on it do not see it; with a grant they do.
    t.access.signIn('mswdo2');
    expect(TestBed.inject(SearchService).search('scholarship')).toEqual([]);
    await t.go('/services/tulong_municipal_scholarship_program');
    expect(text(t.q('h1')[0])).toBe('That service is not here');
    t.access.update('mswdo2', (p) => { p.tabs['tulong'].items['Municipal Scholarship Program'] = ['View']; return p; });
    await t.go('/services/tulong_municipal_scholarship_program');
    expect(text(t.q('h1')[0])).toBe('Municipal Scholarship Program');

    t.store.remove(def.key);
    expect(TAB_ITEMS['tulong'].flatMap((g) => g.items)).not.toContain('Municipal Scholarship Program');
  });

  it('adds a payment step when the service has a fee', async () => {
    const t = await start();
    await t.go('/dokyu/add-service');
    t.type(t.q('.field.wide input')[0], 'Certificate of Good Moral Character');
    t.next(); t.next();
    t.click(t.q('.btn.small')[0]); // Add a step
    t.click(t.q('.btn.small').find((b) => text(b) === 'Add a question')!);
    t.next();
    t.click(t.q<HTMLInputElement>('input[name=fee]')[1]); // a fixed amount
    expect(t.q<HTMLButtonElement>('.nav .btn.primary')[0].disabled).toBe(true); // needs an amount
    t.type(t.q('input[type=number]')[0], '75');
    t.type(t.q('.field input[type=text]')[0], 'Same day');
    t.next(); t.next();
    expect(text(t.q('.facts')[0])).toContain('₱75 · GCash, Maya, Onsite');
    expect(t.q('.phone .chips button').map(text)).toContain('4. Payment');
  });

  it('keeps a view-only person out of the builder', async () => {
    const t = await start('viewer');
    await t.go('/dokyu/add-service');
    expect(text(t.q('main')[0] ?? document.body)).toContain('does not let you add');
    expect(t.q('.nav')).toHaveLength(0);
  });
});
