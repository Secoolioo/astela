import type { Session } from 'electron';
import { Lifecycle } from '../kernel/lifecycle/lifecycle.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import type { Clock } from '../kernel/time/clock.ts';
import type { WindowManager } from '../platform/electron/browser-window.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { JsonFileSessionStore } from '../platform/node/session-store.ts';
import type { JsonFileSettingsStore } from '../platform/node/json-settings-store.ts';
import type { UpdateService } from '../domain/updates/update-service.ts';
import type { Downloads } from './downloads.ts';
import { relaunching } from './relaunch.ts';

/** What the browser keeps and closes when it quits. */
export interface ShutdownDependencies {
  readonly logger: Logger;
  readonly clock: Clock;
  readonly settings: Pick<JsonFileSettingsStore, 'flush'>;
  readonly sessions: Pick<JsonFileSessionStore, 'schedule' | 'flush' | 'markClean' | 'dispose'>;
  readonly windows: Pick<WindowManager, 'snapshot' | 'dispose'>;
  /**
   * The sessions of web pages used in this run, such as those of workspaces with cookies of
   * their own; those that keep their data on disk write their storage and cookies.
   */
  readonly web: Iterable<Session>;
  readonly data: Pick<DataClient, 'dispose'> & {
    /** Waits until every call sent to the profile database so far has its answer. */
    settled(): Promise<void>;
  };
  /** The list of downloads, once a download has loaded it. */
  readonly downloads: Pick<Downloads, 'settled'> | undefined;
  /** The update service, once it has started. */
  readonly updates: Pick<UpdateService, 'installOnExit' | 'dispose'> | undefined;
}

/** What the browser writes when it quits, or as Windows ends its session. */
interface Kept {
  readonly settings: Pick<JsonFileSettingsStore, 'flush'>;
  readonly sessions: Pick<JsonFileSessionStore, 'schedule' | 'flush'>;
  readonly windows: Pick<WindowManager, 'snapshot'>;
  readonly web: Iterable<Session>;
}

/**
 * Starts to write what the browser keeps: the settings, the session with the page states of
 * now, such as scroll positions, and the storage and the cookies of web pages.
 * @param kept - What to write.
 * @param join - Takes each write, with its name.
 * @returns The write of the session.
 */
function startWrites(
  kept: Kept,
  join: (write: Promise<unknown>, name: string) => void,
): Promise<void> {
  join(kept.settings.flush(), 'settings');
  const snapshot = kept.windows.snapshot({ fresh: true });
  if (snapshot.windows.length > 0) kept.sessions.schedule(snapshot);
  for (const each of kept.web) {
    if (!each.isPersistent()) continue;
    each.flushStorageData();
    join(each.cookies.flushStore(), 'cookies');
  }
  return kept.sessions.flush();
}

/**
 * Writes what the browser keeps once Windows asks whether its session may end, as before a
 * sign-out or a shutdown, which people may still cancel. Windows ends the browser without
 * quitting it right after the end of the session, where the session store marks that it quit
 * normally (`JsonFileSessionStore.endNow`).
 * @param kept - What to write, and the log for a write that failed.
 */
export function saveForSessionEnd(kept: Kept & { readonly logger: Logger }): void {
  const failed = (error: unknown): void =>
    kept.logger.debug('The browser could not write what it keeps as Windows ends its session', {
      error: String(error),
    });
  void startWrites(kept, (write) => void write.catch(failed));
}

/**
 * Shuts the browser down: saves the settings, the session with the page states of now, such as
 * scroll positions, the storage and the cookies of web pages, waiting for them up to the time
 * limit of the lifecycle, then closes the windows and the data service, and installs an update
 * that is ready. Once the session is written, the browser marks that it quit normally.
 * @param dependencies - What to keep and to close.
 */
export async function shutDown(dependencies: ShutdownDependencies): Promise<void> {
  const { logger, windows, sessions } = dependencies;
  const lifecycle = new Lifecycle(logger, dependencies.clock, {});
  lifecycle.onWillShutdown((e) => {
    // A browser that stops before the session is written restores it at the next start.
    const session = startWrites(dependencies, (write, name) => e.join(write, name))
      .then(() => sessions.markClean())
      .catch((error: unknown) =>
        logger.debug('The browser could not mark that it quit', { error: String(error) }),
      );
    e.join(session, 'session');
    // Changes sent to the profile database just before, such as a download that just
    // finished, are written before the data service stops; a download that is still on its
    // way into the list is sent first.
    const downloads = dependencies.downloads?.settled() ?? Promise.resolve();
    e.join(
      downloads.then(() => dependencies.data.settled()),
      'data',
    );
  });
  await lifecycle.shutdown('quit');
  // The session of the quit stays as it is written: the windows that close now one by one would
  // leave fewer and fewer of them in it, and the browser may still run for a while after, as
  // while it hands an update over on macOS.
  sessions.dispose();
  // A window that fails to close must not keep the browser from quitting.
  try {
    windows.dispose();
  } catch (error: unknown) {
    logger.error('A window did not close cleanly', error);
  }
  dependencies.data.dispose();
  // An installer would close the browser that a restart starts, so the update waits.
  if (!relaunching()) await dependencies.updates?.installOnExit();
  dependencies.updates?.dispose();
  logger.info('Shutdown complete');
}
