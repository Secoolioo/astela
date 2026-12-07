import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

/**
 * The full path of a program of Windows in the system folder. Windows looks for a program
 * that is named without a path in the working directory first, and the browser can run in a
 * folder where web pages save files, such as the downloads folder. `%SystemRoot%` comes from
 * the environment, which whoever starts the browser chooses, so the folder of a standard
 * installation goes first, and the variable counts only where Windows lives elsewhere.
 * @param name - The program, such as `reg`.
 * @param exists - Whether a file exists; the tests pass their own.
 */
export function windowsProgram(
  name: string,
  exists: (path: string) => boolean = existsSync,
): string {
  const standard = win32.join('C:\\Windows', 'System32', `${name}.exe`);
  if (exists(standard)) return standard;
  return win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', `${name}.exe`);
}
