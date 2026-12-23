import {
  chromium,
  expect,
  test,
  type Browser as CdpBrowser,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from 'node:fs';
import { createRequire } from 'node:module';
import { release, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type * as Electron from 'electron';
import type { ShellState } from '../../src/shared/ipc/shell-contracts.ts';

const fixtures = resolve(import.meta.dirname, 'fixtures');
const appDir = resolve(import.meta.dirname, '../..');

/**
 * macOS 15 and later (Darwin 24) let people choose what to share in a picker of their own,
 * which needs no access to the whole screen, and the browser leaves the choice to it.
 */
export const systemPicker = process.platform === 'darwin' && Number.parseInt(release(), 10) >= 24;

declare global {
  interface Window {
    /** The shell's preload bridge; only internal pages have it. */
    readonly bridge: {
      invoke(channel: string, payload: unknown): Promise<unknown>;
      on(channel: string, listener: (payload: unknown) => void): () => void;
    };
    /** The states that the shell page got, as the harness records them. */
    e2eStates?: string[];
    /** The mark of a state that the harness records, its size and a hash of its JSON. */
    e2eMark?: (state: unknown) => string;
  }
}

/** The content type of a fixture file. */
function contentType(file: string): string {
  if (file.endsWith('.js')) return 'text/javascript';
  if (file.endsWith('.gif')) return 'image/gif';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.pdf')) return 'application/pdf';
  if (file.endsWith('.webm')) return 'video/webm';
  return 'text/html; charset=utf-8';
}

/** A request that a fixture server got: when it came, and when the server answered it. */
interface ServedRequest {
  readonly path: string;
  readonly at: number;
  answered?: number;
}

/** The fixture servers that run in this worker, whose requests the record of a test lists. */
const runningServers = new Set<FixtureServer>();

/**
 * The part of a video that a player asks for, as servers of media answer it: players ask for
 * the rest of a file from a byte on, and go back to its start when they loop.
 * @param range - The `Range` header of the request, if any.
 * @param size - The size of the file.
 * @returns The first and the last byte, `null` for a part that the file does not have, or
 *   `undefined` without a range that the server understands.
 */
function rangeOf(range: string | undefined, size: number): [number, number] | null | undefined {
  const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
  if (match === null) return undefined;
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start <= end ? [start, end] : null;
}

/** A local web server for test pages; tests never load third-party sites. */
export class FixtureServer {
  private server: Server | undefined;
  origin = '';
  /** The requests the server got, newest last, with their headers. */
  readonly requests: { readonly path: string; readonly headers: IncomingHttpHeaders }[] = [];
  /** The fixtures whose answers wait, with the answers that wait. */
  private readonly held = new Map<string, (() => void)[]>();
  /** The fixtures that no cache may keep, as their answers once waited. */
  private readonly uncached = new Set<string>();
  /** The latest requests with their times, for the record of a page that does not come. */
  private readonly served: ServedRequest[] = [];

  /** Starts the server on a random port of 127.0.0.1. */
  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      this.requests.push({ path: request.url ?? '/', headers: request.headers });
      const served: ServedRequest = { path: request.url ?? '/', at: Date.now() };
      this.served.push(served);
      if (this.served.length > 100) this.served.splice(0, this.served.length - 100);
      const name =
        new URL(request.url ?? '/', 'http://x').pathname.replace(/^\//, '') || 'index.html';
      const file = name.replace(/[^a-z0-9.-]/gi, '');
      const answer = (): void => {
        served.answered = Date.now();
        try {
          const body = readFileSync(join(fixtures, file));
          const headers = {
            'content-type': contentType(file),
            ...(this.uncached.has(file) ? { 'cache-control': 'no-store' } : {}),
            // With ?attachment, the browser saves the fixture instead of showing it.
            ...(/[?&]attachment(?:&|$)/.test(request.url ?? '')
              ? { 'content-disposition': 'attachment' }
              : {}),
          };
          // Videos come in the parts that their player asks for.
          const part = file.endsWith('.webm')
            ? rangeOf(request.headers.range, body.length)
            : undefined;
          if (part === null) {
            response.writeHead(416, { 'content-range': `bytes */${String(body.length)}` }).end();
          } else if (part === undefined) {
            response.writeHead(200, headers);
            response.end(body);
          } else {
            const [start, end] = part;
            response.writeHead(206, {
              ...headers,
              'accept-ranges': 'bytes',
              'content-range': `bytes ${String(start)}-${String(end)}/${String(body.length)}`,
            });
            response.end(body.subarray(start, end + 1));
          }
        } catch {
          response.writeHead(404).end();
        }
      };
      const waiting = this.held.get(file);
      if (waiting === undefined) answer();
      else waiting.push(answer);
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    runningServers.add(this);
    const address = this.server.address();
    this.origin =
      typeof address === 'object' && address !== null ? `http://127.0.0.1:${address.port}` : '';
  }

  /**
   * Holds the answers for a fixture until the returned function gives them, so that its page
   * loads for as long as a test needs; no cache keeps the fixture from then on, so that every
   * load of it, also Back and Forward, asks the server.
   * @param file - The fixture, such as `second.html`.
   * @returns Gives the answers that wait, and answers at once from then on.
   */
  hold(file: string): () => void {
    this.uncached.add(file);
    const waiting: (() => void)[] = [];
    this.held.set(file, waiting);
    return () => {
      if (this.held.get(file) === waiting) this.held.delete(file);
      for (const answer of waiting.splice(0)) answer();
    };
  }

  /** Stops the server, after it gave every answer that waits. */
  async stop(): Promise<void> {
    for (const waiting of this.held.values()) for (const answer of waiting.splice(0)) answer();
    this.held.clear();
    runningServers.delete(this);
    await new Promise((done) => this.server?.close(done));
  }

  /**
   * The requests since a time, each with when it came and when the server answered it.
   * @param since - The time, in milliseconds since the epoch.
   */
  requestsSince(since: number): string[] {
    return this.served
      .filter((request) => request.at >= since)
      .map(
        ({ path, at, answered }) =>
          `${String(at)} ${this.origin}${path} ${
            answered === undefined ? 'not answered' : `answered ${String(answered)}`
          }`,
      );
  }
}

/**
 * The browser's main process, reached through the Node.js inspector. Functions are sent as
 * source text and run with the `electron` module as their first argument.
 */
export class MainProcess {
  private readonly socket: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, (message: InspectorMessage) => void>();

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as InspectorMessage;
      if (message.id !== undefined) this.pending.get(message.id)?.(message);
    });
  }

  /** Connects to the inspector of a started browser. */
  static async connect(url: string): Promise<MainProcess> {
    const socket = new WebSocket(url);
    await new Promise<void>((done, fail) => {
      socket.addEventListener('open', () => done(), { once: true });
      socket.addEventListener('error', () => fail(new Error('Inspector connection failed')), {
        once: true,
      });
    });
    return new MainProcess(socket);
  }

  /**
   * Runs a function in the main process and returns its result.
   * @param fn - Function of the `electron` module and the argument.
   * @param arg - A JSON value passed to the function.
   */
  async evaluate<R, A = undefined>(
    fn: (electron: typeof Electron, arg: A) => R | Promise<R>,
    arg?: A,
  ): Promise<R> {
    const id = this.nextId;
    this.nextId += 1;
    const expression = `(async () => (${fn.toString()})(require('electron'), ${JSON.stringify(arg ?? null)}))()`;
    const answer = new Promise<InspectorMessage>((done) => this.pending.set(id, done));
    this.socket.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression,
          includeCommandLineAPI: true,
          awaitPromise: true,
          returnByValue: true,
        },
      }),
    );
    const message = await answer;
    this.pending.delete(id);
    const details = message.result?.exceptionDetails;
    if (details !== undefined) {
      throw new Error(details.exception?.description ?? details.text ?? 'Evaluation failed');
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the value comes from fn
    return message.result?.result?.value as R;
  }

  /** Disconnects, so the process can exit without waiting for the debugger. */
  close(): void {
    this.socket.close();
  }
}

