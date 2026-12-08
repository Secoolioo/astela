import * as v from 'valibot';
import type { Disposable } from '../../shared/disposable.ts';
import { token, type Token } from '../../kernel/di/token.ts';
import { Emitter, type Event } from '../../kernel/events/emitter.ts';
import type {
  PolicyDefinition,
  PolicyLevel,
  PolicyProvider,
  PolicyReadError,
  PolicyReadResult,
  PolicyScope,
  RawPolicyValue,
} from './policy.ts';

/** Outcome for one policy value, as listed on the diagnostics page. */
export type PolicyState =
  | 'applied'
  | 'overridden'
  | 'invalid'
  | 'unknown'
  | 'not-allowed-as-recommended'
  | 'sensitive-requires-machine';

/** One policy value with the reason it was or was not applied. */
export interface PolicyStatus {
  readonly name: string;
  readonly value: unknown;
  readonly level: PolicyLevel;
  readonly scope: PolicyScope;
  readonly source: string;
  readonly state: PolicyState;
  /** Explanation for states other than `applied`. */
  readonly message?: string;
}

/** An applied policy value. */
export interface EffectivePolicy {
  readonly value: unknown;
  readonly scope: PolicyScope;
  readonly source: string;
}

/** Stores the last known raw values, used when a provider cannot be read at startup. */
export interface PolicyCache {
  /** Returns the cached values, or `undefined` when there is no usable cache. */
  read(): readonly RawPolicyValue[] | undefined;
  /**
   * Replaces the cached values.
   * @param values - The values just read from the providers.
   */
  write(values: readonly RawPolicyValue[]): void;
}

/**
 * Receives the outcome of every read of the policies, such as the log of what does not apply
 * (`policy-log.ts`), which loads apart from the policy service.
 */
export interface PolicyReporter {
  /**
   * Called after each read, with what the read found.
   * @param statuses - Every value of the read with its state, in the order of precedence.
   * @param errors - The sources that could not be read.
   */
  report(statuses: readonly PolicyStatus[], errors: readonly PolicyReadError[]): void;
}

/** Token for the {@link PolicyService}. */
export const PolicyServiceToken: Token<PolicyService> = token<PolicyService>('PolicyService');

/**
 * Merges the values of all policy providers, validates them against the policy
 * definitions and answers which value applies and whether a setting is locked.
 *
 * Precedence: mandatory before recommended, and within a level machine before user.
 * Sensitive policies are only applied from machine-wide mandatory sources. Values that do not
 * apply are ignored, never guessed; {@link PolicyService.statuses} lists them, and the
 * {@link PolicyReporter} hears of them after every read.
 */
export class PolicyService implements Disposable {
  private readonly definitions = new Map<string, PolicyDefinition<unknown>>();
  private readonly bySetting = new Map<string, PolicyDefinition<unknown>>();
  private readonly providers: readonly PolicyProvider[];
  private readonly cache: PolicyCache | undefined;
  private readonly reporter: PolicyReporter;
  private readonly changeEmitter = new Emitter<readonly string[]>();
  private mandatory = new Map<string, EffectivePolicy>();
  private recommended = new Map<string, EffectivePolicy>();
  private statusList: readonly PolicyStatus[] = [];
  private errorList: readonly PolicyReadError[] = [];
  /** The values of the last read, with those that unread sources kept. */
  private lastRead: readonly RawPolicyValue[] | undefined;
  private reading: Promise<readonly string[]> | undefined;

  /** Fires with the names of policies whose effective value or ignored values changed. */
  readonly onDidChange: Event<readonly string[]> = this.changeEmitter.event;

  /**
   * @param definitions - All known policies, including setting policies.
   * @param providers - Sources for the current platform.
   * @param reporter - Receives what every read found, for the log of the values that do not
   *   apply and the sources that could not be read.
   * @param cache - Optional fallback for providers that fail at startup.
   */
  constructor(
    definitions: readonly PolicyDefinition<unknown>[],
    providers: readonly PolicyProvider[],
    reporter: PolicyReporter,
    cache?: PolicyCache,
  ) {
    this.define(definitions);
    this.providers = providers;
    this.reporter = reporter;
    this.cache = cache;
  }

