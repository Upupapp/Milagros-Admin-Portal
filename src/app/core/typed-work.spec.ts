import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { AccessService } from './access';
import { authGuard, guestGuard, pageAsked } from './guards';
import { TypedKeep, TypedParts, leaveTyped, typedPart, typedWork } from './typed-work';

/** Sample data only. A small page with a text box, a field the page fills in itself, and a button that changes a choice. */
@Component({
  template: `
    <label>Reason<input [value]="reason()" (input)="reason.set($any($event.target).value)" /></label>
    <button type="button" class="pick" (click)="choice.set('yes'); $event.stopPropagation()">Yes</button>
    <button type="button" class="other">Nothing</button>
  `,
})
class FormPage {
  readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly reason = signal('');
  readonly choice = signal('');
  readonly office = signal('');
  readonly typed = typedWork({
    read: () => ({ reason: this.reason(), choice: this.choice(), place: { office: this.office(), note: '' } }),
    write: (v) => {
      this.reason.set(v.reason);
      this.choice.set(v.choice);
      this.office.set(v.place.office);
    },
    key: () => 'form:' + this.id,
    ask: 'What you typed isn’t saved. Leave this page and discard it?',
  });
}
@Component({ template: 'Elsewhere' })
class Elsewhere {}

/** A page whose steps are components of their own; the page asks for all of them. */
@Component({ selector: 'app-sample-step', template: `<input class="step" (input)="text.set($any($event.target).value)" />` })
class SampleStep {
  readonly text = signal('');
  constructor() {
    typedPart(() => this.text().trim() || null);
  }
}
@Component({
  imports: [SampleStep],
  template: `
    @if (step()) {
      <app-sample-step />
    }
    <button type="button" (click)="step.set(!step())">Next step</button>
  `,
  providers: [TypedParts],
})
class StepsPage {
  readonly step = signal(false);
  private readonly parts = inject(TypedParts);
  /** Sent: the page keeps showing what was typed. */
  readonly sent = signal(false);
  readonly typed = typedWork({ read: () => ({ steps: this.parts.read() }), saved: () => this.sent(), ask: 'Leave?' });
}

