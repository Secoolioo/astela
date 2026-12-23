# Passwords

> **Status:** the vault, its management on the settings page, the question to save a password after signing in and the saved passwords in sign-in forms are available from 0.1.0-beta.8.

Astela keeps your saved passwords in a vault on your computer. After you sign in on a site, it offers to save the password, and when you sign in there again, it fills in the saved one once you choose it. Open [Settings](settings.md) → **Passwords** to see them.

## How they are protected

- Each saved password is encrypted on its own, with AES-256-GCM, before it is written to the file `vault.db` in your profile. The site, user name, password and note are all inside the encrypted data; the file holds no text that anyone could read.
- The key for this encryption is protected by the key store of your system: the keychain on macOS, the data protection of Windows (DPAPI), and the keyring of your desktop on Linux (GNOME Keyring or KDE Wallet). Astela decrypts them only in the browser itself, to list them and when you show, copy, edit, export or fill in one; the settings page gets a password only when you show or edit it.
- Private windows never change the vault. In a private window, the Passwords section shows and copies passwords, but does not edit, delete or import them, and clearing browsing data there keeps them. Pages in private windows get saved passwords filled in, but Astela never asks there to save one.
- On Windows, other programs that run as you can ask the system for the key as well, and on Linux, so can the programs of your desktop session while the keyring is unlocked; as in other browsers, the protection is against other users of the computer and against anyone who copies the file.
- Astela does not ask for the password of your account on the computer before it shows, copies or exports a password, so anyone who uses your computer while you are signed in can read them. Lock the computer when you leave it.

### Linux without a keyring

Astela saves passwords on Linux only when a keyring protects their key: GNOME Keyring, or another keyring of the Secret Service, or KDE Wallet. Which one it uses follows from your desktop. On a desktop that Astela does not recognize, such as Sway, i3 or Hyprland, it uses none; and when the keyring it uses does not answer, because it does not run or stays locked, Chromium, on which Astela is built, would protect the key with a key that is the same on every computer. In both cases Astela does not save passwords, because that key would not protect them, and the Passwords section says so.

- Make sure that GNOME Keyring or KDE Wallet runs and is unlocked, and restart Astela.
- On a desktop that Astela does not recognize, start it with `--password-store=gnome-libsecret` to use GNOME Keyring, or with `--password-store=kwallet6` to use KDE Wallet (`kwallet5` with KDE Plasma 5).

There is no master password in this version; it may come later.

### When the key store no longer opens them

While the keyring is locked, or when you did not allow Astela to use the key store of your system as it asked, the Passwords section says that the saved passwords cannot be opened now. Unlock the key store, or allow Astela to use it, and open the page again.

