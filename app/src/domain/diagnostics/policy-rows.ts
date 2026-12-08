import type { PolicyReadError } from '../policy/policy.ts';
import type { PolicyStatus } from '../policy/policy-service.ts';
import type {
  DiagnosticsPolicies,
  DiagnosticsPolicy,
} from '../../shared/ipc/diagnostics-contracts.ts';
import { redactAddresses } from './redact.ts';

/** The longest value that the page shows; a longer one ends with an ellipsis. */
const longestValue = 200;

/**
 * The rows of the policy table: every value that a source holds, by policy name, with what
 * became of it. On Linux, the files of a folder are merged before their values reach the policy
 * service, so a value that a later file of the folder overrides has no row. The value of a
 * sensitive policy, such as the proxy or the address of updates, never goes into a row, nor
 * does a message that could quote it, and neither does the value of a policy that this version
 * does not know, as it can be sensitive for the version that does.
 * @param statuses - Every value of the last read.
 * @param isSensitive - Whether a policy is sensitive.
 */
export function policyRows(
  statuses: readonly PolicyStatus[],
  isSensitive: (name: string) => boolean,
): DiagnosticsPolicy[] {
  return statuses
    .map((status): DiagnosticsPolicy => {
      const hidden = status.state === 'unknown' || isSensitive(status.name);
      return {
        name: status.name,
        hidden,
        ...(hidden ? {} : { value: shorten(JSON.stringify(status.value) ?? '') }),
        source: status.source,
        level: status.level,
        scope: status.scope,
        state: status.state,
        // The reason of an invalid value quotes it, so a hidden one gets none.
        ...(status.message === undefined || (hidden && status.state === 'invalid')
          ? {}
          : { message: status.message }),
      };
    })
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The policies for the page: the rows, and the sources that could not be read, with their
 * messages without any web address.
 * @param statuses - Every value of the last read.
 * @param errors - The sources that could not be read.
 * @param isSensitive - Whether a policy is sensitive.
 */
export function policiesOf(
  statuses: readonly PolicyStatus[],
  errors: readonly PolicyReadError[],
  isSensitive: (name: string) => boolean,
): DiagnosticsPolicies {
  return {
    rows: policyRows(statuses, isSensitive),
    problems: errors.map(({ source, message }) => ({
      source,
      message: shorten(redactAddresses(message)),
    })),
  };
}

function shorten(text: string): string {
  return text.length > longestValue ? `${text.slice(0, longestValue)}…` : text;
}