  /**
   * Adds policies whose definitions load apart from the service, such as those of the network
   * (`main/network-policies.ts`). Their values apply from the next read of the sources on, so
   * the browser adds them before its first read.
   * @param definitions - The policies.
   */
  define(definitions: readonly PolicyDefinition<unknown>[]): void {
    for (const definition of definitions) {
      this.definitions.set(definition.name, definition);
      if (definition.setting !== undefined) {
        this.bySetting.set(definition.setting, definition);
      }
    }
  }

  /**
   * Reads all providers and applies the result. Calls made while a read is running share it.
   * @returns The names of policies whose effective value or ignored values changed.
   */
  refresh(): Promise<readonly string[]> {
    this.reading ??= Promise.all(this.providers.map((provider) => provider.load()))
      .then((results) => this.merge(results))
      .finally(() => {
        this.reading = undefined;
      });
    return this.reading;
  }

  /**
   * Applies the last known policies from the cache, for the time until fresh values have
   * been read.
   * @returns Whether the cache held a state; without one, nothing changes.
   */
  applyCached(): boolean {
    const cached = this.cache?.read();
    if (cached === undefined) {
      return false;
    }
    this.apply(this.cacheable(cached));
    return true;
  }

  /**
   * The values that the cache keeps and gives back: not those of sensitive policies, such as
   * the proxy or the address of updates, as the cache is a file of the profile that the user
   * can change, and these policies hold only from a source of the machine.
   * @param values - Values read from the sources or from the cache.
   */
  private cacheable(values: readonly RawPolicyValue[]): readonly RawPolicyValue[] {
    return values.filter((value) => this.definitions.get(value.name)?.sensitive !== true);
  }

  private merge(results: readonly PolicyReadResult[]): readonly string[] {
    // Not as the arguments of a call, which a source with a few hundred thousand values, such as
    // an export placed in a policy folder by mistake, would overflow.
    const values = results.flatMap((result) => result.values);
    const errors = results.flatMap((result) => result.errors);
    // A source that could not be read keeps the values that it had: those of the last read or,
    // before the first read since the start, those of the cache, which survive a restart. A
    // value that a source read now takes the place of a kept one, also a value of an earlier file
    // of the same Linux folder, as Chrome reads the folder without the file that it cannot read.
    const unread = errors.filter((error) => error.unread === true).map((error) => error.source);
    const before =
      unread.length === 0 ? [] : (this.lastRead ?? this.cacheable(this.cache?.read() ?? []));
    const kept = before.filter(
      (value) =>
        unread.some((source) => isWithin(value.source, source)) &&
        !values.some((read) => sameSetting(read, value)),
    );
    const raw = [...values, ...kept];
    this.lastRead = raw;
    this.cache?.write(this.cacheable(raw));
    this.errorList = errors;
    const changed = this.apply(raw);
    this.reporter.report(this.statusList, errors);
    return changed;
  }

  /**
   * The value that a mandatory policy forces, if any.
   * @param name - Policy name.
   */
  getMandatory(name: string): EffectivePolicy | undefined {
    return this.mandatory.get(name);
  }

  /**
   * The value that a mandatory policy forces, typed by its definition.
   * @param definition - The policy, as registered with this service.
   */
  mandatoryValue<T>(definition: PolicyDefinition<T>): T | undefined {
    if (this.definitions.get(definition.name) !== definition) {
      throw new Error(`Policy ${definition.name} is not registered`);
    }
    const value = this.mandatory.get(definition.name)?.value;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated against this definition when read
    return value as T | undefined;
  }

  /**
   * The recommended default from policy, if any.
   * @param name - Policy name.
   */
  getRecommended(name: string): EffectivePolicy | undefined {
    return this.recommended.get(name);
  }

  /**
   * The policy that belongs to a setting.
   * @param settingKey - A setting key.
   */
  definitionForSetting(settingKey: string): PolicyDefinition<unknown> | undefined {
    return this.bySetting.get(settingKey);
  }

  /**
   * Tells whether a mandatory policy locks a setting.
   * @param settingKey - A setting key.
   */
  isLocked(settingKey: string): boolean {
    const definition = this.bySetting.get(settingKey);
    return definition !== undefined && this.mandatory.has(definition.name);
  }

