import * as v from 'valibot';
import { definePolicy } from '../policy/policy.ts';

/**
 * Lets administrators keep users from making the browser their default browser: `false`
 * hides the setting, as in other browsers. Every start knows it, while what decides whether
 * an installation can become the default loads with the pages that ask.
 */
export const DefaultBrowserSettingEnabled = definePolicy({
  name: 'DefaultBrowserSettingEnabled',
  schema: v.boolean(),
});
