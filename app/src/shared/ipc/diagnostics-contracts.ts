import * as v from 'valibot';
import { defineRequest } from './contract.ts';

/**
 * The version of the browser, of what it runs on, and of the system, with the update channel
 * (`stable` or `beta`), the way it was installed (such as `msi` or `deb`) and the version of
 * the operating system as the system reports it.
 */
export const DiagnosticsVersion = v.strictObject({
  app: v.string(),
  electron: v.string(),
  chromium: v.string(),
  node: v.string(),
  v8: v.string(),
  channel: v.string(),
  installType: v.string(),
  platform: v.string(),
  arch: v.string(),
  osVersion: v.string(),
});

/** The version of the browser, of what it runs on, and of the system. */
export type DiagnosticsVersion = v.InferOutput<typeof DiagnosticsVersion>;

/** A folder, file or registry key that the browser keeps data in or reads policies from. */
export const DiagnosticsFolder = v.strictObject({
  kind: v.picklist(['profile', 'logs', 'policy']),
  path: v.string(),
});

/** A folder, file or registry key that the browser keeps data in or reads policies from. */
export type DiagnosticsFolder = v.InferOutput<typeof DiagnosticsFolder>;

/** The states of one policy value, as the policy service words them. */
export const policyStates = [
  'applied',
  'overridden',
  'invalid',
  'unknown',
  'not-allowed-as-recommended',
  'sensitive-requires-machine',
] as const;

/**
 * One policy value that a source holds, with what became of it: its value as shortened JSON,
 * which is left out when `hidden` says that the policy is sensitive or unknown, and the reason
 * in English that it does not apply, which never quotes a hidden value.
 */
export const DiagnosticsPolicy = v.strictObject({
  name: v.string(),
  value: v.optional(v.string()),
  hidden: v.boolean(),
  source: v.string(),
  level: v.picklist(['mandatory', 'recommended']),
  scope: v.picklist(['machine', 'user']),
  state: v.picklist(policyStates),
  message: v.optional(v.string()),
});

/** One policy value that a source holds, with what became of it. */
export type DiagnosticsPolicy = v.InferOutput<typeof DiagnosticsPolicy>;

/** The policies of the last read, and the sources that could not be read. */
export const DiagnosticsPolicies = v.strictObject({
  rows: v.array(DiagnosticsPolicy),
  problems: v.array(v.strictObject({ source: v.string(), message: v.string() })),
});

/** The policies of the last read, and the sources that could not be read. */
export type DiagnosticsPolicies = v.InferOutput<typeof DiagnosticsPolicies>;

/**
 * What the updater does, and where it looks for updates. The state is `starting` while the
 * updater has not started yet; the reason tells why it is `disabled`; `lastCheckAt` is the time
 * in milliseconds when the last check ended, which only the states `idle` and `failed` carry,
 * so an `idle` state without it has not checked yet; `feed` is missing when `customFeed` says
 * that the policy `UpdateURL` points to a server of the organization, whose address stays hidden.
 */
export const DiagnosticsUpdates = v.strictObject({
  state: v.picklist(['starting', 'disabled', 'idle', 'checking', 'downloading', 'ready', 'failed']),
  reason: v.optional(v.picklist(['policy', 'install-type', 'no-keys'])),
  version: v.optional(v.string()),
  percent: v.optional(v.number()),
  message: v.optional(v.string()),
  lastCheckAt: v.optional(v.number()),
  channel: v.string(),
  feed: v.optional(v.string()),
  customFeed: v.boolean(),
});

/** What the updater does, and where it looks for updates. */
export type DiagnosticsUpdates = v.InferOutput<typeof DiagnosticsUpdates>;

/** Everything the diagnostics page shows. */
export const DiagnosticsSnapshot = v.strictObject({
  version: DiagnosticsVersion,
  folders: v.array(DiagnosticsFolder),
  policies: DiagnosticsPolicies,
  updates: DiagnosticsUpdates,
});

/** Everything the diagnostics page shows. */
export type DiagnosticsSnapshot = v.InferOutput<typeof DiagnosticsSnapshot>;

/** Reads everything the page shows. */
export const ReadDiagnostics = defineRequest({
  channel: 'diagnostics.read',
  request: v.strictObject({}),
  response: DiagnosticsSnapshot,
  capability: 'page:diagnostics',
});

/** Reads the state of the updater again; the page asks while it is open. */
export const ReadDiagnosticsUpdates = defineRequest({
  channel: 'diagnostics.updates',
  request: v.strictObject({}),
  response: DiagnosticsUpdates,
  capability: 'page:diagnostics',
});

/** Reads the policies from their sources again and answers with what it found. */
export const ReloadDiagnosticsPolicies = defineRequest({
  channel: 'diagnostics.reloadPolicies',
  request: v.strictObject({}),
  response: DiagnosticsPolicies,
  capability: 'page:diagnostics',
  ratePerSecond: 2,
});

/** Copies the redacted report of the page as text to the clipboard. */
export const CopyDiagnostics = defineRequest({
  channel: 'diagnostics.copy',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'page:diagnostics',
  ratePerSecond: 5,
});
