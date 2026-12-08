import { app, clipboard } from 'electron';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import {
  CopyDiagnostics,
  ReadDiagnostics,
  ReadDiagnosticsUpdates,
  ReloadDiagnosticsPolicies,
  type DiagnosticsPolicies,
  type DiagnosticsSnapshot,
  type DiagnosticsUpdates,
} from '../shared/ipc/diagnostics-contracts.ts';
import { brand } from '../shared/brand.ts';
import { policyLocations } from '../domain/diagnostics/policy-locations.ts';
import { policiesOf } from '../domain/diagnostics/policy-rows.ts';
import { reportText } from '../domain/diagnostics/report.ts';
import { redactAddresses } from '../domain/diagnostics/redact.ts';
import type { PolicyService } from '../domain/policy/policy-service.ts';
import { TargetChannel, UpdateURL } from '../domain/updates/update-policies.ts';
import type { UpdateController } from '../domain/updates/update-controller.ts';
import { parseVersion } from '../domain/updates/version.ts';
import type { InstallType } from '../domain/updates/update-service.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';

/** What the diagnostics page reads from the browser. */
export interface DiagnosticsSources {
  readonly policies: PolicyService;
  /** The updater, which starts after the first window; `undefined` until then. */
  readonly updates: () => UpdateController | undefined;
  readonly installType: InstallType;
  /** The profile folder. */
  readonly userData: string;
}

/**
 * Connects the diagnostics page: it reads the versions, folders, policies and the state of
 * the updater, reads the policies again on request, and copies a redacted report to the
 * clipboard. Nothing leaves the machine.
 * @param router - IPC router.
 * @param sources - What the page reads.
 */
export function connectDiagnosticsPage(router: IpcRouter, sources: DiagnosticsSources): void {
  router.handle(ReadDiagnostics, () => snapshot(sources));
  router.handle(ReadDiagnosticsUpdates, () => updatesOf(sources));
  router.handle(ReloadDiagnosticsPolicies, async () => {
    await sources.policies.refresh();
    return policiesNow(sources.policies);
  });
  router.handle(CopyDiagnostics, async () => {
    // Read again, so that the report holds what the sources hold now.
    await sources.policies.refresh();
    await clipboard.writeText(reportText(snapshot(sources), identity()));
    return null;
  });
}

function identity(): { home?: string; user?: string } {
  try {
    return { home: homedir(), user: userInfo().username };
  } catch {
    return {};
  }
}

function policiesNow(policies: PolicyService): DiagnosticsPolicies {
  return policiesOf(policies.statuses(), policies.readErrors(), (name) =>
    policies.isSensitive(name),
  );
}

function snapshot(sources: DiagnosticsSources): DiagnosticsSnapshot {
  const user = identity().user ?? '';
  const updates = updatesOf(sources);
  return {
    version: {
      app: app.getVersion(),
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      node: process.versions.node,
      v8: process.versions.v8,
      channel: updates.channel,
      installType: sources.installType,
      platform: process.platform,
      arch: process.arch,
      osVersion: process.getSystemVersion(),
    },
    folders: [
      { kind: 'profile', path: sources.userData },
      { kind: 'logs', path: join(sources.userData, 'logs') },
      ...policyLocations(brand, process.platform, user),
    ],
    policies: policiesNow(sources.policies),
    updates,
  };
}

/** The state of the updater, which can start after the page opens, with its feed and channel. */
function updatesOf({ policies, updates }: DiagnosticsSources): DiagnosticsUpdates {
  const pinned = policies.getMandatory(TargetChannel.name)?.value;
  const prerelease = (parseVersion(app.getVersion())?.prerelease.length ?? 0) > 0;
  const channel = typeof pinned === 'string' ? pinned : prerelease ? 'beta' : 'stable';
  const mirror = policies.getMandatory(UpdateURL.name)?.value;
  const customFeed = typeof mirror === 'string';
  const feed = customFeed ? {} : { feed: brand.website };
  const common = { channel, customFeed, ...feed };
  const state = updates()?.state;
  if (state === undefined) return { state: 'starting', ...common };
  if (state.kind === 'disabled') return { state: 'disabled', reason: state.reason, ...common };
  if (state.kind === 'idle') {
    const lastCheckAt = state.lastCheckAt === undefined ? {} : { lastCheckAt: state.lastCheckAt };
    return { state: 'idle', ...lastCheckAt, ...common };
  }
  if (state.kind === 'downloading') {
    return { state: 'downloading', version: state.version, percent: state.percent, ...common };
  }
  if (state.kind === 'ready') return { state: 'ready', version: state.version, ...common };
  if (state.kind === 'failed') {
    // The message of a failed check can name the server of the organization.
    const message = customFeed ? redactAddresses(state.message) : state.message;
    return { state: 'failed', message, lastCheckAt: state.at, ...common };
  }
  return { state: 'checking', ...common };
}
