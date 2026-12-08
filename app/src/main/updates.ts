import { app, net } from 'electron';
import { accessSync, constants } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger } from '../kernel/logging/logger.ts';
import type { Clock } from '../kernel/time/clock.ts';
import type { PolicyService } from '../domain/policy/policy-service.ts';
import { SignedFeed } from '../domain/updates/feed.ts';
import {
  AutoUpdateCheckPeriodMinutes,
  TargetChannel,
  TargetVersionPrefix,
  UpdatePolicy,
  UpdateURL,
  defaultCheckPeriodMinutes,
} from '../domain/updates/update-policies.ts';
import {
  UpdateService,
  updateMode,
  type UpdateEngine,
  type UpdateHooks,
  type UpdateServiceOptions,
} from '../domain/updates/update-service.ts';
import { UpdateController } from '../domain/updates/update-controller.ts';
import { parseVersion } from '../domain/updates/version.ts';
import { Ed25519Verifier } from '../platform/updates/ed25519-verifier.ts';
import { JsonFeedStateStore } from '../platform/updates/feed-state.ts';
import { updateFormat } from '../platform/updates/install-type.ts';
import type { PackageDownloader, Rollback } from '../platform/updates/rollback.ts';
import { NetFeedFetcher } from '../platform/updates/net-feed-fetcher.ts';
import { brand } from '../shared/brand.ts';
import type { BootCheck } from './boot.ts';
import { updateKeys } from '../shared/update-keys.ts';

/** What the update service needs from the composition root. */
export interface UpdateDependencies {
  readonly policies: PolicyService;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly userData: string;
  /** The boot guard and rollback of this start. */
  readonly boot: BootCheck;
}

/**
 * Starts the updates of the browser, which follow the update policies while it runs: a change
 * of any of them at a refresh of the policies makes the service again.
 * @param deps - Policies, clock, logger and the profile folder.
 */
export function startUpdates(deps: UpdateDependencies): UpdateController {
  return new UpdateController(deps.policies, () => createUpdateService(deps));
}

/**
 * Whether people can write to a file or a folder.
 * @param path - The file or the folder.
 */
