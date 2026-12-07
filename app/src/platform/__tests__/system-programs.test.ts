import { afterEach, describe, expect, it, vi } from 'vitest';
import { windowsProgram } from '../node/system-programs.ts';

describe('windowsProgram', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names a program of Windows by its full path in the system folder', () => {
    expect(windowsProgram('reg')).toMatch(/^[A-Za-z]:\\.+\\System32\\reg\.exe$/);
  });

  it('takes the program of a standard installation over a changed %SystemRoot%', () => {
    vi.stubEnv('SystemRoot', 'D:\\Downloads');
    expect(windowsProgram('reg', () => true)).toBe('C:\\Windows\\System32\\reg.exe');
    // Where Windows lives elsewhere, the variable names its folder.
    expect(windowsProgram('reg', () => false)).toBe('D:\\Downloads\\System32\\reg.exe');
  });
});
