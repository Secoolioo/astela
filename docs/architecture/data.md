# Data storage and migrations

> **Status:** partly implemented. Settings, logs, and the history, bookmarks and list of downloads of the data service are stored as described, and the session in a simpler form; the rest of this page is design. See [implementation status](#implementation-status).

Astela keeps all user data local, in a small number of well-defined stores. Updates must never destroy data: every store has its own schema version, every migration is preceded by a snapshot, and an older app version never writes data it does not understand. The decision record is ADR 0009 (storage with node:sqlite); see the [decision record index](../adr/README.md).

## Stores

| Data                                                           | Storage                                                               | Details                                                                                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings (user layer)                                          | `settings.json`                                                       | Carries `$schemaVersion`. Written atomically and debounced. Invalid keys are moved to `settings.rejected.json`; nothing is deleted.                                                    |
| Session                                                        | `session.json` with 3 rotating backups                                | Windows, workspaces, groups, tabs and navigation entries. Written 1 s after the last change (debounced) and on quit.                                                                   |
| History, bookmarks, downloads list, favicons, site permissions | `profile.db` (SQLite with WAL and FTS5) in the `data-service` process | Migrations through `PRAGMA user_version`. Before every migration, a snapshot is taken with `VACUUM INTO`.                                                                              |
| Passwords                                                      | `vault.db`                                                            | AES-256-GCM per entry. The data key is protected through the asynchronous `safeStorage` API; without a real key store, no passwords are saved (see [Password vault](#password-vault)). |
| Themes                                                         | `themes/*.theme.json`                                                 | Validated against the theme JSON Schema.                                                                                                                                               |
| Logs                                                           | `logs/*.log`                                                          | JSON Lines, rotating at 5 MB × 3 files, local only.                                                                                                                                    |
| Web data                                                       | Chromium partitions                                                   | `persist:default`, `persist:ws-<id>` for isolated workspaces, and in-memory partitions for private windows.                                                                            |

Notes on the stores:

- **Settings.** Only the user layer is stored in `settings.json`. Defaults come from the module manifests and policies come from the operating system (see [settings-policy-theme.md](settings-policy-theme.md)). Settings export and import will use JSON with version and schema checks; exports never contain secrets.
- **Web data.** Cookie encryption is enabled through an Electron fuse from the first release on (see [security.md](security.md)). Private windows use an in-memory partition and are designed to leave no history, download history or cookies behind after they close.
- **Logs.** Logs never leave the machine on their own. The diagnostics page is designed to export a redacted support bundle on request (see [enterprise.md](enterprise.md)).

## The data-service process

- `profile.db` belongs to `data-service`, a utility process that also handles full-text search, favicons and import. It starts lazily and talks to the browser process over a `MessagePort`.
- It uses `node:sqlite`, which is available without a flag in Node 24.22, the Node version in Electron 45 (as of October 2026). Because it is built in, no native module has to be rebuilt for each architecture or ABI. Its API is synchronous, but it runs in the utility process and therefore never blocks the browser's main thread.
- Domain code accesses the database through the `IDatabase` port (`exec`, `transaction`) and through repositories such as `HistoryRepository` and `BookmarkRepository`.
- Full-text search in the history is designed to answer in under 50 ms with 100,000 entries; this is one of the M1 acceptance criteria.

## Writing safely

- **Atomic writes.** JSON stores are written to a temporary file, flushed with `fsync` and then renamed over the previous file. A crash leaves either the old or the new version, never a partial file.
- **Debouncing.** Frequent changes are collected and written together instead of on every change.
- **Backups.** `session.json` keeps 3 rotating backups, so a damaged session file is designed to be replaced by the newest intact copy.
- **Nothing silently deleted.** Invalid settings keys are moved to `settings.rejected.json` instead of being dropped.
- **Transactions.** Database changes and migrations run inside transactions.
- **Private files.** The browser's own files in the profile are readable by the user alone (mode `0600`, folders `0700`), as Chromium's files next to them, on Linux and macOS: the session with its backup and the marker of a running browser, the settings, the policy cache, the logs, the folder of the new tab background with its image, `profile.db` with its write-ahead log and the copies before migrations, and the folder of the copies that an import reads. The browser makes them with these modes, and each save writes a new file. A mode applies only to a new file, so what an older version left readable by others, such as the rotated logs, an earlier background image or settings that have not changed since, loses the rights of others at the next start, once the first window has loaded (`app/src/main/profile-modes.ts`); the database, its files and every copy before a migration lose them when the data service opens it. The rights of the user stay as they are. The umask stays as it is, so downloads and the files that people save, such as exported settings and themes, keep the modes the system gives them, and so does the report of the self-test (`--smoke-test`), which its caller reads, in CI as another user than the browser that wrote it in a container.

## Password vault

The password vault is available from 0.1.0-beta.8 ([ADR 0072](../adr/0072-password-vault-with-a-key-from-the-system.md), which replaces the master password that this section planned for Linux):

- **Storage.** `vault.db` lies next to `profile.db` and belongs to the data service, which opens it with the first vault call (`app/src/platform/data/vault-db.ts`). It follows `profile.db`: numbered migrations, mode `0600` with its write-ahead log, a database of a newer version is refused, and `secure_delete` overwrites deleted rows. It holds the protected data key (`vault_key`) and one sealed row for each entry (`entries`), and nothing else; the data service never sees a secret.
- **Encryption.** The browser process seals the whole entry, its origin, user name, password, note and times, as JSON with AES-256-GCM under the data key, with a new random 12-byte initialization vector for every write and the row id as additional authenticated data (`app/src/platform/passwords/vault-crypto.ts`). A changed byte, a wrong key or a row that was moved does not open.
- **Data key.** A random 32-byte key, protected by the asynchronous `safeStorage` API (`encryptStringAsync` and `decryptStringAsync`; the synchronous API, slated for removal in Electron 46 as of October 2026, is never used). It is opened on first use and stays in the memory of the browser process; entries are opened on demand there and nowhere else (`app/src/main/passwords.ts`).
- **No key store, no passwords.** On Linux the backend must be `gnome_libsecret` or one of the `kwallet` ones; `basic_text` and `unknown` count as none. Without a key store, passwords are not saved and saved ones are not read, and the settings page says why. There is no master password in this release; it may come later, for Linux without a keyring and for Windows, where DPAPI does not protect against other apps of the same user (as of October 2026).
- **Interface.** `PasswordVault` offers `lookup` by origin, `save` (add or update by origin and user name), `markUsed`, `update`, `remove`, `importLogins` and `all` for the saved passwords in sign-in forms and the question to save ([ADR 0073](../adr/0073-saved-passwords-in-sign-in-forms-and-the-question-to-save.md)); writes from private windows and new passwords under a policy that forbids them are refused there. The settings page and the sign-in forms of web pages share one vault in the browser process (`app/src/main/password-vault.ts`).
- **CSV.** The import reads the files of Chrome and the browsers like it, Firefox and Safari by their column names, and the export writes Chrome's columns (`app/src/platform/passwords/`); the settings page calls both, and its clear-data dialog can clear the vault by time range.

## Migrations

Updates never destroy data. Migrations follow these rules:

- **Schema version per data type.** Each data type has its own monotonic schema version, independent of the app version. `settings.json` carries `$schemaVersion`, and `profile.db` uses `PRAGMA user_version`.
- **Migration classes.** Migrations are classes of the shape `Migration { from, to, up(), verify() }`. The `MigrationRunner` is designed to run them in order inside a transaction. Modules keep their migrations in their `migrations/` folder (see [modules.md](modules.md)).
- **Snapshots first.** Before any migration, a snapshot of the store is taken; for `profile.db` this uses `VACUUM INTO`. Snapshots of the last 2 versions are kept.

```mermaid
flowchart TD
  OPEN["Open a store"] --> CHECK{"Stored schema version"}
  CHECK -->|same as the app| USE["Open normally"]
  CHECK -->|older| SNAP["Take a snapshot"]
  SNAP --> MIGRATE["Run up() and verify() in a transaction"]
  MIGRATE --> USE
  CHECK -->|newer than the app knows| OLDER["Use the matching snapshot, never write the unknown schema"]
```

### Older app, newer data

After a rollback, an older version can find data that a newer version has already migrated. The app is designed to detect this, use the matching snapshot and never open a schema it does not know for writing. When the boot guard rolls back a failed update, it is designed to also restore the snapshots taken before the migration (see [updates.md](updates.md)).

### Golden-profile tests

- Profiles from every published version are kept in the repository as test fixtures.
- CI will migrate each of them to the current version and verify the result.
- The profiles will be created by the release preparation step (`pnpm release:prepare`) in the release pull request that a maintainer authors, not by a workflow.
- The updater tests will additionally check that data is migrated after a real update (see [testing.md](testing.md)).

## Day-one validation of node:sqlite

Because the storage engine is hard to change later, `node:sqlite` was validated in a spike at the very start of M1, before the first walking-skeleton release. It passed on all six platforms; the [validation results](validation.md#storage-with-nodesqlite) list the measurements.

- **Platforms:** 3 operating systems × 2 architectures.
- **Checks:** importing `node:sqlite` inside the utility process, FTS5, WAL and `VACUUM INTO`.
- **Documented fallback:**
  - if `node:sqlite` does not pass, a prebuilt `better-sqlite3` takes its place;
  - if FTS5 is not available, full-text search uses FTS4.

Because all database access goes through the `IDatabase` port, either fallback is designed to stay a change inside the database adapter.

## Implementation status

Implemented in `app/src/platform/node/`:

- **Settings:** `settings.json` with `$schemaVersion` 1, written atomically (temporary file, flush, rename) and debounced, flushed on quit. Invalid values go to `settings.rejected.json`; a file that cannot be parsed is moved aside instead of overwritten.
- **Logs:** JSON Lines in `logs/`, rotating at 5 MB × 3 files. An error in the browser process that no code catches is logged there too, instead of the box in which Electron would show it, which would stop the browser from answering and quitting until it is closed; so is a promise of the browser process that fails without a handler, which would otherwise only warn on the console.
- **Web data:** the `persist:default` partition, and `persist:ws-<id>` for each workspace that keeps its cookies apart; cookies and storage of every one of them are flushed on quit. Site information deletes the cookies of one site and the storage of its page's origin in the partition of its window, and nothing else ([ADR 0059](../adr/0059-site-information-with-checked-certificates.md)).
- **Session:** `session.json` keeps the windows with their tabs (address, title, whether it is pinned, and the back and forward history), the active tab, where each window was and whether it was maximized or in full screen, the pairs of tabs that a window shows side by side in a split view with the share of the left side (`splits`, each pair read on its own; [ADR 0054](../adr/0054-split-view-with-two-tabs-side-by-side.md)), the group of tabs of each tab in a group, with its name, color and whether it is collapsed (`group`, read on its own; [ADR 0055](../adr/0055-tab-groups-and-workspaces-in-the-tab-model.md)), the workspace of each tab that is not in the default one (`workspace`), with the tabs written workspace by workspace and the active tab of each workspace that the window does not show marked (`current`), and the workspace that a window shows (`workspace`, left out for the default one), each read on its own, written atomically at most once a second while tabs change, at most once in 30 seconds while only titles of pages change, when another regular window becomes the one used last, when the last regular window closes, and on quit; the previous file stays as `session.json.bak` and is read when the current one is broken. A start that does not restore the session does not parse the file. The windows come in the order in which they were used, the window used last at the end, so it opens last and ends up in front. The next start restores the session when the setting `startup.page` is `restore`, the default: only the active tab of each window loads, with the other side of its split view, and the others when they are first shown. A split view comes back only while split view is on. After the last window closes, the session keeps that window. Neighbouring tabs that kept the same group form it again, with a new id, within their workspace. Each window comes back with the tabs of every workspace and shows the workspace that it showed; only its active tab loads, and the tabs of a workspace that is gone, or of every workspace while workspaces are off, come back in the default one. Popups that pages opened, private windows and the setup guide are never restored ([ADR 0053](../adr/0053-sleeping-tabs-and-an-exact-session.md)).
  - **History of each tab:** the views of the tab, from the oldest, each with its entries (address, title and Chromium's page state) and the entry that it shows, and the view that the tab shows (`history`). The session keeps 24 entries back and 24 forward of the current entry, counted across views, and only entries of the kind of their view: web pages in web views, and in the view of one of the browser's own pages only that page; the setup guide, `about:`, `data:` and `file:` addresses never stay. Addresses are at most 8,192 characters and titles 1,024. A history whose current entry is not the tab's address is dropped, and the tab comes back with its address alone.
  - **Page states:** Chromium's page state holds what a page needs to come back as it was, such as its scroll position and the values of its form fields, so form values reach the disk, as in Chromium; Chromium keeps no password field in it. The session keeps page states only as base64 text, at most 32 KiB per entry and 128 KiB per tab, from the current entry outward, and at most 4 MiB in the whole file: first the page states of entries that tabs do not show go, of tabs that are not active first, then those of what the tabs that are not active show. Open tabs give their history when their page changes, and the browser reads every page state anew before the last regular window closes and when it quits, so after a crash a page comes back where it was when it last changed. Clearing the whole history clears the back and forward lists of the tabs, also of a tab whose page still loads once that load ends, and of the session: `session.json` and `session.json.bak` are both written at once without them. Private windows are never saved.
  - **Sleeping tabs:** a tab that sleeps keeps its history in memory only, with at most 49 entries back and 49 forward, 512 KiB of page state per entry and 1 MiB per tab, and gives it to the session like a restored tab that was not shown yet. Its page and the renderer's memory are gone; the data of its site, such as cookies and storage, stays in the web session as for any closed page ([ADR 0053](../adr/0053-sleeping-tabs-and-an-exact-session.md)).
  - **After a crash:** while the browser runs, the empty file `session.json.running` lies next to the session, written once the first window's shell has loaded and removed after the last write of the session when the browser quits normally. When it is there at the start, the last run did not quit normally, as after a crash, a kill, or on Windows a sign-out or a forced shutdown, and the session comes back whatever `startup.page` says, unless a mandatory policy sets it. Starts that quit with `app.exit()`, such as the self-test of a package and a rollback of the boot guard, leave it too.
  - **Other versions:** the format stays at version 1: a field that a later version adds to a tab or a window is optional, and the browser reads each optional field on its own, so a broken one costs only itself and not its tab or window. Because version 1 ignores the fields it does not know, 0.1.0-beta.6 reads the session of 0.1.0-beta.7 with every tab and the active tab, such as after a rollback, and writes it back without the histories, full screen, split views, groups and workspaces, all tabs in one strip; the sessions of 0.1.0-beta.6 read as tabs with their address alone. A frozen copy of how 0.1.0-beta.6 reads the session checks this in the unit tests (`app/src/domain/__tests__/beta6-session.ts`).
- **Private windows:** keep nothing on disk. Their web pages use a session in memory, which is emptied after the last private window closed; they record no history and no zoom, keep the answers to permission questions in memory, and leave their downloads out of `profile.db` ([ADR 0041](../adr/0041-private-windows-with-a-session-in-memory.md)).

- **Data service:** `profile.db` belongs to the `data-service` utility process (`app/src/main/data-service.ts`), which the browser process starts with the first data access, such as the first web page, and talks to through messages (`app/src/platform/electron/data-service-client.ts`). `node:sqlite` runs there in WAL mode with foreign keys on; the browser process never touches SQLite. The schema (`app/src/platform/data/profile-db.ts`) has the history (`places` with an FTS5 index kept current by triggers), the bookmarks with the bookmarks bar and the other bookmarks as roots, and, from schema version 3, the list of downloads (`downloads`, the most recent thousand; [ADR 0039](../adr/0039-downloads-without-a-question-and-a-list-in-the-profile.md)). The browser process keeps a copy of the bookmark list, for the star in the address bar and for the bookmarks bar and its folder menus (`app/src/main/bookmarks.ts`); it loads with the first web page that a tab shows, or when the bookmarks bar shows. The history, bookmarks and settings pages and the import step of the setup guide start the service as well, when they first ask for data. The import from other browsers runs in the same service (`app/src/platform/import/`): it finds the profiles of Chromium- and Firefox-based browsers, reads copies of their databases and writes bookmarks and history through the profile database ([ADR 0029](../adr/0029-import-from-other-browsers-in-the-data-service.md)). Migrations are numbered steps in one transaction each; before one runs on an existing database, `VACUUM INTO` writes `profile.db.v<version>.bak`, and a database from a newer version is opened read-only. On 2026-11-01 on Linux, the running service added about 23 MB of PSS to the browser (spike S3).
- **History:** every web page that a tab shows is recorded with its title; the history page (`app://history`) lists it by day, searches it by word prefixes and removes single pages or everything.

- **Workspaces:** the definitions of the workspaces are the setting `workspaces.list` in `settings.json`, with `workspaces.enabled` and the ids of deleted isolated workspaces whose folder is still there, `workspaces.removed`; the overrides of settings of a workspace go with it. `session.json` keeps the workspace of each tab and window. Each isolated workspace that loaded a page has the folder `<userData>/Partitions/ws-<id>`: deleting the workspace clears its storage, cache and sign-ins at once, and the folder goes at the next start, after the first shell loaded, as Chromium holds its files while it runs ([ADR 0055](../adr/0055-tab-groups-and-workspaces-in-the-tab-model.md)).

- **Password vault:** `vault.db` as described under [Password vault](#password-vault). The question to save a password after a sign-in writes to it, and the saved passwords fill sign-in forms when the person chooses an account ([ADR 0073](../adr/0073-saved-passwords-in-sign-in-forms-and-the-question-to-save.md)); a private window fills but writes nothing.

Not implemented yet: three rotating backups of the session, keeping only the last two migration snapshots, golden-profile tests and themes on disk.