interface InspectorMessage {
  readonly id?: number;
  readonly result?: {
    readonly result?: { readonly value?: unknown };
    readonly exceptionDetails?: {
      readonly text?: string;
      readonly exception?: { readonly description?: string };
    };
  };
}

/** A running browser with its shell page. */
export interface Browser {
  readonly main: MainProcess;
  readonly cdp: CdpBrowser;
  readonly shell: Page;
  readonly process: ChildProcess;
  readonly profile: string;
  /** The address of the browser's DevTools. */
  readonly devtools: string;
  /**
   * Quits the browser; the profile is removed unless it is kept for another start. With
   * `byWindows`, it closes every window as its close button does, after which the browser quits
   * on its own, or on macOS, which keeps it running without windows, as from its menu.
   */
  close(options?: { readonly keepProfile?: boolean; readonly byWindows?: boolean }): Promise<void>;
  /**
   * Ends the browser as a crash does: it gets no chance to save anything, and its profile stays
   * for another start, which removes it with its own `close()`.
   */
  crash(): Promise<void>;
}

/** Waits until the process prints a line that matches, and returns the match. */
function waitForLine(child: ChildProcess, pattern: RegExp): Promise<RegExpExecArray> {
  return new Promise((done, fail) => {
    let buffer = '';
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString();
      const match = pattern.exec(buffer);
      if (match !== null) {
        child.stderr?.off('data', onData);
        done(match);
      }
    };
    child.stderr?.on('data', onData);
    child.once('exit', (code) => fail(new Error(`The browser exited with ${String(code)}`)));
  });
}

/**
 * Starts the browser with a fresh profile and connects once its shell has rendered, which
 * the self-test report announces. `E2E_APP` points to a packaged test build; without it,
 * the development build in `out/` is started with the local Electron.
 * @param extraArgs - Further command line switches, such as a device scale factor.
 * @param options - User settings to store in the profile before the browser starts, and
 *   whether the setup guide of a new profile may open, which it does not by default.
 */
export async function launch(
  extraArgs: readonly string[] = [],
  options: {
    readonly settings?: Readonly<Record<string, unknown>>;
    readonly firstRun?: boolean;
    /** The profile of an earlier start to use again. */
    readonly profile?: string;
    /** Environment variables for the browser, such as another home folder. */
    readonly env?: Readonly<Record<string, string>>;
    /** Another packaged browser to start, such as {@link packageWithoutBlockerData}. */
    readonly app?: string;
    /** Called once the browser reported its start, before the harness connects to it. */
    readonly onReady?: (child: ChildProcess) => void;
    /** Called once the harness reached the browser process, before it attaches to the pages. */
    readonly onMain?: (main: MainProcess) => Promise<unknown>;
  } = {},
): Promise<Browser> {
  const profile = options.profile ?? mkdtempSync(join(tmpdir(), 'e2e-profile-'));
  rmSync(join(profile, 'ready.json'), { force: true });
  if (options.settings !== undefined) {
    mkdirSync(join(profile, 'data'), { recursive: true });
    writeFileSync(
      join(profile, 'data', 'settings.json'),
      JSON.stringify({ $schemaVersion: 1, user: options.settings }),
    );
  }
  const report = join(profile, 'ready.json');
  const args = [
    '--inspect=0',
    '--remote-debugging-port=0',
    `--user-data-dir=${join(profile, 'data')}`,
    '--lang=en-US',
    `--smoke-test=${report}`,
    '--smoke-test-keep-running',
    ...(options.firstRun === true ? [] : ['--no-first-run']),
    // On macOS, a test that moves the home folder leaves the browser without a login
    // keychain, and its cookie encryption would wait for one when it quits; a mock keychain
    // keeps every test independent of the keychain of the machine.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    ...extraArgs,
  ];
  // Switches go first: after --, the browser takes every argument as a link.
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox');
  const packaged = options.app ?? process.env['E2E_APP'];
  const electronPath = createRequire(join(appDir, 'package.json'))('electron') as string;
  const spawnOptions = {
    stdio: ['ignore', 'inherit', 'pipe'] as ['ignore', 'inherit', 'pipe'],
    env: { ...process.env, ...options.env },
  };
  const child =
    packaged === undefined
      ? spawn(electronPath, [appDir, ...args], spawnOptions)
      : spawn(packaged, args, spawnOptions);
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk));
  const inspector = waitForLine(child, /Debugger listening on (ws:\/\/\S+)/);
  const devtools = waitForLine(child, /DevTools listening on (ws:\/\/\S+)/);
  const [inspectorMatch, devtoolsMatch] = await Promise.all([inspector, devtools]);
  for (let i = 0; !existsSync(report); i += 1) {
    if (i > 300 || child.exitCode !== null) {
      // A browser process that still answers tells what its views wait for.
      const reached =
        child.exitCode === null
          ? await within(
              MainProcess.connect(inspectorMatch[1] ?? ''),
              answerTime,
              'The browser process',
            ).catch(() => undefined)
          : undefined;
      await reportFailedStart(
        child,
        reached,
        profile,
        devtoolsMatch[1] ?? '',
        'The shell did not become ready',
      );
      throw new Error('The shell did not become ready');
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  options.onReady?.(child);
  const started = Date.now();
  const sessionFiles = watchSessionFiles(join(profile, 'data'));
  let main: MainProcess | undefined;
  let cdp: CdpBrowser;
  let shell: Page;
  try {
    main = await within(
      MainProcess.connect(inspectorMatch[1] ?? ''),
      answerTime,
      'The browser process',
    );
    await within(recordNavigations(main), answerTime, 'The browser process');
    await options.onMain?.(main);
    await pagesLoaded(main);
    cdp = await chromium.connectOverCDP(devtoolsMatch[1] ?? '');
    shell = await waitForPage({ cdp }, (url) => url.startsWith('app://shell'));
    await shell.waitForSelector('app-shell');
    await within(shell.evaluate(recordStates), answerTime, 'The shell');
  } catch (error) {
    sessionFiles.close();
    await reportFailedStart(child, main, profile, devtoolsMatch[1] ?? '', String(error));
    throw error;
  }
  const record = { devtools: devtoolsMatch[1] ?? '', started, sessionFiles };
  return {
    main,
    cdp,
    shell,
    process: child,
    profile,
    devtools: devtoolsMatch[1] ?? '',
    async close(
      closeOptions: { readonly keepProfile?: boolean; readonly byWindows?: boolean } = {},
    ): Promise<void> {
      // The browser saves its state before it quits, so wait for the process to exit.
      const exited =
        child.exitCode === null
          ? new Promise<void>((done) => child.once('exit', () => done()))
          : Promise.resolve();
      const answered = await reportState(main, shell, profile, record);
      const quit =
        closeOptions.byWindows === true
          ? main.evaluate(({ app, BaseWindow }) => {
              setTimeout(() => {
                if (process.platform === 'darwin') {
                  app.once('window-all-closed', () => setTimeout(() => app.quit(), 0));
                }
                for (const window of BaseWindow.getAllWindows()) window.close();
              }, 0);
            })
          : main.evaluate(({ app }) => {
              setTimeout(() => app.quit(), 0);
            });
      await within(quit, answerTime, 'The browser process').catch(() => undefined);
      main.close();
      await cdp.close().catch(() => undefined);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        exited,
        new Promise((_, fail) => {
          timer = setTimeout(() => {
            // A browser that does not quit shows its log and is stopped, so that it does not
            // slow down the tests after it.
            printLog(profile);
            child.kill('SIGKILL');
            fail(new Error('The browser did not exit within 15 seconds'));
          }, 15_000);
        }),
      ]).finally(() => {
        clearTimeout(timer);
        // The watcher holds the folder open, which on Windows keeps it from being removed.
        sessionFiles.close();
      });
      if (closeOptions.keepProfile !== true) removeAfterExit(profile);
      if (!answered) throw new Error('The shell did not answer at the end of the test');
    },
    async crash(): Promise<void> {
      const exited =
        child.exitCode === null
          ? new Promise<void>((done) => child.once('exit', () => done()))
          : Promise.resolve();
      const answered = await reportState(main, shell, profile, record);
      // SIGKILL, or TerminateProcess on Windows: nothing of the browser runs on.
      child.kill('SIGKILL');
      await exited;
      sessionFiles.close();
      main.close();
      await cdp.close().catch(() => undefined);
      if (!answered) throw new Error('The shell did not answer at the end of the test');
    },
  };
}

