/**
 * Requests of the new tab page, without schemas: their contracts in `newtab-contracts.ts` and
 * their handlers load with the first of them, so every start needs only their names. A test
 * checks that the handlers handle each of them.
 */
export const newTabChannels = ['newtab.getState', 'newtab.navigate'] as const;
