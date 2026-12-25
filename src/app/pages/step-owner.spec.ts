import { describe, expect, it } from 'vitest';
import { statusText, toneOf } from '../core/status';
import { releaseNeeds, whoDoesIt } from './step-owner';

const step = (label: string, action: string, allowed = false) => ({ label, action, allowed });
const APPROVE = step('Approve', 'Approve');
const REJECT = step('Reject', 'Approve');
const FLAG = step('Flag a requirement', 'Process', true);

describe('Who takes the steps an account cannot (Kim, 25 Dec 2026)', () => {
  it("names the Municipal Civil Registrar for the civil registry's approvals, and only the office for the rest", () => {
    const civil = { office: "Municipal Civil Registrar's Office", handledBy: 'lgu' };
    expect(whoDoesIt([APPROVE, FLAG, REJECT], civil)).toBe('Approving and rejecting is done by the Municipal Civil Registrar.');
    expect(whoDoesIt([step('Release', 'Release', true), REJECT], civil)).toBe('Rejecting is done by the Municipal Civil Registrar.');
    expect(whoDoesIt([step('Release', 'Release')], civil)).toBe("Releasing is done by staff at the Municipal Civil Registrar's Office.");
    expect(whoDoesIt([step('Start verification', 'Process')], { office: 'Barangay hall', handledBy: 'barangay' })).toBe(
      'Starting verification is done by staff at the barangay hall.',
    );
  });
  it("names the MSWDO on a Tulong application when the program's own office can't take the step (review, 25 Dec 2026)", () => {
    const tulong = (item: string, office: string) => ({ tab: 'tulong', item, office, handledBy: 'lgu' });
    const release = step('Release', 'Release');
    const atMswdo =
      'Approving and rejecting is done by an approver at the Municipal Social Welfare and Development Office. ' +
      'Releasing is done by staff at the Municipal Social Welfare and Development Office.';
    // The Mayor's office only views, the MDRRMO can't open Tulong, and no role belongs to the senior citizens' office.
    expect(whoDoesIt([release, APPROVE, REJECT], tulong('Educational AICS', 'Office of the Mayor'))).toBe(atMswdo);
    expect(whoDoesIt([release, APPROVE, REJECT], tulong('Food AICS', 'Municipal Disaster Risk Reduction Management Office'))).toBe(atMswdo);
    expect(whoDoesIt([release, APPROVE, REJECT], tulong('Social Pension', 'Office for Senior Citizens Affairs'))).toBe(atMswdo);
    expect(whoDoesIt([release, APPROVE, REJECT], tulong('Burial AICS', 'Municipal Social Welfare and Development Office'))).toBe(atMswdo);
    // PESO approves its own programs but can't release them; the PDAO does both for its registration.
    expect(whoDoesIt([release, APPROVE], tulong('TUPAD', 'Public Employment Service Office'))).toBe(
      'Approving is done by an approver at the Public Employment Service Office. ' +
        'Releasing is done by staff at the Municipal Social Welfare and Development Office.',
    );
    expect(whoDoesIt([release], tulong('PWD Registration', 'Persons with Disability Affairs Office'))).toBe(
      'Releasing is done by staff at the Persons with Disability Affairs Office.',
    );
  });
  it('names no office when none is known to take the step', () => {
    const START = step('Start verification', 'Process');
    const added = { tab: 'tulong', item: 'A program added later', office: 'Office of the Mayor', handledBy: 'lgu' };
    expect(whoDoesIt([START, REJECT], added)).toBe('Rejecting and starting verification is done by someone whose access includes it.');
    expect(whoDoesIt([APPROVE], { tab: 'dokyu', item: 'Pet Registration', office: "Municipal Agriculture's Office" })).toBe(
      'Approving is done by someone whose access includes it.',
    );
    expect(whoDoesIt([APPROVE], {})).toBe('Approving is done by someone whose access includes it.');
  });
  it('says nothing when every step can be taken', () => {
    expect(whoDoesIt([FLAG, { ...REJECT, allowed: true }], { office: 'MSWDO' })).toBe('');
    expect(releaseNeeds([])).toBe('');
    expect(releaseNeeds(['Released to', 'Claim code'])).toBe('To release, fill in: Released to, Claim code.');
  });
});

describe('"Mark to Release" reads "Ready for pickup"', () => {
  it('in a pill and inside a sentence, while the stored value keeps its tone', () => {
    expect(statusText('Mark to Release')).toBe('Ready for pickup');
    expect(statusText('Request to Mark to Release')).toBe('Request to Ready for pickup');
    expect(statusText('Approved')).toBe('Approved');
    expect(statusText(null)).toBe('');
    expect(toneOf('Mark to Release')).toBe('green');
  });
});