/** What the harness noted about a browser since its start, for the record of a test. */
interface StartRecord {
  /** The address of the browser's DevTools. */
  readonly devtools: string;
  /** When the browser reported its start, in milliseconds since the epoch. */
  readonly started: number;
  /** The changes of the session files since then. */
  readonly sessionFiles: SessionFiles;
}

/**
 * A script for an overlay's page that lists its dialogs, lists, options and notes, also those
 * inside shadow roots: their role, name, text and description, at most 80 of them.
 */
const overlayRows = `(() => {
  const rows = [];
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      const role = element.getAttribute('role');
      if (['dialog', 'listbox', 'option'].includes(role) || element.matches('p')) {
        const text = (element.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
        rows.push([role || 'p', element.getAttribute('aria-label') || '', text,
          element.getAttribute('aria-description') || '']);
      }
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };
  walk(document);
  return rows.slice(0, 80);
})()`;

/**
 * Records what the browser showed at the end of a test: the shell's state and address bar,
 * every web contents with its process, what the overlays show, the errors that the browser's
 * own pages logged to their console since the start, and the end of the browser's
 * log; a view that has not shown its first page by then adds what the browser did since its
 * start (see {@link waitingReport}). The record goes with the files of the test, which CI keeps when a
 * test fails: a failed expectation fails the test only after the test closed its browser. A
 * test that has failed by now, such as by its time limit, also prints the record to the job
 * log.
 */
async function reportState(
  main: MainProcess,
  shell: Page,
  profile: string,
  record: StartRecord,
): Promise<boolean> {
  let info: TestInfo;
  try {
    info = test.info();
  } catch {
    return true;
  }
  let report: string;
  let answered = true;
  try {
    const state = await within(shellState(shell), answerTime, 'The shell');
    const address = await within(
      shell.evaluate(() => {
        const root = document.querySelector('app-shell')?.shadowRoot;
        const input = root?.querySelector('input');
        return {
          value: input?.value,
          focused: input !== undefined && root?.activeElement === input,
        };
      }),
      answerTime,
      'The shell',
    );
    const views = await within(
      main.evaluate(({ webContents }) =>
        webContents.getAllWebContents().map((contents) => ({
          id: contents.id,
          // A reader view has a data: address of up to 2 MiB.
          url: contents.getURL().slice(0, 300),
          title: contents.getTitle(),
          loading: contents.isLoading(),
          crashed: contents.isCrashed(),
          focused: contents.isFocused(),
          pid: contents.getOSProcessId(),
        })),
      ),
      answerTime,
      'The browser process',
    );
    // What the overlays show, as their dialogs, lists and options name it, since a test often
    // waits for one of them.
    const overlays = await within(
      main.evaluate(
        ({ webContents }, script) =>
          Promise.all(
            webContents
              .getAllWebContents()
              .filter((contents) => contents.getURL().startsWith('app://overlay'))
              .map((contents): Promise<unknown> => contents.executeJavaScript(script)),
          ),
        overlayRows,
      ),
      answerTime,
      'The overlays',
    );
    const consoleErrors = await within(
      main.evaluate(
        () =>
          (globalThis as typeof globalThis & { e2eConsoleErrors?: string[] }).e2eConsoleErrors ??
          [],
      ),
      answerTime,
      'The browser process',
    );
    // The states that the browser process sent to the shell, those that the shell page got,
    // and the one that the shell shows, so that a shell that does not show a change tells
    // where the change stopped.
    const shellStates = {
      sent: await within(
        main.evaluate(
          () =>
            (globalThis as typeof globalThis & { e2eSentStates?: string[] }).e2eSentStates ?? [],
        ),
        answerTime,
        'The browser process',
      ),
      ...(await within(
        shell.evaluate(() => ({
          received: window.e2eStates ?? [],
          shown:
            window.e2eMark?.(
              (document.querySelector('app-shell') as { state?: unknown } | null)?.state,
            ) ?? '',
        })),
        answerTime,
        'The shell',
      )),
    };
    report = `Browser at the end of the test: ${JSON.stringify({ state, address, views, overlays, consoleErrors, shellStates })}\n`;
    // A view whose first navigation has not committed has no address yet, but loads.
    if (views.some((view) => view.url === '' && view.loading)) {
      report += await waitingReport(main, record);
    }
  } catch (error) {
    // A shell that was closed throws at once; one that does not answer hangs.
    answered = !(error instanceof NoAnswer);
    report = `Browser state not available: ${String(error)}\n`;
    report += await within(processReport(main), answerTime, 'The browser process').then(
      (known) => `Browser process: ${JSON.stringify(known)}\n`,
      (failure: unknown) => `Browser process not available: ${String(failure)}\n`,
    );
    report += systemProcesses();
  }
  report += logTail(profile);
  if (info.status !== info.expectedStatus) process.stdout.write(report);
  // A test can start the browser more than once.
  const count = info.attachments.filter((attachment) => attachment.name === 'browser').length;
  const file = info.outputPath(count === 0 ? 'browser.txt' : `browser-${String(count + 1)}.txt`);
  writeFileSync(file, report);
  await info.attach('browser', { path: file, contentType: 'text/plain' });
  return answered;
}

/**
 * Records a browser that started but could not be reached, such as one whose browser process
 * hangs, and stops it, so that it does not slow down the tests after it. The record holds what
 * the browser process still answers, the call stacks of its threads where the system can
 * sample them, and the end of its log; it goes with the files of the test and to the job log.
 * @param child - The browser process.
 * @param main - Its main process, if the harness reached it.
 * @param profile - Its profile.
 * @param reason - What failed.
 */
async function reportFailedStart(
  child: ChildProcess,
  main: MainProcess | undefined,
  profile: string,
  devtools: string,
  reason: string,
): Promise<void> {
  let report = `The browser started, but the harness could not use it: ${reason}\n`;
  let pages: readonly number[] = [];
  if (main !== undefined) {
    report += await within(processReport(main), answerTime, 'The browser process').then(
      (known) => {
        pages = known.processes.filter((entry) => entry.type === 'Tab').map((entry) => entry.pid);
        return `Browser process: ${JSON.stringify(known)}\n`;
      },
      (failure: unknown) => `Browser process not available: ${String(failure)}\n`,
    );
  }
  report += await pageReport(devtools);
  report += systemProcesses();
  report += threadStacks(child.pid, profile, 'the browser process');
  // A page that does not answer holds up the connection; its process shows where it waits.
  for (const pid of pages) report += threadStacks(pid, profile, `the page process ${String(pid)}`);
  report += logTail(profile);
  process.stdout.write(report);
  main?.close();
  const exited =
    child.exitCode === null && child.signalCode === null
      ? new Promise<void>((done) => child.once('exit', () => done()))
      : Promise.resolve();
  child.kill('SIGKILL');
  await within(exited, answerTime, 'The browser process').catch(() => undefined);
  removeAfterExit(profile);
  try {
    const info = test.info();
    const file = info.outputPath('failed-start.txt');
    writeFileSync(file, report);
    await info.attach('failed start', { path: file, contentType: 'text/plain' });
  } catch {
    // Outside a test there is nothing to attach to.
  }
}

