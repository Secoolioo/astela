import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type {
  PolicyProvider,
  PolicyReadError,
  PolicyReadResult,
  PolicyScope,
  RawPolicyValue,
} from '../../domain/policy/policy.ts';
import type * as RegistryExport from './registry-export.ts';
import { jsonErrorPlace } from './json-error.ts';
import { windowsProgram } from '../node/system-programs.ts';

/** The converter of macOS for property lists, by its full path. */
const plutil = '/usr/bin/plutil';

/** The outcome of a program that a policy provider ran. */
export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
}

/** System access used by the policy providers; replaced by fakes in tests. */
export interface PolicyIo {
  /** Runs a program without blocking. Never rejects. */
  runAsync(command: string, args: readonly string[]): Promise<RunResult>;
  /** Reads a file, or returns `undefined` if it does not exist or cannot be read. */
  readFile(path: string): Uint8Array | undefined;
  /** Lists a directory, or returns `undefined` if it does not exist or cannot be read. */
  listDir(path: string): string[] | undefined;
  /** Whether a file, a folder or a link exists at a path, also a link whose target is gone. */
  exists(path: string): boolean;
  /** Returns a path for a temporary file. */
  tempFile(name: string): string;
  /** Deletes a file if it exists. */
  remove(path: string): void;
}

/** {@link PolicyIo} backed by Node.js. */
export const nodePolicyIo: PolicyIo = {
  runAsync(command, args) {
    return new Promise((done) => {
      execFile(
        command,
        [...args],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 },
        (error, stdout) => {
          const code = typeof error?.code === 'number' ? error.code : null;
          done({ status: error === null ? 0 : code, stdout });
        },
      );
    });
  },
  readFile(path) {
    try {
      return readFileSync(path);
    } catch {
      return undefined;
    }
  },
  listDir(path) {
    try {
      return readdirSync(path);
    } catch {
      return undefined;
    }
  },
  exists(path) {
    try {
      lstatSync(path);
      return true;
    } catch {
      return false;
    }
  },
  tempFile(name) {
    return join(tmpdir(), `${process.pid}-${name}`);
  },
  remove(path) {
    rmSync(path, { force: true });
  },
};

const hives: readonly [string, PolicyScope][] = [
  ['HKLM', 'machine'],
  ['HKCU', 'user'],
];

/**
 * Reads policies from `HKLM` and `HKCU` with `reg export`, which needs no native module.
 * The export is UTF-16LE, so non-ASCII values survive.
 */
export class WindowsRegistryPolicyProvider implements PolicyProvider {
  readonly name = 'windows-registry';
  private readonly io: PolicyIo;
  private readonly root: string;

  /**
   * @param io - System access.
   * @param root - Policy key below the hive, such as `SOFTWARE\Policies\Astela`.
   */
  constructor(io: PolicyIo, root: string) {
    this.io = io;
    this.root = root;
  }

  /**
   * Exports both hives at the same time instead of one after the other. The parser of
   * registry exports loads with the first read, so other systems never load it.
   */
  async load(): Promise<PolicyReadResult> {
    const parser = await import('./registry-export.ts');
    return combine(
      await Promise.all(
        hives.map(async ([hive, scope]) => {
          const file = this.io.tempFile(`policies-${hive}.reg`);
          try {
            const run = await this.io.runAsync(windowsProgram('reg'), this.exportArgs(hive, file));
            return this.read(parser, hive, scope, file, run);
          } finally {
            try {
              this.io.remove(file);
            } catch {
              // A virus scanner may hold the export for a moment; the next export overwrites it.
            }
          }
        }),
      ),
    );
  }

  private exportArgs(hive: string, file: string): string[] {
    return ['export', `${hive}\\${this.root}`, file, '/y'];
  }

  private read(
    parser: typeof RegistryExport,
    hive: string,
    scope: PolicyScope,
    file: string,
    run: RunResult,
  ): PolicyReadResult {
    // Exit code 1 means that the key does not exist, which is the normal case. A program that
    // failed otherwise, ran out of time or could not start read nothing, so the hive keeps its
    // values.
    if (run.status === 1) {
      return { values: [], errors: [] };
    }
    if (run.status !== 0) {
      return {
        values: [],
        errors: [{ source: hive, message: 'reg.exe could not export the key', unread: true }],
      };
    }
    const bytes = this.io.readFile(file);
    if (bytes === undefined) {
      return {
        values: [],
        errors: [{ source: hive, message: 'The registry export was not written', unread: true }],
      };
    }
    const text = new TextDecoder('utf-16le').decode(bytes);
    return parser.registryPolicies(parser.parseRegistryExport(text), this.root, scope);
  }
}

