import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PolicyService } from '../../domain/policy/policy-service.ts';
import type { UpdateState } from '../../domain/updates/update-service.ts';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import type { BootCheck } from '../boot.ts';

/**
 * The code of the error of a write that fails: on a read-only volume, which nobody can write
 * to, where people may not write, and where the system does not let them, as for a locked app.
 */
type WriteError = 'EROFS' | 'EACCES' | 'EPERM';

/**
 * An app of macOS, in Applications unless a test starts it from elsewhere, the paths that
 * people can write to, and the code of the error of a write to any other path, `EACCES` unless
 * a test sets another.
 */
const mac = await vi.hoisted(async () => {
  const path = await import('node:path');
  const folder = path.join('/', 'Applications');
  const app = path.join(folder, 'Astela.app');
  return {
    folder,
    app,
    exe: path.join(app, 'Contents', 'MacOS', 'Astela'),
    writable: new Set<string>(),
    errors: new Map<string, WriteError>(),
  };
});

vi.mock('electron', () => ({
  app: { getVersion: () => '0.7.4', getPath: () => mac.exe },
  net: { isOnline: () => true },
}));

vi.mock('node:fs', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  accessSync: (path: string): void => {
    if (mac.writable.has(path)) return;
    const code = mac.errors.get(path) ?? 'EACCES';
    throw Object.assign(new Error(`${code}: cannot write, access '${path}'`), { code });
  },
}));

// A release carries the keys that verify updates; without them, no app updates, wherever it is.
vi.mock('../../shared/update-keys.ts', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { publicKey } = generateKeyPairSync('ed25519');
  return { updateKeys: [publicKey.export({ format: 'pem', type: 'spki' })] };
});

const { createUpdateService } = await import('../updates.ts');

const policies = { mandatoryValue: () => undefined } as unknown as PolicyService;
const boot = { installType: 'mac', guard: { blockedVersions: () => [] } } as unknown as BootCheck;
const fromIT: UpdateState = { kind: 'disabled', reason: 'install-type' };
const moveToApplications: UpdateState = { kind: 'disabled', reason: 'location' };
const inApplications = mac.exe;
/** The folder of the read-only copy that macOS runs of an app opened where it was downloaded. */
const translocated = join('/', 'private', 'var', 'folders', 'T', 'AppTranslocation', 'E1', 'd');

/** The state of an update service made now for the app of macOS, with its log. */
function made(log: RingBufferLogSink): UpdateState {
  const clock = new ManualClock();
  const logger = new SinkLogger(log, clock, { scope: 'test' });
  return createUpdateService({ policies, clock, logger, userData: mac.folder, boot }).state;
}

/**
 * Starts the app of macOS from a folder, which people can write to, as to the app, unless a
 * write to them fails with the given code.
 * @param folder - The folder of the app.
 * @param error - The code of the error of a write to the app and to the folder.
 */
function startFrom(folder: string, error?: WriteError): void {
  const app = join(folder, 'Astela.app');
  mac.exe = join(app, 'Contents', 'MacOS', 'Astela');
  for (const path of [app, folder]) {
    if (error === undefined) mac.writable.add(path);
    else mac.errors.set(path, error);
  }
}

describe('createUpdateService', () => {
  afterEach(() => {
    mac.exe = inApplications;
    mac.writable.clear();
    mac.errors.clear();
  });

  it('leaves the updates of an app of macOS that people cannot replace to IT, so that no password is asked', () => {
    const log = new RingBufferLogSink(20);
    // An administrator moved the app to Applications.
    mac.writable.add(mac.app);
    mac.writable.add(mac.folder);
    expect(made(log)).not.toEqual(fromIT);
    expect(log.records.map((record) => record.message)).toEqual(['Update service']);
    // IT installed it for every user: people cannot write to Applications, or to the app.
    mac.writable.delete(mac.folder);
    expect(made(log)).toEqual(fromIT);
    mac.writable.add(mac.folder);
    mac.writable.delete(mac.app);
    expect(made(log)).toEqual(fromIT);
    expect(log.records.filter((record) => record.fields?.['app'] === mac.app)).toHaveLength(2);
  });

  it('asks to move an app of macOS on a read-only volume to Applications, rather than leave it to IT', () => {
    const log = new RingBufferLogSink(20);
    // An administrator of the Mac may write to Applications, where the app then updates itself.
    mac.writable.add(mac.folder);
    // Started from its disk image, the app is on a read-only volume.
    startFrom(join('/', 'Volumes', 'Astela'), 'EROFS');
    expect(made(log)).toEqual(moveToApplications);
    // So is an app started where it was downloaded, which macOS runs from a read-only copy
    // (App Translocation).
    startFrom(translocated, 'EROFS');
    expect(made(log)).toEqual(moveToApplications);
    expect(
      log.records.filter((record) => String(record.fields?.['error']).includes('EROFS')),
    ).toHaveLength(2);
    // An external drive that people can write to is below /Volumes too, and the app there
    // updates itself.
    startFrom(join('/', 'Volumes', 'Drive'));
    expect(made(log)).toEqual({ kind: 'idle' });
  });

  it('leaves an app of macOS on a read-only volume to IT for people who may not write to Applications', () => {
    const log = new RingBufferLogSink(20);
    // A standard user of the Mac needs an administrator to move the app to Applications, and
    // may not write to it there either, so moving it would bring no updates.
    startFrom(join('/', 'Volumes', 'Astela'), 'EROFS');
    expect(made(log)).toEqual(fromIT);
    startFrom(translocated, 'EROFS');
    expect(made(log)).toEqual(fromIT);
    expect(
      log.records.filter((record) => String(record.fields?.['error']).includes('EROFS')),
    ).toHaveLength(2);
  });

  it('tells a read-only volume from an app that people may not change by the error, not by the folder', () => {
    const log = new RingBufferLogSink(20);
    mac.writable.add(mac.folder);
    // The system does not let people change a locked app in Applications.
    mac.errors.set(mac.app, 'EPERM');
    expect(made(log)).toEqual(fromIT);
    // People may not write to an external drive, though it is below /Volumes, as a disk image is.
    startFrom(join('/', 'Volumes', 'Drive'), 'EACCES');
    expect(made(log)).toEqual(fromIT);
    // A disk image mounted elsewhere is a read-only volume all the same.
    startFrom(join('/', 'Users', 'Shared', 'Astela'), 'EROFS');
    expect(made(log)).toEqual(moveToApplications);
  });
});