/**
 * How often each name occurs, the most frequent first.
 * @param names - The names.
 */
function counted(names: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].toSorted(([, a], [, b]) => b - a);
}

/**
 * The processes of the computer and of this user, how many one user may run, the processes of
 * the browser's program, wherever they come from, and the programs of this user with the most
 * processes. A browser whose pages never load can be one whose processes could not start, as when
 * processes that earlier browsers left behind fill that limit.
 */
function systemProcesses(): string {
  // macOS gives the path of each program, Linux its name.
  const programs = (args: readonly string[]): string[] =>
    runTool('ps', [...args, '-o', 'comm='])
      .split('\n')
      .map((line) => (process.platform === 'darwin' ? basename(line.trim()) : line.trim()))
      .filter((name) => name !== '');
  const all =
    process.platform === 'win32'
      ? runTool('tasklist', ['/fo', 'csv', '/nh'])
          .split('\n')
          .map((line) => /^"([^"]*)"/.exec(line.trim())?.[1] ?? '')
          .filter((name) => name !== '')
      : programs(['-A']);
  const uid = process.getuid?.();
  const mine = uid === undefined ? undefined : programs(['-U', String(uid)]);
  const limit =
    process.platform === 'darwin'
      ? runTool('sysctl', ['-n', 'kern.maxprocperuid']).trim()
      : process.platform === 'linux'
        ? runTool('bash', ['-c', 'ulimit -u']).trim()
        : '';
  const allowed =
    limit === ''
      ? 'no known limit for one user'
      : limit === 'unlimited'
        ? 'no limit for one user'
        : `at most ${limit} for one user`;
  // The helpers of the program on macOS take the product's name: astela, Astela Helper.
  const program = basename(process.env['E2E_APP'] ?? 'astela')
    .replace(/\.exe$/i, '')
    .toLowerCase();
  const browser = all.filter((name) => name.toLowerCase().startsWith(program));
  const ofUser = mine === undefined ? '' : `, ${String(mine.length)} of this user`;
  const browserList = counted(browser)
    .map(([name, count]) => `${String(count)} ${name}`)
    .join(', ');
  const most = counted(mine ?? all)
    .slice(0, 15)
    .map(([name, count]) => `  ${String(count)} ${name}\n`)
    .join('');
  return (
    `Processes of the computer: ${String(all.length)}${ofUser} (${allowed})\n` +
    `Processes of the browser: ${String(browser.length)} (${browserList})\n` +
    `Programs with the most processes${mine === undefined ? '' : ' of this user'}:\n${most}`
  );
}

/**
 * Runs a tool and returns its output, with `sudo` when it fails without, or nothing.
 * @param command - The tool.
 * @param args - Its arguments.
 */
function runTool(command: string, args: readonly string[]): string {
  for (const prefix of [[], ['sudo', '-n']]) {
    const [program, ...rest] = [...prefix, command, ...args];
    const result = spawnSync(program ?? command, rest, { encoding: 'utf8', timeout: 60_000 });
    if (result.status === 0) return result.stdout;
  }
  return '';
}

/**
 * The call stacks of the threads of a process, where the system has a tool for them: `sample`
 * on macOS and `gdb` on Linux, run with `sudo` when the process may not be examined otherwise,
 * as on the runners of CI.
 * @param pid - The process.
 * @param profile - A folder for the tool's output.
 */
function threadStacks(pid: number | undefined, profile: string, name: string): string {
  if (pid === undefined) return '';
  if (process.platform === 'darwin') {
    const file = join(profile, `sample-${String(pid)}.txt`);
    runTool('sample', [String(pid), '3', '-mayDie', '-file', file]);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    return text === ''
      ? `No sample of ${name}\n`
      : `Sample of ${name}:\n${text.split('\n').slice(0, 400).join('\n')}\n`;
  }
  if (process.platform === 'linux') {
    const text = runTool('gdb', ['-p', String(pid), '-batch', '-ex', 'thread apply all bt 40']);
    return text === ''
      ? `No call stacks of ${name}\n`
      : `Call stacks of ${name}:\n${text.split('\n').slice(0, 400).join('\n')}\n`;
  }
  return '';
}

/** A page that the browser's DevTools list. */
interface DevToolsPage {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}

/**
 * The pages that the browser's DevTools list, each with whether it answers a script. The
 * harness connects only once every page answers, so this names the page that holds it up.
 * @param devtools - The address of the browser's DevTools.
 */
export async function pageReport(devtools: string): Promise<string> {
  try {
    const { host } = new URL(devtools);
    const response = await within(fetch(`http://${host}/json/list`), pageTime, 'DevTools');
    const pages = (await response.json()) as readonly DevToolsPage[];
    const lines = await Promise.all(
      pages.map(
        async (page) =>
          `${page.type} ${page.url}: ${
            page.webSocketDebuggerUrl === undefined
              ? 'no debugger address'
              : await pageAnswer(page.webSocketDebuggerUrl)
          }`,
      ),
    );
    return `Pages of the browser:\n${lines.join('\n')}\n`;
  } catch (error) {
    return `Pages of the browser not available: ${String(error)}\n`;
  }
}

/** How long the record waits for DevTools and for each page. */
const pageTime = 5000;

/**
 * Asks a page for its address and the state of its document.
 * @param address - The debugger address of the page.
 */
function pageAnswer(address: string): Promise<string> {
  return new Promise((done) => {
    const socket = new WebSocket(address);
    const finish = (answer: string): void => {
      clearTimeout(timer);
      socket.close();
      done(answer);
    };
    const timer = setTimeout(() => {
      finish(`does not answer within ${String(pageTime / 1000)} seconds`);
    }, pageTime);
    socket.addEventListener('open', () => {
      const expression = 'location.href + " " + document.readyState';
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
    });
    socket.addEventListener('message', (event) => {
      finish(`answers ${String(event.data).slice(0, 300)}`);
    });
    socket.addEventListener('error', () => {
      finish('cannot be reached');
    });
  });
}

/**
 * Waits until no page of the browser is loading, but not longer than {@link answerTime}. A page
 * that the start opens can still be on its way, as a link whose load fails: its error page
 * comes in a process of its own, and the DevTools connection misses that change when it
 * attaches at that moment and then waits for the page forever.
 * @param main - The browser process.
 */