/** Joins the results of several reads in order. */
function combine(results: readonly PolicyReadResult[]): PolicyReadResult {
  return {
    values: results.flatMap((result) => result.values),
    errors: results.flatMap((result) => result.errors),
  };
}

/**
 * Reads managed preferences that configuration profiles (MDM) install for the bundle ID.
 * Values in these files are enforced, so they are mandatory policies.
 */
export class MacManagedPreferencesPolicyProvider implements PolicyProvider {
  readonly name = 'macos-managed-preferences';
  private readonly io: PolicyIo;
  private readonly bundleId: string;
  private readonly userName: string;

  /**
   * @param io - System access.
   * @param bundleId - The app's bundle ID.
   * @param userName - Name of the current user, for user-level profiles.
   */
  constructor(io: PolicyIo, bundleId: string, userName: string) {
    this.io = io;
    this.bundleId = bundleId;
    this.userName = userName;
  }

  /**
   * Converts both files at the same time. The parser of property lists loads with the first
   * file, so other systems never load it.
   */
  async load(): Promise<PolicyReadResult> {
    const files = this.files();
    if (files.length === 0) return { values: [], errors: [] };
    const { parsePlist } = await import('./plist.ts');
    return combine(
      await Promise.all(
        files.map(async ([path, scope]) =>
          this.read(parsePlist, path, scope, await this.io.runAsync(plutil, plutilArgs(path))),
        ),
      ),
    );
  }

  /** The profiles that exist, so that missing ones cost no process start. */
  private files(): [string, PolicyScope][] {
    const files: [string, PolicyScope][] = [
      [`/Library/Managed Preferences/${this.bundleId}.plist`, 'machine'],
      [`/Library/Managed Preferences/${this.userName}/${this.bundleId}.plist`, 'user'],
    ];
    return files.filter(([path]) => this.io.exists(path));
  }

  private read(
    parsePlist: (xml: string) => unknown,
    path: string,
    scope: PolicyScope,
    run: RunResult,
  ): PolicyReadResult {
    if (run.status !== 0) {
      return {
        values: [],
        errors: [{ source: path, message: 'plutil could not read the file', unread: true }],
      };
    }
    try {
      const root = parsePlist(run.stdout);
      if (
        typeof root !== 'object' ||
        root === null ||
        Array.isArray(root) ||
        root instanceof Date ||
        root instanceof Uint8Array
      ) {
        return {
          values: [],
          errors: [
            { source: path, message: 'The property list is not a dictionary', unread: true },
          ],
        };
      }
      return {
        values: Object.entries(root).map(([name, value]) => ({
          name,
          value,
          level: 'mandatory',
          scope,
          source: path,
        })),
        errors: [],
      };
    } catch (error) {
      return { values: [], errors: [{ source: path, message: String(error), unread: true }] };
    }
  }
}

/** XML instead of JSON, because `<date>` and `<data>` values cannot be converted to JSON. */
function plutilArgs(path: string): string[] {
  return ['-convert', 'xml1', '-o', '-', path];
}

/**
 * Reads JSON files from `<dir>/managed` (mandatory) and `<dir>/recommended`. Files are
 * applied in alphabetical order; a later file overrides an earlier one, policy by policy. As in
 * Chrome, a file that cannot be read adds nothing to its folder, so an earlier file that sets the
 * same policy applies; the policy service keeps the values that the file had before only for the
 * policies that no other file of the folder sets.
 */
export class LinuxJsonPolicyProvider implements PolicyProvider {
  readonly name = 'linux-json';
  private readonly io: PolicyIo;
  private readonly directory: string;

  /**
   * @param io - System access.
   * @param directory - Policy directory, such as `/etc/astela/policies`.
   */
  constructor(io: PolicyIo, directory: string) {
    this.io = io;
    this.directory = directory;
  }

  load(): Promise<PolicyReadResult> {
    return Promise.resolve(this.read());
  }

