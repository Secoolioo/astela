import { describe, expect, it } from 'vitest';
import { newTabChannels } from '../../shared/ipc/newtab-channels.ts';
import { connectNewTabPage, type NewTabPageDependencies } from '../newtab-page.ts';

/** The channels that the handlers of the new tab page handle. */
function handledChannels(): string[] {
  const channels: string[] = [];
  const router = {
    handle: (contract: { readonly channel: string }) => {
      channels.push(contract.channel);
    },
  };
  connectNewTabPage({ router } as unknown as NewTabPageDependencies);
  return channels;
}

describe('connectNewTabPage', () => {
  it('handles every channel that the browser names for the handlers that load later', () => {
    // A channel without its handler would fail only when the page first asks on it.
    expect(handledChannels().toSorted()).toEqual([...newTabChannels].toSorted());
  });
});
