import { readFile, rename } from 'node:fs/promises';
import type { Disposable } from '../../shared/disposable.ts';
import type { Clock } from '../../kernel/time/clock.ts';
import type {
  RejectedSetting,
  SettingsStore,
  StoredSettings,
} from '../../domain/settings/settings-service.ts';
import { writeFileAtomic } from './atomic-file.ts';

/** Current format version of `settings.json`. */
export const settingsFileVersion = 1;

interface SettingsFile {
  readonly $schemaVersion: number;
  readonly user?: Record<string, unknown>;
  readonly workspaces?: Record<string, Record<string, unknown>>;
}

/**
 * Stores settings in `settings.json` and values that failed validation in
 * `settings.rejected.json`. Writes are atomic and debounced; a corrupt file is moved aside
 * instead of being overwritten, and a file that exists but cannot be read is not written
 * over until the next start.
 */
export class JsonFileSettingsStore implements SettingsStore, Disposable {
  private readonly file: string;
  private readonly rejectedFile: string;
  private readonly clock: Clock;
  private readonly debounceMs: number;
  private pending: { settings: StoredSettings; rejected: readonly RejectedSetting[] } | undefined;
  private timer: Disposable | undefined;
  private waiters: { resolve: () => void; reject: (error: unknown) => void }[] = [];
  private writing: Promise<void> = Promise.resolve();
  /** Whether the file exists but could not be read, so writing would lose the settings. */
  private unreadable = false;

  /**
   * @param file - Path of `settings.json`.
   * @param rejectedFile - Path of `settings.rejected.json`.
   * @param clock - Schedules debounced writes.
   * @param debounceMs - Delay before a write, so bursts of changes cause one write.
   */
  constructor(file: string, rejectedFile: string, clock: Clock, debounceMs = 300) {
    this.file = file;
    this.rejectedFile = rejectedFile;
    this.clock = clock;
    this.debounceMs = debounceMs;
  }

  /**
   * Whether the file stays as it is for a later start, as it exists but could not be read, or
   * could not be parsed nor moved aside: the settings start empty and nothing is saved over it,
   * so what it names, such as the background image of the new tab page, has to stay too. It is
   * known once {@link JsonFileSettingsStore.load} has finished.
   */
  get kept(): boolean {
    return this.unreadable;
  }

  async load(): Promise<StoredSettings> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (error) {
      // Without a file, the settings start empty; a file that another program holds or that
      // this user cannot read is kept for a later start.
      this.unreadable = !isMissing(error);
      return { user: {}, workspaces: {} };
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed)) {
        throw new Error('settings.json is not an object');
      }
      const workspaces = isRecord(parsed['workspaces']) ? parsed['workspaces'] : {};
      return {
        user: isRecord(parsed['user']) ? parsed['user'] : {},
        workspaces: Object.fromEntries(
          Object.entries(workspaces).filter((entry): entry is [string, Record<string, unknown>] =>
            isRecord(entry[1]),
          ),
        ),
      };
    } catch {
      this.unreadable = await rename(
        this.file,
        `${this.file}.corrupt-${this.clock.wallTime()}`,
      ).then(
        () => false,
        () => true,
      );
      return { user: {}, workspaces: {} };
    }
  }

  save(settings: StoredSettings, rejected: readonly RejectedSetting[]): Promise<void> {
    if (this.unreadable) {
      return Promise.reject(new Error(`${this.file} could not be read, so it is kept as it is`));
    }
    this.pending = { settings, rejected };
    this.timer?.dispose();
    this.timer = this.clock.setTimeout(() => void this.flush(), this.debounceMs);
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** Writes a pending change now, for example during shutdown. */
  flush(): Promise<void> {
    this.timer?.dispose();
    this.timer = undefined;
    const pending = this.pending;
    const waiters = this.waiters.splice(0);
    this.pending = undefined;
    if (pending === undefined) {
      return this.writing;
    }
    this.writing = this.writing
      .then(() => this.write(pending.settings, pending.rejected))
      .then(
        () => waiters.forEach((w) => w.resolve()),
        (error: unknown) => waiters.forEach((w) => w.reject(error)),
      );
    return this.writing;
  }

  /**
   * Waits until the pending change is written, for what may go only once the file no longer
   * names it, such as a background image of the new tab page.
   * @returns Whether the write succeeded; `false` at once when no change is pending, as when the
   *   file stays unread and nothing is saved over it.
   */
  written(): Promise<boolean> {
    if (this.pending === undefined) return Promise.resolve(false);
    return new Promise((resolve) =>
      this.waiters.push({ resolve: () => resolve(true), reject: () => resolve(false) }),
    );
  }

  /**
   * Makes a function that a change calls as it happens and that runs a task once the change is
   * written: not when the write fails, nor when the function was called again meanwhile, as the
   * task of the later change then runs instead.
   * @param task - What may run only then; see {@link JsonFileSettingsStore.written}.
   */
  afterLastWrite(task: () => Promise<void>): () => void {
    let changes = 0;
    return () => {
      const change = ++changes;
      // The change is saved right after its listeners have run.
      void Promise.resolve()
        .then(() => this.written())
        .then((written) => (written && change === changes ? task() : undefined));
    };
  }

  /** Cancels a scheduled write without writing it. Call {@link JsonFileSettingsStore.flush} first. */
  dispose(): void {
    this.timer?.dispose();
  }

  private async write(
    settings: StoredSettings,
    rejected: readonly RejectedSetting[],
  ): Promise<void> {
    const file: SettingsFile = {
      $schemaVersion: settingsFileVersion,
      user: sortKeys(settings.user),
      workspaces: Object.fromEntries(
        Object.entries(settings.workspaces).map(([id, values]) => [id, sortKeys(values)]),
      ),
    };
    await writeFileAtomic(this.file, `${JSON.stringify(file, null, 2)}\n`);
    if (rejected.length > 0) {
      await writeFileAtomic(this.rejectedFile, `${JSON.stringify(rejected, null, 2)}\n`);
    }
  }
}

function sortKeys(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).toSorted(([a], [b]) => a.localeCompare(b)));
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
