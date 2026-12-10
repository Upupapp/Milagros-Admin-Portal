import { readHistoryReason } from './preparedness-history';

describe('readHistoryReason', () => {
  it('names the changed fields and the reopened planning areas of an evidence edit', () => {
    const r = readHistoryReason('edit:hazard,risk,assets_source,expires_on:reopened:response,centres');
    expect(r.kind).toBe('evidence');
    expect(r.title).toBe('Evidence edited · 4 fields');
    expect(r.fields).toEqual(['Hazard', 'Risk category', 'Asset source', 'Review expiry']);
    expect(r.reopened).toEqual(['Response', 'Centers']);
    expect(r.detail).toBe('Reopened planning checks: Response, Centers.');
  });

  it('reads every field and area the server writes', () => {
    const r = readHistoryReason(
      'edit:hazard,risk,source,assessed_on,method,expires_on,exposed_households,vulnerable_groups,assets,assets_source,capacity,capacity_source,gaps:reopened:assistance,response,centres,relief,communication',
    );
    expect(r.fields).toEqual([
      'Hazard',
      'Risk category',
      'Evidence source',
      'Assessed on',
      'Method',
      'Review expiry',
      'Exposed households',
      'Vulnerable groups',
      'Assets',
      'Asset source',
      'Capacity',
      'Capacity source',
      'Gaps',
    ]);
    expect(r.title).toBe('Evidence edited · 13 fields');
    expect(r.reopened).toEqual(['Assistance', 'Response', 'Centers', 'Relief', 'Communication']);
  });

  it('says one field in the singular and no reopened checks when none were', () => {
    const r = readHistoryReason('edit:gaps:reopened:');
    expect(r.title).toBe('Evidence edited · 1 field');
    expect(r.detail).toBe('No planning checks reopened.');
  });

  it('reads a save that changed no evidence', () => {
    const r = readHistoryReason('edit::reopened:');
    expect(r).toEqual({
      kind: 'saved',
      title: 'Saved, no evidence changed',
      detail: 'No planning checks reopened.',
      fields: [],
      reopened: [],
    });
  });

  it('reads publication and withdrawal in either case', () => {
    expect(readHistoryReason('Publish').kind).toBe('publish');
    expect(readHistoryReason('publish').title).toBe('Published');
    expect(readHistoryReason('withdraw').title).toBe('Publication withdrawn');
  });

  it('falls back to plain words for keys it does not know', () => {
    const r = readHistoryReason('edit:hazard,new_field:reopened:new_area');
    expect(r.fields).toEqual(['Hazard', 'New field']);
    expect(r.reopened).toEqual(['New area']);
    expect(readHistoryReason('citizen_explicit_save')).toMatchObject({ kind: 'other', title: 'Citizen explicit save' });
    expect(readHistoryReason('Something else: kept as written').title).toBe('Something else: kept as written');
    expect(readHistoryReason('').title).toBe('Change recorded');
    expect(readHistoryReason(null).kind).toBe('other');
  });
});