  private read(): PolicyReadResult {
    const values: RawPolicyValue[] = [];
    const errors: PolicyReadError[] = [];
    for (const [folder, level] of [
      ['managed', 'mandatory'],
      ['recommended', 'recommended'],
    ] as const) {
      // Linux paths, also when the tests run on Windows.
      const dir = posix.join(this.directory, folder);
      const merged = new Map<string, RawPolicyValue>();
      const names = this.io.listDir(dir);
      // A folder that exists but cannot be read keeps the values of its files.
      if (names === undefined && this.io.exists(dir)) {
        errors.push({ source: dir, message: 'The folder could not be read', unread: true });
      }
      for (const file of (names ?? []).filter((f) => f.endsWith('.json')).toSorted()) {
        const path = posix.join(dir, file);
        const bytes = this.io.readFile(path);
        const policies = bytes === undefined ? 'The file could not be read' : policyFile(bytes);
        if (typeof policies === 'string') {
          errors.push({ source: path, message: policies, unread: true });
          continue;
        }
        for (const [name, value] of Object.entries(policies)) {
          merged.set(name, { name, value, level, scope: 'machine', source: path });
        }
      }
      // One by one: as the arguments of one call, the values of a file with a few hundred
      // thousand policies, such as an export placed in the folder by mistake, overflow the stack.
      for (const value of merged.values()) values.push(value);
    }
    return { values, errors };
  }
}

/**
 * The most levels of arrays and objects that Chrome reads in a policy file, its object included:
 * its JSON reader fails at the 200th (`kAbsoluteMaxDepth`).
 */
const deepestLevel = 199;

/**
 * The policies of a Linux policy file, or the reason why the file cannot be read: text that is
 * not UTF-8, no valid JSON or no JSON object, or that nests arrays and objects more than 199
 * levels deep, as Chrome reads no such file either. A byte order mark is skipped, as in Chrome.
 * Nothing that a file holds throws, so that no file stops the start of the browser.
 * @param bytes - What the file holds.
 * @returns The JSON object of the file, or the reason why it cannot be read.
 */
function policyFile(bytes: Uint8Array): object | string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    // Text longer than the longest string of V8, about 512 MiB, cannot be decoded either.
    return error instanceof TypeError ? 'The file is not UTF-8' : 'The file is too large to read';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return invalidJson(error, text);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return 'Expected a JSON object';
  }
  // The policy service compares and stores the values with a call for each of their levels.
  return nestsDeeper(parsed, deepestLevel)
    ? `The JSON is nested more than ${deepestLevel} levels deep`
    : parsed;
}

/**
 * Whether a JSON value nests arrays and objects more levels deep than allowed, counted with a
 * list instead of a call for each level, which a value nested deeply enough would overflow.
 * @param value - The value, which is the first level.
 * @param levels - The most levels allowed.
 */
function nestsDeeper(value: object, levels: number): boolean {
  const open: [object, number][] = [[value, 1]];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [item, level] = next;
    if (level > levels) return true;
    const inner: unknown[] = Object.values(item);
    for (const child of inner) {
      if (typeof child === 'object' && child !== null) open.push([child, level + 1]);
    }
  }
  return false;
}

/**
 * Says where a policy file is no valid JSON, without quoting what it holds, such as the
 * password in the address of a proxy: the message goes to the log of the policies
 * (`policy-log.ts`) and to the diagnostics page.
 * @param error - What the parser threw.
 * @param text - The text of the file.
 */
function invalidJson(error: unknown, text: string): string {
  const said = /\(line (\d+) column (\d+)\)/.exec(String(error));
  const place =
    said === null ? placeOfMistake(text) : { line: Number(said[1]), column: Number(said[2]) };
  return place === undefined
    ? 'Invalid JSON'
    : `Invalid JSON at line ${place.line}, column ${place.column}`;
}

/**
 * Where a text stops being valid JSON, or `undefined` when that cannot be found: the search
 * follows each nested array and object with a call of its own, so a text nested deeply enough
 * overflows the stack, and then only the place stays unknown.
 * @param text - The text of the file.
 */
function placeOfMistake(text: string): { line: number; column: number } | undefined {
  try {
    return jsonErrorPlace(text);
  } catch {
    return undefined;
  }
}
