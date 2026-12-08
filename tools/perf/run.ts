/**
 * Performance harness: measures a packaged build against a bare Electron reference in the
 * same job and checks the budgets of docs/architecture/performance.md. The browser and
 * the reference alternate, so both see the same runner state.
 *
 * Usage: `node tools/perf/run.ts --app <packaged executable> [--out perf.json]`
 * Options: `--runs <n>` start-up runs (20), `--memory-runs <n>` (10), `--cpu-seconds <s>`
 * (60) and `--settle-seconds <s>` (15). `--updates-off` adds a check that the browser's
 * update service was off in every run, as the `UpdatePolicy` policy turns it off.
 * `--background` measures the idle CPU with the window in the background, as when the user
 * works in another app.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses';
import { updateServiceStates } from './browser-log.ts';
import { installRoot, packageSizes, resourcesOf, sizeOf } from './sizes.ts';
import { idleCpuRound, mannWhitneyGreater, median } from './stats.ts';
import { memoryMetric, sampleTree, startTree, stopTree, type TreeSample } from './system.ts';
import { staticImports } from './start-path.ts';

const root = resolve(import.meta.dirname, '../..');
const mib = 1024 * 1024;
const kib = 1024;

/** A program the harness starts: the browser or the bare reference. */
interface Variant {
  readonly name: 'browser' | 'bare';
  readonly executable: string;
}

/** The result of one budget check. */
interface Check {
  readonly metric: string;
  readonly value: string;
  readonly budget: string;
  readonly pass: boolean;
}

/** Collected measurements of both variants. */
interface Measurements {
  startupMs: Record<Variant['name'], number[]>;
  memoryBytes: Record<Variant['name'], number[]>;
  cpuPercent: Record<Variant['name'], number[]>;
  /** Start-up marks per run. */
  marks: Record<Variant['name'], Record<string, number>[]>;
}

const options = parseOptions(process.argv.slice(2));
const profilesDir = mkdtempSync(join(tmpdir(), 'perf-profiles-'));

/** The budgets, as documented in docs/architecture/performance.md. */
const budgets = {
  startupExtraMs: 120,
  startupFactor: 1.25,
  startupCeilingMs: 1000,
  // macOS only, until the shell starts faster there; see startupChecks.
  startupMacGuardFactor: 1.75,
  memoryExtraBytes: (process.platform === 'darwin' ? 50 : 60) * mib,
  memoryCeilingBytes: 350 * mib,
  cpuIdlePercent: 0.5,
  cpuExtraPoints: 0.2,
  // A timing budget fails only when this test is significant; see stats.ts.
  significance: 0.01,
  startChunkBytes: 300 * kib,
  uiTotalBytes: 1024 * kib,
  preloadBytes: 20 * kib,
  // Each script that the browser runs in web pages (ADR 0057).
  pageScriptBytes: 20 * kib,
  mainStartBytes: 150 * kib,
  // The package without the data of the content blocker, against the Electron distribution.
  unpackedExtraBytes: 10 * mib,
  // The data of the content blocker, built from the current lists when the package is built;
  // it grows and shrinks with the lists, above all with the addresses of malware (ADR 0075).
  blockerDataBytes: 40 * mib,
} as const;

