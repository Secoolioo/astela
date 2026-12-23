import { mkdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ProfileDatabase } from '../platform/data/profile-db.ts';
import { answer, type DataRequest, type VaultApi } from '../platform/data/data-protocol.ts';
import { VaultDatabase } from '../platform/data/vault-db.ts';
import { BrowserImporter } from '../platform/import/browser-import.ts';

/**
 * Entry of the data service, a utility process that owns `profile.db`. The browser process
 * starts it with the first data access and talks to it through messages.
 */
const path = process.argv.at(-1) ?? ':memory:';
const db = new ProfileDatabase(path);
// Copies of other browsers' databases live next to the profile while an import reads them;
// whatever an import that was cut short left there goes at the next start.
const temp = path === ':memory:' ? tmpdir() : join(dirname(path), 'import-temp');
if (temp !== tmpdir()) {
  rmSync(temp, { recursive: true, force: true });
  // Only the user may enter it, as the other folders of the browser in the profile.
  mkdirSync(temp, { recursive: true, mode: 0o700 });
}
const importer = new BrowserImporter(db, {
  platform: process.platform,
  home: homedir(),
  appData: process.env['APPDATA'],
  localAppData: process.env['LOCALAPPDATA'],
  configHome: process.env['XDG_CONFIG_HOME'],
  temp,
});
// The vault opens with the first password call, so a profile that never saves a password
// never gets a `vault.db`. It lies next to `profile.db`.
let vaultDb: VaultDatabase | undefined;
const vaultFile = path === ':memory:' ? ':memory:' : join(dirname(path), 'vault.db');
const opened = (): VaultDatabase => (vaultDb ??= new VaultDatabase(vaultFile));
const vault: VaultApi = {
  vaultKey: () => opened().vaultKey(),
  vaultStoreKey: (wrapped, replace) => opened().vaultStoreKey(wrapped, replace),
  vaultRows: () => opened().vaultRows(),
  vaultPut: (rows) => opened().vaultPut(rows),
  vaultRemove: (ids) => opened().vaultRemove(ids),
};
const port = process.parentPort;
port.on('message', ({ data }: { data: DataRequest }) => {
  port.postMessage(answer(db, importer, data, vault));
});
process.on('exit', () => {
  db.close();
  vaultDb?.close();
});
