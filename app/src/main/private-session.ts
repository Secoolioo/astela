import type { Session } from 'electron';
import type { Logger } from '../kernel/logging/logger.ts';

/**
 * Deletes what the pages of the private windows left in their session once the last of them
 * closed: the icons of the pages, their storage, their cache and their sign-ins. Electron keeps
 * the session until the browser quits; the next private window gets a new one. This module loads
 * when a private session ends, so it adds nothing to the start of the browser.
 * @param ended - The session of the private windows that closed.
 * @param logger - Receives what could not be deleted.
 */
export function forgetPrivateSession(ended: Session, logger: Logger): void {
  // The icons of the private pages go with their session.
  import('../platform/electron/favicons.ts').then(
    ({ favicons }) => favicons.forget(ended),
    (error: unknown) => logger.warn('Private icons were not deleted', { error: String(error) }),
  );
  Promise.all([ended.clearStorageData(), ended.clearCache(), ended.clearAuthCache()]).catch(
    (error: unknown) => logger.warn('Private data was not deleted', { error: String(error) }),
  );
}
