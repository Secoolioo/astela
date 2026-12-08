import * as v from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import {
  PolicyDefinitionError,
  definePolicy,
  type PolicyProvider,
  type PolicyReadResult,
  type RawPolicyValue,
} from '../policy/policy.ts';
import { PolicyLog } from '../policy/policy-log.ts';
import { PolicyService, type PolicyCache } from '../policy/policy-service.ts';

const UpdatePolicy = definePolicy({ name: 'UpdatePolicy', schema: v.picklist([0, 1, 2]) });
const Homepage = definePolicy({
  name: 'HomepageLocation',
  schema: v.pipe(v.string(), v.url()),
  recommended: true,
  setting: 'startup.homepage',
});
const UpdateUrl = definePolicy({ name: 'UpdateURL', schema: v.string(), sensitive: true });

/** Provider whose result tests can change between refreshes. */
class FakeProvider implements PolicyProvider {
  readonly name = 'fake';
  result: PolicyReadResult = { values: [], errors: [] };
  load(): Promise<PolicyReadResult> {
    return Promise.resolve(this.result);
  }
}

const value = (
  name: string,
  val: unknown,
  level: RawPolicyValue['level'] = 'mandatory',
  scope: RawPolicyValue['scope'] = 'machine',
): RawPolicyValue => ({ name, value: val, level, scope, source: `${scope}:${level}` });

/** A value of the policy that blocks third-party cookies, as the registry gives it. */
const fromRegistry = (set: unknown, hive = 'HKLM'): RawPolicyValue => ({
  ...value('BlockThirdPartyCookies', set),
  source: `${hive}\\SOFTWARE\\Policies\\Astela`,
});

function service(cache?: PolicyCache): {
  policies: PolicyService;
  provider: FakeProvider;
  sink: RingBufferLogSink;
} {
  const provider = new FakeProvider();
  const sink = new RingBufferLogSink();
  const logger = new SinkLogger(sink, new ManualClock(), { scope: 'test' });
  return {
    policies: new PolicyService(
      [UpdatePolicy, Homepage, UpdateUrl],
      [provider],
      new PolicyLog(logger),
      cache,
    ),
    provider,
    sink,
  };
}

describe('definePolicy', () => {
  it('requires PascalCase names', () => {
    expect(() => definePolicy({ name: 'updatePolicy', schema: v.number() })).toThrow(
      PolicyDefinitionError,
    );
  });
});

