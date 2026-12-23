# Admin guide

This guide is for administrators who install Astela for an organization and manage it with policies. It describes what the current version does; the [policy reference](policies.md) lists every policy with its values and examples, and the [enterprise design](../architecture/enterprise.md) describes what is planned.

## Installation

Every release has packages for Windows, macOS and Linux on the [releases page](https://github.com/Secoolioo/astela/releases).

| System  | Package                                                          | Installed for       | Updates                                |
| ------- | ---------------------------------------------------------------- | ------------------- | -------------------------------------- |
| Windows | `astela-windows-x64-setup.exe`, `astela-windows-arm64-setup.exe` | the current user    | by the browser itself                  |
| Windows | `astela-windows-x64.msi`, for stable releases only               | every user          | by IT, with new MSI packages           |
| macOS   | `astela-macos-x64.dmg`, `astela-macos-arm64.dmg`                 | every user          | by the browser itself                  |
| Linux   | `astela-linux-amd64.deb`, `astela-linux-arm64.deb`               | every user          | by APT, with the updates of the system |
| Linux   | `astela-linux-x86_64.rpm`, `astela-linux-aarch64.rpm`            | every user          | by DNF, with the updates of the system |
| Linux   | `astela-linux-x86_64.AppImage`, `astela-linux-arm64.AppImage`    | the user who has it | by the browser itself                  |

- **Windows, per user:** the setup program installs without administrator rights and without a question. `astela-windows-x64-setup.exe /S` installs silently.
- **Windows, per machine:** the MSI installs for every user, below `Program Files`, with a fixed upgrade code, so a newer MSI replaces the older one. `msiexec /i astela-windows-x64.msi /qn /norestart /l*v install.log` installs it silently. Windows Installer cannot order beta versions, so only stable releases get an MSI; until the first stable release, there is none. A browser that runs from `Program Files` never updates itself.
- **macOS:** open the dmg and drag Astela to Applications. The app has no Apple Developer ID yet, so the first start needs **Open Anyway** in the Privacy & Security part of System Settings.
- **deb and rpm:** `sudo apt install ./astela-linux-amd64.deb` or `sudo dnf install ./astela-linux-x86_64.rpm`. After the installation, the package adds the package repository of its channel to the system once, with the key it ships, so the browser updates together with the system: `/etc/apt/sources.list.d/astela.sources` or `/etc/yum.repos.d/astela.repo`. An existing file is never overwritten. Two environment variables of the installation change this:
  - `ASTELA_NO_REPO=1` adds no repository, for systems that get their packages from elsewhere: `sudo ASTELA_NO_REPO=1 apt install ./astela-linux-amd64.deb`.
  - `ASTELA_REPO_URL` adds the repository of a mirror instead, such as `ASTELA_REPO_URL=https://mirror.example.com/astela`; the mirror keeps the layout of the website, with `apt/` and `rpm/` below that address.

Starting the browser with `--no-first-run` keeps the setup guide from opening on the first start of a profile; the policy `SetupGuideEnabled` does the same for good.

## Policies

### Where policies are stored

| System  | Mandatory                                                                                 | Recommended                                 |
| ------- | ----------------------------------------------------------------------------------------- | ------------------------------------------- |
| Windows | `HKLM\SOFTWARE\Policies\Astela` and `HKCU\SOFTWARE\Policies\Astela`                       | the subkey `Recommended` of each            |
| macOS   | configuration profiles for `io.github.secoolioo.astela`, for the computer or for one user | none: every value of a profile is mandatory |
| Linux   | `/etc/astela/policies/managed/*.json`                                                     | `/etc/astela/policies/recommended/*.json`   |

On Linux, each file holds one JSON object with policies as its keys, such as `{ "ShowHomeButton": true }`, in UTF-8, with or without a byte order mark; unlike Chrome, the browser takes no comments, no comma after the last value, no line break inside a string and no `\x` escape. The files of a folder are read in alphabetical order, and a later file overrides the value of an earlier one, policy by policy. The [JSON Schema](policies.schema.json) of these files lists every policy of this version, so an editor or a JSON Schema validator can check a file before it is deployed; a file names no `$schema` itself, because the browser takes every key of the file as a policy.

A file that cannot be read is skipped, as in Chrome: one without the right to read it, one that is not UTF-8, no valid JSON or no JSON object, one whose arrays and objects nest more than 199 levels deep; so is one too large to read, of more than about 512 MiB, which Chrome would still read. The browser starts all the same, lists the file as a source that could not be read and applies the other files. For a policy that another file of the folder sets, the value of that file applies, also of an earlier one: when `50-lockdown.json` sets `DeveloperToolsAvailability` to `2` over the `1` of `00-base.json`, `1` applies while `50-lockdown.json` cannot be read. Only for the policies that no other file of the folder sets do the values that the skipped file had before stay in effect until it can be read again, whereas Chrome drops them.

On Windows, Group Policy and Intune write the registry keys; `reg add` does the same by hand, as the examples of the [policy reference](policies.md) show. The ADMX templates are not available yet.

From 0.1.0-beta.8, a boolean in a policy file of Linux or in a configuration profile of macOS must be `true` or `false` (`<true/>` or `<false/>` in a profile), as in Chrome. Up to 0.1.0-beta.7, the browser also took the numbers `1` and `0` there; now it ignores them as values that are not valid, and the default applies, so a file with `{ "ImportEnabled": 0 }` no longer turns off the import. Change such values to `true` and `false` before the update, and check on the [diagnostics page](#checking-that-policies-apply) that none of them is ignored. In the Windows registry, booleans stay `REG_DWORD` values `1` or `0`.

### Which value wins

- A **mandatory** value sets a setting and locks it: people cannot change it on the settings page, and the settings page says **Managed by your organization**.
- A **recommended** value only sets the value that people start from; they may change it, and the settings page says **Recommended by your organization** while the recommended value applies. Policies that the reference marks as _mandatory only_ are ignored as recommended values.
- Mandatory values win over recommended ones, and machine-wide values over the values of a user: `HKLM` over `HKCU`, and a profile for the computer over a profile for a user.
- **Sensitive** policies, such as `UpdateURL`, `DefaultSearchProviderSearchURL`, the DNS over HTTPS policies, the proxy policies and `AuthServerAllowlist`, apply only from machine-wide mandatory sources: `HKLM`, a profile for the computer, or a file in `/etc/astela/policies/managed/`. A program that runs as the user can write to `HKCU`, but it cannot redirect updates, searches, name lookups, the traffic of pages or the sign-in of the system that way.

The browser reads the policies while it starts, again when one of its windows gets the focus, and every 15 minutes; a changed value applies then, except for the policies that need a restart.

### Checking that policies apply

The browser never guesses: a value with the wrong type or format, an unknown policy name, a mandatory-only policy set as recommended and a sensitive policy from a source that may not set it are ignored, and every other value still applies. Each value that does not apply is written to the log once, as a `Policy value ignored` record with the policy name, the source, the level, the scope, the state (`unknown`, `invalid`, `not-allowed-as-recommended` or `sensitive-requires-machine`) and the reason. A source that cannot be read, such as a file that is not valid JSON or a file without the right to read it, gives a `Policy source could not be read` record, and its values from before stay in effect until it can be read again; on Linux, only for the policies that no other file of its folder sets, as [above](#where-policies-are-stored). The records are written again only when the set of problems changes, and each set starts with a `Policies read` record that counts the ignored values and the sources that could not be read, also when both are 0. So the records after the last `Policies read` are the problems that hold now, and a `Policies read` record with `"ignored":0` shows that the browser has read a fix.

The policies of the network can apply and still do less than they say. What they do is written once for each change of it, also of an entry of `URLBlocklist` or `URLAllowlist`, and once they are gone, as a `Network policies applied` record with the mode of the proxy that they set (`none` without one), the number of values that do nothing (`unused`), the number of filters of each list that count (`blocklist` and `allowlist`) and the number of entries of the lists that are ignored (`ignoredEntries`), followed by a record for each of them:

- `Policy value has no effect`, with the policy name and the reason, for a proxy policy that its `ProxyMode` does not use, such as a `ProxyServer` without `ProxyMode` or with `direct`.
- `Policy entries ignored`, with the policy name, the positions of the entries in the list, from 1, and the reason, for entries of `URLBlocklist` and `URLAllowlist` that are no filters, such as `a b`, or come after the 1000th; the other entries apply.

So the records of these two kinds after the last `Network policies applied` hold now.

From 0.1.0-beta.8, the diagnostics page shows the same, without a log: open `app://diagnostics` in the address bar. **Policies** lists every value that a source holds with the policy, the value as the source holds it, the source (a file, a registry key or a property list) and its scope, the level (mandatory or recommended) and the status: **Applied**, or **Ignored** with the reason, such as a sensitive policy from a source that may not set it, or a recommended value while a mandatory value of the policy applies. A source that cannot be read, such as a file that is not valid JSON, is listed below with its message and the line and column of the error. The values of sensitive policies (the update URL, the proxy, the search URL, DNS over HTTPS and the authentication allowlists) are never shown, so the page can be shared; read them in the source. **Reload policies** reads the sources again at once, so a fix shows without a wait. **Version** names the places where this system reads policies, **Updates** says why updates are off or what the updater does, and **Copy as text** puts a plain-text report on the clipboard for a support request, without the account name, the home folder and sensitive values. The browser sends nothing anywhere.

On Linux, the browser merges the files of a folder before the policies apply, so for each policy of a folder the page lists only the value that applies, with the last file that sets it as the source; a value of an earlier file that a later one overrides is not listed. A file that cannot be read is listed on its own among the sources that could not be read, and a value that it had before and that still applies is listed with that file as the source.

When the value of a policy of a setting is ignored, the settings page says so next to the setting, in the language of the browser, such as **Your organization's value for the policy ShowHomeButton is not valid and is ignored.** The reason is in the log. Policies without a setting, such as `PrivateModeAvailability` and the update policies, appear in the log and on the diagnostics page.

## Updates

Installations that update themselves, the setup program on Windows, macOS and the AppImage, check a signed update feed on the project website about a minute after the start and then every 4 hours. They download an update in the background and install it when the browser quits. The deb and rpm packages update with the system, and an MSI installation is updated by IT.

| Policy                         | Effect                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `UpdatePolicy`                 | `0` turns the updates of the browser off, `1` updates by itself, `2` only when people ask, with **Check for updates** in About. |
| `TargetChannel`                | `stable` or `beta`; the beta channel also receives stable releases.                                                             |
| `TargetVersionPrefix`          | Installs only versions with this prefix, such as `0.1`.                                                                         |
| `UpdateURL`                    | The address of a mirror of the update feed.                                                                                     |
| `AutoUpdateCheckPeriodMinutes` | Minutes between two checks, from 60 to 43200.                                                                                   |

A running browser follows a change of these policies when it reads the policies again, which it does when one of its windows gets the focus and every 15 minutes: `UpdatePolicy` `0` stops its checks, cancels a download that runs and drops an update that it already downloaded, so that nothing installs when it quits, and a new mirror, channel, prefix or period applies from the next check. A download that runs at the time of such a change stops as well; the next check downloads with the new values. Every change writes an `Update service` record to the log with the new state, such as `"state":"disabled"`.

About, in the browser menu, shows the state of the updates: up to date with the time of the last check, checking, downloading, ready to install when the browser quits, the last check failed with the reason, or turned off with the reason, such as **Your organization turned off updates.** While no check runs, it offers **Check for updates**; About then says that it checks and shows the answer as soon as there is one. The reason of a failed check is in the language of the browser, such as _The update information is out of date._ for an expired feed; `logs/main.log` has the details of the error in an `Update failed` record.

### A mirror of the update feed

`UpdateURL` points the browser at a copy of the feed, for networks that cannot reach the project website. The policy is sensitive, so it applies only from machine-wide mandatory sources.

1. Copy the folder `updates/v1/` of the project website, `https://secoolioo.github.io/astela/updates/v1/`, unchanged to a web server of the organization, so that `updates/v1/index.json` and the files in `updates/v1/releases/` lie below one address, such as `https://updates.example.com/updates/v1/index.json`.
2. Set `UpdateURL` to that address without `updates/v1/`, such as `https://updates.example.com/`.
3. Copy the folder again at least every 14 days. The index of the feed expires 30 days after it was signed, and the browser installs nothing from a feed that expired.

The browser checks the signatures of the feed with the keys it ships, so a mirror cannot change what it installs. The packages themselves still come from the address that the signed feed names, GitHub Releases for the releases of the project, so the browsers need to reach `github.com` and the hosts that it sends downloads to.

## Network

### Proxy

Without proxy policies, the browser uses the proxy of the system, or the one of `--proxy-server`, `--proxy-pac-url` or `--no-proxy-server` when it was started with one. `ProxyMode` replaces both. For a proxy server, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ProxyMode": "fixed_servers",
  "ProxyServer": "proxy.example.com:3128",
  "ProxyBypassList": "*.intranet.example.com,<local>"
}
```

For a proxy script, `{ "ProxyMode": "pac_script", "ProxyPacUrl": "https://wpad.example.com/proxy.pac" }`. The proxy applies to every window, private windows and workspaces that keep their data apart included, and to the update checks. A change applies at the next read of the policies and closes the open connections; once the policies are gone, the browser goes back to the proxy that it started with. A proxy that asks for a user name and password asks in the window of the tab. The proxy policies are sensitive and apply only from the machine's mandatory sources.

### Single sign-on

`AuthServerAllowlist` names the servers that may get the sign-in of the system with Kerberos or NTLM, such as `"*.example.com,example.com"`. Without it, the browser leaves the choice to the system, such as the Intranet zone on Windows. A change applies at the next read of the policies, without a restart.

### Blocked sites

`URLBlocklist` lists the addresses that pages and frames may not open, and `URLAllowlist` the exceptions, in Chrome's filter format; the [policy reference](policies.md#urlblocklist) describes it. To allow only a few sites:

```json
{
  "URLBlocklist": ["*"],
  "URLAllowlist": ["intranet.example.com", "mail.example.com"]
}
```

`*` also blocks local files, but never the browser's own pages, such as the settings, and, as in Chrome, not the internal pages of Chromium, such as its PDF viewer and the developer tools. A tab whose page is blocked says **This site is blocked** with the code `ERR_BLOCKED_BY_ADMINISTRATOR`, and the site never hears of the visit. Frames of blocked sites in other pages, also those of `<object>` and `<embed>`, stay empty. A page that a service worker of the site keeps, as web apps that work offline do, is replaced by **This site is blocked** as soon as it shows, in the same place of the history of the tab; the service worker of the site still sees the visit. Images, scripts and other parts of an allowed page are not checked, as in Chrome. A change applies to the next pages that load; open pages stay, and the `Network policies applied` record in the log tells when a change applies.

## Logs

The browser writes its log to the folder `logs` of the profile, as JSON Lines: one JSON object per line with the time, the level, the part of the browser, the message and its fields.

| System  | Log file                                             |
| ------- | ---------------------------------------------------- |
| Windows | `%APPDATA%\Astela\logs\main.log`                     |
| macOS   | `~/Library/Application Support/Astela/logs/main.log` |
| Linux   | `~/.config/Astela/logs/main.log`                     |

At 5 MB, `main.log` becomes `main.1.log`, and the browser keeps two older files. A profile that `--user-data-dir` chooses has its log in its own `logs` folder. Nothing in the log leaves the device.

To find the policy values that do not apply on Linux, read the records after the last `Policies read` record:

```sh
grep -E '"(Policies read|Policy value ignored|Policy source could not be read|Network policies applied|Policy value has no effect|Policy entries ignored)"' ~/.config/Astela/logs/main.log
```

## Outgoing connections

Astela collects no telemetry, uploads no crash reports and needs no account. Apart from the sites that people open and the search engine they search with, the browser connects only to:

| Connection                  | When                                                                                                                                                         | Control                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| The update feed             | Installations that update themselves: about a minute after the start, then every 4 hours, at `https://secoolioo.github.io/astela/updates/v1/` or the mirror. | `UpdatePolicy`, `UpdateURL`, `AutoUpdateCheckPeriodMinutes` |
| Packages on GitHub Releases | When the feed has an update for the installation.                                                                                                            | `UpdatePolicy`, `TargetChannel`, `TargetVersionPrefix`      |
| The package repository      | deb and rpm: when the package manager of the system checks for updates.                                                                                      | `ASTELA_NO_REPO`, `ASTELA_REPO_URL` at the installation     |
| DNS over HTTPS              | With `automatic`, the default, the DNS over HTTPS service of the system's provider where it offers one; with `DnsOverHttpsTemplates`, the services given.    | `DnsOverHttpsMode`, `DnsOverHttpsTemplates`                 |

The lists of the content blocker ship with the browser and are not downloaded. Spell checking is off on Windows and Linux, and macOS uses the spell checker of the system, so nothing reaches a dictionary server. There are no search suggestions.

## Not available yet

These parts of the [enterprise design](../architecture/enterprise.md) do not exist in this version:

- On the diagnostics page `app://diagnostics`: the list of the active modules, the process metrics, the JSON export and the ZIP file with the logs.
- ADMX and ADML templates for Group Policy and Intune, and a macOS configuration profile to start from.
- Safe mode. `--safe-mode` has no effect and writes a warning to the log, and `SafeModeAvailability` is an unknown policy.
- The MSI properties `INSTALLDIR` and `DESKTOP_SHORTCUT`, and MSI packages of beta releases.
- Chrome policies for features that Astela does not have: `DefaultSearchProviderEnabled`, `DefaultSearchProviderName`, `DefaultSearchProviderKeyword` and `DefaultSearchProviderSuggestURL` (there are no keywords or search suggestions of the search engine), `NewTabPageLocation` (no other new tab page) and `ManagedSettings`. The browser logs them as unknown.
