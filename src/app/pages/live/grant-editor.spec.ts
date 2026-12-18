import type { PermissionCatalog } from '../../core/admin-permissions-api';
import { accessLines } from './grant-editor';

const catalog = {
  tabs: [
    {
      key: 'support',
      label: 'Support',
      cluster: 'Communication',
      subs: [
        { slug: 'problem-reports', label: 'Problem reports' },
        { slug: 'help-faq', label: 'Help & FAQ' },
      ],
      actions: ['View', 'Reply'],
      item_groups: [],
    },
    {
      key: 'balita',
      label: 'Balita & Events',
      cluster: 'Communication',
      subs: [{ slug: 'events', label: 'Events' }],
      actions: ['View', 'Write', 'Publish'],
      item_groups: [],
    },
  ],
} as unknown as PermissionCatalog;

describe('accessLines (the review before saving access)', () => {
  it('says a whole section in one line, with its pages', () => {
    expect(
      accessLines(
        [
          'tab:support',
          'sub:support:problem-reports',
          'sub:support:help-faq',
          'act:support:Problem reports:View',
          'act:support:Problem reports:Reply',
          'act:support:Help & FAQ:View',
        ],
        catalog,
      ),
    ).toEqual(['Support section: Problem reports, Help & FAQ']);
  });
  it("puts a page's actions on one line", () => {
    expect(accessLines(['act:balita:Events:Write', 'act:balita:Events:Publish'], catalog)).toEqual([
      'Balita & Events › Events: Write, Publish',
    ]);
  });
  it('marks what the portal no longer lists', () => {
    expect(accessLines(['sub:support:old-page'], catalog, (a) => !a.includes('old-page'))).toEqual([
      'Support › old-page (no longer in the portal)',
    ]);
  });
});