describe('One question before typed work is lost (edge cases N24, N25, N27 to N29, 25 Dec 2026)', () => {
  const signedIn = signal<{ id: string } | null>({ id: 'p1' });
  const current = signal({ id: 'p1' });
  beforeEach(() => {
    signedIn.set({ id: 'p1' });
    current.set({ id: 'p1' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'form/:id', component: FormPage, canDeactivate: [leaveTyped] },
          { path: 'steps', component: StepsPage, canDeactivate: [leaveTyped] },
          { path: 'moved', redirectTo: 'elsewhere' },
          { path: 'gate', component: Elsewhere, canActivate: [() => inject(Router).createUrlTree(['/elsewhere'])] },
          { path: 'elsewhere', component: Elsewhere },
        ]),
        { provide: AccessService, useValue: { signedIn, current } },
      ],
    });
  });
  afterEach(() => vi.restoreAllMocks());

  async function open(id = 'a') {
    const h = await RouterTestingHarness.create();
    const page = await h.navigateByUrl('/form/' + id, FormPage);
    const el = h.routeNativeElement as HTMLElement;
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const type = (text: string) => {
      const box = el.querySelector('input')!;
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      h.detectChanges();
    };
    return { h, page, el, ask, type, router: TestBed.inject(Router) };
  }

  it('never asks on an untouched page, or about what the page filled in itself, whenever it arrives', async () => {
    const { page, el, ask, router } = await open();
    page.office.set('Filled by the page');
    el.querySelector<HTMLButtonElement>('.other')!.click();
    page.reason.set('Filled later, too');
    el.querySelector<HTMLButtonElement>('.other')!.click();
    expect(page.typed.dirty()).toBe(false);
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks about typed text: staying keeps the page, agreeing leaves, and typing it back to what it was asks nothing', async () => {
    const { page, ask, type, router } = await open();
    type('Sample reason');
    expect(await router.navigateByUrl('/elsewhere')).toBe(false);
    expect(ask).toHaveBeenCalledWith('What you typed isn’t saved. Leave this page and discard it?');
    expect(router.url).toBe('/form/a');
    expect(page.reason()).toBe('Sample reason');
    type('');
    expect(page.typed.dirty()).toBe(false);
    type('Sample reason');
    ask.mockReturnValue(true);
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
  });

  it('counts a choice made with a button, even one that keeps its click to itself', async () => {
    const { page, el } = await open();
    el.querySelector<HTMLButtonElement>('.pick')!.click();
    expect(page.typed.dirty()).toBe(true);
  });

  it('a filter or a page kept in the address never asks: the same page stays, with what was typed on it', async () => {
    const { page, ask, type, router } = await open();
    type('Typed');
    expect(await router.navigateByUrl('/form/a?q=flood&page=2')).toBe(true);
    expect(router.url).toBe('/form/a?q=flood&page=2');
    expect(ask).not.toHaveBeenCalled();
    expect(page.reason()).toBe('Typed');
    expect(page.typed.dirty()).toBe(true);
  });
  it('asks nothing after a save', async () => {
    const { page, ask, type, router } = await open();
    type('Sample reason');
    page.typed.settled();
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('text kept on top of a newer record still counts as unsaved, and typing it back asks nothing', async () => {
    const { page, ask, type, router } = await open();
    type('Typed');
    const stillTyped = page.typed.carry(['reason']);
    // Someone else saved first: their version is put in, and what was typed stays on it.
    page.choice.set('Their choice');
    page.typed.settled();
    expect(page.typed.dirty()).toBe(false);
    stillTyped();
    expect(page.typed.dirty()).toBe(true);
    expect(await router.navigateByUrl('/elsewhere')).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
    expect(page.reason()).toBe('Typed');
    type('');
    expect(page.typed.dirty()).toBe(false);
  });
  it('a newer record under a page where nothing was typed asks nothing', async () => {
    const { page, ask, router } = await open();
    page.reason.set('Filled by the page');
    const stillTyped = page.typed.carry(['reason']);
    page.choice.set('Their choice');
    page.typed.settled();
    stillTyped();
    expect(page.typed.dirty()).toBe(false);
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
  it('asks once when the way out goes through a redirect', async () => {
    const { ask, type, router } = await open();
    type('Sample reason');
    ask.mockReturnValue(true);
    await router.navigateByUrl('/gate');
    await until(() => router.url === '/elsewhere');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('a page asks about what was typed on one of its steps, not about a step that only opened', async () => {
    const h = await RouterTestingHarness.create();
    const page = await h.navigateByUrl('/steps', StepsPage),
      el = h.routeNativeElement as HTMLElement,
      next = () => {
        el.querySelector('button')!.click();
        h.detectChanges();
      };
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    next();
    expect(page.typed.dirty()).toBe(false);
    const box = el.querySelector<HTMLInputElement>('.step')!;
    box.value = 'Sample source';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.typed.dirty()).toBe(true);
    expect(await TestBed.inject(Router).navigateByUrl('/elsewhere')).toBe(false);
    // Sent, and still on the screen: nothing can be lost.
    page.sent.set(true);
    expect(page.typed.dirty()).toBe(false);
    page.sent.set(false);
    // The step was put away with what was on it.
    next();
    expect(page.typed.dirty()).toBe(false);
  });

  it('holds back a reload or a closed tab only while something typed is not saved', async () => {
    const { page, type } = await open();
    const reload = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(reload()).toBe(false);
    type('Sample reason');
    expect(reload()).toBe(true);
    page.typed.settled();
    expect(reload()).toBe(false);
  });

  it('a session that ended asks nothing, and gives the text back to the same person on the same form', async () => {
    const { page, ask, type, router, h } = await open();
    page.office.set('Record of the old page');
    type('Sample reason');
    signedIn.set(null);
    current.set({ id: 'nobody' });
    expect(await router.navigateByUrl('/elsewhere')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    signedIn.set({ id: 'p1' });
    current.set({ id: 'p1' });
    const other = await h.navigateByUrl('/form/b', FormPage);
    expect(other.typed.bringBack()).toBe(false);
    // The same page is used again for another record of its own route, so it is left first.
    await h.navigateByUrl('/elsewhere');
    const again = await h.navigateByUrl('/form/a', FormPage);
    expect(again.typed.bringBack()).toBe(true);
    expect(again.reason()).toBe('Sample reason');
    // Only what was typed is held, never the record that was on the page.
    expect(again.office()).toBe('');
    expect(again.typed.dirty()).toBe(true);
    expect(again.typed.bringBack()).toBe(false);
  });

  it('never gives one person’s text to another', async () => {
    const { page, type } = await open();
    type('Sample reason');
    page.typed.keep();
    page.reason.set('');
    current.set({ id: 'p2' });
    expect(page.typed.bringBack()).toBe(false);
    current.set({ id: 'p1' });
    expect(page.typed.bringBack()).toBe(false);
    expect(page.reason()).toBe('');
  });

  it('forgets the text when it is dropped (a person who signs out themselves)', async () => {
    const { page, type } = await open();
    type('Sample reason');
    page.typed.keep();
    page.reason.set('');
    TestBed.inject(TypedKeep).drop();
    expect(page.typed.bringBack()).toBe(false);
  });
});

describe('Signing out and in again (edge cases N25 and N31, 25 Dec 2026)', () => {
  const person = { id: 'p1' };
  const signedIn = signal<{ id: string } | null>(person);
  const signOut = vi.fn(() => signedIn.set(null));
  beforeEach(() => {
    signedIn.set(person);
    signOut.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'sign-in', component: Elsewhere, canActivate: [guestGuard] },
          { path: 'form/:id', component: FormPage, canActivate: [authGuard], canDeactivate: [leaveTyped] },
          { path: '', pathMatch: 'full', component: Elsewhere },
        ]),
        { provide: AccessService, useValue: { signedIn, signOut, current: () => person, ready: async () => undefined } },
      ],
    });
  });
  afterEach(() => vi.restoreAllMocks());
  async function typed() {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/form/a', FormPage);
    const box = h.routeNativeElement!.querySelector('input')!;
    box.value = 'Typed';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return TestBed.inject(Router);
  }
  /** As the top bar's Sign out does. */
  const leave = (router: Router) => router.navigateByUrl('/sign-in', { info: { signOut: true } });

  it('Sign out asks while there is typed work; staying keeps the person signed in', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const router = await typed();
    await leave(router);
    expect(ask).toHaveBeenCalledOnce();
    expect(signOut).not.toHaveBeenCalled();
    expect(router.url).toBe('/form/a');
    ask.mockReturnValue(true);
    await leave(router);
    expect(signOut).toHaveBeenCalledOnce();
    expect(router.url).toBe('/sign-in');
    expect(TestBed.inject(TypedKeep).take('p1', 'form:a')).toBeNull();
    // Nothing of the old page travels with a sign-out.
    expect(router.lastSuccessfulNavigation()?.extras.state?.['next']).toBeUndefined();
  });
  it('someone not signed in is sent to sign in, with the page they asked for beside it and not in the address', async () => {
    signedIn.set(null);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/form/a?step=2');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/sign-in');
    expect(router.lastSuccessfulNavigation()?.extras.state?.['next']).toBe('/form/a?step=2');
  });
  it('only a page of this portal is ever opened after signing in', () => {
    expect(pageAsked('/sakuna/disasters/d1?tab=2')).toBe('/sakuna/disasters/d1?tab=2');
    expect(pageAsked('/sign-in-help')).toBe('/sign-in-help');
    for (const bad of [
      '',
      '/',
      '//other.test/page',
      '/\\other.test',
      'https://other.test',
      'other',
      '/sign-in',
      '/sign-in?x=1',
      '/no-access',
      '/not-found',
      null,
      5,
    ])
      expect(pageAsked(bad)).toBe('');
  });
});
