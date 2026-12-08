import { clipboard } from 'electron';

/** How long a copied password stays on the clipboard, in milliseconds. */
const clipboardMs = 60_000;

/** The password that was copied last, while it may still be on the clipboard. */
let copied: string | undefined;

/**
 * Clears the clipboard when it still holds a password, and not something that was copied
 * since.
 * @param password - The password.
 */
async function forget(password: string): Promise<void> {
  if (copied === password) copied = undefined;
  if ((await clipboard.readText()) === password) clipboard.clear();
}

/**
 * Copies a password to the clipboard. It leaves the clipboard after a minute, or when the
 * browser quits before, unless something else was copied since. A crash leaves it there, and
 * a clipboard history of the system keeps a copy of its own.
 * @param password - The password.
 */
export async function copyPassword(password: string): Promise<void> {
  await clipboard.writeText(password);
  copied = password;
  // The timer does not keep the browser from quitting; the shutdown clears the clipboard.
  setTimeout(() => void forget(password), clipboardMs).unref();
}

/**
 * Clears the clipboard when it still holds the password that was copied last, which the
 * browser does when it quits.
 */
export async function forgetCopiedPassword(): Promise<void> {
  if (copied !== undefined) await forget(copied);
}
