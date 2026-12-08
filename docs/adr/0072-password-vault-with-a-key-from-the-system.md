# 0072. Password vault with a key from the system

## Status

Accepted. Amends the plan for the password vault in [data](../architecture/data.md#password-vault), which asked for a master password on Linux, and builds on [ADR 0009](0009-storage-with-node-sqlite.md) and [ADR 0029](0029-import-from-other-browsers-in-the-data-service.md). Amended by [ADR 0073](0073-saved-passwords-in-sign-in-forms-and-the-question-to-save.md): the second part, the question to save a password after a sign-in and the saved passwords in sign-in forms, uses this interface, and the setting `passwords.offerToSave` decides that question.

## Date

2026-12-08

## Context

The password manager comes in two parts. This one is the vault and its management on the settings page; filling in forms and the question to save a password follow and need an interface to the vault.

The earlier plan, [data](../architecture/data.md#password-vault), said that each entry is encrypted with AES-256-GCM under a data key that Electron's asynchronous `safeStorage` protects, and that a master password derived with Argon2id is required on Linux when `safeStorage` offers only the `basic_text` backend. The facts that this design meets:

- Electron 45 has `safeStorage.isAsyncEncryptionAvailable()`, `encryptStringAsync()` and `decryptStringAsync()`; the synchronous calls are deprecated. It can only be used in the browser process, not in the data service, which is a utility process.
- On Linux, `getSelectedStorageBackend()` names the keyring that holds the key: `gnome_libsecret`, `kwallet`, `kwallet5` or `kwallet6`. `basic_text` derives the key from a fixed text, and `unknown` means that none was chosen; neither protects anything from another program of the same user, and `isAsyncEncryptionAvailable()` is true for `basic_text` all the same. A machine without a desktop session, such as the test display, reports `basic_text`.
- On Windows, `safeStorage` uses DPAPI, which does not protect against other programs running as the same user; on macOS it uses the keychain.
- A master password needs a screen to ask for it at start and after a lock, a way to change and to lose it, and a decision for the password of the test and the managed case; it is a feature of its own.

## Decision

- **Where the vault lives.** `vault.db`, an SQLite database next to `profile.db`, belongs to the data service, which opens it with the first call of the vault, so a profile that never saves a password never gets the file. It follows `profile.db`: numbered migrations in a transaction with `PRAGMA user_version`, mode `0600` for the file and its write-ahead log, `secure_delete` so that deleted rows are overwritten, and a database of a newer version is refused instead of changed. The data service sees only sealed rows and the protected key.
- **What a row holds.** `entries(id, sealed)` has one row for each entry. `id` is a random UUID. `sealed` holds the whole entry, its origin, user name, password, note and the times of creation, last change and last use, as one JSON text, encrypted with AES-256-GCM under a random 12-byte initialization vector that is new for every write; the row's id is the additional authenticated data, so a sealed entry moved to another row does not open. The first byte of `sealed` is the format number. No secret and no part of a site is ever in plain text on disk or in a log.
- **The data key.** The vault has one random 32-byte data key, made when the first password is saved. The browser process protects it with `safeStorage.encryptStringAsync` and stores the result in `vault_key`; the first key stored wins, so two starts never leave entries under a lost key. The synchronous API is never used. The browser process opens the key with `decryptStringAsync` when it first needs it and keeps it in memory; when `safeStorage` asks to protect it again, the key is wrapped again. Entries are opened only in the browser process, on demand, and not kept; the settings page gets a list without passwords and asks for one password at a time to show or edit it, and the copy buttons work in the browser process, which also clears a copied password from the clipboard after a minute if it is still there.
- **No key store, no passwords.** The vault counts as having a key store when the system is not Linux, or when `getSelectedStorageBackend()` is one of the four keyrings. Otherwise, and when `safeStorage` cannot encrypt or cannot open the key, passwords are not saved and saved ones are not read: the passwords section says why and what to do, unlock the keyring of the desktop or install one such as GNOME Keyring or KDE Wallet and restart. The check for a missing key store never asks the keyring to unlock; the keyring is asked when the first password is read or saved. There is no master password in this release. It may come later, as an option for systems without a keyring and for Windows, and would need its own record; the format number of a sealed entry and the separate `vault_key` row leave room for it.
- **The interface for autofill and the question to save.** `PasswordVault` in the browser process offers `lookup(address)` for the entries of an origin, `save(fields, context)` to add or update by origin and user name, `markUsed(id, context)`, `update`, `remove`, `importLogins` and `all`. Every call that writes takes a context that says whether the call comes from a private window; private windows never write to the vault, so `save`, `markUsed`, `update`, `remove` and `importLogins` refuse them. `save` and `importLogins` also refuse when an organization forbids new passwords.
- **Policy and setting.** The setting `passwords.offerToSave`, on by default, is what the question to save asks ([ADR 0073](0073-saved-passwords-in-sign-in-forms-and-the-question-to-save.md)); the policy `PasswordManagerEnabled` is its policy, as in Chrome. Mandatory `false` locks the setting off, and means that no new password is saved, by the question or by an import; passwords that are saved stay listed and can be shown, copied, edited, exported and deleted. As a recommendation, `false` is only the default.
- **The settings page.** A Passwords section holds the setting and the list of saved passwords with a search by site, user name and note, buttons to show or hide, copy the user name or the password, edit and delete each, with a question before deleting, and Import and Export. The section loads its contents with the section and the browser process loads the vault with the first call, so none of it is on the start path.
- **Import.** The user picks a CSV file. The parser follows RFC 4180: quotes, commas and line breaks in fields, CRLF, LF and CR, a byte order mark. Columns are found by their names, so one reader covers the files of Chrome, Edge, Brave, Vivaldi and Opera (`name,url,username,password,note`), Firefox (`url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged`, with its times) and Safari (`Title,URL,Username,Password,Notes,OTPAuth`). Only `http` and `https` addresses are kept, reduced to their origin; other addresses, such as the Android apps of Chrome, and lines without a password or with fields that are too long are skipped and counted. A password for an origin and user name that the vault holds updates that entry: it takes the new password, keeps its note when the file has none, and keeps the earlier creation and use. A file holds at most 20,000 lines and 8 MB. The page shows how many passwords were new, updated, already saved, not websites and incomplete.
- **Export.** The page asks first, and says that the file is not encrypted and anyone who opens it can read the passwords; the request carries the answer. The file has the columns of Chrome and is written through a temporary file with the mode `0600`, which applies on Linux and macOS.
- **Clearing browsing data.** The dialog lists the kinds of data, so it has a choice Saved passwords, off by default; it clears the entries saved or changed in the time range, or all with "All time", and for "All time" it needs no key store. Without the choice, clearing data never touches the vault.

## Consequences

Positive:

- Passwords are encrypted per entry, with a key that the system protects, and no secret is in a file, a log or the data service.
- Autofill and the question to save have an interface that already enforces the rules for private windows and for the policy.
- Import and export work with every browser that writes a CSV file, and importing twice changes nothing.

Negative:

- Without a keyring, Linux has no password manager yet; that includes minimal desktop setups.
- On Windows, a program of the same user can ask DPAPI for the key, as with Chrome; a master password would help there.
- Listing opens every entry, as the times and the origin are inside the ciphertext; the list is meant for hundreds or a few thousand entries, and for a larger vault a search index would need a decision on what to leave outside the ciphertext.
- A CSV file that Astela exports is not encrypted; the warning and the mode of the file are all that protect it.
- Showing, copying and exporting a password asks for no sign-in to the system first, as Chrome on Linux does; Chrome on Windows and macOS asks for it, which Electron offers no way to do (`promptTouchID` covers Touch ID alone). Anyone who uses the unlocked computer can read the passwords.

## Alternatives considered

- **A master password on Linux as the data.md plan said:** it needs its own screens, recovery and policy, delays the manager, and many Linux desktops have a keyring.
- **`safeStorage` with `basic_text` as it is:** the key would be derived from a fixed text, so the encryption would look like protection and be none.
- **Origin and user name in plain columns for search and lookup:** the list of sites a person has accounts on is private, and a row of plain text is what a program of the user would look for; decrypting on demand costs a few milliseconds for the sizes that people have.
- **Encrypting in the data service:** `safeStorage` exists only in the browser process, and the key should not travel to a process that does no other secret work.
- **One ciphertext for the whole vault:** each change would rewrite everything and a damaged byte would lose every password; per-entry rows keep a damaged row apart.
