import { ComponentFixture } from '@angular/core/testing';
import { DomainSpec, OfficeAccessApi, OwnScope } from '../app/core/office-access-api';
import { until } from './until';

/**
 * The "why is this queue empty?" hint on a page spec: a stand-in for the signed-in person's own office scope, and
 * a way to read what the hint says. `offices: 0` is the person with the function but no office. Specs only.
 */
export function officeHint(scope: OwnScope) {
  const asked: string[] = [];
  const ownScope = async (domain: DomainSpec) => {
    asked.push(domain.key);
    return scope;
  };
  return { asked, provider: { provide: OfficeAccessApi, useValue: { ownScope } } };
}

/** The hint's text on the page, or '' when it is not showing. */
export const hintText = (f: ComponentFixture<unknown>) =>
  Array.from((f.nativeElement as HTMLElement).querySelectorAll('.assignment-hint'))
    .map((e) => e.textContent!.replace(/\s+/g, ' ').trim())
    .join(' ');

/** Renders until `ready` holds and the hint has asked for the person's scope, then lets the answer show. */
export async function settleHint(
  f: ComponentFixture<unknown>,
  asked: string[],
  ready: () => boolean = () => true,
) {
  await until(
    () => ready() && asked.length > 0,
    () => f.detectChanges(),
  );
  for (let i = 0; i < 5; i++) {
    await f.whenStable();
    f.detectChanges();
  }
}
