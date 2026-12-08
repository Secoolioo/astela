/**
 * Sizes of a package on disk, for the size budgets in docs/architecture/performance.md.
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The size of a file, or of a folder with everything in it; a link counts as itself. */
export function sizeOf(path: string): number {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
}

/** The `.app` bundle of a macOS executable, or the folder of any other executable. */
export function installRoot(executable: string, platform = process.platform): string {
  return platform === 'darwin' ? resolve(executable, '../../..') : dirname(executable);
}

/** The folder of an installation that holds its app and its other resources. */
export function resourcesOf(root: string, platform = process.platform): string {
  return platform === 'darwin' ? join(root, 'Contents/Resources') : join(root, 'resources');
}

/**
 * The size of an installation without the data of the content blocker, and the size of that
 * data. The data is built from the current filter lists when the package is built, so it
 * grows and shrinks with them (ADR 0075).
 */
export function packageSizes(
  root: string,
  platform = process.platform,
): { withoutBlocker: number; blocker: number } {
  const folder = join(resourcesOf(root, platform), 'blocker');
  const blocker = existsSync(folder) ? sizeOf(folder) : 0;
  return { withoutBlocker: sizeOf(root) - blocker, blocker };
}
