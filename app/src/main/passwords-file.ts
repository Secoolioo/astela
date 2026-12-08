import { app, dialog, type WebContents } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { brand } from '../shared/brand.ts';
import type { PasswordFailure } from '../shared/ipc/passwords-contracts.ts';
import { writeFileAtomic } from '../platform/node/atomic-file.ts';
import {
  readLoginsCsv,
  writeLoginsCsv,
  type PasswordEntry,
  type Login,
} from '../platform/passwords/logins.ts';
import { uiLocale } from './ui-language.ts';
import { translatorFor } from './i18n/i18n.ts';
import { windowOf } from './settings-file.ts';

/** The largest file of passwords that the browser reads. */
const largestFile = 8 * 1024 * 1024;

/** The options of the file dialogs of passwords. */
function fileOptions(title: string): Electron.SaveDialogOptions & Electron.OpenDialogOptions {
  const i18n = translatorFor(uiLocale(), process.platform);
  return {
    title,
    defaultPath: join(app.getPath('documents'), `${brand.slug}-passwords.csv`),
    filters: [{ name: i18n.t('passwords.fileType'), extensions: ['csv'] }],
  };
}

/** What reading a file of passwords gave. */
export type PickedLogins =
  | {
      readonly ok: true;
      readonly logins: readonly Login[];
      readonly notWeb: number;
      readonly invalid: number;
    }
  | {
      readonly ok: false;
      readonly error: Extract<PasswordFailure, 'file' | 'tooLarge' | 'canceled'>;
    };

/**
 * Lets the user pick a CSV file of another browser and reads its passwords.
 * @param sender - The settings page, for its dialog.
 */
export async function pickLogins(sender: WebContents): Promise<PickedLogins> {
  const i18n = translatorFor(uiLocale(), process.platform);
  const options = {
    ...fileOptions(i18n.t('passwords.importTitle')),
    properties: ['openFile' as const],
  };
  const window = windowOf(sender);
  const { canceled, filePaths } =
    window === undefined
      ? await dialog.showOpenDialog(options)
      : await dialog.showOpenDialog(window, options);
  const path = filePaths[0];
  if (canceled || path === undefined) return { ok: false, error: 'canceled' };
  try {
    if ((await stat(path)).size > largestFile) return { ok: false, error: 'tooLarge' };
    const read = readLoginsCsv(await readFile(path, 'utf8'));
    if (read.ok) return read;
    return { ok: false, error: read.error === 'tooMany' ? 'tooLarge' : 'file' };
  } catch {
    return { ok: false, error: 'file' };
  }
}

/**
 * Lets the user pick where to save the passwords as a CSV file in Chrome's format, and writes
 * it readable by the user alone where the system has such modes. The page asked for a
 * confirmation before it called.
 * @param sender - The settings page, for its dialog.
 * @param entries - The passwords.
 * @returns Whether the file was saved.
 */
export async function saveLogins(
  sender: WebContents,
  entries: readonly PasswordEntry[],
): Promise<boolean> {
  const i18n = translatorFor(uiLocale(), process.platform);
  const options = fileOptions(i18n.t('passwords.exportTitle'));
  const window = windowOf(sender);
  const { canceled, filePath } =
    window === undefined
      ? await dialog.showSaveDialog(options)
      : await dialog.showSaveDialog(window, options);
  if (canceled || filePath === undefined || filePath === '') return false;
  await writeFileAtomic(filePath, writeLoginsCsv(entries), 0o600);
  return true;
}
