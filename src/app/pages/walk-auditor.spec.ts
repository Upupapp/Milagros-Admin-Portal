import { PEOPLE } from '../core/access';
import { describeWalk } from '../../testing/walk';

/** The Auditor's link walk, in a file of its own so it runs beside the others (see `src/testing/walk.ts`). */
describeWalk(PEOPLE.filter((p) => p.id === 'viewer'));
