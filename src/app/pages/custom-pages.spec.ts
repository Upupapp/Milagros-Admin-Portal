import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

async function open(url: string, as = 'sa') {
  localStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(AccessService).signIn(as);
  await harness.navigateByUrl(url);
  harness.detectChanges();
  return { harness, body: harness.routeNativeElement!.ownerDocument.body as HTMLElement };
}
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event('input'));
};

describe('duplicate accounts', () => {
  it('marks matching details and records a decision', async () => {
    const { harness, body } = await open('/residents/duplicate-accounts');
    expect(body.querySelectorAll('main section.card')).toHaveLength(2);
    expect(body.querySelectorAll('.same').length).toBeGreaterThan(0);
    (body.querySelector('main .btn.primary') as HTMLButtonElement).click();
    harness.detectChanges();
    // A decision waits for a second click: it changes what the resident can do.
    expect(body.querySelector('main section.card .pill')!.textContent).toContain('Possible duplicate');
    (body.querySelector('main [role=group] .btn.primary') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(body.querySelector('main section.card .pill')!.textContent).toContain('Same person');
  });

  it('gives a view-only person no decision', async () => {
    const { body } = await open('/residents/duplicate-accounts', 'viewer');
    const buttons = Array.from(body.querySelectorAll<HTMLButtonElement>('main section.card button.btn'));
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });
});

describe('ID card template', () => {
  it('changes the card when a detail is switched off, and keeps required ones locked', async () => {
    const { harness, body } = await open('/digital-id/id-card-templates');
    const card = () => body.querySelector('.idcard')!.textContent!;
    expect(card()).toContain('Brgy. Matanglad');
    const boxes = Array.from(body.querySelectorAll<HTMLInputElement>('main input[type=checkbox]'));
    expect(boxes[0].disabled).toBe(true); // Full name
    boxes[3].click(); // Barangay
    harness.detectChanges();
    expect(card()).not.toContain('Brgy. Matanglad');
  });
});

describe('broadcast composer', () => {
  it('needs a title, a message and an audience, then lists what was sent', async () => {
    const { harness, body } = await open('/notifications/broadcasts');
    const send = () =>
      Array.from(body.querySelectorAll<HTMLButtonElement>('main .btn.primary')).find((b) => b.textContent!.includes('Send'))!;
    expect(send().disabled).toBe(true);
    type(body.querySelector('main input[type=text]')!, 'Abiso');
    type(body.querySelector('main textarea')!, 'Open Monday to Thursday.');
    harness.detectChanges();
    expect(send().disabled).toBe(false);
    expect(body.querySelector('.alert')!.textContent).toContain('Open Monday to Thursday.');
    send().click();
    harness.detectChanges();
    expect(body.querySelector('main tbody tr')!.textContent).toContain('Abiso');
    expect(body.querySelector('main tbody tr')!.textContent).toContain('Whole LGU');
  });

  it('does not let a view-only person send', async () => {
    const { harness, body } = await open('/notifications/broadcasts', 'viewer');
    type(body.querySelector('main input[type=text]')!, 'Abiso');
    type(body.querySelector('main textarea')!, 'Hello');
    harness.detectChanges();
    const send = Array.from(body.querySelectorAll<HTMLButtonElement>('main .btn.primary')).find((b) => b.textContent!.includes('Send'))!;
    expect(send.disabled).toBe(true);
    expect(body.textContent).toContain('does not include: Send');
  });
});