If the key is lost for good, as after a move of your profile to another computer or a reset of the keyring, the saved passwords cannot be opened again. Clear them with [Clear browsing data](#clearing-browsing-data), **All time** and **Saved passwords**, which works without the key store; then Astela makes a new key and saves passwords again. As long as saved passwords need the old key, Astela keeps it, in case the key store opens it again.

## Saving a password

When you sign in on a site with a password that you typed, Astela asks over the page: **Save the password for** the site? The question shows the user name, which you can change, and hides the password. **Save** keeps both in the vault; **Not now** closes the question, saves nothing and asks again at your next sign-in. If Astela has saved a password for that site and user name and you signed in with another one, it asks **Update the password for** the site? instead, and **Update** replaces the saved password.

Astela asks once the page leaves after you sent the form, pressed Enter in it or clicked one of its buttons, or when the password field goes away within ten seconds, as on pages that sign you in without leaving. A button that shows the password as text, or hides it again, sends nothing, and when you type in the password field again after sending, Astela takes the password that you send next. It does not check whether the sign-in worked, so if you mistyped, choose **Not now**. Astela asks nothing:

- in a private window,
- while **Offer to save passwords** is off, or your organization turned it off,
- when you signed in with the password that Astela has saved for that site and user name,
- when a form without a user name, such as the second page of a sign-in, sent a password that Astela has saved for that site,
- without a key store on Linux (see above),
- for a sign-in form in a frame of another site than the page,
- while the tab of the form is not the one that the window shows, or another question shows.

There is no **Never for this site** yet.

## Signing in with a saved password

Astela never fills in a form by itself when a page opens. Click into the user name or the password field of a sign-in form, or press the Down arrow key there, and a list below the field shows the user names that you saved for exactly this site: the same `https` or `http`, host and port, so a password saved for `https://example.com` is not offered on `http://example.com` or on `https://www.example.com`. Click a user name, and Astela fills in the user name and the password. With the keyboard, the Down arrow key in the field takes you into the list, the next Down arrow key to the first user name, and Enter chooses the one that you are on; Space chooses nothing. Escape closes the list, and so does a click elsewhere or a scroll of the page. The list holds user names only, the most recently used first.

To make it hard for a page to have you choose an account without seeing where it goes:

- The list takes a choice only half a second after it shows. Until then, a click or Enter on a user name does nothing.
- A field gets no list while the page hides it, gives it an opacity of 0 or makes it smaller than 8 pixels, and the Down arrow key opens none in a field under another part of the page that would take a click there. A page can still make a field hard to see in other ways, such as with colors, filters or a picture on top that lets clicks through. So choose a user name only when you expect the list where it shows.
- Astela fills in only the form of the field that you clicked into or pressed the key in, and only while that field still passes the same checks and has the focus. If the page hid the field or moved the focus away, it fills in nothing.

A sign-in form in a frame of a page gets the list only when the frame and the whole page around it belong to the same site; a frame of another site gets nothing, even when you saved a password for its site.

## The list

The list shows the saved passwords by site. Type in the search field to find them by site, user name or note. Each entry has these buttons:

- **Show** and **Hide** show the password. It hides itself after a minute.
- **Copy user name** and **Copy password** copy to the clipboard without the page ever holding the password. A copied password leaves the clipboard after a minute, or when you quit Astela before, unless you copied something else since. If Astela crashes, it stays there. A clipboard history, such as the one of Windows (Windows+V) or of a clipboard manager of your desktop, keeps a copy of its own, which Astela cannot remove; clear it there, or turn the history off.
- **Edit** changes the site, the user name, the password and the note. The site can have up to 2,048 characters, the user name and the password up to 1,024 each, and the note up to 8,192. When something does not fit, or the site is not a web address, the dialog says so and stays open.
- **Delete** asks first, and then removes the entry for good.

## Offer to save passwords

**Offer to save passwords** is on by default. When it is on, Astela asks after you sign in whether to save the password, as described above. When it is off, Astela asks nothing, the passwords that you saved stay in the list, and sign-in forms still offer them.

Your organization can turn the offer off with the policy `PasswordManagerEnabled`. Then the setting is locked off, no new passwords are saved and none can be imported, and the saved ones stay in the list, where you can still show, copy, edit, export and delete them.

## Import

**Import…** reads a CSV file that another browser exported. In Chrome, Edge, Brave, Vivaldi and Opera, export from the password manager in their settings; Firefox exports from **Passwords** with **Export Logins…**; Safari from **File → Export → Passwords**. Astela reads the files of all of them, and only the addresses that start with `http://` or `https://`.

- A password for a site and user name that Astela holds already **updates** that entry instead of making a second one. It takes the new password, keeps its note when the file has none, and keeps the earlier date of creation and of last use.
- What the import adds or changes counts as changed at the time of the import, whatever dates the file gives, so [clearing browsing data](#clearing-browsing-data) for a time range removes what you imported in it. Of the dates that a file of Firefox gives, Astela keeps those of creation and last use.
- When a site and user name come more than once in the file, the last line counts, and the others are skipped.
- Lines whose address is not a website, such as Android apps, and lines without a password are skipped.
- When it is done, the page tells how many passwords were new, updated, already saved, not websites, incomplete and repeated later in the file. Importing the same file again changes nothing.

A file can hold at most 20,000 passwords and 8 MB; for a larger one, the page says that it is too large, and you can split it and import the parts one after the other. **Delete the file after the import:** it holds your passwords as plain text. See also [Import from other browsers](import.md).

## Export

**Export…** saves all your passwords in a CSV file in the format of Chrome (`name,url,username,password,note`), which other browsers and password managers read. Astela warns first: the file is **not encrypted**, so anyone who opens it can read all your passwords. Keep it in a safe place and delete it when you no longer need it. On Linux and macOS, only you can read the file that Astela writes, until you move or copy it. If the export fails, as when the disk is full or another program holds the file open, the page says so, and no part of the new file stays behind.

## Clearing browsing data

[Clear browsing data](settings.md#privacy) has the choice **Saved passwords**, which is off by default. When you choose it, it removes the passwords that you saved, changed or imported in the time range, or all of them for **All time**. Without the choice, clearing browsing data never removes passwords.

The saved passwords come last, after the history, the cookies and the cache, and the page says when it kept them:

- A time range needs the key store, as the dates are inside the encrypted data. When the key store does not open the passwords now, the rest is cleared and the passwords stay; unlock the key store and try again, or choose **All time**, which clears them all without it.
- In a private window, the rest is cleared and the passwords stay; clear them in a regular window.
