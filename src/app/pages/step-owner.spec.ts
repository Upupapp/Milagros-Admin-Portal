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
    expect(whoDoesIt([APPROVE, REJECT], { office: 'MSWDO', handledBy: 'lgu' })).toBe(
      'Approving and rejecting is done by an approver at the MSWDO.',
    );
    expect(whoDoesIt([step('Start verification', 'Process')], { office: 'Barangay hall', handledBy: 'barangay' })).toBe(
      'Starting verification is done by staff at the barangay hall.',
    );
    expect(whoDoesIt([APPROVE], {})).toBe('Approving is done by an approver at the municipal office.');
  });
  it('takes the office from the roles that can take the step, not from the one written on the program (review, 25 Dec 2026)', () => {
    const RELEASE = step('Release', 'Release');
    const said = (tab: string, item: string, office: string, ...steps: ReturnType<typeof step>[]) =>
      whoDoesIt(steps, { tab, item, office, handledBy: 'lgu' });
    const atMswdo =
      'Approving and rejecting is done by an approver at the Municipal Social Welfare and Development Office. ' +
      'Releasing is done by staff at the Municipal Social Welfare and Development Office.';
    // The Mayor's office only views, the MDRRMO can't open Tulong, and no role belongs to the senior citizens' office.
    expect(said('tulong', 'Educational AICS', 'Office of the Mayor', RELEASE, APPROVE, REJECT)).toBe(atMswdo);
    expect(said('tulong', 'Food AICS', 'Municipal Disaster Risk Reduction Management Office', RELEASE, APPROVE, REJECT)).toBe(atMswdo);
    expect(said('tulong', 'Social Pension', 'Office for Senior Citizens Affairs', RELEASE, APPROVE, REJECT)).toBe(atMswdo);
    // The PESO approves its own programs but can't release them; the PDAO does both for its registration.
    expect(said('tulong', 'TUPAD', 'Public Employment Service Office', RELEASE, APPROVE)).toBe(
      'Approving is done by an approver at the Public Employment Service Office. ' +
        'Releasing is done by staff at the Municipal Social Welfare and Development Office.',
    );
    expect(said('tulong', 'PWD Registration', 'Persons with Disability Affairs Office', RELEASE)).toBe(
      'Releasing is done by staff at the Persons with Disability Affairs Office.',
    );
    expect(said('dokyu', 'Pet Registration', "Municipal Agriculture's Office", RELEASE)).toBe(
      'Releasing is done by staff at the Municipal Veterinary Office.',
    );
    // The municipal civil registry works on this barangay certification, whatever office is written on it.
    expect(said('dokyu', 'Late Birth brgy cert', 'Barangay Hall', APPROVE)).toBe('Approving is done by the Municipal Civil Registrar.');
    // No role covers a program added later: its own office stays.
    expect(said('tulong', 'A program added later', 'Office of the Mayor', RELEASE)).toBe(
      'Releasing is done by staff at the Office of the Mayor.',
    );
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
