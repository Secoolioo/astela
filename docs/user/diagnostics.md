# Diagnostics

> **Status:** available from 0.1.0-beta.8.

The diagnostics page shows what you or your support contact need to know when something does not work as it should. Type `app://diagnostics` in the address bar and press Enter; it opens in a tab like any page. Nothing on it is sent anywhere.

- **Version:** the versions of Astela, Electron, Chromium, Node.js and V8, the update channel, how Astela was installed, your operating system, and the folders of your profile and logs. It also names where Astela reads the policies of your organization on this system.
- **Policies:** every policy that your organization set, with its value, where it comes from, whether it is mandatory or recommended, and whether Astela applies it or ignores it, and why. Sources that Astela could not read, such as a file with a typing mistake, are listed with the line and column of the error. The values of sensitive policies, such as the proxy or the address of updates, are never shown. **Reload policies** reads them again at once.
- **Updates:** whether updates are off, not checked yet, checking, up to date, downloading, ready or failed, the channel and the feed; up to date and failed come with the time of the last check. Astela starts the updater a little after the first window, so the page may say that it is starting for a moment.
- **Copy as text:** puts a plain-text report of the page on the clipboard, in English, to paste into a message to support. It leaves out your account name, your home folder (which becomes `~`) and the values of sensitive policies. Read it before you send it; Astela never sends it for you.

The page is for the [policies](../admin/README.md#checking-that-policies-apply) that administrators set; the settings you can change yourself are on the [settings page](settings.md).