async function pagesLoaded(main: MainProcess): Promise<void> {
  const ends = Date.now() + answerTime;
  while (Date.now() < ends) {
    const loading = await within(
      main.evaluate(({ webContents }) =>
        webContents.getAllWebContents().some((contents) => contents.isLoading()),
      ),
      answerTime,
      'The browser process',
    );
    if (!loading) return;
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** How long the end of a test waits for an answer of the shell or the browser process. */
const answerTime = 10_000;

/** An answer that did not come in time. */
class NoAnswer extends Error {}

/**
 * Waits for an answer, but not longer than a given time, so that a browser that hangs fails
 * its test with a report instead of holding it until its time limit.
 * @param answer - The answer.
 * @param ms - The time to wait.
 * @param who - Who should answer, for the error.
 */
async function within<T>(answer: Promise<T>, ms: number, who: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_, fail) => {
        timer = setTimeout(
          () => fail(new NoAnswer(`${who} did not answer within ${String(ms / 1000)} seconds`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** What {@link processReport} finds. */
interface ProcessReport {
  readonly windows: readonly unknown[];
  readonly views: readonly unknown[];
  readonly processes: readonly {
    readonly pid: number;
    readonly type: string;
    readonly cpu: number;
  }[];
}

/**
 * What the browser process knows when the shell does not answer: its windows, its views and
 * its processes with the processor time that each one uses.
 */
function processReport(main: MainProcess): Promise<ProcessReport> {
  return main.evaluate(({ app, BaseWindow, webContents }) => ({
    windows: BaseWindow.getAllWindows().map((window) => ({
      id: window.id,
      focused: window.isFocused(),
      visible: window.isVisible(),
      minimized: window.isMinimized(),
    })),
    views: webContents.getAllWebContents().map((contents) => ({
      id: contents.id,
      url: contents.getURL(),
      loading: contents.isLoading(),
      crashed: contents.isCrashed(),
      focused: contents.isFocused(),
      pid: contents.getOSProcessId(),
    })),
    processes: app.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      cpu: metric.cpu.percentCPUUsage,
    })),
  }));
}

/** The changes of the session files of a profile, noted as they happen. */
interface SessionFiles {
  /** The changes, the oldest first: when, what and which file. */
  readonly changes: readonly string[];
  /** Stops noting them. */
  close(): void;
}

/**
 * Notes when the files of the session change in a profile's folder: `session.json`, its
 * backup, the temporary file that each write fills and syncs before it renames it, and the
 * marker of a running browser. The browser logs none of these writes, and the record of a
 * page that does not come shows whether one ran just then, and how long it took.
 * @param folder - The folder of the profile's data, which the browser has made by then.
 */
function watchSessionFiles(folder: string): SessionFiles {
  const changes: string[] = [];
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(folder, (event, name) => {
      if (name?.startsWith('session.json') !== true) return;
      changes.push(`${String(Date.now())} ${event} ${name}`);
      if (changes.length > 100) changes.splice(0, changes.length - 100);
    });
    watcher.on('error', () => undefined);
  } catch {
    // A folder that cannot be watched leaves the list empty.
  }
  return { changes, close: () => watcher?.close() };
}

/**
 * Keeps, in the browser process, the latest events of the main frame of every view with
 * their times: navigations that start, redirect, commit or fail, the request of the page that
 * goes out, gets its response or fails, loads that start and stop, and renderers that go away
 * or stop answering, each with the process of the view. It also keeps the errors that the
 * browser's own pages log and the states that the browser sends to the shell.
 * @param main - The browser process.
 */
function recordNavigations(main: MainProcess): Promise<void> {
  return main.evaluate(({ app, webContents }) => {
    const store = globalThis as typeof globalThis & { e2eNavigations?: Map<number, string[]> };
    if (store.e2eNavigations !== undefined) return;
    const events = new Map<number, string[]>();
    store.e2eNavigations = events;
    // Errors that the browser's own pages log, such as one that stops the shell from drawing
    // a new state.
    const consoleErrors: string[] = [];
    (globalThis as typeof globalThis & { e2eConsoleErrors?: string[] }).e2eConsoleErrors =
      consoleErrors;
    // The states that the browser sends to the shell, each with its time, its view and its
    // mark, the size and a hash of its JSON, which the shell page's record of the same state
    // matches (see recordStates).
    const sentStates: string[] = [];
    (globalThis as typeof globalThis & { e2eSentStates?: string[] }).e2eSentStates = sentStates;
    const notes = new Map<number, (what: string) => void>();
    const sessions = new WeakSet<Electron.Session>();
    const noteRequest = (
      details: {
        readonly resourceType: string;
        readonly url: string;
        readonly webContentsId?: number;
      },
      what: string,
    ): void => {
      if (details.resourceType !== 'mainFrame' || details.webContentsId === undefined) return;
      notes.get(details.webContentsId)?.(`${what} ${details.url}`);
    };
    // The browser owns only the listeners of a session that can change a request, so these
    // three, which only watch, are free for the harness.
    const watchRequests = (session: Electron.Session): void => {
      if (sessions.has(session)) return;
      sessions.add(session);
      session.webRequest.onSendHeaders((details) => {
        noteRequest(details, 'request sent');
      });
      session.webRequest.onResponseStarted((details) => {
        noteRequest(details, `response ${String(details.statusCode)}`);
      });
      session.webRequest.onErrorOccurred((details) => {
        noteRequest(details, `request failed ${details.error}`);
      });
    };
    const watchView = (contents: Electron.WebContents): void => {
      const list: string[] = [];
      events.set(contents.id, list);
      const note = (what: string): void => {
        const pid = contents.isDestroyed() ? 0 : contents.getOSProcessId();
        list.push(`${String(Date.now())} ${what} (process ${String(pid)})`);
        if (list.length > 40) list.splice(0, list.length - 40);
      };
      notes.set(contents.id, note);
      watchRequests(contents.session);
      note('created');
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame) {
          note(`start ${details.url}${details.isSameDocument ? ' in the same document' : ''}`);
        }
      });
      contents.on('did-redirect-navigation', (details) => {
        if (details.isMainFrame) note(`redirect ${details.url}`);
      });
      contents.on('did-frame-navigate', (_event, url, code, _status, isMainFrame) => {
        if (isMainFrame) note(`commit ${url} ${String(code)}`);
      });
      contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
        if (isMainFrame) note(`fail ${url} ${String(code)} ${description}`);
      });
      contents.on('did-start-loading', () => note('loading'));
      contents.on('did-stop-loading', () => note('loaded'));
      contents.on('render-process-gone', (_event, details) => note(`renderer ${details.reason}`));
      contents.on('unresponsive', () => note('unresponsive'));
      contents.on('responsive', () => note('responsive'));
      contents.once('destroyed', () => note('destroyed'));
      const send = contents.send.bind(contents);
      contents.send = (channel: string, ...args: unknown[]): void => {
        if (channel === 'shell.stateChanged') {
          const state = args[0] as { readonly activeTabId?: unknown } | undefined;
          const text = JSON.stringify(state) ?? '';
          let hash = 2166136261;
          for (let index = 0; index < text.length; index++) {
            hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
          }
          sentStates.push(
            `${String(Date.now())} ${String(contents.id)} ${String(text.length)}:${(hash >>> 0).toString(16)} active ${String(state?.activeTabId)}`,
          );
          if (sentStates.length > 20) sentStates.splice(0, sentStates.length - 20);
        }
        send(channel, ...args);
      };
      contents.on('console-message', (details) => {
        if (details.level !== 'error' || !contents.getURL().startsWith('app://')) return;
        consoleErrors.push(
          `${String(Date.now())} ${contents.getURL()} ${details.message} (${details.sourceId}:${String(details.lineNumber)})`,
        );
        if (consoleErrors.length > 40) consoleErrors.splice(0, consoleErrors.length - 40);
      });
    };
    for (const contents of webContents.getAllWebContents()) watchView(contents);
    app.on('web-contents-created', (_event, contents) => watchView(contents));
  });
}

/**
 * Records the states that the shell page of the first window gets, each with its time and its
 * mark, as the browser process records those that it sends (see recordNavigations).
 */
function recordStates(): void {
  if (window.e2eStates !== undefined) return;
  const states: string[] = [];
  window.e2eStates = states;
  // The same mark as the browser process gives the states that it sends.
  const mark = (window.e2eMark = (state: unknown): string => {
    const text = JSON.stringify(state) ?? '';
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    }
    return `${String(text.length)}:${(hash >>> 0).toString(16)}`;
  });
  window.bridge.on('shell.stateChanged', (state) => {
    states.push(
      `${String(Date.now())} ${mark(state)} active ${String((state as { readonly activeTabId?: unknown }).activeTabId)}`,
    );
    if (states.length > 20) states.splice(0, states.length - 20);
  });
}

/**
 * What the browser did since its start, for a view that has not shown its first page by the
 * end of a test: the events of the main frame of every view, the processes of the browser
 * with the processor time that each one used over one second, the requests of the fixture
 * servers since the start, the changes of the session files, and the pages that DevTools
 * lists, with whether each one answers. Times are milliseconds since the epoch, as in the
 * browser's log.
 * @param main - The browser process.
 * @param record - What the harness noted since the start.
 */
