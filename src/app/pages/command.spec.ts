import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { CommandPage } from './command';

describe('command form evidence rendering', () => {
  it('clears domain and rendered handoff confirmation when checking and editing occur in one render batch', async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    TestBed.inject(AccessService).signIn('sa');
    await harness.navigateByUrl('/sakuna/command-and-response/closure/INC-EX-003');
    harness.detectChanges();
    await harness.fixture.whenStable();
    const root = harness.routeNativeElement!.ownerDocument.body;
    const confirmed = root.querySelector<HTMLInputElement>('input[name="handoff-confirmed"]')!;
    const destination = root.querySelector<HTMLInputElement>('input[name="closure-destination"]')!;
    confirmed.click();
    destination.value = 'Changed exercise destination';
    destination.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    const page = harness.fixture.debugElement.query(By.directive(CommandPage)).componentInstance as CommandPage;
    expect(page.draft()!.closure.handoffConfirmed).toBe(false);
    expect(confirmed.checked).toBe(false);
    destination.value = '';
    destination.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(confirmed.checked).toBe(false);
  });
});