  /**
   * Tells whether a policy is sensitive, so that its value stays out of what people copy.
   * @param name - Policy name.
   */
  isSensitive(name: string): boolean {
    return this.definitions.get(name)?.sensitive === true;
  }

  /** Every value read in the last refresh, with its state. */
  statuses(): readonly PolicyStatus[] {
    return this.statusList;
  }

  /** Problems from the last refresh. */
  readErrors(): readonly PolicyReadError[] {
    return this.errorList;
  }

  /** Removes all listeners. */
  dispose(): void {
    this.changeEmitter.dispose();
  }

  private apply(raw: readonly RawPolicyValue[]): readonly string[] {
    const statuses: PolicyStatus[] = [];
    const mandatory = new Map<string, EffectivePolicy>();
    const recommended = new Map<string, EffectivePolicy>();
    for (const item of raw.toSorted((a, b) => rank(a) - rank(b))) {
      const definition = this.definitions.get(item.name);
      const reject = (state: PolicyState, message: string): void => {
        statuses.push({ ...item, state, message });
      };
      if (definition === undefined) {
        reject('unknown', 'This browser version does not know this policy');
        continue;
      }
      if (item.level === 'recommended' && definition.recommended !== true) {
        reject('not-allowed-as-recommended', 'This policy can only be set as mandatory');
        continue;
      }
      if (
        definition.sensitive === true &&
        (item.scope !== 'machine' || item.level !== 'mandatory')
      ) {
        reject('sensitive-requires-machine', 'Only machine-wide mandatory policies may set this');
        continue;
      }
      let parsed = v.safeParse(definition.schema, item.value);
      if (!parsed.success && fromRegistry(item) && (item.value === 0 || item.value === 1)) {
        // The Windows registry stores booleans as DWORD 0 or 1; a file of JSON or a property
        // list has true and false, as Chrome expects there.
        const asBoolean = v.safeParse(definition.schema, item.value === 1);
        if (asBoolean.success) {
          parsed = asBoolean;
        }
      }
      if (!parsed.success) {
        reject('invalid', parsed.issues[0].message);
        continue;
      }
      const target = item.level === 'mandatory' ? mandatory : recommended;
      // A recommended value applies only while no mandatory value of the policy does.
      if (target.has(item.name) || mandatory.has(item.name)) {
        reject('overridden', 'A value with higher precedence applies');
        continue;
      }
      target.set(item.name, { value: parsed.output, scope: item.scope, source: item.source });
      // The status keeps the value that the organization set, not what the browser makes of it.
      statuses.push({ ...item, state: 'applied' });
    }
    const before = this.snapshot();
    this.mandatory = mandatory;
    this.recommended = recommended;
    this.statusList = statuses;
    const after = this.snapshot();
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
      (name) => before.get(name) !== after.get(name),
    );
    if (changed.length > 0) {
      this.changeEmitter.fire(changed);
    }
    return changed;
  }

  /**
   * Serialized values per policy name, for change detection: the values that apply and those
   * that do not, so that a value that turns invalid is a change even when the default stays.
   */
  private snapshot(): Map<string, string> {
    const snapshot = new Map<string, string>();
    for (const status of this.statusList) {
      if (status.state !== 'overridden') {
        snapshot.set(status.name, (snapshot.get(status.name) ?? '') + JSON.stringify(status));
      }
    }
    return snapshot;
  }
}

/** Whether a value comes from the Windows registry, whose sources start with its hive. */
function fromRegistry(value: RawPolicyValue): boolean {
  return /^HK(?:LM|CU)\\/.test(value.source);
}

/** Sort key for precedence: mandatory before recommended, machine before user. */
function rank(value: RawPolicyValue): number {
  return (value.level === 'mandatory' ? 0 : 2) + (value.scope === 'machine' ? 0 : 1);
}

/**
 * Whether a value comes from a source or from a place inside it, such as a key of the hive
 * `HKLM` or a file of a folder.
 */
function isWithin(valueSource: string, source: string): boolean {
  return (
    valueSource === source ||
    valueSource.startsWith(`${source}\\`) ||
    valueSource.startsWith(`${source}/`)
  );
}

/** Whether two values set the same policy at the same level and scope. */
function sameSetting(a: RawPolicyValue, b: RawPolicyValue): boolean {
  return a.name === b.name && a.level === b.level && a.scope === b.scope;
}
