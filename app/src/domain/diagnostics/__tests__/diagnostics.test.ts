import { describe, expect, it } from 'vitest';
import type { DiagnosticsSnapshot } from '../../../shared/ipc/diagnostics-contracts.ts';
import type { PolicyStatus } from '../../policy/policy-service.ts';
import { policyLocations } from '../policy-locations.ts';
import { policiesOf, policyRows } from '../policy-rows.ts';
import { redactAccount, redactAddresses } from '../redact.ts';
import { reportText } from '../report.ts';

const status = (overrides: Partial<PolicyStatus>): PolicyStatus => ({
  name: 'ShowHomeButton',
  value: true,
  level: 'mandatory',
  scope: 'machine',
  source: '/etc/astela/policies/managed/a.json',
  state: 'applied',
  ...overrides,
});

const sensitive = (name: string): boolean => name === 'ProxyServer';

describe('redactAccount', () => {
  it('replaces the home folder with ~ and the account name in paths with <user>', () => {
    const identity = { home: '/home/ada', user: 'ada' };
    expect(redactAccount('/home/ada/.config/Astela/logs', identity)).toBe('~/.config/Astela/logs');
    expect(redactAccount('/Library/Managed Preferences/ada/x.plist', identity)).toBe(
      '/Library/Managed Preferences/<user>/x.plist',
    );
    expect(redactAccount('home is /home/ada', identity)).toBe('home is ~');
  });

  it('matches Windows paths with either slash and in any case', () => {
    const identity = { home: String.raw`C:\Users\Ada`, user: 'Ada' };
    expect(redactAccount(String.raw`C:\Users\Ada\AppData\Astela`, identity)).toBe(
      String.raw`~\AppData\Astela`,
    );
    expect(redactAccount('c:/users/ada/AppData', identity)).toBe('~/AppData');
  });

  it('keeps names that only contain the account name and ignores an empty identity', () => {
    const identity = { home: '/home/ada', user: 'ada' };
    expect(redactAccount('/home/adam/x and /tmp/ada-two', identity)).toBe(
      '/home/adam/x and /tmp/ada-two',
    );
    expect(redactAccount('/root/x', { home: '/', user: '' })).toBe('/root/x');
    expect(redactAccount('/root/x', {})).toBe('/root/x');
  });
});

describe('redactAddresses', () => {
  it('replaces web addresses', () => {
    expect(redactAddresses('GET https://user:pw@mirror.example/feed.json failed')).toBe(
      'GET <address> failed',
    );
  });
});