function canWrite(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why people cannot replace the app of macOS that runs, if they cannot; the log then says so.
 * Squirrel installs an update without the password of an administrator only when they can
 * write to the app and to its folder, which they may not where IT installed the browser for
 * every user. Nobody can write to a read-only volume, such as the disk image or the copy that
 * macOS runs of an app opened where it was downloaded (App Translocation), where the error is
 * `EROFS`. Only the error tells the two apart, as an external drive that people can write to
 * is below `/Volumes` too. Moved to Applications, such an app updates itself only for people
 * who may write there, such as the administrators of the Mac; standard users may not, so they
 * would need an administrator to move it and still get no updates.
 * @param exe - The executable of the browser, in `Contents/MacOS` of the app.
 * @param logger - Logger.
 */
function readOnlyReason(exe: string, logger: Logger): UpdateServiceOptions['readOnly'] {
  const bundle = join(exe, '..', '..', '..');
  try {
    accessSync(bundle, constants.W_OK);
    accessSync(dirname(bundle), constants.W_OK);
    return undefined;
  } catch (error: unknown) {
    logger.info('The browser does not update itself, as it cannot write to its app or its folder', {
      app: bundle,
      error: String(error),
    });
    const readOnlyVolume = error instanceof Error && 'code' in error && error.code === 'EROFS';
    return readOnlyVolume && canWrite('/Applications') ? 'volume' : 'permissions';
  }
}

/**
 * Creates the update service from policies and the installation. electron-updater is
 * imported only when a check finds an update, so it adds nothing to the start-up time or
 * to the checks that find none.
 * @param deps - Policies, clock, logger and the profile folder.
 */
export function createUpdateService(deps: UpdateDependencies): UpdateService {
  const { policies, clock, logger, boot } = deps;
  const { installType, guard } = boot;
  const currentVersion = app.getVersion();
  const isPrerelease = (parseVersion(currentVersion)?.prerelease.length ?? 0) > 0;
  const mirror = policies.mandatoryValue(UpdateURL);
  // Relative feed paths resolve against the root, which therefore ends with a slash.
  const feedBase = new URL((mirror ?? brand.website).replace(/\/?$/, '/'));
  const versionPrefix = policies.mandatoryValue(TargetVersionPrefix);
  const verifier = new Ed25519Verifier(updateKeys);
  const feed = new SignedFeed(
    new NetFeedFetcher(feedBase),
    verifier,
    new JsonFeedStateStore(join(deps.userData, 'update-state.json')),
    () => clock.wallTime(),
  );
  const query = {
    channel: policies.mandatoryValue(TargetChannel) ?? (isPrerelease ? 'beta' : 'stable'),
    currentVersion,
    artifactKey: `${process.platform}-${process.arch}-${updateFormat(installType) ?? 'none'}`,
    blocked: guard.blockedVersions(),
    ...(versionPrefix === undefined ? {} : { versionPrefix }),
  } as const;

  let engine: UpdateEngine | undefined;
  const load = async (): Promise<UpdateEngine> => {
    const module = await import('../platform/updates/electron-updater-engine.ts');
    engine ??= module.createElectronUpdaterEngine({ feed, query, feedBase, logger });
    return engine;
  };
  const lazyEngine: UpdateEngine = {
    // Most checks find nothing new, and the signed feed alone tells; electron-updater, a
    // large module, is loaded only to download an update it found.
    check: async () =>
      (await feed.findUpdate(query)) === undefined ? undefined : (await load()).check(),
    download: async (onProgress, cancellation) => (await load()).download(onProgress, cancellation),
    install: () => engine?.install(),
  };

  // Streams a package of the feed, such as the installer of the running version, until the
  // signal stops it.
  const download = async (version: string, signal: AbortSignal): ReturnType<PackageDownloader> => {
    const manifest = await feed.manifest(version);
    const artifact = manifest.artifacts[query.artifactKey];
    if (artifact === undefined) throw new Error(`No package of ${version} for this platform`);
    const url = new URL(artifact.file, new URL(manifest.downloadBase, feedBase));
    const response = await net.fetch(url.href, { signal });
    if (!response.ok || response.body === null) {
      throw new Error(`${url.href} answered ${response.status}`);
    }
    return { sha512: artifact.sha512, chunks: response.body };
  };
  // The rollback loads with the first update; it keeps the running version even when the
  // download of what it needs failed.
  let rollback: Rollback | undefined;
  const hooks: UpdateHooks = {
    afterDownload: async (_version, cancellation) => {
      const { rollbackFor } = await import('../platform/updates/rollback.ts');
      rollback ??= rollbackFor(installType, boot.rollback);
      // A change of the update policies disposes the service, which stops this download too.
      const stop = new AbortController();
      const cancelled = cancellation.onCancel(() => stop.abort());
      try {
        if (cancellation.isCancelled()) return;
        await rollback?.prepare(currentVersion, (version) => download(version, stop.signal));
      } finally {
        cancelled.dispose();
      }
    },
    beforeInstall: (version) => {
      rollback?.keep();
      guard.prepareUpdate(currentVersion, version);
    },
  };

  const mode = updateMode(policies.mandatoryValue(UpdatePolicy));
  const service = new UpdateService(lazyEngine, clock, logger.child('updates'), {
    mode,
    installType,
    readOnly: installType === 'mac' ? readOnlyReason(app.getPath('exe'), logger) : undefined,
    hasKeys: verifier.hasKeys,
    periodMinutes:
      policies.mandatoryValue(AutoUpdateCheckPeriodMinutes) ?? defaultCheckPeriodMinutes,
    isOnline: () => net.isOnline(),
    hooks,
  });
  // The updater tests read this line, also from published releases; keep it stable.
  logger.info('Update service', {
    installType,
    state: service.state.kind,
    mode,
    channel: query.channel,
    feed: feedBase.href,
  });
  return service;
}
