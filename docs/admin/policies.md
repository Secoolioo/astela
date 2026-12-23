# Policy reference

This page lists every policy of Astela. `tools/policies/reference.ts` writes it from the policy definitions of the browser, and `pnpm verify` fails when it no longer matches them. The [admin guide](README.md) says where the policies are stored, which value wins and how to check that they apply. The [JSON Schema](policies.schema.json) of the policy files of Linux lists the same policies.

A policy that is not on this page is unknown to this version. The browser ignores it, as it ignores every value that is not valid, and writes a `Policy value ignored` record to its log.

- **Levels:** a mandatory policy sets a value and locks it; a recommended policy sets the value that people start from and may change. A policy that is mandatory only is ignored as a recommended value. On macOS, every value of a configuration profile is mandatory.
- **Sensitive:** a sensitive policy applies only from machine-wide mandatory sources: `HKLM` on Windows, a profile for the whole computer on macOS, and the files in `/etc/astela/policies/managed/` on Linux.
- **Restart needed:** the policy takes effect when the browser starts again.
- **Windows:** booleans are `REG_DWORD` values `1` or `0`, numbers `REG_DWORD`, and texts `REG_SZ`. A list is a key named after the policy, with the entries as `REG_SZ` values named `1`, `2` and so on. Recommended values go below the key `Recommended`. The `reg add` lines are for a command prompt of an administrator; in a batch file, write every `%` twice.