describe('policyRows', () => {
  it('hides the value of a sensitive policy and of an unknown one', () => {
    const rows = policyRows(
      [
        status({ name: 'ProxyServer', value: 'http://u:secret@proxy.example:3128' }),
        status({ name: 'FuturePolicy', value: 'x', state: 'unknown', message: 'Unknown' }),
        status({ name: 'ShowHomeButton' }),
      ],
      sensitive,
    );
    expect(rows.map(({ name, hidden }) => [name, hidden])).toEqual([
      ['FuturePolicy', true],
      ['ProxyServer', true],
      ['ShowHomeButton', false],
    ]);
    expect(JSON.stringify(rows)).not.toContain('secret');
    expect(rows[2]?.value).toBe('true');
  });

  it('drops the reason of an invalid hidden value, as it quotes the value', () => {
    const [row] = policyRows(
      [
        status({
          name: 'ProxyServer',
          value: 'secret',
          state: 'invalid',
          message: 'Invalid type: Expected number but received "secret"',
        }),
      ],
      sensitive,
    );
    expect(row).toMatchObject({ hidden: true, state: 'invalid' });
    expect(row?.message).toBeUndefined();
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  it('keeps the reason of an ignored value that is shown, and shortens long values', () => {
    const [row] = policyRows(
      [status({ state: 'invalid', value: 'x'.repeat(500), message: 'Expected boolean' })],
      sensitive,
    );
    expect(row?.message).toBe('Expected boolean');
    expect(row?.value?.length).toBe(201);
  });
});

describe('policiesOf', () => {
  it('lists unreadable sources without web addresses', () => {
    const { problems } = policiesOf(
      [],
      [
        {
          source: '/etc/astela/policies/managed/b.json',
          message: 'Invalid JSON at line 2, column 5',
        },
      ],
      sensitive,
    );
    expect(problems).toEqual([
      {
        source: '/etc/astela/policies/managed/b.json',
        message: 'Invalid JSON at line 2, column 5',
      },
    ]);
    expect(
      policiesOf([], [{ source: 's', message: 'see https://x.example/a' }], sensitive).problems[0]
        ?.message,
    ).toBe('see <address>');
  });
});

describe('policyLocations', () => {
  const names = { productName: 'Astela', slug: 'astela', appId: 'io.example.astela' };
  it('names the places of each system', () => {
    expect(policyLocations(names, 'win32', 'ada').map(({ path }) => path)).toEqual([
      String.raw`HKLM\SOFTWARE\Policies\Astela`,
      String.raw`HKCU\SOFTWARE\Policies\Astela`,
    ]);
    expect(policyLocations(names, 'darwin', 'ada').map(({ path }) => path)).toEqual([
      '/Library/Managed Preferences/io.example.astela.plist',
      '/Library/Managed Preferences/ada/io.example.astela.plist',
    ]);
    expect(policyLocations(names, 'linux', 'ada').map(({ path }) => path)).toEqual([
      '/etc/astela/policies/managed',
      '/etc/astela/policies/recommended',
    ]);
  });
});

describe('reportText', () => {
  const snapshot: DiagnosticsSnapshot = {
    version: {
      app: '0.1.0',
      electron: '45.0.0',
      chromium: '150.0.0.0',
      node: '24.0.0',
      v8: '14.0',
      channel: 'beta',
      installType: 'deb',
      platform: 'linux',
      arch: 'x64',
      osVersion: '6.1',
    },
    folders: [
      { kind: 'profile', path: '/home/ada/.config/Astela' },
      { kind: 'logs', path: '/home/ada/.config/Astela/logs' },
      { kind: 'policy', path: '/etc/astela/policies/managed' },
    ],
    policies: policiesOf(
      [
        status({ name: 'ProxyServer', value: 'http://u:secret@proxy.example:3128' }),
        status({ name: 'ShowHomeButton' }),
        status({
          name: 'ShowBookmarksBar',
          value: '/home/ada/x',
          state: 'invalid',
          message: 'Expected boolean',
        }),
      ],
      [
        {
          source: '/etc/astela/policies/managed/bad.json',
          message: 'Invalid JSON at line 1, column 2',
        },
      ],
      sensitive,
    ),
    updates: { state: 'failed', message: 'offline', channel: 'beta', customFeed: true },
  };

  it('lists versions, folders, policies, problems and updates in plain text', () => {
    const text = reportText(snapshot, {});
    expect(text).toContain('Browser: 0.1.0');
    expect(text).toContain('Chromium: 150.0.0.0');
    expect(text).toContain('Operating system: linux 6.1 (x64)');
    expect(text).toContain('Policy source: /etc/astela/policies/managed');
    expect(text).toContain('ShowHomeButton = true');
    expect(text).toContain('ShowBookmarksBar = "/home/ada/x"');
    expect(text).toContain('status: invalid (Expected boolean)');
    expect(text).toContain(
      '/etc/astela/policies/managed/bad.json: Invalid JSON at line 1, column 2',
    );
    expect(text).toContain('State: error: offline');
    expect(text).toContain('Feed: server of the organization (hidden)');
  });

  it('tells an updater that has not checked yet from one that is up to date, and names only a known time', () => {
    const feed = { channel: 'beta', customFeed: false, feed: 'https://astela.example' };
    const unchecked = reportText({ ...snapshot, updates: { state: 'idle', ...feed } }, {});
    expect(unchecked).toContain('State: not checked yet');
    expect(unchecked).not.toContain('Last check');
    const checked = reportText(
      {
        ...snapshot,
        updates: { state: 'idle', lastCheckAt: Date.UTC(2026, 11, 8, 9, 30), ...feed },
      },
      {},
    );
    expect(checked).toContain('State: up to date');
    expect(checked).toContain('Last check: 2026-12-08T09:30:00.000Z');
    // A check found this update, but the state of the updater carries no time then.
    const ready = reportText(
      { ...snapshot, updates: { state: 'ready', version: '0.1.0-beta.9', ...feed } },
      {},
    );
    expect(ready).toContain('State: ready to install: 0.1.0-beta.9');
    expect(ready).not.toContain('Last check');
  });

  it('leaves out sensitive values and the account', () => {
    const text = reportText(snapshot, { home: '/home/ada', user: 'ada' });
    expect(text).toContain('ProxyServer = (hidden)');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('proxy.example');
    expect(text).not.toContain('ada');
    expect(text).toContain('Profile folder: ~/.config/Astela');
  });
});