async function waitingReport(main: MainProcess, record: StartRecord): Promise<string> {
  let report = `A view has not shown its first page; the browser reported its start at ${String(
    record.started,
  )}, and it is ${String(Date.now())} now.\n`;
  report += await within(
    main.evaluate(async ({ app }) => {
      const store = globalThis as typeof globalThis & { e2eNavigations?: Map<number, string[]> };
      // The first call starts the measurement of the processor time.
      app.getAppMetrics();
      await new Promise((done) => setTimeout(done, 1000));
      return {
        views: [...(store.e2eNavigations ?? new Map<number, string[]>())],
        processes: app.getAppMetrics().map((metric) => ({
          pid: metric.pid,
          type: metric.type,
          name: metric.serviceName ?? metric.name ?? '',
          created: Math.round(metric.creationTime),
          cpu: metric.cpu.percentCPUUsage,
          cpuSeconds: metric.cpu.cumulativeCPUUsage,
          wakeups: metric.cpu.idleWakeupsPerSecond,
        })),
      };
    }),
    answerTime + 1000,
    'The browser process',
  ).then(
    ({ views, processes }) =>
      'Events of the main frame of each view:\n' +
      views
        .map(([id, events]) => `  view ${String(id)}:\n${events.map((e) => `    ${e}\n`).join('')}`)
        .join('') +
      'Processes of the browser, with the processor time of the last second:\n' +
      processes
        .map(
          (p) =>
            `  ${String(p.pid)} ${p.type}${p.name === '' || p.name === p.type ? '' : ` ${p.name}`}, started ${String(
              p.created,
            )}, ${p.cpu.toFixed(1)} % CPU, ${p.cpuSeconds?.toFixed(2) ?? '?'} s in all, ${String(
              p.wakeups,
            )} wakeups/s\n`,
        )
        .join(''),
    (failure: unknown) => `Events and processes not available: ${String(failure)}\n`,
  );
  const requests = [...runningServers].flatMap((server) => server.requestsSince(record.started));
  report += `Requests of the fixture servers since the start:\n${requests
    .map((line) => `  ${line}\n`)
    .join('')}`;
  report += `Changes of the session files since the start:\n${record.sessionFiles.changes
    .map((line) => `  ${line}\n`)
    .join('')}`;
  report += await pageReport(record.devtools);
  return report;
}

/** The end of the browser's log, or nothing when it has none. */
function logTail(profile: string): string {
  const log = join(profile, 'data', 'logs', 'main.log');
  return existsSync(log)
    ? `End of the browser log:\n${readFileSync(log, 'utf8').split('\n').slice(-40).join('\n')}\n`
    : '';
}

/** Prints the end of the browser's log to the job log. */
function printLog(profile: string): void {
  process.stdout.write(logTail(profile));
}

/**
 * Waits until a page whose URL matches exists.
 * @param browser - The connected browser.
 * @param match - URL test.
 */
export async function waitForPage(
  browser: Pick<Browser, 'cdp'>,
  match: (url: string) => boolean,
): Promise<Page> {
  for (let i = 0; i < 100; i += 1) {
    const page = browser.cdp
      .contexts()
      .flatMap((context) => context.pages())
      .find((p) => match(p.url()));
    if (page !== undefined) {
      return page;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('Page not found');
}

/** Reads the shell state through the shell's own bridge. */
export async function shellState(shell: Page): Promise<ShellState> {
  return (await shell.evaluate(() => window.bridge.invoke('shell.getState', {}))) as ShellState;
}

/**
 * Waits until a web page has painted its first content: Chromium drops the native input for a
 * page until then, and on a slow machine, as on macOS in CI, that can come well after the page
 * has loaded. The browser's own views load before they show and report no first paint, so only
 * pages of http and https and local files are waited for, and a test waits for what the other
 * views show. A page with nothing to paint, such as one with only a script, never reports a
 * first paint either, and is not waited for.
 * @param browser - The running browser.
 * @param address - The address of the page, or the start of it.
 */
export async function untilPainted(browser: Browser, address: string): Promise<void> {
  if (!/^(?:https?|file):/.test(address)) return;
  await expect
    .poll(
      () =>
        browser.main.evaluate(async ({ webContents }, at) => {
          const views = webContents.getAllWebContents().filter((view) => !view.isDestroyed());
          const view =
            views.find((each) => each.getURL() === at) ??
            views.find((each) => each.getURL().startsWith(at));
          if (view === undefined) return false;
          return (await view.executeJavaScript(`(() => {
            if (performance.getEntriesByName('first-contentful-paint').length > 0) return true;
            const body = document.body;
            if (body === null) return false;
            const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
            for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
              const hidden = node.parentElement?.closest('script, style, template, noscript');
              if (node.textContent.trim() !== '' && !hidden) return false;
            }
            return body.querySelector('img, svg, canvas, video') === null;
          })()`)) as boolean;
        }, address),
      { message: `The page at ${address} has not painted its first content`, timeout: 10_000 },
    )
    .toBe(true);
}

/**
 * Presses a key as a native input event, so the browser's own shortcut handling sees it.
 * @param browser - The running browser.
 * @param keyCode - Electron key code, such as `T`.
 * @param modifiers - Modifier names; `primary` is Cmd on macOS and Ctrl elsewhere.
 * @param target - Start of the URL of the view that gets the key; the shell by default.
 */
export async function pressNative(
  browser: Browser,
  keyCode: string,
  modifiers: readonly ('primary' | 'control' | 'shift' | 'alt')[] = [],
  target = 'app://shell',
): Promise<void> {
  const mapped = modifiers.map((m) =>
    m === 'primary' ? (process.platform === 'darwin' ? 'meta' : 'control') : m,
  );
  await untilPainted(browser, target);
  await browser.main.evaluate(
    ({ webContents }, { keyCode: key, mapped: mods, target: prefix }) => {
      const view = webContents.getAllWebContents().find((w) => w.getURL().startsWith(prefix));
      view?.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: mods });
      view?.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: mods });
    },
    { keyCode, mapped, target },
  );
}

/**
 * Presses a key in the view that has the focus of the window, as the keyboard does: the
 * browser sees it first, then the page, whose default action may move the focus, as Tab does.
 * @param browser - The running browser.
 * @param keyCode - Electron key code, such as `Tab`.
 * @param modifiers - Modifier names; `primary` is Cmd on macOS and Ctrl elsewhere.
 */
export async function pressFocused(
  browser: Browser,
  keyCode: string,
  modifiers: readonly ('primary' | 'control' | 'shift' | 'alt')[] = [],
): Promise<void> {
  const mapped = modifiers.map((m) =>
    m === 'primary' ? (process.platform === 'darwin' ? 'meta' : 'control') : m,
  );
  const focused = await browser.main.evaluate(
    ({ webContents }) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.isFocused())
        ?.getURL() ?? null,
  );
  if (focused !== null) await untilPainted(browser, focused);
  const sent = await browser.main.evaluate(
    ({ webContents }, { keyCode: key, mapped: mods }) => {
      const view = webContents.getAllWebContents().find((contents) => contents.isFocused());
      view?.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: mods });
      view?.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: mods });
      return view !== undefined;
    },
    { keyCode, mapped },
  );
  if (!sent) throw new Error(`No view has the focus for ${keyCode}`);
}

/**
 * Where the focus of the window is, as the browser process sees it: `shell`, `page` for a web
 * page or the host of a page of the browser, such as `setup`, then the focused element of that
 * view, also inside shadow roots, by its name, its id or its text, or `body`; `none` without a
 * view.
 * @param browser - The running browser.
 */
export function focusedElement(browser: Browser): Promise<string> {
  return browser.main.evaluate(async ({ webContents }) => {
    const view = webContents.getAllWebContents().find((contents) => contents.isFocused());
    if (view === undefined) return 'none';
    const url = view.getURL();
    const where = url.startsWith('app://') ? new URL(url).host : 'page';
    const element: unknown = await view.executeJavaScript(`(() => {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      if (element === null || element === document.body) return 'body';
      const name = element.getAttribute('aria-label');
      if (name !== null) return name;
      return element.id === '' ? element.textContent.trim() : '#' + element.id;
    })()`);
    return `${where} ${String(element)}`;
  });
}

