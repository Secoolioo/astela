import { describe, expect, it } from 'vitest';
import type { PolicyDefinition } from '../../domain/policy/policy.ts';
import type { PolicyService } from '../../domain/policy/policy-service.ts';
import { switchesOffByPolicy } from '../start-policies.ts';

/** Policies whose mandatory values are the given ones. */
function policies(values: Record<string, unknown>): PolicyService {
  const mandatoryValue = (definition: PolicyDefinition<unknown>): unknown =>
    values[definition.name];
  return { mandatoryValue } as unknown as PolicyService;
}

describe('switchesOffByPolicy', () => {
  it('turns off remote debugging with the developer tools, and accepting every certificate', () => {
    expect(switchesOffByPolicy(policies({ DeveloperToolsAvailability: 2 }), false)).toEqual([
      'remote-debugging-port',
      'remote-debugging-pipe',
    ]);
    expect(switchesOffByPolicy(policies({ SSLErrorOverrideAllowed: false }), false)).toEqual([
      'ignore-certificate-errors',
      'ignore-certificate-errors-spki-list',
    ]);
    expect(
      switchesOffByPolicy(
        policies({ DeveloperToolsAvailability: 1, SSLErrorOverrideAllowed: true }),
        false,
      ),
    ).toEqual([]);
  });

  it('leaves the switches to a process whose Node inspector is open', () => {
    const off = policies({ DeveloperToolsAvailability: 2, SSLErrorOverrideAllowed: false });
    expect(switchesOffByPolicy(off, true)).toEqual([]);
  });
});
