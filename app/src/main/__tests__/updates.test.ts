import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PolicyService } from '../../domain/policy/policy-service.ts';
import type { UpdateState } from '../../domain/updates/update-service.ts';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import type { BootCheck } from '../boot.ts';

/**
 * An app of macOS, in Applications unless a test starts it from elsewhere, the folders that
 * people can write to, and those on a read-only volume, which nobody can write to.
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
    readOnly: new Set<string>(),
  };
});

vi.mock('electron', () => ({
  app: { getVersion: () => '0.7.4', getPath: () => mac.exe },
  net: { isOnline: () => true },
}));

vi.mock('node:fs', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  accessSync: (path: string): void => {
    if (mac.readOnly.has(path)) {
      throw Object.assign(new Error(`EROFS: read-only file system, access '${path}'`), {
        code: 'EROFS',
      });
    }
    if (!mac.writable.has(path)) {
      throw Object.assign(new Error(`EACCES: permission denied, access '${path}'`), {
        code: 'EACCES',
      });
    }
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

/** The state of an update service made now for the app of macOS, with its log. */
function made(log: RingBufferLogSink): UpdateState {
  const clock = new ManualClock();
  const logger = new SinkLogger(log, clock, { scope: 'test' });
  return createUpdateService({ policies, clock, logger, userData: mac.folder, boot }).state;
}

/**
 * Starts the app of macOS from a folder; the folder and the app are on a volume of the given kind.
 * @param folder - The folder of the app.
 * @param volume - The paths that people can write to, or those on a read-only volume.
 */
function startFrom(folder: string, volume: Set<string>): void {
  const app = join(folder, 'Astela.app');
  mac.exe = join(app, 'Contents', 'MacOS', 'Astela');
  volume.add(app);
  volume.add(folder);
}

describe('createUpdateService', () => {
  afterEach(() => {
    mac.exe = inApplications;
    mac.writable.clear();
    mac.readOnly.clear();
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
    // Started from its disk image, the app is on a read-only volume.
    startFrom(join('/', 'Volumes', 'Astela'), mac.readOnly);
    expect(made(log)).toEqual(moveToApplications);
    // So is an app started where it was downloaded, which macOS runs from a read-only copy
    // (App Translocation).
    startFrom(
      join('/', 'private', 'var', 'folders', 'T', 'AppTranslocation', 'E1', 'd'),
      mac.readOnly,
    );
    expect(made(log)).toEqual(moveToApplications);
    expect(
      log.records.filter((record) => String(record.fields?.['error']).includes('EROFS')),
    ).toHaveLength(2);
    // The error tells, not the folder: an external drive that people can write to is below
    // /Volumes too, and the app there updates itself.
    startFrom(join('/', 'Volumes', 'Drive'), mac.writable);
    expect(made(log)).toEqual({ kind: 'idle' });
  });
});
