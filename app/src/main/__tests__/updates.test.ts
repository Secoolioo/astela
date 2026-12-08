import { describe, expect, it, vi } from 'vitest';
import type { PolicyService } from '../../domain/policy/policy-service.ts';
import type { UpdateState } from '../../domain/updates/update-service.ts';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import type { BootCheck } from '../boot.ts';

/** An app of macOS in Applications, and the folders that people can write to. */
const mac = await vi.hoisted(async () => {
  const path = await import('node:path');
  const folder = path.join('/', 'Applications');
  const app = path.join(folder, 'Astela.app');
  return {
    folder,
    app,
    exe: path.join(app, 'Contents', 'MacOS', 'Astela'),
    writable: new Set<string>(),
  };
});

vi.mock('electron', () => ({
  app: { getVersion: () => '0.7.4', getPath: () => mac.exe },
  net: { isOnline: () => true },
}));

vi.mock('node:fs', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  accessSync: (path: string): void => {
    if (!mac.writable.has(path)) {
      throw Object.assign(new Error(`EACCES: permission denied, access '${path}'`), {
        code: 'EACCES',
      });
    }
  },
}));

const { createUpdateService } = await import('../updates.ts');

const policies = { mandatoryValue: () => undefined } as unknown as PolicyService;
const boot = { installType: 'mac', guard: { blockedVersions: () => [] } } as unknown as BootCheck;
const fromIT: UpdateState = { kind: 'disabled', reason: 'install-type' };

/** The state of an update service made now for the app of macOS, with its log. */
function made(log: RingBufferLogSink): UpdateState {
  const clock = new ManualClock();
  const logger = new SinkLogger(log, clock, { scope: 'test' });
  return createUpdateService({ policies, clock, logger, userData: mac.folder, boot }).state;
}

describe('createUpdateService', () => {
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
});
