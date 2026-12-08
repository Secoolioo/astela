import { chmod, lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The browser's own files in the profile, next to the files of Chromium: the settings, the
 * session with its backup and the marker of a running browser, the policy cache and the state
 * of the update feed. The data service keeps `profile.db` and its copies (`ProfileDatabase`).
 */
const ownFiles = [
  'settings.json',
  'settings.rejected.json',
  'session.json',
  'session.json.bak',
  'session.json.running',
  'policy-cache.json',
  'update-state.json',
];

/**
 * The browser's own folders in the profile, which hold only its own files: the logs and the
 * background of the new tab page.
 */
const ownFolders = ['logs', 'newtab'];

/**
 * Takes the rights of others from the browser's own files and folders in the profile that an
 * older version left readable for them, such as the rotated logs, the background of the new
 * tab page and the settings until their next change. The browser makes new files with the
 * modes of `atomic-file.ts`, but a mode applies only to a file that is new, and older versions
 * made theirs with the modes of the umask. The rights of the user stay as they are, a file
 * whose rights are right is not touched, and links and missing files are skipped.
 * Nothing needs it before the first window, so it runs once that window has loaded. Windows
 * keeps the rights of files apart from their modes.
 * @param profile - The profile folder.
 */
export async function keepOlderFilesPrivate(profile: string): Promise<void> {
  if (process.platform === 'win32') return;
  const folders = ownFolders.map((name) => join(profile, name));
  const inFolders = await Promise.all(
    folders.map((folder) =>
      readdir(folder).then(
        (names) => names.map((name) => join(folder, name)),
        () => [],
      ),
    ),
  );
  await Promise.all(
    [...ownFiles.map((name) => join(profile, name)), ...folders, ...inFolders.flat()].map(
      keepPrivate,
    ),
  );
}

/**
 * Removes what writes of earlier runs left in the profile when the browser stopped between
 * writing a file and putting it in its place: the temporary files of `atomic-file.ts`, which
 * carry the name of the file and the number of the process, such as `session.json.4242.tmp`.
 * Those of this process stay, as it may be writing them; its next write of the file takes such
 * a name over anyway. Only the browser's own files and folders are looked at.
 * @param profile - The profile folder.
 * @param pid - The number of this process.
 */
export async function removeLeftTemporaryFiles(
  profile: string,
  pid: number = process.pid,
): Promise<void> {
  const left = (name: string, own: (file: string) => boolean): boolean => {
    const match = /^(.+)\.(\d+)\.tmp$/.exec(name);
    return match?.[1] !== undefined && own(match[1]) && Number(match[2]) !== pid;
  };
  const folders = [
    { folder: profile, own: (file: string) => ownFiles.includes(file) },
    ...ownFolders.map((name) => ({ folder: join(profile, name), own: () => true })),
  ];
  await Promise.all(
    folders.map(async ({ folder, own }) => {
      const names = await readdir(folder).catch(() => []);
      await Promise.all(
        names.filter((name) => left(name, own)).map((name) => removeFile(join(folder, name))),
      );
    }),
  );
}

/**
 * Removes the copies of background images of the new tab page that its setting does not name,
 * such as the image before the last one chosen, once the background is a color or after a
 * reset, and what a cut-short write of an image of an earlier run left; an image that this
 * process is writing stays.
 * @param folder - The folder of the background image in the profile.
 * @param kept - The name of the image that the setting names, if it names one.
 * @param pid - The number of this process.
 */
export async function pruneNewTabImages(
  folder: string,
  kept: string | undefined,
  pid: number = process.pid,
): Promise<void> {
  const names = await readdir(folder).catch(() => []);
  await Promise.all(
    names
      .filter(
        (name) => name !== kept && name.startsWith('background-') && !name.endsWith(`.${pid}.tmp`),
      )
      .map((name) => removeFile(join(folder, name))),
  );
}

/**
 * Removes a file; one that another program holds, as a virus scanner may, goes another time.
 * @param path - The file.
 */
async function removeFile(path: string): Promise<void> {
  try {
    if (!(await lstat(path)).isDirectory()) await rm(path, { force: true });
  } catch {
    // Missing or held: nothing to do now.
  }
}

/**
 * Takes the rights of the group and of others from a file or folder.
 * @param path - The file or folder.
 */
async function keepPrivate(path: string): Promise<void> {
  try {
    const file = await lstat(path);
    if (!file.isSymbolicLink() && (file.mode & 0o077) !== 0) await chmod(path, file.mode & 0o700);
  } catch {
    // A file that is missing or that another program holds keeps its mode until the next start.
  }
}
