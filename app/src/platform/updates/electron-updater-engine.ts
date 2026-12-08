import {
  autoUpdater,
  Provider,
  type AppUpdater,
  type ProgressInfo,
  type ResolvedUpdateFileInfo,
  type UpdateDownloadedEvent,
  type UpdateInfo,
} from 'electron-updater';
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider';
import { autoUpdater as squirrel } from 'electron';
import {
  CancellationError,
  CancellationToken,
  type CustomPublishOptions,
} from 'builder-util-runtime';
import type { Logger } from '../../kernel/logging/logger.ts';
import { SignedFeed, type AvailableUpdate, type ReleaseQuery } from '../../domain/updates/feed.ts';
import type { UpdateEngine } from '../../domain/updates/update-service.ts';

// electron-updater has one updater for the whole process, and it hands a check or a download
// that still runs to whoever asks next, with the version and the file of the feed that it
// asked. An engine made for new update policies therefore waits until the work of the engines
// before it has ended; their services cancel a download when they are disposed.
let previousWork: Promise<unknown> = Promise.resolve();

/**
 * Runs work on the updater once the work that was started before has ended.
 * @param work - The work, which may use the updater alone.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = previousWork.then(work);
  previousWork = result.catch(() => undefined);
  return result;
}

/** What the provider needs; passed through electron-updater's custom provider options. */
interface SignedFeedOptions {
  readonly feed: SignedFeed;
  readonly query: ReleaseQuery;
  readonly feedBase: URL;
}

/**
 * electron-updater provider that only returns data from the verified feed. electron-updater
 * then downloads the file, applies the blockmap delta, checks the SHA-512 from the signed
 * manifest and installs.
 */
class SignedFeedProvider extends Provider<UpdateInfo> {
  private readonly options: SignedFeedOptions;
  private found: AvailableUpdate | undefined;

  constructor(
    options: CustomPublishOptions,
    _updater: AppUpdater,
    runtime: ProviderRuntimeOptions,
  ) {
    // GitHub Releases answers multi-range requests with the whole file; use single ranges.
    super({ ...runtime, isUseMultipleRangeRequest: false });
    const { feed, query, feedBase } = options;
    if (!(feed instanceof SignedFeed) || !(feedBase instanceof URL) || typeof query !== 'object') {
      throw new TypeError('The signed feed provider needs a feed, a query and a base URL');
    }
    this.options = { feed, feedBase, query };
  }

  override async getLatestVersion(): Promise<UpdateInfo> {
    const found = await this.options.feed.findUpdate(this.options.query);
    this.found = found;
    if (found === undefined) {
      // electron-updater treats an equal version as "no update".
      return {
        version: this.options.query.currentVersion,
        files: [],
        path: '',
        sha512: '',
        releaseDate: '',
      };
    }
    const { manifest, artifact } = found;
    return {
      version: manifest.version,
      releaseDate: manifest.releaseDate,
      path: artifact.file,
      sha512: artifact.sha512,
      files: [
        {
          url: artifact.file,
          sha512: artifact.sha512,
          size: artifact.size,
          ...(artifact.blockMapSize === undefined ? {} : { blockMapSize: artifact.blockMapSize }),
        },
      ],
    };
  }

  override resolveFiles(info: UpdateInfo): ResolvedUpdateFileInfo[] {
    if (this.found === undefined) return [];
    const base = new URL(this.found.manifest.downloadBase, this.options.feedBase);
    return info.files.map((file) => ({ url: new URL(file.url, base), info: file }));
  }
}

/**
 * Creates the update engine on top of electron-updater. Nothing installs on its own: the
 * update service decides when to download and starts the installation while the browser
 * exits.
 * @param options - Feed, query and logger.
 */
export function createElectronUpdaterEngine(
  options: SignedFeedOptions & { readonly logger: Logger },
): UpdateEngine {
  const updater = autoUpdater;
  const log = options.logger;
  // The updater asks the feed of this engine from its first check on.
  const configure = (): void => {
    updater.logger = {
      info: (message?: unknown) => log.debug(String(message)),
      warn: (message?: unknown) => log.warn(String(message)),
      error: (message?: unknown) => log.error(String(message)),
      debug: (message?: unknown) => log.trace(String(message)),
    };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.setFeedURL({
      provider: 'custom',
      updateProvider: SignedFeedProvider,
      feed: options.feed,
      query: options.query,
      feedBase: options.feedBase,
    });
  };
  let found: string | undefined;
  return {
    check: () =>
      inTurn(async () => {
        configure();
        const result = await updater.checkForUpdates();
        found = result?.isUpdateAvailable === true ? result.updateInfo.version : undefined;
        return found;
      }),
    download: (onProgress, cancellation) => {
      const progress = (info: ProgressInfo): void => onProgress(info.percent);
      return inTurn(async () => {
        if (cancellation.isCancelled()) throw new CancellationError();
        const token = new CancellationToken();
        const cancelled = cancellation.onCancel(() => token.cancel());
        let downloaded: string | undefined;
        const done = (event: UpdateDownloadedEvent): void => {
          downloaded = event.version;
        };
        updater.on('download-progress', progress);
        updater.on('update-downloaded', done);
        try {
          await updater.downloadUpdate(token);
        } finally {
          updater.off('download-progress', progress);
          updater.off('update-downloaded', done);
          cancelled.dispose();
          token.dispose();
        }
        // Only the file of the version that this engine found may install.
        if (downloaded !== found) {
          throw Object.assign(
            new Error(
              `The updater downloaded ${downloaded ?? 'nothing'} instead of ${String(found)}`,
            ),
            { code: 'mismatch' },
          );
        }
      });
    },
    install(): Promise<void> | void {
      // On macOS, Squirrel takes the downloaded update only now and applies it once the
      // browser has quit. An update that it took earlier would install at any quit, also at a
      // restart, which the update service keeps from installing.
      if (process.platform === 'darwin') return handOver(updater, log);
      // Windows and Linux updaters install from here.
      if ('install' in updater && typeof updater.install === 'function') {
        updater.install(true, false);
      }
    },
  };
}

/** How long the browser waits at most for Squirrel to take an update, in milliseconds. */
const handOverTime = 30_000;

/** Takes an error of Squirrel that electron-updater passes on as its own, which needs a listener. */
const ignore = (): void => undefined;

/**
 * Hands the downloaded update to Squirrel, the updater of macOS, which electron-updater only
 * does by itself when updates install at any quit: Squirrel fetches the file from
 * electron-updater's server on this computer, checks it and applies it once the browser has
 * quit.
 * @param updater - electron-updater, which passes the errors of Squirrel on.
 * @param log - Logger.
 * @returns Resolves once Squirrel has the update or failed, or after {@link handOverTime}.
 */
function handOver(updater: AppUpdater, log: Logger): Promise<void> {
  return new Promise((resolve) => {
    const done = (reason?: Error | string): void => {
      clearTimeout(timer);
      squirrel.off('update-downloaded', taken);
      squirrel.off('error', done);
      updater.off('error', ignore);
      if (reason !== undefined) {
        log.warn('The update could not be handed over for its installation', {
          error: reason instanceof Error ? reason.message : reason,
        });
      }
      resolve();
    };
    const taken = (): void => done();
    const timer = setTimeout(() => done('Squirrel did not answer in time'), handOverTime);
    squirrel.once('update-downloaded', taken);
    squirrel.once('error', done);
    updater.on('error', ignore);
    squirrel.checkForUpdates();
  });
}