/**
 * Clicks the back or forward button of a mouse through the DevTools protocol, so the page
 * gets the mouse events of a real button. Playwright's mouse has no such buttons.
 * @param page - The page under the pointer.
 * @param button - The button.
 * @param point - Where the pointer is, in CSS pixels of the page.
 */
export async function clickHistoryButton(
  page: Page,
  button: 'back' | 'forward',
  point: { readonly x: number; readonly y: number },
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await session.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount: 1 });
  }
  await session.detach();
}

/** A native menu that the browser built while {@link recordMenus} records them. */
interface MenuRecord {
  readonly menu: Electron.Menu;
  readonly options: Electron.PopupOptions;
  /** Whether a choice of {@link chooseMenuItem} used the menu, which a person closes so. */
  used: boolean;
}

/** A native menu as the browser built it, while {@link recordMenus} records them. */
export interface RecordedMenu {
  /**
   * The labels of the items as the browser wrote them, with `&` before the access key on
   * Windows and Linux; `-` stands for a separator.
   */
  readonly items: readonly string[];
  /** The labels of the items that cannot be chosen. */
  readonly disabled: readonly string[];
  /** Where the browser asked to show the menu, and whether a mouse or the keyboard opened it. */
  readonly options: {
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly sourceType?: string | undefined;
  };
}

/**
 * Makes the browser record its native menus instead of showing them, so that a test reads
 * them and chooses their items in the same way on every system: the menus of tabs and pages,
 * the browser menu and the folders of the bookmarks bar.
 * @param browser - The running browser.
 */
export async function recordMenus(browser: Browser): Promise<void> {
  await browser.main.evaluate(({ Menu }) => {
    const recorded: MenuRecord[] = [];
    Object.assign(globalThis, { recordedMenus: recorded });
    Menu.prototype.popup = function popup(
      this: Electron.Menu,
      options: Electron.PopupOptions = {},
    ) {
      recorded.push({ menu: this, options, used: false });
    };
  });
}

/**
 * Closes the last native menu that the browser built while {@link recordMenus} records them,
 * as a person does who chooses nothing: the browser hears that the menu closed.
 * @param browser - The running browser.
 */
