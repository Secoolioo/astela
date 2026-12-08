import type { PolicyDefinition } from '../domain/policy/policy.ts';
import type { PolicyService } from '../domain/policy/policy-service.ts';
import { settingPolicies } from '../domain/settings/settings-service.ts';
import { updatePolicies } from '../domain/updates/update-policies.ts';
import { SetupGuideEnabled } from '../domain/setup/setup-guide.ts';
import { ImportEnabled } from '../domain/import/import.ts';
import { SSLErrorOverrideAllowed } from '../domain/certificates/certificates.ts';
import { DeveloperToolsAvailability } from '../domain/page-tools/page-tools.ts';
import { PrivateModeAvailability } from '../domain/windows/private-windows.ts';
import { DefaultBrowserSettingEnabled } from '../domain/default-browser/default-browser-policy.ts';
import { coreSettings } from './core-settings.ts';

/**
 * The policies that the policy service knows from the start of the browser: one for each
 * setting that declares a policy, and the standalone ones. The policies of the network load
 * apart and join them before the first read (`network-policies.ts`); `allPolicies` in
 * `policy-definitions.ts` lists both.
 */
export const startPolicies: readonly PolicyDefinition<unknown>[] = [
  ...settingPolicies(coreSettings),
  ...updatePolicies,
  SetupGuideEnabled,
  ImportEnabled,
  SSLErrorOverrideAllowed,
  DeveloperToolsAvailability,
  PrivateModeAvailability,
  DefaultBrowserSettingEnabled,
];

/**
 * The switches of the command line that the policies turn off, as they would go round them:
 * remote debugging once the developer tools are off, and accepting every certificate once
 * nobody may continue past a certificate warning. A process whose Node inspector is open
 * keeps them, as whoever opened it controls the process anyway; only test builds let it open.
 * @param policies - The policies that apply.
 * @param inspected - Whether the Node inspector of the process is open.
 */
export function switchesOffByPolicy(policies: PolicyService, inspected: boolean): string[] {
  if (inspected) return [];
  return [
    ...(policies.mandatoryValue(DeveloperToolsAvailability) === 2
      ? ['remote-debugging-port', 'remote-debugging-pipe']
      : []),
    ...(policies.mandatoryValue(SSLErrorOverrideAllowed) === false
      ? ['ignore-certificate-errors', 'ignore-certificate-errors-spki-list']
      : []),
  ];
}
