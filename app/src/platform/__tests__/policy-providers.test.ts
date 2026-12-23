import { mkdtempSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boolean, string } from 'valibot';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeveloperToolsAvailability } from '../../domain/page-tools/page-tools.ts';
import { definePolicy } from '../../domain/policy/policy.ts';
import { PolicyLog } from '../../domain/policy/policy-log.ts';
import { PolicyService } from '../../domain/policy/policy-service.ts';
import { PrivateModeAvailability } from '../../domain/windows/private-windows.ts';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import { brand } from '../../shared/brand.ts';
import { createPolicyProviders } from '../policy/platform-providers.ts';
import { PlistError, parsePlist } from '../policy/plist.ts';
import { JsonFilePolicyCache } from '../policy/policy-cache.ts';
import {
  LinuxJsonPolicyProvider,
  MacManagedPreferencesPolicyProvider,
  WindowsRegistryPolicyProvider,
  nodePolicyIo,
  type PolicyIo,
} from '../policy/policy-providers.ts';
import { parseRegistryExport, registryPolicies } from '../policy/registry-export.ts';
import { windowsProgram } from '../node/system-programs.ts';

/** reg.exe of the system, which the provider starts by its full path. */
const reg = windowsProgram('reg');

const root = 'SOFTWARE\\Policies\\Astela';

/** UTF-16LE hex bytes of a string, as `reg export` writes them for hex(2) and hex(7). */
const utf16 = (text: string): string =>
  Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))
    .flatMap((code) => [code & 0xff, code >> 8])
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(',');

const registryExport = [
  '﻿Windows Registry Editor Version 5.00',
  '',
  `[HKEY_LOCAL_MACHINE\\${root}]`,
  '"UpdatePolicy"=dword:00000002',
  '"HomepageLocation"="https://intranet.example/stra\\"ße"',
  '"DownloadDirectory"=hex(2):' + utf16('%USERPROFILE%\\Downloads\0'),
  '"AutoUpdateCheckPeriodMinutes"=hex(b):f0,00,00,00,00,00,00,00',
  '"Blob"=hex:01,02',
  `"ProxyBypassList"=hex(7):${utf16('a.example\0')},\\`,
  `  ${utf16('b.example\0\0')}`,
  '',
  `[HKEY_LOCAL_MACHINE\\${root}\\URLBlocklist]`,
  '"2"="ads.example"',
  '"1"="tracker.example"',
  '"note"="ignored"',
  '',
  `[HKEY_LOCAL_MACHINE\\${root}\\Recommended]`,
  '"TabStripPosition"="left"',
  '',
  `[HKEY_LOCAL_MACHINE\\${root}\\Too\\Deep]`,
  '"X"="y"',
  '',
  '[HKEY_LOCAL_MACHINE\\SOFTWARE\\Other]',
  '"Foreign"="value"',
].join('\r\n');

describe('reg export parsing', () => {
  it('reads every supported value type and maps keys to policies', () => {
    const keys = parseRegistryExport(registryExport);
    expect(keys).toHaveLength(5);
    const { values, errors } = registryPolicies(keys, root, 'machine');
    const byName = Object.fromEntries(values.map((v) => [v.name, v]));
    expect(byName['UpdatePolicy']?.value).toBe(2);
    expect(byName['HomepageLocation']?.value).toBe('https://intranet.example/stra"ße');
    expect(byName['DownloadDirectory']?.value).toBe('%USERPROFILE%\\Downloads');
    expect(byName['AutoUpdateCheckPeriodMinutes']?.value).toBe(240);
    expect(byName['ProxyBypassList']?.value).toEqual(['a.example', 'b.example']);
    expect(byName['URLBlocklist']).toMatchObject({
      value: ['tracker.example', 'ads.example'],
      level: 'mandatory',
      source: `HKLM\\${root}\\URLBlocklist`,
    });
    expect(byName['TabStripPosition']).toMatchObject({ value: 'left', level: 'recommended' });
    expect(byName['Foreign']).toBeUndefined();
    expect(errors.map((e) => e.message)).toEqual([
      'Value Blob has an unsupported registry type',
      'Nested policy keys are not supported',
    ]);
  });

  it('only accepts keys of the matching hive', () => {
    const keys = parseRegistryExport(registryExport);
    expect(registryPolicies(keys, root, 'user').values).toEqual([]);
  });
});

