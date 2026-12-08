# Passwords

> **Status:** the vault and its management on the settings page are available from 0.1.0-beta.8. Filling in sign-in forms and the question to save a password after signing in follow in a later version.

Astela keeps your saved passwords in a vault on your computer. Open [Settings](settings.md) → **Passwords** to see them.

## How they are protected

- Each saved password is encrypted on its own, with AES-256-GCM, before it is written to the file `vault.db` in your profile. The site, user name, password and note are all inside the encrypted data; the file holds no text that anyone could read.
- The key for this encryption is protected by the key store of your system: the keychain on macOS, the data protection of Windows (DPAPI), and the keyring of your desktop on Linux (GNOME Keyring or KDE Wallet). Astela opens passwords only inside the browser, when you ask to see, copy or edit one.
- Private windows never change the vault.
- On Windows, other programs that run as you can ask the system for the key as well; as in other browsers, the protection is against other users of the computer and against anyone who copies the file.
- Astela does not ask for the password of your account on the computer before it shows, copies or exports a password, so anyone who uses your computer while you are signed in can read them. Lock the computer when you leave it.

### Linux without a keyring

If your desktop has no keyring, or the one it has is not used, Astela does not save passwords, because the only key it could use would not protect them. The Passwords section says so. Unlock the keyring of your desktop, or install one, such as GNOME Keyring or KDE Wallet, and restart Astela. There is no master password in this version; it may come later.

## The list

The list shows the saved passwords by site. Type in the search field to find them by site, user name or note. Each entry has these buttons:

- **Show** and **Hide** show the password. It hides itself after a minute.
- **Copy user name** and **Copy password** copy to the clipboard without the page ever holding the password. A copied password leaves the clipboard after a minute, unless you copied something else since.
- **Edit** changes the site, the user name, the password and the note.
- **Delete** asks first, and then removes the entry for good.

## Offer to save passwords

**Offer to save passwords** is on by default. It is what the question to save a password after signing in will use. When it is off, the passwords that you saved stay in the list.

Your organization can turn the offer off with the policy `PasswordManagerEnabled`. Then the setting is locked off, no new passwords are saved and none can be imported, and the saved ones stay in the list, where you can still show, copy, edit, export and delete them.

## Import

**Import…** reads a CSV file that another browser exported. In Chrome, Edge, Brave, Vivaldi and Opera, export from the password manager in their settings; Firefox exports from **Passwords** with **Export Logins…**; Safari from **File → Export → Passwords**. Astela reads the files of all of them, and only the addresses that start with `http://` or `https://`.

- A password for a site and user name that Astela holds already **updates** that entry instead of making a second one. It takes the new password, keeps its note when the file has none, and keeps the earlier dates.
- Lines whose address is not a website, such as Android apps, and lines without a password are skipped.
- When it is done, the page tells how many passwords were new, updated, already saved, not websites and incomplete.

A file can hold at most 20,000 passwords and 8 MB. **Delete the file after the import:** it holds your passwords as plain text. See also [Import from other browsers](import.md).

## Export

**Export…** saves all your passwords in a CSV file in the format of Chrome (`name,url,username,password,note`), which other browsers and password managers read. Astela warns first: the file is **not encrypted**, so anyone who opens it can read all your passwords. Keep it in a safe place and delete it when you no longer need it. On Linux and macOS, only you can read the file that Astela writes, until you move or copy it.

## Clearing browsing data

[Clear browsing data](settings.md#privacy) has the choice **Saved passwords**, which is off by default. When you choose it, it removes the passwords that you saved or changed in the time range, or all of them for **All time**. Without the choice, clearing browsing data never removes passwords.