describe('PolicyService', () => {
  it('applies valid mandatory and recommended values and locks settings', async () => {
    const { policies, provider } = service();
    provider.result = {
      values: [
        value('UpdatePolicy', 2),
        value('HomepageLocation', 'https://intranet.example/', 'recommended'),
      ],
      errors: [],
    };
    expect(await policies.refresh()).toEqual(['UpdatePolicy', 'HomepageLocation']);
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(2);
    expect(policies.getRecommended('HomepageLocation')?.value).toBe('https://intranet.example/');
    expect(policies.isLocked('startup.homepage')).toBe(false);
    expect(policies.definitionForSetting('startup.homepage')).toBe(Homepage);
  });

  it('prefers mandatory over recommended and machine over user', async () => {
    const { policies, provider } = service();
    provider.result = {
      values: [
        value('HomepageLocation', 'https://user.example/', 'mandatory', 'user'),
        value('HomepageLocation', 'https://machine.example/', 'mandatory', 'machine'),
        value('HomepageLocation', 'https://recommended.example/', 'recommended', 'machine'),
      ],
      errors: [],
    };
    await policies.refresh();
    expect(policies.getMandatory('HomepageLocation')?.value).toBe('https://machine.example/');
    expect(policies.isLocked('startup.homepage')).toBe(true);
    expect(policies.statuses().map((s) => s.state)).toEqual([
      'applied',
      'overridden',
      'overridden',
    ]);
  });

  it('lets a recommended value apply only while no mandatory value of the policy does', async () => {
    const { policies, provider } = service();
    const recommended = value('HomepageLocation', 'https://recommended.example/', 'recommended');
    provider.result = {
      values: [value('HomepageLocation', 'https://mandatory.example/'), recommended],
      errors: [],
    };
    await policies.refresh();
    expect(policies.statuses().map((s) => s.state)).toEqual(['applied', 'overridden']);
    expect(policies.getRecommended('HomepageLocation')).toBeUndefined();
    // A mandatory value that is not valid gives way.
    provider.result = {
      values: [value('HomepageLocation', 'not an address'), recommended],
      errors: [],
    };
    expect(await policies.refresh()).toEqual(['HomepageLocation']);
    expect(policies.statuses().map((s) => s.state)).toEqual(['invalid', 'applied']);
    expect(policies.getRecommended('HomepageLocation')?.value).toBe('https://recommended.example/');
  });

  it('lists the value that the organization set, not the value that the browser makes of it', async () => {
    const Restore = definePolicy({
      name: 'RestoreOnStartup',
      schema: v.pipe(
        v.picklist([1, 5]),
        v.transform((set) => (set === 1 ? 'restore' : 'newtab')),
      ),
    });
    const provider = new FakeProvider();
    const logger = new SinkLogger(new RingBufferLogSink(), new ManualClock(), { scope: 't' });
    const policies = new PolicyService([Restore], [provider], new PolicyLog(logger));
    provider.result = { values: [value('RestoreOnStartup', 1)], errors: [] };
    await policies.refresh();
    expect(policies.getMandatory('RestoreOnStartup')?.value).toBe('restore');
    expect(policies.statuses()).toMatchObject([{ value: 1, state: 'applied' }]);
  });

  it('reports unknown, invalid, wrong-level and non-machine sensitive values', async () => {
    const { policies, provider } = service();
    provider.result = {
      values: [
        value('NoSuchPolicy', true),
        value('UpdatePolicy', 7),
        value('UpdatePolicy', 1, 'recommended'),
        value('UpdateURL', 'https://mirror.example/', 'mandatory', 'user'),
      ],
      errors: [],
    };
    await policies.refresh();
    expect(policies.statuses().map((s) => [s.name, s.state])).toEqual([
      ['NoSuchPolicy', 'unknown'],
      ['UpdatePolicy', 'invalid'],
      ['UpdateURL', 'sensitive-requires-machine'],
      ['UpdatePolicy', 'not-allowed-as-recommended'],
    ]);
    expect(policies.getMandatory('UpdatePolicy')).toBeUndefined();
    expect(policies.getMandatory('UpdateURL')).toBeUndefined();
  });

  it('logs each value that does not apply once, with its fields, until the problems change', async () => {
    const { policies, provider, sink } = service();
    const ignored = (): unknown[] =>
      sink.records.filter((r) => r.message === 'Policy value ignored').map((r) => r.fields);
    provider.result = {
      values: [
        value('NoSuchPolicy', true),
        value('UpdatePolicy', 7),
        value('UpdatePolicy', 1, 'recommended'),
        value('UpdateURL', 'https://mirror.example/', 'mandatory', 'user'),
        value('HomepageLocation', 'https://intranet.example/'),
      ],
      errors: [],
    };
    await policies.refresh();
    expect(ignored()).toEqual([
      {
        name: 'NoSuchPolicy',
        source: 'machine:mandatory',
        level: 'mandatory',
        scope: 'machine',
        state: 'unknown',
        message: 'This browser version does not know this policy',
      },
      {
        name: 'UpdatePolicy',
        source: 'machine:mandatory',
        level: 'mandatory',
        scope: 'machine',
        state: 'invalid',
        message: expect.stringContaining('7') as unknown,
      },
      {
        name: 'UpdateURL',
        source: 'user:mandatory',
        level: 'mandatory',
        scope: 'user',
        state: 'sensitive-requires-machine',
        message: 'Only machine-wide mandatory policies may set this',
      },
      {
        name: 'UpdatePolicy',
        source: 'machine:recommended',
        level: 'recommended',
        scope: 'machine',
        state: 'not-allowed-as-recommended',
        message: 'This policy can only be set as mandatory',
      },
    ]);
    expect(
      sink.records
        .filter((r) => r.message === 'Policy value ignored')
        .map((r) => [r.level, r.scope]),
    ).toEqual(Array.from({ length: 4 }, () => ['warn', 'test.policy']));
    // The browser reads the policies again on every focus of a window: nothing new, no records.
    await policies.refresh();
    await policies.refresh();
    expect(ignored()).toHaveLength(4);
    // A problem that goes away changes the set, which is logged again as it is now.
    provider.result = { values: [value('UpdatePolicy', 7)], errors: [] };
    await policies.refresh();
    expect(ignored()).toHaveLength(5);
    expect(ignored().at(-1)).toMatchObject({ name: 'UpdatePolicy', state: 'invalid' });
    // When the last problem goes away, only the record of the read says so.
    provider.result = { values: [value('UpdatePolicy', 1)], errors: [] };
    await policies.refresh();
    await policies.refresh();
    expect(ignored()).toHaveLength(5);
  });

  it('starts every changed set of problems with a record of the read, also an empty set', async () => {
    const { policies, provider, sink } = service();
    // What a reader of the log sees: the records of the read and the problems after them.
    const records = (): unknown[] =>
      sink.records.map((r) =>
        r.message === 'Policies read'
          ? [r.level, r.message, r.fields]
          : [r.level, r.message, r.fields?.['name'] ?? r.fields?.['source']],
      );
    provider.result = { values: [value('UpdatePolicy', 1)], errors: [] };
    await policies.refresh();
    expect(records()).toEqual([['info', 'Policies read', { ignored: 0, unreadable: 0 }]]);
    // A read that finds what the last one found writes nothing.
    await policies.refresh();
    expect(records()).toHaveLength(1);
    provider.result = {
      values: [value('UpdatePolicy', 7)],
      errors: [{ source: '/etc/p/a.json', message: 'Invalid JSON' }],
    };
    await policies.refresh();
    expect(records().slice(1)).toEqual([
      ['info', 'Policies read', { ignored: 1, unreadable: 1 }],
      ['warn', 'Policy source could not be read', '/etc/p/a.json'],
      ['warn', 'Policy value ignored', 'UpdatePolicy'],
    ]);
    // Once the administrator fixed the value and the file, the log says that none are left.
    provider.result = { values: [value('UpdatePolicy', 1)], errors: [] };
    await policies.refresh();
    await policies.refresh();
    expect(records().slice(4)).toEqual([['info', 'Policies read', { ignored: 0, unreadable: 0 }]]);
  });

  it('logs a source that cannot be read once until it can be read again', async () => {
    const { policies, provider, sink } = service();
    const unreadable = (): number =>
      sink.records.filter((r) => r.message === 'Policy source could not be read').length;
    provider.result = {
      values: [],
      errors: [{ source: '/etc/p/a.json', message: 'Invalid JSON' }],
    };
    await policies.refresh();
    await policies.refresh();
    expect(unreadable()).toBe(1);
    provider.result = { values: [], errors: [] };
    await policies.refresh();
    provider.result = {
      values: [],
      errors: [{ source: '/etc/p/a.json', message: 'Invalid JSON' }],
    };
    await policies.refresh();
    expect(unreadable()).toBe(2);
  });

  it('notifies when a value turns invalid although the value that applies stays', async () => {
    const { policies, provider } = service();
    const listener = vi.fn();
    policies.onDidChange(listener);
    provider.result = {
      values: [value('HomepageLocation', 'intranet', 'recommended')],
      errors: [],
    };
    expect(await policies.refresh()).toEqual(['HomepageLocation']);
    expect(policies.getRecommended('HomepageLocation')).toBeUndefined();
    expect(await policies.refresh()).toEqual([]);
    provider.result = { values: [], errors: [] };
    expect(await policies.refresh()).toEqual(['HomepageLocation']);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('accepts 0 and 1 for boolean policies from the registry only, which stores them so', async () => {
    const Flag = definePolicy({ name: 'BlockThirdPartyCookies', schema: v.boolean() });
    const provider = new FakeProvider();
    const logger = new SinkLogger(new RingBufferLogSink(), new ManualClock(), { scope: 't' });
    const policies = new PolicyService([Flag], [provider], new PolicyLog(logger));
    provider.result = { values: [fromRegistry(0)], errors: [] };
    await policies.refresh();
    expect(policies.getMandatory('BlockThirdPartyCookies')?.value).toBe(false);
    provider.result = { values: [fromRegistry(1, 'HKCU')], errors: [] };
    await policies.refresh();
    expect(policies.getMandatory('BlockThirdPartyCookies')?.value).toBe(true);
    provider.result = { values: [fromRegistry(3)], errors: [] };
    await policies.refresh();
    expect(policies.statuses()[0]?.state).toBe('invalid');
    // A file of JSON or a property list has true and false, as Chrome expects there.
    for (const set of [0, 1]) {
      provider.result = {
        values: [
          {
            ...value('BlockThirdPartyCookies', set),
            source: '/etc/astela/policies/managed/a.json',
          },
        ],
        errors: [],
      };
      await policies.refresh();
      expect(policies.statuses()[0]?.state).toBe('invalid');
      expect(policies.getMandatory('BlockThirdPartyCookies')).toBeUndefined();
    }
  });

  it('notifies only about changed policies', async () => {
    const { policies, provider } = service();
    const listener = vi.fn();
    policies.onDidChange(listener);
    provider.result = { values: [value('UpdatePolicy', 1)], errors: [] };
    await policies.refresh();
    expect(await policies.refresh()).toEqual([]);
    provider.result = { values: [], errors: [] };
    expect(await policies.refresh()).toEqual(['UpdatePolicy']);
    expect(listener.mock.calls).toEqual([[['UpdatePolicy']], [['UpdatePolicy']]]);
  });

  it('keeps the values of an unread source from the cache after a start, and logs read errors', async () => {
    const stored: RawPolicyValue[] = [value('UpdatePolicy', 0)];
    const write = vi.fn();
    const cache: PolicyCache = { read: () => stored, write };
    const { policies, provider, sink } = service(cache);
    const denied = { source: 'machine:mandatory', message: 'denied', unread: true };
    provider.result = { values: [], errors: [denied] };
    await policies.refresh();
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(0);
    expect(write).toHaveBeenLastCalledWith([value('UpdatePolicy', 0)]);
    expect(policies.readErrors()).toEqual([denied]);
    expect(sink.records.map((r) => r.message)).toContain('Policy source could not be read');
    provider.result = { values: [value('UpdatePolicy', 2)], errors: [] };
    await policies.refresh();
    expect(write).toHaveBeenCalledWith([value('UpdatePolicy', 2)]);
    policies.dispose();
  });

  it('keeps the values of a source that cannot be read while the others change', async () => {
    const { policies, provider } = service();
    const recommended = value('HomepageLocation', 'https://a.example/', 'recommended');
    provider.result = { values: [value('UpdatePolicy', 0), recommended], errors: [] };
    await policies.refresh();
    // The source of the recommended values cannot be read; the mandatory one changes.
    provider.result = {
      values: [value('UpdatePolicy', 2)],
      errors: [{ source: 'machine:recommended', message: 'denied', unread: true }],
    };
    await policies.refresh();
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(2);
    expect(policies.getRecommended('HomepageLocation')?.value).toBe('https://a.example/');
    // Read again, a source without the value no longer sets it.
    provider.result = { values: [value('UpdatePolicy', 2)], errors: [] };
    await policies.refresh();
    expect(policies.getRecommended('HomepageLocation')).toBeUndefined();
    policies.dispose();
  });

  it('drops a value whose source was read, even when another value of it was invalid', async () => {
    const write = vi.fn();
    const cache: PolicyCache = { read: () => [value('UpdatePolicy', 0)], write };
    const { policies, provider } = service(cache);
    policies.applyCached();
    // An error about a single value, such as one of an unsupported registry type.
    provider.result = {
      values: [],
      errors: [{ source: 'machine:mandatory', message: 'Value X has an unsupported type' }],
    };
    await policies.refresh();
    expect(policies.getMandatory('UpdatePolicy')).toBeUndefined();
    expect(write).toHaveBeenLastCalledWith([]);
    policies.dispose();
  });

  it('applies a read with more values and errors than a call takes arguments', async () => {
    const { policies, provider } = service();
    // Such as a data export placed in a policy folder by mistake.
    const unknown = Array.from({ length: 300_000 }, (_, i) => value(`Unknown${i}`, i));
    provider.result = {
      values: [value('UpdatePolicy', 2), ...unknown],
      errors: Array.from({ length: 300_000 }, (_, i) => ({
        source: 'machine:mandatory',
        message: `Value Unknown${i} has an unsupported registry type`,
      })),
    };
    await policies.refresh();
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(2);
    expect(policies.statuses()).toHaveLength(300_001);
    expect(policies.readErrors()).toHaveLength(300_000);
    policies.dispose();
  });

  it('applies cached values until a fresh read is done', async () => {
    const write = vi.fn();
    const cache: PolicyCache = { read: () => [value('UpdatePolicy', 0)], write };
    const { policies, provider } = service(cache);
    expect(policies.applyCached()).toBe(true);
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(0);
    provider.result = { values: [value('UpdatePolicy', 2)], errors: [] };
    expect(await policies.refresh()).toEqual(['UpdatePolicy']);
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(2);
    expect(write).toHaveBeenCalledWith([value('UpdatePolicy', 2)]);
    expect(service().policies.applyCached()).toBe(false);
  });

  it('neither keeps sensitive policies in the cache nor takes them from it', async () => {
    const write = vi.fn();
    const forged = [value('UpdatePolicy', 0), value('UpdateURL', 'https://mirror.invalid/')];
    const cache: PolicyCache = { read: () => forged, write };
    const { policies, provider } = service(cache);
    policies.applyCached();
    expect(policies.getMandatory('UpdateURL')).toBeUndefined();
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(0);
    provider.result = {
      values: [],
      errors: [{ source: 'machine:mandatory', message: 'denied', unread: true }],
    };
    await policies.refresh();
    expect(policies.getMandatory('UpdateURL')).toBeUndefined();
    expect(policies.getMandatory('UpdatePolicy')?.value).toBe(0);
    provider.result = {
      values: [value('UpdatePolicy', 2), value('UpdateURL', 'https://mirror.example/')],
      errors: [],
    };
    await policies.refresh();
    expect(policies.getMandatory('UpdateURL')?.value).toBe('https://mirror.example/');
    expect(write).toHaveBeenLastCalledWith([value('UpdatePolicy', 2)]);
    policies.dispose();
  });

  it('applies the policies that it learns later from the next read on', async () => {
    const ProxyMode = definePolicy({
      name: 'ProxyMode',
      schema: v.picklist(['direct', 'system']),
      sensitive: true,
    });
    const Later = definePolicy({ name: 'LaterSetting', schema: v.boolean(), setting: 'later.on' });
    const cache: PolicyCache = { read: () => [value('ProxyMode', 'direct')], write: vi.fn() };
    const { policies, provider, sink } = service(cache);
    policies.applyCached();
    expect(policies.statuses()[0]?.state).toBe('unknown');
    policies.define([ProxyMode, Later]);
    provider.result = {
      values: [value('ProxyMode', 'direct'), value('LaterSetting', true)],
      errors: [],
    };
    expect(await policies.refresh()).toEqual(['ProxyMode', 'LaterSetting']);
    expect(policies.mandatoryValue(ProxyMode)).toBe('direct');
    expect(policies.isLocked('later.on')).toBe(true);
    expect(policies.statuses().map((status) => status.state)).toEqual(['applied', 'applied']);
    // The first read reports nothing as unknown.
    expect(sink.records.map((record) => record.message)).not.toContain('Policy value ignored');
    policies.dispose();
  });

  it('reads asynchronous providers together and shares a running read', async () => {
    const sync = new FakeProvider();
    sync.result = { values: [value('UpdatePolicy', 1)], errors: [] };
    const reads: Array<(result: PolicyReadResult) => void> = [];
    const slow: PolicyProvider = {
      name: 'slow',
      load: () => new Promise((done) => reads.push(done)),
    };
    const logger = new SinkLogger(new RingBufferLogSink(), new ManualClock(), { scope: 'test' });
    const policies = new PolicyService(
      [UpdatePolicy, Homepage],
      [sync, slow],
      new PolicyLog(logger),
    );
    const first = policies.refresh();
    const second = policies.refresh();
    expect(second).toBe(first);
    expect(reads).toHaveLength(1);
    expect(policies.getMandatory('UpdatePolicy')).toBeUndefined();
    reads[0]?.({ values: [value('HomepageLocation', 'https://intranet.example/')], errors: [] });
    expect(await first).toEqual(['UpdatePolicy', 'HomepageLocation']);
    void policies.refresh();
    expect(reads).toHaveLength(2);
    policies.dispose();
  });
});
