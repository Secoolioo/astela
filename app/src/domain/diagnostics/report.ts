import type { DiagnosticsSnapshot } from '../../shared/ipc/diagnostics-contracts.ts';
import { redactAccount, type Identity } from './redact.ts';

const folderNames = {
  profile: 'Profile folder',
  logs: 'Logs folder',
  policy: 'Policy source',
} as const;

/**
 * The plain-text report of the diagnostics page, in English whatever language the page has,
 * so that support reads the same report from everybody. It leaves out the values of sensitive
 * policies, as the snapshot does, and takes the account out of every path: the home folder
 * becomes `~` and the account name `<user>`. The browser sends the report nowhere; people
 * copy it themselves.
 * @param snapshot - What the page shows.
 * @param identity - The account whose name and home folder the report leaves out.
 */
export function reportText(snapshot: DiagnosticsSnapshot, identity: Identity): string {
  const { version, folders, policies, updates } = snapshot;
  const lines: string[] = [
    'Diagnostics',
    '',
    '## Version',
    `Browser: ${version.app}`,
    `Electron: ${version.electron}`,
    `Chromium: ${version.chromium}`,
    `Node.js: ${version.node}`,
    `V8: ${version.v8}`,
    `Update channel: ${version.channel}`,
    `Installation: ${version.installType}`,
    `Operating system: ${version.platform} ${version.osVersion} (${version.arch})`,
    '',
    '## Folders',
    ...folders.map(({ kind, path }) => `${folderNames[kind]}: ${path}`),
    '',
    '## Policies',
  ];
  if (policies.rows.length === 0) lines.push('No policies are set.');
  for (const row of policies.rows) {
    const value = row.hidden ? '(hidden)' : (row.value ?? '');
    lines.push(
      `${row.name} = ${value}`,
      `  source: ${row.source} (${row.scope}), level: ${row.level}, status: ${row.state}` +
        (row.message === undefined ? '' : ` (${row.message})`),
    );
  }
  if (policies.problems.length > 0) {
    lines.push('', 'Sources that could not be read:');
    for (const { source, message } of policies.problems) lines.push(`${source}: ${message}`);
  }
  lines.push('', '## Updates', `State: ${updateState(updates)}`, `Channel: ${updates.channel}`);
  lines.push(
    `Feed: ${updates.customFeed ? 'server of the organization (hidden)' : (updates.feed ?? '')}`,
  );
  // A check that runs or found an update has no time in the state of the updater.
  if (updates.lastCheckAt !== undefined) {
    lines.push(`Last check: ${new Date(updates.lastCheckAt).toISOString()}`);
  }
  return `${redactAccount(lines.join('\n'), identity)}\n`;
}

function updateState(updates: DiagnosticsSnapshot['updates']): string {
  if (updates.state === 'disabled') return `off (${updates.reason ?? 'unknown reason'})`;
  if (updates.state === 'downloading') {
    return `downloading ${updates.version ?? ''} (${String(Math.round(updates.percent ?? 0))}%)`;
  }
  if (updates.state === 'ready') return `ready to install: ${updates.version ?? ''}`;
  if (updates.state === 'failed') return `error: ${updates.message ?? ''}`;
  // Before its first check, the updater is idle too, but without the time of a check.
  if (updates.state === 'idle') {
    return updates.lastCheckAt === undefined ? 'not checked yet' : 'up to date';
  }
  return updates.state;
}