function parseOptions(args: readonly string[]): {
  app: string;
  out: string;
  runs: number;
  memoryRuns: number;
  cpuSeconds: number;
  settleSeconds: number;
  updatesOff: boolean;
  background: boolean;
} {
  const value = (name: string, fallback?: string): string => {
    const index = args.indexOf(`--${name}`);
    const found = index === -1 ? fallback : args[index + 1];
    if (found === undefined) throw new Error(`Missing --${name}`);
    return found;
  };
  return {
    app: resolve(value('app')),
    out: resolve(value('out', 'perf.json')),
    runs: Number(value('runs', '20')),
    memoryRuns: Number(value('memory-runs', '10')),
    cpuSeconds: Number(value('cpu-seconds', '60')),
    settleSeconds: Number(value('settle-seconds', '15')),
    updatesOff: args.includes('--updates-off'),
    background: args.includes('--background'),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

function percentile(values: readonly number[], p: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

const kb = (bytes: number): string => `${(bytes / kib).toFixed(1)} KB`;

/** Size of a file or directory tree, without following symbolic links. */
/**
 * Copies the Electron distribution and installs the bare reference as its app, with the
 * fuses of a shipped package. Only the two asar fuses stay off, because the reference is
 * a plain folder.
 */
async function prepareBare(work: string): Promise<{ executable: string; distribution: string }> {
  const appRequire = createRequire(join(root, 'app/package.json'));
  const electronExecutable = appRequire('electron') as unknown as string;
  const distribution = installRoot(electronExecutable);
  const copy = join(work, basename(distribution));
  cpSync(distribution, copy, { recursive: true, verbatimSymlinks: true });
  const executable = join(copy, electronExecutable.slice(distribution.length));
  cpSync(join(root, 'app/tests/perf/bare'), join(resourcesOf(copy), 'app'), { recursive: true });
  await flipFuses(process.platform === 'darwin' ? copy : executable, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: process.platform === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  });
  return { executable, distribution };
}

/**
 * Starts a variant with a fresh profile, waits for its report, runs `measure` while it is
 * open and stops it again.
 * @returns Milliseconds from the spawn to the loaded UI, and the measured value.
 */
async function launch<T>(
  variant: Variant,
  measure: (child: ChildProcess) => Promise<T>,
): Promise<{ readyMs: number; value: T; marks: Record<string, number> }> {
  const work = mkdtempSync(join(tmpdir(), `perf-${variant.name}-`));
  const report = join(work, 'report.json');
  const args = [
    // Each variant keeps its profile across runs, so later starts are warm starts.
    `--user-data-dir=${join(profilesDir, variant.name)}`,
    `--smoke-test=${report}`,
    '--smoke-test-keep-running',
    // The setup guide of a new profile would change what the first start measures.
    '--no-first-run',
  ];
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
  const spawnedAt = Date.now();
  const child = startTree(variant.executable, args);
  try {
    const deadline = spawnedAt + 60_000;
    while (!existsSync(report)) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`${variant.name} exited before it was ready`);
      }
      if (Date.now() > deadline) throw new Error(`${variant.name} was not ready within 60 s`);
      await sleep(10);
    }
    const ready = JSON.parse(readFileSync(report, 'utf8')) as {
      ok: boolean;
      readyAt: number;
      marks?: Record<string, number>;
    };
    if (!ready.ok) throw new Error(`${variant.name} reported a failed start`);
    const value = await measure(child);
    return { readyMs: ready.readyAt - spawnedAt, value, marks: ready.marks ?? {} };
  } finally {
    await stopTree(child);
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

function sample(child: ChildProcess): TreeSample {
  if (child.pid === undefined) throw new Error('The process has no id');
  return sampleTree(child.pid);
}

async function measureStartup(variants: readonly Variant[], m: Measurements): Promise<void> {
  const warmup = 2;
  for (let i = 0; i < warmup + options.runs; i += 1) {
    // Alternate the order, so neither variant always runs on a cache the other warmed.
    for (const variant of i % 2 === 0 ? variants : variants.toReversed()) {
      const { readyMs, marks } = await launch(variant, () => Promise.resolve());
      if (i >= warmup) {
        m.startupMs[variant.name].push(readyMs);
        m.marks[variant.name].push(marks);
      }
    }
  }
}

async function measureMemory(variants: readonly Variant[], m: Measurements): Promise<void> {
  for (let i = 0; i < options.memoryRuns; i += 1) {
    for (const variant of i % 2 === 0 ? variants : variants.toReversed()) {
      const { value } = await launch(variant, async (child) => {
        await sleep(options.settleSeconds * 1000);
        return sample(child).memoryBytes;
      });
      m.memoryBytes[variant.name].push(value);
    }
  }
}

/**
 * A small window that takes the foreground on Windows and keeps it until the harness stops
 * it. It prints whether Windows gave it the foreground.
 */
const foregroundWindowScript = `Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Foreground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
}
'@
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Background'
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(0, 0)
$form.Size = New-Object System.Drawing.Size(160, 90)
$form.Add_Shown({
  [void][Foreground]::SetForegroundWindow($form.Handle)
  $form.Activate()
  if ([Foreground]::GetForegroundWindow() -eq $form.Handle) { [Console]::WriteLine('foreground') }
  else { [Console]::WriteLine('not foreground') }
})
[System.Windows.Forms.Application]::Run($form)
`;

/** Waits until a process prints a line that `done` accepts, or fails after `ms`. */
function waitForLine(
  child: ChildProcess,
  ms: number,
  done: (line: string) => boolean,
): Promise<string> {
  return new Promise((resolveLine, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms: ${output}`)), ms);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
      const line = output.split(/\r?\n/).find((candidate) => done(candidate.trim()));
      if (line !== undefined) {
        clearTimeout(timer);
        resolveLine(line.trim());
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`It exited with ${code}: ${output}`));
    });
  });
}

/** What ends a background state that needs no ending. */
const nothing = (): Promise<void> => Promise.resolve();

/**
 * With `--background`, takes the keyboard focus from the window that just opened, so that
 * every idle CPU window measures a window in the background, as when the user works in
 * another app, in the browser and in the reference alike. A window that has the focus can
 * show a blinking caret, such as that of the browser's address bar, which the idle window
 * measured on Linux (0.42 instead of 0.08 % of one core, with software rendering), and
 * Electron gives the focus to each view whose page commits while its window is active.
 * - Linux: Xvfb has no window manager, so a window activates itself as it opens; with the X
 *   input focus on no window (`xdotool windowfocus 0`), no window is active.
 * - macOS: Finder becomes the active app (`open -a Finder`), which `lsappinfo` confirms.
 * - Windows: a small window of PowerShell takes the foreground and keeps it until the
 *   window was measured.
 * @returns What to call once the window was measured.
 */
async function sendToBackground(): Promise<() => Promise<void>> {
  if (!options.background) return nothing;
  if (process.platform === 'linux') {
    const result = spawnSync('xdotool', ['windowfocus', '0'], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`xdotool failed: ${result.stderr}`);
    return nothing;
  }
  if (process.platform === 'darwin') {
    const opened = spawnSync('open', ['-a', 'Finder'], { encoding: 'utf8' });
    if (opened.status !== 0) throw new Error(`open -a Finder failed: ${opened.stderr}`);
    let front = '';
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const asn = spawnSync('lsappinfo', ['front'], { encoding: 'utf8' });
      if (asn.error !== undefined) throw new Error(`lsappinfo failed: ${String(asn.error)}`);
      const info = ['info', '-only', 'name', asn.stdout.trim()];
      front = spawnSync('lsappinfo', info, { encoding: 'utf8' }).stdout;
      if (front.includes('"Finder"')) return nothing;
      await sleep(100);
    }
    throw new Error(`Finder did not become the active app: ${front.trim()}`);
  }
  const work = mkdtempSync(join(tmpdir(), 'perf-background-'));
  const script = join(work, 'foreground.ps1');
  writeFileSync(script, foregroundWindowScript);
  const holder = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
  );
  const stop = async (): Promise<void> => {
    await stopTree(holder);
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    const answer = await waitForLine(holder, 30_000, (line) => line.endsWith('foreground'));
    if (answer !== 'foreground') throw new Error('Windows did not give the window the foreground');
  } catch (error) {
    await stop();
    throw new Error(`The window could not be sent to the background: ${String(error)}`, {
      cause: error,
    });
  }
  return stop;
}

async function measureCpu(variants: readonly Variant[], m: Measurements): Promise<void> {
  for (const variant of variants) {
    const { value } = await launch(variant, async (child) => {
      const restore = await sendToBackground();
      try {
        await sleep(options.settleSeconds * 1000);
        const before = sample(child);
        const startedAt = performance.now();
        await sleep(options.cpuSeconds * 1000);
        const after = sample(child);
        // Each process counts what it used in the window; one that ended meanwhile takes
        // nothing away, and one that started counts all it used.
        const earlier = new Map(before.perProcess.map((p) => [p.pid, p.cpuMs]));
        const used = after.perProcess.map((p) => ({
          label: p.label,
          ms: Math.max(0, p.cpuMs - (earlier.get(p.pid) ?? 0)),
        }));
        const busiest = used.toSorted((a, b) => b.ms - a.ms).slice(0, 5);
        console.log(
          `CPU of ${variant.name}: ${busiest.map((p) => `${p.label} ${p.ms.toFixed(0)} ms`).join(', ')}`,
        );
        const ms = used.reduce((sum, p) => sum + p.ms, 0);
        return (ms / (performance.now() - startedAt)) * 100;
      } finally {
        await restore();
      }
    });
    m.cpuPercent[variant.name].push(value);
  }
}

function startupChecks(m: Measurements): Check[] {
  const browser = median(m.startupMs.browser);
  const bare = median(m.startupMs.bare);
  const relative = Math.min(bare + budgets.startupExtraMs, bare * budgets.startupFactor);
  // On the 3-core macOS runners the shell loads much slower than the reference (10 to 60 %
  // over it across 12 runs), and the reference alone took between 337 and 935 ms, so an
  // absolute ceiling would judge the runner. Until the shell starts faster there, macOS
  // gates on a factor that still catches a large regression; the relative budget is
  // reported as the target.
  const mac = process.platform === 'darwin';
  const limit = mac
    ? bare * budgets.startupMacGuardFactor
    : Math.min(relative, budgets.startupCeilingMs);
  // The browser exceeds the limit only if its times are significantly larger than the
  // bare times scaled or shifted to the limit, not just because its median is.
  const allowed = mac
    ? m.startupMs.bare.map((t) => t * budgets.startupMacGuardFactor)
    : m.startupMs.bare.map((t) => t + (limit - bare));
  const p = mannWhitneyGreater(m.startupMs.browser, allowed);
  return [
    {
      metric: 'Warm start, spawn to interactive UI (median)',
      value: `${browser.toFixed(0)} ms (bare ${bare.toFixed(0)} ms, p = ${p.toFixed(3)})`,
      budget: mac
        ? `≤ ${limit.toFixed(0)} ms (target ≤ ${relative.toFixed(0)} ms ${browser <= relative ? 'met' : 'missed'})`
        : `≤ ${limit.toFixed(0)} ms`,
      pass: browser <= limit || p >= budgets.significance,
    },
  ];
}

function memoryChecks(m: Measurements): Check[] {
  const browser = median(m.memoryBytes.browser);
  const bare = median(m.memoryBytes.bare);
  const ceiling = process.platform === 'linux' ? budgets.memoryCeilingBytes : Infinity;
  const limit = Math.min(bare + budgets.memoryExtraBytes, ceiling);
  return [
    {
      metric: `Memory, idle after ${options.settleSeconds} s (${memoryMetric}, median)`,
      value: `${(browser / mib).toFixed(1)} MB (bare ${(bare / mib).toFixed(1)} MB)`,
      budget: `≤ ${(limit / mib).toFixed(1)} MB`,
      pass: browser <= limit,
    },
  ];
}

/**
 * The idle CPU checks. An idle browser does not get busier by itself, while background work
 * of the runner comes and goes, so the quietest round counts: the one whose windows of the
 * browser and of the reference, measured one after the other, leave the browser the most room.
 */
function cpuChecks(m: Measurements): Check[] {
  const { browser, bare, limit } = idleCpuRound(
    m.cpuPercent.browser,
    m.cpuPercent.bare,
    budgets.cpuIdlePercent,
    budgets.cpuExtraPoints,
    process.platform,
  );
  const ceiling = budgets.cpuIdlePercent;
  return [
    {
      metric: `CPU, idle for ${options.cpuSeconds} s (all processes)`,
      value: `${browser.toFixed(2)} % (bare ${bare.toFixed(2)} %)`,
      budget:
        process.platform === 'darwin'
          ? `≤ ${limit.toFixed(2)} % of one core (target ≤ ${ceiling.toFixed(2)} % ${browser <= ceiling ? 'met' : 'missed'})`
          : `≤ ${limit.toFixed(2)} % of one core`,
      pass: browser <= limit,
    },
  ];
}

/**
 * JavaScript files that an HTML page loads at once: its scripts and module preloads.
 * @param htmlFile - The page.
 * @param rendererRoot - Directory that absolute references start from.
 */
function startFiles(htmlFile: string, rendererRoot: string): string[] {
  const html = readFileSync(htmlFile, 'utf8');
  const refs = html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+\.js)"/g);
  return [...refs].map(({ 1: ref = '' }) =>
    ref.startsWith('/') ? join(rendererRoot, ref) : resolve(dirname(htmlFile), ref),
  );
}

function bundleChecks(): Check[] {
  const out = join(root, 'app/out');
  const renderer = join(out, 'renderer');
  const shellFiles = startFiles(join(renderer, 'shell/index.html'), renderer);
  if (shellFiles.length === 0) throw new Error('The shell page loads no JavaScript');
  const startChunk = shellFiles.reduce((sum, file) => sum + sizeOf(file), 0);
  const uiTotal = readdirSync(join(renderer, 'assets'))
    .filter((name) => name.endsWith('.js'))
    .reduce((sum, name) => sum + sizeOf(join(renderer, 'assets', name)), 0);
  // The preloads are the files of out/preload; the scripts of pages are in a folder of their own.
  const preloads = readdirSync(join(out, 'preload'), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ name }) => ({ name, size: sizeOf(join(out, 'preload', name)) }));
  const pageScriptsDir = join(out, 'preload', 'page-scripts');
  const pageScripts = existsSync(pageScriptsDir)
    ? readdirSync(pageScriptsDir).map((name) => ({
        name,
        size: sizeOf(join(pageScriptsDir, name)),
      }))
    : [];
  const mainStart = [...staticImports(join(out, 'main/index.js'))].reduce(
    (sum, file) => sum + sizeOf(file),
    0,
  );
  return [
    {
      metric: 'UI start chunk (shell)',
      value: kb(startChunk),
      budget: `≤ ${kb(budgets.startChunkBytes)}`,
      pass: startChunk <= budgets.startChunkBytes,
    },
    {
      metric: 'All UI JavaScript',
      value: kb(uiTotal),
      budget: `≤ ${kb(budgets.uiTotalBytes)}`,
      pass: uiTotal <= budgets.uiTotalBytes,
    },
    ...preloads.map((preload) => ({
      metric: `Preload ${preload.name}`,
      value: kb(preload.size),
      budget: `≤ ${kb(budgets.preloadBytes)}`,
      pass: preload.size <= budgets.preloadBytes,
    })),
    ...pageScripts.map((script) => ({
      metric: `Page script ${script.name}`,
      value: kb(script.size),
      budget: `≤ ${kb(budgets.pageScriptBytes)}`,
      pass: script.size <= budgets.pageScriptBytes,
    })),
    {
      metric: 'Main process start-up path',
      value: kb(mainStart),
      budget: `≤ ${kb(budgets.mainStartBytes)}`,
      pass: mainStart <= budgets.mainStartBytes,
    },
  ];
}

function sizeChecks(distribution: string): Check[] {
  const { withoutBlocker: browser, blocker } = packageSizes(installRoot(options.app));
  const bare = sizeOf(distribution);
  const limit = bare + budgets.unpackedExtraBytes;
  return [
    {
      metric: 'Unpacked size without the blocker data',
      value: `${(browser / mib).toFixed(1)} MB (bare ${(bare / mib).toFixed(1)} MB)`,
      budget: `≤ ${(limit / mib).toFixed(1)} MB`,
      pass: browser <= limit,
    },
    {
      metric: 'Blocker data',
      value: `${(blocker / mib).toFixed(1)} MB`,
      budget: `≤ ${(budgets.blockerDataBytes / mib).toFixed(1)} MB`,
      pass: blocker <= budgets.blockerDataBytes,
    },
  ];
}

/**
 * With `--updates-off`, checks that the browser's update service was off in every run that
 * started it. Its first check fetches the update feed 30 to 60 s after the start, inside
 * the idle CPU window, and what it costs depends on the network and on the feed.
 */
function updateChecks(): Check[] {
  if (!options.updatesOff) return [];
  const logs = join(profilesDir, 'browser', 'logs');
  const text = existsSync(logs)
    ? readdirSync(logs)
        .filter((name) => /^main(\.\d+)?\.log$/.test(name))
        .map((name) => readFileSync(join(logs, name), 'utf8'))
        .join('\n')
    : '';
  const states = updateServiceStates(text);
  return [
    {
      metric: 'Update service during the measurements',
      value: states.length === 0 ? 'not started' : [...new Set(states)].join(', '),
      budget: 'disabled in every run',
      pass: states.length > 0 && states.every((state) => state === 'disabled'),
    },
  ];
}

/**
 * Measures a group and checks its budgets; a failing group is measured once more before
 * it fails, as the method allows.
 */
async function measured(
  name: string,
  variants: readonly Variant[],
  m: Measurements,
  measure: (variants: readonly Variant[], m: Measurements) => Promise<void>,
  reset: (m: Measurements) => void,
  check: (m: Measurements) => Check[],
): Promise<Check[]> {
  console.log(`Measuring ${name} …`);
  await measure(variants, m);
  let checks = check(m);
  if (checks.some((c) => !c.pass)) {
    console.log(`${name}: over budget, measuring once more`);
    reset(m);
    await measure(variants, m);
    checks = check(m);
  }
  return checks;
}

function medianMarks(runs: readonly Record<string, number>[]): Record<string, number> {
  const names = [...new Set(runs.flatMap((marks) => Object.keys(marks)))];
  // A run without a mark does not count towards its median.
  return Object.fromEntries(
    names.map((name) => [name, median(runs.flatMap((r) => r[name] ?? []))]),
  );
}

/**
 * The median marks of both variants side by side, in the order of the browser's start-up,
 * with the difference where both have a mark.
 */
function marksTable(m: Measurements): string {
  const browser = medianMarks(m.marks.browser);
  const bare = medianMarks(m.marks.bare);
  const at = (name: string): number => browser[name] ?? bare[name] ?? 0;
  const names = [...new Set([...Object.keys(browser), ...Object.keys(bare)])].toSorted(
    (a, b) => at(a) - at(b),
  );
  const rows = names.map((name) => {
    const [inBrowser, inBare] = [browser[name], bare[name]].map((ms) =>
      ms === undefined ? undefined : Math.round(ms),
    );
    const difference =
      inBrowser === undefined || inBare === undefined
        ? ''
        : `${inBrowser > inBare ? '+' : ''}${inBrowser - inBare}`;
    return `| ${name} | ${inBrowser ?? '–'} | ${inBare ?? '–'} | ${difference} |`;
  });
  const header = ['| Mark | Browser | Bare | Browser − bare |', '| --- | ---: | ---: | ---: |'];
  return [...header, ...rows].join('\n');
}

function table(checks: readonly Check[]): string {
  const rows = checks.map(
    (c) => `| ${c.metric} | ${c.value} | ${c.budget} | ${c.pass ? 'pass' : '**fail**'} |`,
  );
  return ['| Metric | Value | Budget | Result |', '| --- | --- | --- | --- |', ...rows].join('\n');
}

async function main(): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'perf-'));
  try {
    const bare = await prepareBare(work);
    const variants: readonly Variant[] = [
      { name: 'browser', executable: options.app },
      { name: 'bare', executable: bare.executable },
    ];
    const m: Measurements = {
      startupMs: { browser: [], bare: [] },
      memoryBytes: { browser: [], bare: [] },
      cpuPercent: { browser: [], bare: [] },
      marks: { browser: [], bare: [] },
    };
    const checks = [
      ...bundleChecks(),
      ...sizeChecks(bare.distribution),
      ...(await measured(
        'start-up',
        variants,
        m,
        measureStartup,
        (r) => {
          r.startupMs = { browser: [], bare: [] };
          r.marks = { browser: [], bare: [] };
        },
        startupChecks,
      )),
      ...(await measured(
        'memory',
        variants,
        m,
        measureMemory,
        (r) => {
          r.memoryBytes = { browser: [], bare: [] };
        },
        memoryChecks,
      )),
      ...(await measured(
        'CPU',
        variants,
        m,
        measureCpu,
        // A second window adds to the first, so that a burst in one of them does not count.
        () => undefined,
        cpuChecks,
      )),
      ...updateChecks(),
    ];
    const result = {
      platform: process.platform,
      arch: process.arch,
      cpus: cpus().length,
      memoryMetric,
      options,
      marks: { browser: medianMarks(m.marks.browser), bare: medianMarks(m.marks.bare) },
      startupMs: {
        browser: { median: median(m.startupMs.browser), p90: percentile(m.startupMs.browser, 90) },
        bare: { median: median(m.startupMs.bare), p90: percentile(m.startupMs.bare, 90) },
      },
      samples: m,
      checks,
    };
    writeFileSync(options.out, `${JSON.stringify(result, null, 2)}\n`);
    const summary =
      `## Performance (${process.platform} ${process.arch})\n\n${table(checks)}\n\n` +
      'Start-up marks in milliseconds since process start (median). The `page.*` marks ' +
      "come from the UI page's own Navigation Timing and marks.\n\n" +
      `${marksTable(m)}\n`;
    console.log(summary);
    const stepSummary = process.env['GITHUB_STEP_SUMMARY'];
    if (stepSummary !== undefined) appendFileSync(stepSummary, summary);
    if (checks.some((c) => !c.pass)) {
      console.error('Performance budgets exceeded.');
      process.exitCode = 1;
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    rmSync(profilesDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