describe('plist parsing', () => {
  it('parses all supported types', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>UpdatePolicy</key><integer>1</integer>
  <key>Zoom</key><real>1.25</real>
  <key>DeveloperToolsAvailability</key><false/>
  <key>PrivateModeAvailability</key><true/>
  <key>HomepageLocation</key><string>https://intranet.example/?a=1&amp;b=&#x32;</string>
  <key>Empty</key><string/>
  <key>URLBlocklist</key><array><string>ads.example</string><string></string></array>
  <key>Nested</key><dict><key>a</key><array/></dict>
  <key>Since</key><date>2026-10-01T00:00:00Z</date>
  <key>Blob</key><data>AQI=</data>
  <key>None</key><dict/>
</dict>
</plist>`;
    expect(parsePlist(xml)).toEqual({
      UpdatePolicy: 1,
      Zoom: 1.25,
      DeveloperToolsAvailability: false,
      PrivateModeAvailability: true,
      HomepageLocation: 'https://intranet.example/?a=1&b=2',
      Empty: '',
      URLBlocklist: ['ads.example', ''],
      Nested: { a: [] },
      Since: new Date('2026-10-01T00:00:00Z'),
      Blob: Uint8Array.from([1, 2]),
      None: {},
    });
  });

  it('rejects malformed documents', () => {
    expect(() => parsePlist('<dict/>')).toThrow(PlistError);
    expect(() => parsePlist('<plist><dict><string>x</string></dict></plist>')).toThrow(
      /Expected <key>/,
    );
    expect(() => parsePlist('<plist><integer>x</integer></plist>')).toThrow(/Invalid number/);
    expect(() => parsePlist('<plist><set/></plist>')).toThrow(/Unsupported/);
    expect(() => parsePlist('<plist><dict></dict>')).toThrow(/Expected <\/plist>/);
  });
});

/** In-memory {@link PolicyIo}. */
class FakeIo implements PolicyIo {
  readonly files = new Map<string, Uint8Array>();
  readonly commands: string[] = [];
  outputs: Record<string, { status: number | null; stdout: string; writes?: Uint8Array }> = {};
  run(command: string, args: readonly string[]): { status: number | null; stdout: string } {
    const key = `${command} ${args.join(' ')}`;
    this.commands.push(key);
    const output = Object.entries(this.outputs).find(([prefix]) => key.startsWith(prefix))?.[1];
    if (output?.writes !== undefined && args[2] !== undefined) {
      this.files.set(args[2], output.writes);
    }
    return output ?? { status: 1, stdout: '' };
  }
  runAsync(
    command: string,
    args: readonly string[],
  ): Promise<{ status: number | null; stdout: string }> {
    return Promise.resolve(this.run(command, args));
  }
  /** Paths that exist but cannot be read, such as a folder without access or a broken link. */
  readonly unreadable = new Set<string>();
  readFile(path: string): Uint8Array | undefined {
    return this.unreadable.has(path) ? undefined : this.files.get(path);
  }
  listDir(path: string): string[] | undefined {
    if (this.unreadable.has(path)) return undefined;
    const names = [...this.files.keys()]
      .filter((f) => f.startsWith(`${path}/`))
      .map((f) => f.slice(path.length + 1));
    return names.length > 0 ? names : undefined;
  }
  exists(path: string): boolean {
    return this.unreadable.has(path) || this.files.has(path) || this.listDir(path) !== undefined;
  }
  tempFile(name: string): string {
    return `/tmp/${name}`;
  }
  remove(path: string): void {
    this.files.delete(path);
  }
}

const encodeUtf16 = (text: string): Uint8Array => {
  const bytes = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i * 2] = text.charCodeAt(i) & 0xff;
    bytes[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return bytes;
};

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * A JSON object with this many policies that no browser knows, such as a data export placed in a
 * policy folder by mistake.
 */
const manyPolicies = (count: number): string =>
  `{${Array.from({ length: count }, (_, i) => `"Unknown${i}": ${i}`).join(', ')}}`;

/** A JSON object with a policy whose arrays nest so that the file has this many levels. */
const nested = (levels: number): string =>
  `{"URLBlocklist": ${'['.repeat(levels - 1)}${']'.repeat(levels - 1)}}`;

/** A log that keeps its records in memory. */
const testLogger = (): SinkLogger =>
  new SinkLogger(new RingBufferLogSink(), new ManualClock(), { scope: 'test' });

/** Policies of settings, which may be recommended, as the browser defines them. */
const ShowHomeButton = definePolicy({
  name: 'ShowHomeButton',
  schema: boolean(),
  recommended: true,
});
const HomepageLocation = definePolicy({
  name: 'HomepageLocation',
  schema: string(),
  recommended: true,
});

/**
 * Makes the decoding of these bytes fail as it does for a file longer than the longest string of
 * V8, about 512 MiB, which a file can be. The test configuration undoes it after the test.
 */
function tooLongToDecode(bytes: Uint8Array): void {
  // oxlint-disable-next-line typescript/unbound-method -- called below with the decoder as this
  const decode = TextDecoder.prototype.decode;
  vi.spyOn(TextDecoder.prototype, 'decode').mockImplementation(function (
    this: InstanceType<typeof TextDecoder>,
    input,
    options,
  ) {
    if (input === bytes) {
      throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), {
        code: 'ERR_STRING_TOO_LONG',
      });
    }
    return decode.call(this, input, options);
  });
}

describe('WindowsRegistryPolicyProvider', () => {
  it('exports both hives, decodes UTF-16 and cleans up', async () => {
    const io = new FakeIo();
    io.outputs[`${reg} export HKLM\\${root}`] = {
      status: 0,
      stdout: '',
      writes: encodeUtf16(registryExport),
    };
    const result = await new WindowsRegistryPolicyProvider(io, root).load();
    expect(io.commands).toEqual([
      `${reg} export HKLM\\${root} /tmp/policies-HKLM.reg /y`,
      `${reg} export HKCU\\${root} /tmp/policies-HKCU.reg /y`,
    ]);
    expect(result.values.find((v) => v.name === 'HomepageLocation')?.value).toContain('ße');
    expect(io.files.size).toBe(0);
  });

  it('reports a missing export file', async () => {
    const io = new FakeIo();
    io.outputs[`${reg} export HKLM`] = { status: 0, stdout: '' };
    expect((await new WindowsRegistryPolicyProvider(io, root).load()).errors).toEqual([
      { source: 'HKLM', message: 'The registry export was not written', unread: true },
    ]);
  });

  it('keeps the values of a hive whose export failed, ran out of time or did not start', async () => {
    const io = new FakeIo();
    // Exit code 1 is a key that does not exist; null is a timeout or a program that did not
    // start.
    io.outputs[`${reg} export HKLM`] = { status: null, stdout: '' };
    io.outputs[`${reg} export HKCU`] = { status: 5, stdout: '' };
    expect((await new WindowsRegistryPolicyProvider(io, root).load()).errors).toEqual([
      { source: 'HKLM', message: 'reg.exe could not export the key', unread: true },
      { source: 'HKCU', message: 'reg.exe could not export the key', unread: true },
    ]);
    io.outputs = {};
    expect(await new WindowsRegistryPolicyProvider(io, root).load()).toEqual({
      values: [],
      errors: [],
    });
  });

  it('reads the export when a virus scanner holds it, so that it cannot be removed', async () => {
    const io = new FakeIo();
    io.outputs[`${reg} export HKLM\\${root}`] = {
      status: 0,
      stdout: '',
      writes: encodeUtf16(registryExport),
    };
    io.remove = () => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    };
    const { values } = await new WindowsRegistryPolicyProvider(io, root).load();
    expect(values.length).toBeGreaterThan(0);
  });

  it('exports both hives at once and reads the same each time', async () => {
    const io = new FakeIo();
    io.outputs[`${reg} export HKLM\\${root}`] = {
      status: 0,
      stdout: '',
      writes: encodeUtf16(registryExport),
    };
    io.outputs[`${reg} export HKCU\\${root}`] = { status: 0, stdout: '' };
    const provider = new WindowsRegistryPolicyProvider(io, root);
    const result = await provider.load();
    expect(io.commands).toHaveLength(2);
    expect(await provider.load()).toEqual(result);
    expect(result.errors.at(-1)).toEqual({
      source: 'HKCU',
      message: 'The registry export was not written',
      unread: true,
    });
    expect(io.files.size).toBe(0);
  });
});

describe('MacManagedPreferencesPolicyProvider', () => {
  it('reads machine and user profiles through plutil', async () => {
    const io = new FakeIo();
    const machine = '/Library/Managed Preferences/io.github.secoolioo.astela.plist';
    const user = '/Library/Managed Preferences/ana/io.github.secoolioo.astela.plist';
    io.files.set(machine, new Uint8Array([1]));
    io.files.set(user, new Uint8Array([1]));
    io.outputs[`/usr/bin/plutil -convert xml1 -o - ${machine}`] = {
      status: 0,
      stdout: '<plist><dict><key>UpdatePolicy</key><integer>0</integer></dict></plist>',
    };
    io.outputs[`/usr/bin/plutil -convert xml1 -o - ${user}`] = {
      status: 0,
      stdout: '<plist><array/></plist>',
    };
    const result = await new MacManagedPreferencesPolicyProvider(
      io,
      'io.github.secoolioo.astela',
      'ana',
    ).load();
    expect(result.values).toEqual([
      { name: 'UpdatePolicy', value: 0, level: 'mandatory', scope: 'machine', source: machine },
    ]);
    expect(result.errors).toEqual([
      { source: user, message: 'The property list is not a dictionary', unread: true },
    ]);
  });

  it('reports plutil failures and malformed output', async () => {
    const io = new FakeIo();
    const machine = '/Library/Managed Preferences/b.plist';
    const user = '/Library/Managed Preferences/u/b.plist';
    io.files.set(machine, new Uint8Array([1]));
    io.files.set(user, new Uint8Array([1]));
    io.outputs[`/usr/bin/plutil -convert xml1 -o - ${machine}`] = { status: 1, stdout: '' };
    io.outputs[`/usr/bin/plutil -convert xml1 -o - ${user}`] = { status: 0, stdout: 'garbage' };
    const { errors } = await new MacManagedPreferencesPolicyProvider(io, 'b', 'u').load();
    expect(errors.map((e) => e.message)).toEqual([
      'plutil could not read the file',
      'PlistError: Missing <plist> element',
    ]);
    expect(errors.every((e) => e.unread === true)).toBe(true);
  });

  it('reports a profile that exists but cannot be read, such as a link whose target is gone', async () => {
    const io = new FakeIo();
    const machine = '/Library/Managed Preferences/b.plist';
    io.unreadable.add(machine);
    const { errors } = await new MacManagedPreferencesPolicyProvider(io, 'b', 'u').load();
    expect(errors).toEqual([
      { source: machine, message: 'plutil could not read the file', unread: true },
    ]);
  });

  it('reads the same each time and skips missing profiles', async () => {
    const io = new FakeIo();
    const machine = '/Library/Managed Preferences/b.plist';
    io.files.set(machine, new Uint8Array([1]));
    io.outputs[`/usr/bin/plutil -convert xml1 -o - ${machine}`] = {
      status: 0,
      stdout: '<plist><dict><key>UpdatePolicy</key><integer>2</integer></dict></plist>',
    };
    const provider = new MacManagedPreferencesPolicyProvider(io, 'b', 'u');
    const result = await provider.load();
    expect(io.commands).toEqual([`/usr/bin/plutil -convert xml1 -o - ${machine}`]);
    expect(await provider.load()).toEqual(result);
    expect(result.values.map((v) => [v.name, v.value, v.scope])).toEqual([
      ['UpdatePolicy', 2, 'machine'],
    ]);
  });
});

describe('LinuxJsonPolicyProvider', () => {
  it('merges files alphabetically per level and reports invalid files', async () => {
    const io = new FakeIo();
    const put = (path: string, text: string): void =>
      void io.files.set(path, new TextEncoder().encode(text));
    put('/etc/astela/policies/managed/20-site.json', '{"UpdatePolicy": 2}');
    put('/etc/astela/policies/managed/10-base.json', '{"UpdatePolicy": 1, "URLBlocklist": ["a"]}');
    put('/etc/astela/policies/managed/30-broken.json', '{');
    put('/etc/astela/policies/managed/40-list.json', '[1]');
    put('/etc/astela/policies/managed/readme.txt', 'ignored');
    put('/etc/astela/policies/recommended/a.json', '{"TabStripPosition": "left"}');
    const result = await new LinuxJsonPolicyProvider(io, '/etc/astela/policies').load();
    expect(result.values.map((v) => [v.name, v.value, v.level])).toEqual([
      ['UpdatePolicy', 2, 'mandatory'],
      ['URLBlocklist', ['a'], 'mandatory'],
      ['TabStripPosition', 'left', 'recommended'],
    ]);
    expect(result.errors.map((e) => e.source)).toEqual([
      '/etc/astela/policies/managed/30-broken.json',
      '/etc/astela/policies/managed/40-list.json',
    ]);
  });

  it('says where a file is no valid JSON without quoting what it holds', async () => {
    const io = new FakeIo();
    const put = (path: string, text: string): void =>
      void io.files.set(path, new TextEncoder().encode(text));
    put('/p/managed/a.json', '{"ProxyServer": "http://user:secret@proxy",\n}');
    put('/p/managed/b.json', '{"ProxyServer": secret}');
    // A file that cannot be read, such as one without the right to read it, says so.
    put('/p/managed/c.json', '{}');
    io.readFile = (path) => (path.endsWith('c.json') ? undefined : io.files.get(path));
    const { errors } = await new LinuxJsonPolicyProvider(io, '/p').load();
    expect(errors.map((e) => e.message)).toEqual([
      'Invalid JSON at line 2, column 1',
      'Invalid JSON at line 1, column 17',
      'The file could not be read',
    ]);
    expect(errors.every((e) => e.unread === true)).toBe(true);
  });

  it('reports a file nested too deeply to find its mistake as invalid, and reads the others', async () => {
    const io = new FakeIo();
    // A file cut off inside a deeply nested value: JSON.parse names no place for the mistake,
    // and the search for it goes one call deeper for each level.
    io.files.set('/p/managed/a.json', new TextEncoder().encode('['.repeat(200_000)));
    io.files.set('/p/managed/b.json', new TextEncoder().encode('{"ShowHomeButton": true}'));
    const { values, errors } = await new LinuxJsonPolicyProvider(io, '/p').load();
    expect(errors).toEqual([
      { source: '/p/managed/a.json', message: 'Invalid JSON', unread: true },
    ]);
    expect(values.map(({ name, value }) => [name, value])).toEqual([['ShowHomeButton', true]]);
  });

  it('reads a file with more policies than a call takes arguments', async () => {
    const io = new FakeIo();
    io.files.set('/p/managed/a.json', utf8('{"ShowHomeButton": true}'));
    io.files.set('/p/managed/b.json', utf8(manyPolicies(150_000)));
    const { values, errors } = await new LinuxJsonPolicyProvider(io, '/p').load();
    expect(errors).toEqual([]);
    expect(values).toHaveLength(150_001);
    expect(values[0]).toMatchObject({ name: 'ShowHomeButton', value: true });
    expect(values.at(-1)).toMatchObject({ name: 'Unknown149999', source: '/p/managed/b.json' });
  });

  it('reports a file that is not UTF-8, as Chrome does, or too long to decode, and skips a byte order mark', async () => {
    const io = new FakeIo();
    // Saved as Latin-1, so its ß is no UTF-8.
    io.files.set(
      '/p/managed/a.json',
      Buffer.from('{"HomepageLocation": "https://straße.example/"}', 'latin1'),
    );
    io.files.set('/p/managed/b.json', utf8('﻿{"ShowHomeButton": true}'));
    const huge = utf8('{}');
    io.files.set('/p/managed/c.json', huge);
    tooLongToDecode(huge);
    const { values, errors } = await new LinuxJsonPolicyProvider(io, '/p').load();
    expect(errors).toEqual([
      { source: '/p/managed/a.json', message: 'The file is not UTF-8', unread: true },
      { source: '/p/managed/c.json', message: 'The file is too large to read', unread: true },
    ]);
    expect(values.map(({ name, value }) => [name, value])).toEqual([['ShowHomeButton', true]]);
  });

  it('reports a file that nests arrays and objects more than 199 levels deep, as Chrome does', async () => {
    const io = new FakeIo();
    io.files.set('/p/managed/a.json', utf8(nested(199)));
    io.files.set('/p/managed/b.json', utf8(nested(200)));
    // Deeper than the code that compares and stores the values can follow.
    io.files.set('/p/recommended/c.json', utf8(nested(10_000)));
    io.files.set('/p/recommended/d.json', utf8('{"ShowHomeButton": true}'));
    const { values, errors } = await new LinuxJsonPolicyProvider(io, '/p').load();
    const tooDeep = 'The JSON is nested more than 199 levels deep';
    expect(errors).toEqual([
      { source: '/p/managed/b.json', message: tooDeep, unread: true },
      { source: '/p/recommended/c.json', message: tooDeep, unread: true },
    ]);
    expect(values.map(({ name, source }) => [name, source])).toEqual([
      ['URLBlocklist', '/p/managed/a.json'],
      ['ShowHomeButton', '/p/recommended/d.json'],
    ]);
  });

  it('applies an earlier file of a folder while a later one cannot be read, as Chrome does, and keeps what only the later one set', async () => {
    const io = new FakeIo();
    io.files.set('/p/managed/00-base.json', utf8('{"DeveloperToolsAvailability": 1}'));
    const lockdown = '{"DeveloperToolsAvailability": 2, "PrivateModeAvailability": 1';
    io.files.set('/p/managed/50-lockdown.json', utf8(`${lockdown}}`));
    const policies = new PolicyService(
      [DeveloperToolsAvailability, PrivateModeAvailability],
      [new LinuxJsonPolicyProvider(io, '/p')],
      new PolicyLog(testLogger()),
    );
    await policies.refresh();
    expect(policies.mandatoryValue(DeveloperToolsAvailability)).toBe(2);
    // The later file is cut off as it is copied. Chrome skips it, so the value of the earlier
    // file applies; the policy that no other file sets keeps the value from before.
    io.files.set('/p/managed/50-lockdown.json', utf8(lockdown));
    await policies.refresh();
    expect(policies.readErrors().map(({ source }) => source)).toEqual([
      '/p/managed/50-lockdown.json',
    ]);
    expect(policies.mandatoryValue(DeveloperToolsAvailability)).toBe(1);
    expect(policies.mandatoryValue(PrivateModeAvailability)).toBe(1);
    expect(policies.statuses().map(({ name, source }) => [name, source])).toEqual([
      ['DeveloperToolsAvailability', '/p/managed/00-base.json'],
      ['PrivateModeAvailability', '/p/managed/50-lockdown.json'],
    ]);
    // Read again, the later file wins once more.
    io.files.set('/p/managed/50-lockdown.json', utf8(`${lockdown}}`));
    await policies.refresh();
    expect(policies.mandatoryValue(DeveloperToolsAvailability)).toBe(2);
    policies.dispose();
  });

  it('reports a folder that exists but cannot be read, and counts a missing one as empty', async () => {
    const io = new FakeIo();
    io.unreadable.add('/p/managed');
    expect(await new LinuxJsonPolicyProvider(io, '/p').load()).toEqual({
      values: [],
      errors: [{ source: '/p/managed', message: 'The folder could not be read', unread: true }],
    });
  });
});

describe('the read of the policies while the browser starts', () => {
  it('reports the policy files that it cannot read instead of failing, and applies the others', async () => {
    const io = new FakeIo();
    const folder = `/etc/${brand.slug}/policies`;
    io.files.set(`${folder}/managed/10-site.json`, utf8('{"DeveloperToolsAvailability": 2}'));
    // An export placed in the folder by mistake, with more policies than a call takes arguments.
    io.files.set(`${folder}/managed/20-export.json`, utf8(manyPolicies(150_000)));
    // Deeper than the comparison of the values can follow.
    io.files.set(`${folder}/managed/30-deep.json`, utf8(nested(10_000)));
    const huge = utf8('{}');
    io.files.set(`${folder}/managed/40-huge.json`, huge);
    tooLongToDecode(huge);
    io.files.set(
      `${folder}/recommended/a.json`,
      Buffer.from('{"HomepageLocation": "https://straße.example/"}', 'latin1'),
    );
    io.files.set(`${folder}/recommended/b.json`, utf8('{"ShowHomeButton": true}'));
    // As `bootstrap.ts` reads them before the first window.
    const policies = new PolicyService(
      [DeveloperToolsAvailability, ShowHomeButton, HomepageLocation],
      createPolicyProviders(brand, 'linux', io),
      new PolicyLog(testLogger()),
    );
    await policies.refresh();
    expect(policies.mandatoryValue(DeveloperToolsAvailability)).toBe(2);
    expect(policies.getRecommended('ShowHomeButton')?.value).toBe(true);
    expect(policies.getRecommended('HomepageLocation')).toBeUndefined();
    expect(policies.readErrors()).toEqual([
      {
        source: `${folder}/managed/30-deep.json`,
        message: 'The JSON is nested more than 199 levels deep',
        unread: true,
      },
      {
        source: `${folder}/managed/40-huge.json`,
        message: 'The file is too large to read',
        unread: true,
      },
      { source: `${folder}/recommended/a.json`, message: 'The file is not UTF-8', unread: true },
    ]);
    expect(policies.statuses().filter(({ state }) => state === 'unknown')).toHaveLength(150_000);
    policies.dispose();
  }, 30_000);
});

describe('Node adapters', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('caches policy values in a JSON file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-cache-'));
    dirs.push(dir);
    const cache = new JsonFilePolicyCache(join(dir, 'nested', 'policies.json'));
    expect(cache.read()).toBeUndefined();
    const values = [
      { name: 'A', value: 1, level: 'mandatory', scope: 'machine', source: 's' } as const,
    ];
    cache.write(values);
    expect(cache.read()).toEqual(values);
  });

  it.runIf(process.platform !== 'win32')('lets only the user read the cache and its folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-cache-'));
    dirs.push(dir);
    const file = join(dir, 'profile', 'policies.json');
    new JsonFilePolicyCache(file).write([]);
    expect([file, join(dir, 'profile')].map((path) => statSync(path).mode & 0o777)).toEqual([
      0o600, 0o700,
    ]);
  });

  it('reads, lists and removes real files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-io-'));
    dirs.push(dir);
    expect(nodePolicyIo.readFile(join(dir, 'missing'))).toBeUndefined();
    expect(nodePolicyIo.listDir(join(dir, 'missing'))).toBeUndefined();
    expect(nodePolicyIo.listDir(dir)).toEqual([]);
    expect(nodePolicyIo.tempFile('x')).toContain(`${process.pid}-x`);
    nodePolicyIo.remove(join(dir, 'missing'));
  });

  it.skipIf(process.platform === 'win32')('finds a link whose target is gone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-io-'));
    dirs.push(dir);
    symlinkSync(join(dir, 'gone.json'), join(dir, 'link.json'));
    expect(nodePolicyIo.exists(join(dir, 'link.json'))).toBe(true);
    expect(nodePolicyIo.readFile(join(dir, 'link.json'))).toBeUndefined();
    expect(nodePolicyIo.exists(dir)).toBe(true);
    expect(nodePolicyIo.exists(join(dir, 'missing'))).toBe(false);
  });

  it('runs programs without blocking', async () => {
    expect(
      await nodePolicyIo.runAsync(process.execPath, ['-e', 'process.stdout.write("hi")']),
    ).toEqual({
      status: 0,
      stdout: 'hi',
    });
    expect(await nodePolicyIo.runAsync(process.execPath, ['-e', 'process.exit(3)'])).toEqual({
      status: 3,
      stdout: '',
    });
    expect((await nodePolicyIo.runAsync(join(tmpdir(), 'no-such-program'), [])).status).toBeNull();
  });
});