export async function closeRecordedMenu(browser: Browser): Promise<void> {
  await browser.main.evaluate(() => {
    (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus
      ?.at(-1)
      ?.options.callback?.();
  });
}

/**
 * How many menus the browser built since {@link recordMenus}.
 * @param browser - The running browser.
 */
export function menuCount(browser: Browser): Promise<number> {
  return browser.main.evaluate(
    () => (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.length ?? 0,
  );
}

/**
 * The last menu that the browser built, as it built it; a menu without items before the
 * first one.
 * @param browser - The running browser.
 * @param count - How many menus the browser must have built by then; the test waits for them.
 */
export async function recordedMenu(browser: Browser, count?: number): Promise<RecordedMenu> {
  if (count !== undefined) await expect.poll(() => menuCount(browser)).toBe(count);
  return browser.main.evaluate(() => {
    const last = (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.at(-1);
    if (last === undefined) return { items: [], disabled: [], options: {} };
    const { menu, options } = last;
    return {
      items: menu.items.map((item) => (item.type === 'separator' ? '-' : item.label)),
      disabled: menu.items.filter((item) => !item.enabled).map((item) => item.label),
      options: { x: options.x, y: options.y, sourceType: options.sourceType },
    };
  });
}

/**
 * The shortcuts that the items of the last menu that the browser built show next to them, by
 * the labels of the items as the browser wrote them; items without one are left out.
 * @param browser - The running browser.
 */
export function menuAccelerators(browser: Browser): Promise<Record<string, string>> {
  return browser.main.evaluate(() =>
    Object.fromEntries(
      (
        (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.at(-1)?.menu
          .items ?? []
      ).flatMap((item) =>
        typeof item.accelerator === 'string' ? [[item.label, item.accelerator]] : [],
      ),
    ),
  );
}

/**
 * The texts of the items of the last menu that the browser built, as they show without the
 * marks of access keys, and without separators; none before the first menu.
 * @param browser - The running browser.
 */
export function lastMenu(browser: Browser): Promise<string[]> {
  return browser.main.evaluate(() =>
    (
      (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.at(-1)?.menu
        .items ?? []
    )
      .filter((item) => item.type !== 'separator')
      .map((item) => item.label.replace(/&(&?)/g, '$1')),
  );
}

/**
 * Chooses an item of the last menu that the browser built, as a click on it does. It waits
 * for a menu that no earlier choice used, as a person opens a menu again for each choice, and
 * refuses an item that a person could not choose because it is disabled.
 * @param browser - The running browser.
 * @param path - The texts of the item, without the marks of access keys or as the browser
 *   wrote them, after those of the submenus that lead to it.
 * @param options - `again` chooses from a menu that an earlier choice used.
 */
export async function chooseMenuItem(
  browser: Browser,
  path: readonly string[],
  options: { readonly again?: boolean } = {},
): Promise<void> {
  await expect
    .poll(() =>
      browser.main.evaluate((_electron, again) => {
        const last = (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.at(
          -1,
        );
        return last !== undefined && (again || !last.used);
      }, options.again === true),
    )
    .toBe(true);
  await browser.main.evaluate((_electron, labels) => {
    const last = (globalThis as unknown as { recordedMenus?: MenuRecord[] }).recordedMenus?.at(-1);
    if (last === undefined) throw new Error('No menu');
    last.used = true;
    let items = last.menu.items;
    let chosen: Electron.MenuItem | undefined;
    for (const label of labels) {
      chosen = items.find(
        (item) => item.label === label || item.label.replace(/&(&?)/g, '$1') === label,
      );
      if (chosen === undefined) throw new Error(`No menu item ${label}`);
      if (!chosen.enabled) throw new Error(`The menu item ${label} is disabled`);
      items = chosen.submenu?.items ?? [];
    }
    chosen?.click();
  }, path);
}

/**
 * Whether the overlay is part of a window, found among the views of the window by its
 * address, never by its place among them.
 * @param browser - The running browser.
 * @param windowId - The id of the window's `BaseWindow`; the first window when left out.
 */
export function overlayAttached(browser: Browser, windowId?: number): Promise<boolean> {
  return browser.main.evaluate(({ BaseWindow }, id) => {
    const window = id === null ? BaseWindow.getAllWindows()[0] : BaseWindow.fromId(id);
    return (window?.contentView.children ?? []).some(
      (child) =>
        'webContents' in child &&
        (child as Electron.WebContentsView).webContents.getURL().startsWith('app://overlay'),
    );
  }, windowId ?? null);
}

/**
 * Waits until the page of an overlay exists and returns it. Every window has an overlay of
 * its own, made with its first popover, or before it for the suggestions of its address bar or
 * once the pointer or the focus reaches its menu or workspace button; with several windows,
 * this may be any of them.
 * @param browser - The connected browser.
 * @param except - Pages of overlays to leave out, such as that of another window.
 */
export async function overlayPage(
  browser: Pick<Browser, 'cdp'>,
  except: readonly Page[] = [],
): Promise<Page> {
  for (let i = 0; i < 100; i += 1) {
    const page = browser.cdp
      .contexts()
      .flatMap((context) => context.pages())
      .find(
        (candidate) => candidate.url().startsWith('app://overlay') && !except.includes(candidate),
      );
    if (page !== undefined) return page;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('No page of an overlay');
}

/**
 * A menu of the overlay by its name, such as the browser menu, a folder of the bookmarks bar
 * or a submenu, once it shows.
 * @param browser - The connected browser.
 * @param name - The name of the menu; `Menu` for the browser menu.
 * @param except - Pages of overlays to leave out, such as that of another window.
 */
export async function overlayMenu(
  browser: Pick<Browser, 'cdp'>,
  name = 'Menu',
  except: readonly Page[] = [],
): Promise<Locator> {
  const overlay = await overlayPage(browser, except);
  const menu = overlay.getByRole('menu', { name, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Opens the browser menu with a click on its button, and returns it once it shows.
 * @param browser - The running browser.
 * @param shell - The shell of the window; the first window's by default.
 */
export async function openBrowserMenu(browser: Browser, shell = browser.shell): Promise<Locator> {
  await shell.getByRole('button', { name: 'Menu', exact: true }).click();
  return overlayMenu(browser);
}

/**
 * Chooses an item of a menu of the overlay with clicks, as a person does: the items of the
 * submenus on the way open their submenus first.
 * @param menu - The menu, such as from {@link openBrowserMenu}.
 * @param path - The names of the items, which are their texts without the marks of access keys.
 */
export async function chooseFromMenu(menu: Locator, path: readonly string[]): Promise<void> {
  let level = menu;
  for (const [index, name] of path.entries()) {
    const item = level.getByRole('menuitem', { name, exact: true });
    await expect(item).not.toHaveAttribute('aria-disabled', 'true');
    await item.click();
    if (index < path.length - 1) {
      level = menu.page().getByRole('menu', { name, exact: true });
      await expect(level).toBeVisible();
    }
  }
}

/**
 * The entries of a menu of the overlay as they show: the text of each item, with its shortcut
 * after a space when it shows one, `-` for a separator, and the zoom row as its name and the
 * names of its parts.
 * @param menu - The menu.
 */
export function menuEntries(menu: Locator): Promise<string[]> {
  return menu.evaluate((element) =>
    [...element.children].map((child) => {
      const role = child.getAttribute('role');
      if (role === 'separator') return '-';
      if (role === 'group') {
        const parts = [...child.querySelectorAll('[aria-label]')]
          .filter((part) => part !== child)
          .map((part) => part.getAttribute('aria-label') ?? '');
        return `${child.getAttribute('aria-label') ?? ''}: ${parts.join(', ')}`;
      }
      const label = child.querySelector('.label')?.textContent ?? '';
      const shortcut = child.querySelector('.shortcut')?.textContent ?? '';
      return shortcut === '' ? label : `${label} ${shortcut}`;
    }),
  );
}

/** A view of a tab that is part of a window, as the main process sees it. */
export interface AttachedTabView {
  /** The address that the view shows. */
  readonly url: string;
  /** Where the view lies in the content of the window, as Electron gives its bounds. */
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /** Whether the view shows, rather than the shell's page for a problem of the tab. */
  readonly visible: boolean;
  /** Whether the view has the focus of the window. */
  readonly focused: boolean;
}

/**
 * The views of tabs that are part of a window, in the order of the window's views. Tests find
 * a view by its address: views for two sides of a window, a cover above a page or rows of the
 * shell above it change the order of the window's views.
 * @param browser - The running browser.
 * @param windowId - The id of the window's `BaseWindow`; the first window when left out.
 */
export function tabViews(browser: Browser, windowId?: number): Promise<AttachedTabView[]> {
  return browser.main.evaluate(({ BaseWindow }, id) => {
    const window = id === null ? BaseWindow.getAllWindows()[0] : BaseWindow.fromId(id);
    return (window?.contentView.children ?? []).flatMap((child) => {
      if (!('webContents' in child)) return [];
      const contents = (child as Electron.WebContentsView).webContents;
      const url = contents.getURL();
      if (url.startsWith('app://shell') || url.startsWith('app://overlay')) return [];
      const { x, y, width, height } = child.getBounds();
      return [
        {
          url,
          bounds: { x, y, width, height },
          visible: child.getVisible(),
          focused: contents.isFocused(),
        },
      ];
    });
  }, windowId ?? null);
}

/**
 * Gives the view of a page the focus of its window, as a click of the mouse does, and waits
 * until it has it. Clicks that Playwright sends reach a page without moving the focus between
 * the views of the window. No other view may show the address of the page.
 * @param browser - The running browser.
 * @param page - The page, such as the shell or a tab's page.
 */
export async function focusPage(browser: Browser, page: Page): Promise<void> {
  const url = page.url();
  await browser.main.evaluate(({ webContents }, address) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL() === address)
      ?.focus();
  }, url);
  await expect
    .poll(() =>
      browser.main.evaluate(
        ({ webContents }, address) =>
          webContents
            .getAllWebContents()
            .some((contents) => contents.getURL() === address && contents.isFocused()),
        url,
      ),
    )
    .toBe(true);
}

/**
 * Starts the browser a second time with the profile of a running one, as another app does
 * to open a link, and waits until that start has handed over and quit.
 * @param browser - The running browser.
 * @param args - Arguments of the second start, such as the link.
 * @returns The exit code of the second start.
 */
export async function startAgain(
  browser: Browser,
  args: readonly string[],
): Promise<number | null> {
  const all = [`--user-data-dir=${join(browser.profile, 'data')}`, ...args];
  if (process.platform === 'linux' && process.getuid?.() === 0) all.unshift('--no-sandbox');
  const packaged = process.env['E2E_APP'];
  const electronPath = createRequire(join(appDir, 'package.json'))('electron') as string;
  const child =
    packaged === undefined
      ? spawn(electronPath, [appDir, ...all], { stdio: 'ignore' })
      : spawn(packaged, all, { stdio: 'ignore' });
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    new Promise<number | null>((done) => child.once('exit', (code) => done(code))),
    new Promise<never>((_, fail) => {
      timer = setTimeout(() => {
        child.kill();
        fail(new Error('The second start did not quit within 30 seconds'));
      }, 30_000);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * How often the history of a profile counts a visit of an address. The browser may be writing
 * the database at the same moment, so the read waits for it instead of failing as locked.
 */
export function visitsOf(profile: string, url: string): number {
  const database = new DatabaseSync(join(profile, 'data', 'profile.db'), { timeout: 5000 });
  try {
    const row = database.prepare('SELECT visit_count FROM places WHERE url = ?').get(url);
    return Number(row?.['visit_count'] ?? 0);
  } finally {
    database.close();
  }
}

/**
 * Removes a folder that a browser used. On Windows, the helper processes of a browser can still
 * hold its files for a moment after its main process exited, so removing them fails with EPERM
 * or EBUSY; the removal is then tried again for up to about ten seconds.
 * @param path - The folder.
 */
export function removeAfterExit(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/**
 * A copy of the test package without the content blocker's filter data, for a test of a
 * browser whose blocker has nothing to load. The copy is made of hard links, so it is quick
 * and leaves the package itself as it is; it lies next to the package, because hard links
 * cannot reach another drive.
 * @returns The browser executable in the copy, and a function that removes the copy.
 */
export function packageWithoutBlockerData(): { app: string; remove: () => void } {
  const packaged = process.env['E2E_APP'];
  if (packaged === undefined) throw new Error('E2E_APP must point to a packaged test build');
  // On macOS, the executable is inside the app bundle, in Contents/MacOS.
  const root = process.platform === 'darwin' ? resolve(packaged, '../../..') : dirname(packaged);
  const copy = mkdtempSync(join(dirname(root), 'e2e-package-'));
  const target = join(copy, relative(dirname(root), root));
  const link = (from: string, to: string): void => {
    const stat = lstatSync(from);
    if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else if (stat.isDirectory()) {
      mkdirSync(to);
      for (const entry of readdirSync(from)) link(join(from, entry), join(to, entry));
    } else linkSync(from, to);
  };
  link(root, target);
  const resources =
    process.platform === 'darwin'
      ? join(target, 'Contents', 'Resources')
      : join(target, 'resources');
  rmSync(join(resources, 'blocker'), { recursive: true, force: true });
  return {
    app: join(target, relative(root, packaged)),
    remove: () => removeAfterExit(copy),
  };
}
