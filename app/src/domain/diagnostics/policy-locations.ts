import type { DiagnosticsFolder } from '../../shared/ipc/diagnostics-contracts.ts';

/** The names that decide where the policies of a product are kept. */
export interface PolicyNames {
  /** Display name, such as `Astela`, which names the registry key. */
  readonly productName: string;
  /** Lowercase name, such as `astela`, which names the folder on Linux. */
  readonly slug: string;
  /** The application id, which names the property list on macOS. */
  readonly appId: string;
}

/**
 * The places where the browser reads policies on a system, as the policy providers
 * (`platform/policy/`) read them: the registry keys of the machine and of the user on
 * Windows, the files of the managed preferences of the machine and of the user on macOS, and
 * the two folders of the files on Linux.
 * @param names - The names of the product.
 * @param platform - `process.platform`.
 * @param user - The name of the account, for the managed preferences of the user on macOS.
 */
export function policyLocations(
  names: PolicyNames,
  platform: string,
  user: string,
): DiagnosticsFolder[] {
  const paths =
    platform === 'win32'
      ? [
          `HKLM\\SOFTWARE\\Policies\\${names.productName}`,
          `HKCU\\SOFTWARE\\Policies\\${names.productName}`,
        ]
      : platform === 'darwin'
        ? [
            `/Library/Managed Preferences/${names.appId}.plist`,
            `/Library/Managed Preferences/${user}/${names.appId}.plist`,
          ]
        : [`/etc/${names.slug}/policies/managed`, `/etc/${names.slug}/policies/recommended`];
  return paths.map((path) => ({ kind: 'policy', path }));
}