| Policy                                                                    | Setting                          | Levels                   | Sensitive |
| ------------------------------------------------------------------------- | -------------------------------- | ------------------------ | --------- |
| [ApplicationLocaleValue](#applicationlocalevalue)                         | `i18n.language`                  | mandatory or recommended | no        |
| [AuthServerAllowlist](#authserverallowlist)                               |                                  | mandatory only           | yes       |
| [AutoHideToolbar](#autohidetoolbar)                                       | `toolbar.autoHide`               | mandatory or recommended | no        |
| [AutoUpdateCheckPeriodMinutes](#autoupdatecheckperiodminutes)             |                                  | mandatory only           | no        |
| [BlockThirdPartyCookies](#blockthirdpartycookies)                         | `privacy.blockThirdPartyCookies` | mandatory or recommended | no        |
| [BookmarkBarEnabled](#bookmarkbarenabled)                                 | `bookmarks.bar`                  | mandatory or recommended | no        |
| [CommandPaletteEnabled](#commandpaletteenabled)                           | `commandPalette.enabled`         | mandatory or recommended | no        |
| [ContentBlockerAllowedSites](#contentblockerallowedsites)                 | `contentBlocker.allowedSites`    | mandatory or recommended | no        |
| [ContentBlockerAnnoyancesEnabled](#contentblockerannoyancesenabled)       | `contentBlocker.annoyances`      | mandatory or recommended | no        |
| [ContentBlockerCookieNoticesEnabled](#contentblockercookienoticesenabled) | `contentBlocker.cookieNotices`   | mandatory or recommended | no        |
| [ContentBlockerEnabled](#contentblockerenabled)                           | `contentBlocker.enabled`         | mandatory or recommended | no        |
| [DefaultBrowserSettingEnabled](#defaultbrowsersettingenabled)             |                                  | mandatory only           | no        |
| [DefaultPopupsSetting](#defaultpopupssetting)                             | `permissions.popups`             | mandatory or recommended | no        |
| [DefaultSearchProviderSearchURL](#defaultsearchprovidersearchurl)         | `search.urlTemplate`             | mandatory only           | yes       |
| [DeveloperToolsAvailability](#developertoolsavailability)                 |                                  | mandatory only           | no        |
| [DnsOverHttpsMode](#dnsoverhttpsmode)                                     | `network.secureDns`              | mandatory only           | yes       |
| [DnsOverHttpsTemplates](#dnsoverhttpstemplates)                           | `network.secureDnsTemplates`     | mandatory only           | yes       |
| [DownloadDirectory](#downloaddirectory)                                   | `downloads.folder`               | mandatory or recommended | no        |
| [HomepageLocation](#homepagelocation)                                     | `home.page`                      | mandatory or recommended | no        |
| [HttpAllowlist](#httpallowlist)                                           | `privacy.httpAllowlist`          | mandatory only           | no        |
| [HttpsOnlyMode](#httpsonlymode)                                           | `privacy.httpsFirst`             | mandatory only           | no        |
| [ImportEnabled](#importenabled)                                           |                                  | mandatory only           | no        |
| [PictureInPictureEnabled](#pictureinpictureenabled)                       | `pictureInPicture.enabled`       | mandatory or recommended | no        |
| [PopupsAllowedForUrls](#popupsallowedforurls)                             |                                  | mandatory only           | no        |
| [PopupsBlockedForUrls](#popupsblockedforurls)                             |                                  | mandatory only           | no        |
| [PrivateModeAvailability](#privatemodeavailability)                       |                                  | mandatory only           | no        |
| [PromptForDownloadLocation](#promptfordownloadlocation)                   | `downloads.ask`                  | mandatory or recommended | no        |
| [ProxyBypassList](#proxybypasslist)                                       |                                  | mandatory only           | yes       |
| [ProxyMode](#proxymode)                                                   |                                  | mandatory only           | yes       |
| [ProxyPacUrl](#proxypacurl)                                               |                                  | mandatory only           | yes       |
| [ProxyServer](#proxyserver)                                               |                                  | mandatory only           | yes       |
| [ReaderViewEnabled](#readerviewenabled)                                   | `reader.enabled`                 | mandatory or recommended | no        |
| [RestoreOnStartup](#restoreonstartup)                                     | `startup.page`                   | mandatory or recommended | no        |
| [RestoreOnStartupURLs](#restoreonstartupurls)                             | `startup.urls`                   | mandatory or recommended | no        |
| [SetupGuideEnabled](#setupguideenabled)                                   |                                  | mandatory only           | no        |
| [ShowHomeButton](#showhomebutton)                                         | `home.button`                    | mandatory or recommended | no        |
| [SleepingTabsEnabled](#sleepingtabsenabled)                               | `tabs.sleep`                     | mandatory or recommended | no        |
| [SleepingTabsTimeout](#sleepingtabstimeout)                               | `tabs.sleepAfter`                | mandatory or recommended | no        |
| [SplitViewEnabled](#splitviewenabled)                                     | `splitView.enabled`              | mandatory or recommended | no        |
| [SSLErrorOverrideAllowed](#sslerroroverrideallowed)                       |                                  | mandatory only           | no        |
| [TabStripPosition](#tabstripposition)                                     | `tabs.position`                  | mandatory or recommended | no        |
| [TargetChannel](#targetchannel)                                           |                                  | mandatory only           | no        |
| [TargetVersionPrefix](#targetversionprefix)                               |                                  | mandatory only           | no        |
| [ToolbarPlacement](#toolbarplacement)                                     | `toolbar.placement`              | mandatory or recommended | no        |
| [UpdatePolicy](#updatepolicy)                                             |                                  | mandatory only           | no        |
| [UpdateURL](#updateurl)                                                   |                                  | mandatory only           | yes       |
| [URLAllowlist](#urlallowlist)                                             |                                  | mandatory only           | no        |
| [URLBlocklist](#urlblocklist)                                             |                                  | mandatory only           | no        |
| [WorkspacesEnabled](#workspacesenabled)                                   | `workspaces.enabled`             | mandatory or recommended | no        |

## ApplicationLocaleValue

The language of the menus, dialogs and pages of the browser: `system`, or a language code such as `en` or `de`.

- Value: string (must be system or a language code)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: yes
- Setting: `i18n.language`

A code without a translation shows English. Unlike in Chromium, a code with a region, such as `de-DE`, is not valid.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ApplicationLocaleValue": "de"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ApplicationLocaleValue /t REG_SZ /d "de" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ApplicationLocaleValue</key>
<string>de</string>
```

## AuthServerAllowlist

The servers that may get the sign-in of the system for integrated authentication, with Kerberos (Negotiate) or NTLM, as a list separated by commas, such as `*.example.com,example.com`.

- Value: string (at most 8192 characters)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

A `*` stands for any start of a name. Without the policy, the browser answers such a request only where the system allows it, such as for the Intranet zone on Windows. A change applies at the next read of the policies.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "AuthServerAllowlist": "*.example.com,example.com"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v AuthServerAllowlist /t REG_SZ /d "*.example.com,example.com" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>AuthServerAllowlist</key>
<string>*.example.com,example.com</string>
```

## AutoHideToolbar

Whether the tabs and the toolbar hide until they are needed, with the tab strip at the top and never in popups.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `toolbar.autoHide`

As a mandatory policy, it also keeps the command that turns the hiding on and off from running, and the layout presets of the settings page and the setup guide that would change it cannot be chosen.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "AutoHideToolbar": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v AutoHideToolbar /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>AutoHideToolbar</key>
<true/>
```

## AutoUpdateCheckPeriodMinutes

The minutes between two automatic checks for updates.

- Value: integer (at least 60; at most 43200)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Without the policy, the browser checks every 240 minutes.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "AutoUpdateCheckPeriodMinutes": 1440
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v AutoUpdateCheckPeriodMinutes /t REG_DWORD /d 1440 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>AutoUpdateCheckPeriodMinutes</key>
<integer>1440</integer>
```

## BlockThirdPartyCookies

Keeps cookies away from requests, responses, frames and workers of other sites than the one of the page.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: yes
- Setting: `privacy.blockThirdPartyCookies`

Chromium blocks them from the next start of the browser, with the policies that the last start read. Private windows always block them.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "BlockThirdPartyCookies": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v BlockThirdPartyCookies /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>BlockThirdPartyCookies</key>
<false/>
```

## BookmarkBarEnabled

Shows or hides the bookmarks bar.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `bookmarks.bar`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "BookmarkBarEnabled": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v BookmarkBarEnabled /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>BookmarkBarEnabled</key>
<true/>
```

## CommandPaletteEnabled

Turns the command palette and tab search on or off. While it is off, their shortcuts reach web pages.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `commandPalette.enabled`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "CommandPaletteEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v CommandPaletteEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>CommandPaletteEnabled</key>
<false/>
```

## ContentBlockerAllowedSites

The sites on which the content blocker is off, by host name or domain, such as `intranet.example.com`; a domain covers its hosts.

- Value: list of strings (each must be a host name; at most 10000 entries)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `contentBlocker.allowedSites`

Mandatory, the list replaces the one of people and they cannot change it, also not with the switches of the shield and of site information or an import of settings; `[]` allows no site. Recommended, it is the list that people start from.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ContentBlockerAllowedSites": ["intranet.example.com"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\ContentBlockerAllowedSites" /v 1 /t REG_SZ /d "intranet.example.com" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ContentBlockerAllowedSites</key>
<array>
  <string>intranet.example.com</string>
</array>
```

## ContentBlockerAnnoyancesEnabled

Turns the optional list of the content blocker against annoyances on or off.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `contentBlocker.annoyances`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ContentBlockerAnnoyancesEnabled": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ContentBlockerAnnoyancesEnabled /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ContentBlockerAnnoyancesEnabled</key>
<true/>
```

## ContentBlockerCookieNoticesEnabled

Turns the optional list of the content blocker against cookie notices on or off.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `contentBlocker.cookieNotices`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ContentBlockerCookieNoticesEnabled": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ContentBlockerCookieNoticesEnabled /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ContentBlockerCookieNoticesEnabled</key>
<true/>
```

## ContentBlockerEnabled

Turns the content blocker on or off.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `contentBlocker.enabled`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ContentBlockerEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ContentBlockerEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ContentBlockerEnabled</key>
<false/>
```

## DefaultBrowserSettingEnabled

`false` keeps people from making the browser their default browser. The setting then says that the organization manages it, and the browser refuses the change.

- Value: boolean
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "DefaultBrowserSettingEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DefaultBrowserSettingEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DefaultBrowserSettingEnabled</key>
<false/>
```

## DefaultPopupsSetting

Whether pages may open pop-ups without a click on all sites: `1` allows them, `2` blocks them, as the browser does without the policy.

- Value: integer (one of `1`, `2`)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `permissions.popups`

A pop-up that a click opens is never blocked. A site that `PopupsAllowedForUrls` or `PopupsBlockedForUrls` names follows those lists. As a mandatory policy, it also beats the choices that people made for single sites, as in Chrome: the settings, the pop-up blocker and site information show it as managed, and people can change neither the choice for all sites nor those for single sites. As a recommended policy, it is the choice that people start from, and their choices for single sites count.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "DefaultPopupsSetting": 1
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DefaultPopupsSetting /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DefaultPopupsSetting</key>
<integer>1</integer>
```

## DefaultSearchProviderSearchURL

The search address of the address bar and the new tab page.

- Value: string (at most 2048 characters; must be an https URL with {searchTerms} or %s)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: `search.urlTemplate`

An https address with `{searchTerms}`, as in Chrome, or `%s` where the search terms go, such as `https://search.example.com/search?q={searchTerms}`. Chrome's other parameters, such as `{inputEncoding}`, are not replaced.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "DefaultSearchProviderSearchURL": "https://search.example.com/search?q={searchTerms}"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DefaultSearchProviderSearchURL /t REG_SZ /d "https://search.example.com/search?q={searchTerms}" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DefaultSearchProviderSearchURL</key>
<string>https://search.example.com/search?q={searchTerms}</string>
```

## DeveloperToolsAvailability

`2` keeps the developer tools closed: Inspect in the context menu does nothing, the menus have no Developer tools or grey it out, and F12 and the other keys of the developer tools reach the page. `0` and `1` allow them for web pages, as in Chromium.

- Value: integer (one of `0`, `1`, `2`)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

The pages of the browser itself never get the developer tools.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "DeveloperToolsAvailability": 2
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DeveloperToolsAvailability /t REG_DWORD /d 2 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DeveloperToolsAvailability</key>
<integer>2</integer>
```

## DnsOverHttpsMode

How the browser looks up the addresses of sites: `automatic` uses DNS over HTTPS with the services of `DnsOverHttpsTemplates` or, without them, where the provider of the system offers it; `secure` only with the services of `DnsOverHttpsTemplates`; `off` never.

- Value: string (one of `automatic`, `secure`, `off`)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: `network.secureDns`

`secure` without a service works like `automatic`.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "DnsOverHttpsMode": "secure"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DnsOverHttpsMode /t REG_SZ /d "secure" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DnsOverHttpsMode</key>
<string>secure</string>
```

## DnsOverHttpsTemplates

The DNS over HTTPS services that `DnsOverHttpsMode` uses: `https://` URI templates, separated by spaces.

- Value: string (at most 2048 characters; must be addresses of DNS over HTTPS services)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: `network.secureDnsTemplates`

Templates that Chromium would refuse, such as ones with unbalanced braces or a variable in the host, are not valid.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "DnsOverHttpsTemplates": "https://dns.example.com/dns-query{?dns}"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DnsOverHttpsTemplates /t REG_SZ /d "https://dns.example.com/dns-query{?dns}" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DnsOverHttpsTemplates</key>
<string>https://dns.example.com/dns-query{?dns}</string>
```

## DownloadDirectory

The folder where downloads are saved; empty for the downloads folder of the system.

- Value: string (at most 4096 characters; must be an absolute path; must use only known variables)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `downloads.folder`

The browser replaces `${user_name}` and `${machine_name}`, as Chrome does on Linux, such as in `/home/${user_name}/Downloads`. It refuses the value with any other variable, such as `${user_home}` or the variables of Chrome on Windows and macOS (`${documents}`, `${users}`).

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "DownloadDirectory": "/srv/downloads"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v DownloadDirectory /t REG_SZ /d "D:\Downloads" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>DownloadDirectory</key>
<string>/srv/downloads</string>
```

## HomepageLocation

The page of the home button and of its shortcut, as an http or https address; empty for the new tab page.

- Value: empty or string (at most 8192 characters; must be an http or https address, or one without a scheme)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `home.page`

An address without a scheme, such as `intranet.example.com`, gets `https://`.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "HomepageLocation": "https://intranet.example.com/"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v HomepageLocation /t REG_SZ /d "https://intranet.example.com/" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>HomepageLocation</key>
<string>https://intranet.example.com/</string>
```

## HttpAllowlist

Hosts that HTTPS-First leaves on their insecure address, such as `intranet.example.com`. `[*.]example.com` and `*.example.com` also name every host below `example.com`.

- Value: list of strings (each must match `^(?:\[\*\.\]|\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*$`, in any case; at most 1000 entries)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: `privacy.httpAllowlist`

IP addresses, names without a dot and names that end in `.localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`, `.test`, `.example`, `.invalid` are never upgraded and need no entry.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "HttpAllowlist": ["intranet.example.com", "[*.]example.org"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\HttpAllowlist" /v 1 /t REG_SZ /d "intranet.example.com" /f
reg add "HKLM\SOFTWARE\Policies\Astela\HttpAllowlist" /v 2 /t REG_SZ /d "[*.]example.org" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>HttpAllowlist</key>
<array>
  <string>intranet.example.com</string>
  <string>[*.]example.org</string>
</array>
```

## HttpsOnlyMode

Whether HTTPS-First loads sites over HTTPS and warns before an insecure connection: `disallowed` turns it off, `force_enabled` and `force_balanced_enabled` keep it on.

- Value: string (one of `disallowed`, `force_enabled`, `force_balanced_enabled`)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: `privacy.httpsFirst`

The browser has one mode, so both values that keep it on do the same. Chrome's `allowed`, which leaves the choice to people, is not valid.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "HttpsOnlyMode": "disallowed"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v HttpsOnlyMode /t REG_SZ /d "disallowed" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>HttpsOnlyMode</key>
<string>disallowed</string>
```

## ImportEnabled

`false` turns off the import from other browsers, on the settings page and in the setup guide.

- Value: boolean
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ImportEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ImportEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ImportEnabled</key>
<false/>
```

## PictureInPictureEnabled

Turns the picture in picture of the browser on or off: its button next to the address bar and its menu items.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `pictureInPicture.enabled`

A video that shows in picture in picture stays there, and pages that offer picture in picture themselves keep it.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "PictureInPictureEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v PictureInPictureEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>PictureInPictureEnabled</key>
<false/>
```

## PopupsAllowedForUrls

The sites whose pages may open pop-ups without a click, in Chrome's patterns of sites: `example.com` names that host, `[*.]example.com` also every host below it, and `https://example.com:8443` narrows the scheme and the port, where `*` stands for any.

- Value: list of strings
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

The list wins over a choice of a person and over `DefaultPopupsSetting`. The pop-up blocker and site information show such a site as managed, and people cannot change it; the settings still list the choice that a person made for it. Where `PopupsBlockedForUrls` names the site as well, the more specific pattern decides, as in Chrome: a host alone before one with `[*.]` and a longer host before a shorter one, then a pattern with a port, then one with a scheme. So `https://sso.example.com` here is an exception to `[*.]example.com` there, on every port; for the same pattern in both lists, the blocked list wins. A pattern without a port names every port, also with a scheme, as in Chrome: `https://example.com` names `https://example.com:8443` as well, and `https://example.com:443` only the default port. A path is ignored, as in Chrome, so `https://portal.example.org/app/` names `https://portal.example.org`, and a final dot of a host does not count. Entries that are no patterns, such as `*.example.com` or `[*.]192.0.2.1`, are ignored and logged, and so are patterns of local files such as `file:///*`, which Chrome takes: pages of files follow the choice for all sites. A change applies to the next pop-up.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "PopupsAllowedForUrls": ["[*.]intranet.example.com", "https://portal.example.org"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\PopupsAllowedForUrls" /v 1 /t REG_SZ /d "[*.]intranet.example.com" /f
reg add "HKLM\SOFTWARE\Policies\Astela\PopupsAllowedForUrls" /v 2 /t REG_SZ /d "https://portal.example.org" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>PopupsAllowedForUrls</key>
<array>
  <string>[*.]intranet.example.com</string>
  <string>https://portal.example.org</string>
</array>
```

## PopupsBlockedForUrls

The sites whose pages may open pop-ups only after a click, in Chrome's patterns of sites such as `[*.]example.com`, as for `PopupsAllowedForUrls`, also while `DefaultPopupsSetting` allows pop-ups.

- Value: list of strings
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

The list wins over a choice of a person and over `DefaultPopupsSetting`. The pop-up blocker and site information show such a site as managed, and people cannot allow it; the settings still list the choice that a person made for it. Where `PopupsAllowedForUrls` names the site as well, the more specific pattern decides, as described there. Entries that are no patterns, such as `*.example.com`, are ignored and logged. A change applies to the next pop-up.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "PopupsBlockedForUrls": ["[*.]ads.example.com"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\PopupsBlockedForUrls" /v 1 /t REG_SZ /d "[*.]ads.example.com" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>PopupsBlockedForUrls</key>
<array>
  <string>[*.]ads.example.com</string>
</array>
```

## PrivateModeAvailability

`1` keeps people from opening private windows; `0` allows them.

- Value: integer (one of `0`, `1`)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

With `1`, the menus have no New private window or grey it out, and its shortcut reaches the page. Chrome's `2`, which makes every window private, is not supported and not valid.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "PrivateModeAvailability": 1
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v PrivateModeAvailability /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>PrivateModeAvailability</key>
<integer>1</integer>
```

## PromptForDownloadLocation

Whether the browser asks where to save each download.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `downloads.ask`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "PromptForDownloadLocation": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v PromptForDownloadLocation /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>PromptForDownloadLocation</key>
<true/>
```

## ProxyBypassList

The hosts that `ProxyMode` `fixed_servers` reaches without the proxy, separated by commas, such as `*.intranet.example.com,192.168.0.0/16`.

- Value: string (at most 8192 characters)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

Chromium's format: a `*` stands for any start of a name, `<local>` for names without a dot, and an address with `/` for a range of IP addresses. `localhost` and the loopback addresses never go through the proxy.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ProxyBypassList": "*.intranet.example.com,<local>"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ProxyBypassList /t REG_SZ /d "*.intranet.example.com,<local>" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ProxyBypassList</key>
<string>*.intranet.example.com,&lt;local&gt;</string>
```

## ProxyMode

How the browser finds its proxy: `direct` uses none, `system` the settings of the system, `auto_detect` looks for a proxy script in the network (WPAD), `fixed_servers` uses `ProxyServer`, and `pac_script` the script at `ProxyPacUrl`.

- Value: string (one of `direct`, `system`, `auto_detect`, `fixed_servers`, `pac_script`)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

As in Chrome, the other proxy policies count only in the modes that use them: `ProxyServer` and `ProxyBypassList` with `fixed_servers`, `ProxyPacUrl` with `pac_script`. `fixed_servers` without `ProxyServer` and `pac_script` without `ProxyPacUrl` set no proxy; then, as without `ProxyMode`, the browser uses the settings of the system or the switches it was started with. A value that does nothing is logged as `Policy value has no effect`. A change applies to every window, private windows and workspaces that keep their data apart included, at the next read of the policies, and closes the open connections. Chrome's `ProxySettings` is not supported.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ProxyMode": "fixed_servers"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ProxyMode /t REG_SZ /d "fixed_servers" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ProxyMode</key>
<string>fixed_servers</string>
```

## ProxyPacUrl

The address of the proxy script (PAC file) of `ProxyMode` `pac_script`, such as `https://wpad.example.com/proxy.pac`.

- Value: string (at most 8192 characters; must be an http, https or data address)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

A `data:` address that holds the script works too; a local file does not, as in Chrome.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ProxyPacUrl": "https://wpad.example.com/proxy.pac"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ProxyPacUrl /t REG_SZ /d "https://wpad.example.com/proxy.pac" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ProxyPacUrl</key>
<string>https://wpad.example.com/proxy.pac</string>
```

## ProxyServer

The proxy of `ProxyMode` `fixed_servers`, as `host:port` or as an address such as `http://proxy.example.com:3128` or `socks5://proxy.example.com:1080`.

- Value: string (not empty; at most 2048 characters)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

Chromium's rules for each scheme work too, such as `http=proxy1:80;https=proxy2:443`.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "ProxyServer": "proxy.example.com:3128"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ProxyServer /t REG_SZ /d "proxy.example.com:3128" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ProxyServer</key>
<string>proxy.example.com:3128</string>
```

## ReaderViewEnabled

Turns the reader view on or off. While it is off, the browser checks no page for an article.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `reader.enabled`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ReaderViewEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ReaderViewEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ReaderViewEnabled</key>
<false/>
```

## RestoreOnStartup

What the browser opens when it starts, with Chromium's numbers: `1` the last session, `4` the pages of `RestoreOnStartupURLs`, `5` a new tab page.

- Value: integer (one of `1`, `4`, `5`)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `startup.page`

After the browser did not quit normally, as after a crash, it brings the last session back; only a mandatory `RestoreOnStartup` keeps the start to its value then, as on shared computers.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "RestoreOnStartup": 4
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v RestoreOnStartup /t REG_DWORD /d 4 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>RestoreOnStartup</key>
<integer>4</integer>
```

## RestoreOnStartupURLs

The pages that open at the start when `RestoreOnStartup` is `4`, in this order.

- Value: list of strings (each at most 8192 characters; each must be an http or https address, or one without a scheme; at most 100 entries)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `startup.urls`

An address without a scheme, such as `intranet.example.com`, gets `https://`. As in Chrome, the value is a list, also for one page.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "RestoreOnStartupURLs": ["https://intranet.example.com/", "https://mail.example.com/"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\RestoreOnStartupURLs" /v 1 /t REG_SZ /d "https://intranet.example.com/" /f
reg add "HKLM\SOFTWARE\Policies\Astela\RestoreOnStartupURLs" /v 2 /t REG_SZ /d "https://mail.example.com/" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>RestoreOnStartupURLs</key>
<array>
  <string>https://intranet.example.com/</string>
  <string>https://mail.example.com/</string>
</array>
```

## SetupGuideEnabled

`false` keeps the setup guide from opening on the first start of a profile.

- Value: boolean
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Starting the browser with `--no-first-run` does the same for one start.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "SetupGuideEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v SetupGuideEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>SetupGuideEnabled</key>
<false/>
```

## ShowHomeButton

Shows or hides the home button of the toolbar.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `home.button`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ShowHomeButton": true
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ShowHomeButton /t REG_DWORD /d 1 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ShowHomeButton</key>
<true/>
```

## SleepingTabsEnabled

Whether tabs go to sleep by themselves after they were not used for a while. People can still put a tab to sleep from its menu.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `tabs.sleep`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "SleepingTabsEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v SleepingTabsEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>SleepingTabsEnabled</key>
<false/>
```

## SleepingTabsTimeout

How many seconds a tab stays unused before it goes to sleep, with the values of Microsoft Edge.

- Value: integer (one of `30`, `300`, `900`, `1800`, `3600`, `7200`, `10800`, `21600`, `43200`)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `tabs.sleepAfter`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "SleepingTabsTimeout": 1800
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v SleepingTabsTimeout /t REG_DWORD /d 1800 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>SleepingTabsTimeout</key>
<integer>1800</integer>
```

## SplitViewEnabled

Turns split view on or off. Off ends the split views that show.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `splitView.enabled`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "SplitViewEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v SplitViewEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>SplitViewEnabled</key>
<false/>
```

## SSLErrorOverrideAllowed

`false` keeps people from continuing to a site whose certificate is not trusted; certificates accepted earlier in the session are refused again at once, also on connections that are still open.

- Value: boolean
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "SSLErrorOverrideAllowed": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v SSLErrorOverrideAllowed /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>SSLErrorOverrideAllowed</key>
<false/>
```

## TabStripPosition

Where the tab strip is: at the top, at the bottom, or on the left or right side.

- Value: string (one of `top`, `bottom`, `left`, `right`)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `tabs.position`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "TabStripPosition": "left"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v TabStripPosition /t REG_SZ /d "left" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>TabStripPosition</key>
<string>left</string>
```

## TargetChannel

The update channel. The beta channel also receives the stable releases.

- Value: string (one of `stable`, `beta`)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

A switch from beta to stable never installs an older version; the browser stays on its version until a stable release overtakes it.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "TargetChannel": "stable"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v TargetChannel /t REG_SZ /d "stable" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>TargetChannel</key>
<string>stable</string>
```

## TargetVersionPrefix

Installs only versions that start with this prefix, such as `0.1`: the highest version of the feed that matches.

- Value: string (must be a version prefix)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "TargetVersionPrefix": "0.1"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v TargetVersionPrefix /t REG_SZ /d "0.1" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>TargetVersionPrefix</key>
<string>0.1</string>
```

## ToolbarPlacement

Whether the address bar has a row of its own below the tabs (`own-row`) or shares the row of the tabs (`tab-row`).

- Value: string (one of `own-row`, `tab-row`)
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `toolbar.placement`

It applies only with the tab strip at the top.

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "ToolbarPlacement": "tab-row"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v ToolbarPlacement /t REG_SZ /d "tab-row" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>ToolbarPlacement</key>
<string>tab-row</string>
```

## UpdatePolicy

How the browser updates itself: `0` not at all, `1` by itself, `2` only when people ask for it.

- Value: integer (one of `0`, `1`, `2`)
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

With `2`, people check for updates in About, which also shows the state of the updates. A change applies at once: `0` stops the checks, cancels a download that runs and drops an update that is ready. Installations that the system or IT updates, such as the deb, rpm and MSI packages, never update themselves.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "UpdatePolicy": 0
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v UpdatePolicy /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>UpdatePolicy</key>
<integer>0</integer>
```

## UpdateURL

The address of an organization mirror of the update feed, instead of the website of the project.

- Value: string (must be a URL; must be an http or https URL)
- Levels: mandatory only
- Sensitive: yes, applies only from machine-wide mandatory sources
- Restart needed: no
- Setting: none

The browser reads `updates/v1/index.json` and `updates/v1/releases/<version>.json` below this address and checks their signatures as on the website.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "UpdateURL": "https://updates.example.com/"
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v UpdateURL /t REG_SZ /d "https://updates.example.com/" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>UpdateURL</key>
<string>https://updates.example.com/</string>
```

## URLAllowlist

The exceptions of `URLBlocklist`, as filters of the same format, such as `mail.example.com` with a blocklist of `*`.

- Value: list of strings
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Of the filters of both lists that match an address, the most specific decides: `*` counts least, a host with a leading `.` more than one with its subdomains, then the longer host, the longer path and the more parameters of the query; on a tie, the allowlist wins. The first 1000 entries count.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "URLAllowlist": ["mail.example.com"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\URLAllowlist" /v 1 /t REG_SZ /d "mail.example.com" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>URLAllowlist</key>
<array>
  <string>mail.example.com</string>
</array>
```

## URLBlocklist

The addresses that pages and frames may not open, as filters such as `example.com`; such a tab says that the organization blocks the site.

- Value: list of strings
- Levels: mandatory only
- Sensitive: no
- Restart needed: no
- Setting: none

Chrome's filter format, `[scheme://][.]host[:port][/path][?query]`: a host also blocks its subdomains unless it starts with `.`, `*` blocks every address, `https://*` every address of a scheme and `*:8080` a port; a path blocks the addresses that start with it, and `?key=value` those with that parameter, with a final `*` for the start of a value. `file:///home/` blocks the local files below a folder, and on Windows `file:///C:/Users/`, also written with a lower-case drive or with `\`. As in Chrome, the first 1000 entries count; entries that are no filters and those after the 1000th are ignored and logged as `Policy entries ignored` with their positions. The browser's own pages are never blocked, and as in Chrome, `*` does not block the internal pages of Chromium, such as its PDF viewer and the developer tools, which `chrome-extension://*` and `devtools://*` block. A change applies to the next pages that load, at the next read of the policies.

Linux, in a file in `/etc/astela/policies/managed/`:

```json
{
  "URLBlocklist": ["example.com", "*:8080"]
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela\URLBlocklist" /v 1 /t REG_SZ /d "example.com" /f
reg add "HKLM\SOFTWARE\Policies\Astela\URLBlocklist" /v 2 /t REG_SZ /d "*:8080" /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>URLBlocklist</key>
<array>
  <string>example.com</string>
  <string>*:8080</string>
</array>
```

## WorkspacesEnabled

Turns workspaces on or off. Off shows the tabs of all workspaces of a window together; the workspaces come back when the policy turns them on again.

- Value: boolean
- Levels: mandatory or recommended
- Sensitive: no
- Restart needed: no
- Setting: `workspaces.enabled`

Linux, in a file in `/etc/astela/policies/managed/` or `/etc/astela/policies/recommended/`:

```json
{
  "WorkspacesEnabled": false
}
```

Windows:

```bat
reg add "HKLM\SOFTWARE\Policies\Astela" /v WorkspacesEnabled /t REG_DWORD /d 0 /f
```

macOS, in a configuration profile for `io.github.secoolioo.astela`:

```xml
<key>WorkspacesEnabled</key>
<false/>
```
