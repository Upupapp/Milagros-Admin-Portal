import type * as T from './relief-operations-types';

type ContextProgram = T.OperationContext['programs'][number];

/**
 * Ella (20 Dec 2026): the relief operations a request can go into, the newest first. A server from before that day
 * sends only the program's newest operation, which is then the one choice.
 */
export function operationChoices(p: ContextProgram): T.OperationChoice[] {
  return p.operations?.length
    ? p.operations
    : [{ publication: p.publication, cycle: p.cycle, items: p.items, latest: true, family_last_pack: null }];
}
