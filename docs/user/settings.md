# Settings

> **Status:** available from 0.1.0-beta.3.

Open the settings from the menu button at the right end of the toolbar, then **Settings**. On macOS, the application menu has **Settings…** as well, and Cmd+, opens them. The settings open in a new tab, or in place of the new tab page when the current tab shows it; if a tab of the same window shows them already, that tab comes to the front.

Every change is kept when the browser restarts, and most apply at once, in every window. Three settings take full effect only after a restart: [Title bar](#appearance), [Block third-party cookies](#privacy) and [Language of the browser](#languages). After you change one of them, it says _Takes effect after a restart_, and the page offers **Restart now**.

## Find a setting

From 0.1.0-beta.5, the field at the top of the page finds settings by their names, their descriptions and words that people look for, such as _vertical_ for the tabs at the side. It understands English and German words in either language. A wide window shows the sections of the page at its left; a click takes you to a section, and the one in view is marked.

Every section and every setting has an address of its own, such as `app://settings/#privacy` or `app://settings/#tabs.position`. Opening it, also from a bookmark or another tab, shows that part of the page and puts the keyboard focus on it. From 0.1.0-beta.7, the links of the browser to a setting, such as **Content blocker settings** in the popover of the [content blocker](content-blocker.md), show it and give it the focus also when the settings show its address already. The [command palette](command-palette.md) finds settings too, with `#` and a space in front of the words only settings, and opens the settings at the row you choose.

## Changed settings, reset, export and import

From 0.1.0-beta.5, **Show changed settings** lists only the settings that differ from their defaults. **Reset** next to such a setting sets it back; **Reset all settings…** sets every setting back after a question.

**Export settings…** saves the settings that you changed in a file, and **Import settings…** reads such a file, on this or another computer. The file holds the values only, never passwords or browsing data, but its values tell about you: the sites that you gave permissions or turned the content blocker off for, the pages that open at start, the home page, the shortcuts of the new tab page, your search engines, and the address of a secure DNS service. The folder of downloads stays out, as it belongs to this computer. An import tells how many settings it took over; it skips settings that your organization manages, values that are not valid, a background image of the new tab page, whose file only the browser that exported it keeps, and keyboard shortcuts from a computer with another system, as macOS and Windows or Linux name the keys differently. A file that holds no settings of Astela changes nothing.

## Settings that your organization manages

A setting that a policy of your organization sets shows a lock and _Managed by your organization_; it cannot be changed, reset or imported. A setting whose value your organization only recommends shows _Recommended by your organization_; you can change it, and Reset brings the recommended value back. When your organization set a value that Astela cannot use, the setting says so, such as _Your organization's value for the policy ShowHomeButton is not valid and is ignored._, and works as if the organization had set nothing; tell your administrator, who finds the reason in the log of the browser.

## Appearance

- **Color mode:** System follows the light or dark mode of your operating system; Light and Dark always use one of them. Web pages that offer a dark design follow this choice too.
- **Theme:** from 0.1.0-beta.5, the colors of the browser's windows and pages: Astela, Paper, Forest, Ocean and Slate, each with a light and a dark mode, and True Dark, whose dark mode is black for OLED screens. **Custom** lets you choose the background, panels, fields and bars, the color under the pointer, text, secondary text and lines for each mode; every change shows at once in every window. The page warns when a text has less than 4.5:1 contrast on a surface. **Start from** copies the colors of a built-in theme, and **Export…** and **Import…** save the colors in a file and read them from one. From 0.1.0-beta.7, the dark mode of every theme, a custom one included, has calmer lines, and popovers, suggestions and dialogs lie half a step lighter than the panels; the surfaces of the built-in dark modes but True Dark step evenly.
- **Accent color:** Astela, the violet of the logo, which shows progress in the blue of the logo, and the default; blue, teal, green, orange, red, graphite, or any color you pick. A picked color keeps its hue; Astela only makes it darker in light mode or lighter in dark mode where that is needed to stay readable.
- **Layout:** from 0.1.0-beta.7, Classic, Compact, Zen or Vertical sets Tabs, Address bar, Hide the tabs and the toolbar until you need them, and Density at once; see [layouts](layouts.md). A layout is checked while the four settings have its values, and _Your own arrangement_ shows once you changed one of them.
- **Density:** Compact, Normal or Comfortable changes the height of the tabs, the toolbar, the buttons and fields, and the space between them, in the browser's own pages as well. From 0.1.0-beta.8, every density and text size is a step larger, and in dark mode the lines, the address field and the active tab of a vertical list stand out more.
- **Text size:** from 0.1.0-beta.5, Small, Medium, Large or Larger changes the size of the text in the toolbar, the tabs, the popovers and the browser's own pages. The menus keep the size of the system. Web pages keep their size; zoom them with `Ctrl` and `+` (`Command` and `+` on macOS).
- **Page zoom:** from 0.1.0-beta.5, the zoom of sites that you have not zoomed yourself, from 25 to 500 %. A site that you zoomed keeps its zoom; choosing its zoom in the address bar sets it back to this one.
- **Text size of web pages** and **Fonts of web pages:** from 0.1.0-beta.5, the size of text and the standard, serif, sans serif and fixed width fonts of web pages that set none themselves, as in other browsers. Tabs that open after a change use them; tabs that are open keep what they had. An empty font field keeps the default.
- **Font of the browser:** from 0.1.0-beta.5, the name of a font installed on your computer, such as Inter, for the text of the browser itself. An empty field, the default, uses the font of the system.
- **Toolbar:** from 0.1.0-beta.5, which of the reader view, picture in picture, the bookmark star, the content blocker and downloads show next to the address bar, and in which order; the arrows move a button to the left or the right. The reader view shows on pages with an article and picture in picture while a video plays, both from 0.1.0-beta.7, and downloads after the first download. A toolbar that you changed before 0.1.0-beta.7 gets no button of the reader view or of picture in picture until you check it here. Without the downloads button, `Ctrl+J` (`Command+Option+L` on macOS) opens the list of downloads at the menu button. Hiding the content blocker's button keeps the blocker on; **Sites without blocking** below turns it off for a site.
- **Tabs:** Top and Bottom show the tabs in a row above or below the page; Left and Right show them as a list at that side of the window.
- **Address bar:** from 0.1.0-beta.7, In its own row below the tabs, or Next to the tabs, in one row with them; see [the address bar next to the tabs](layouts.md#the-address-bar-next-to-the-tabs). It needs the tabs at the top.
- **Hide the tabs and the toolbar until you need them:** from 0.1.0-beta.7, gives the page the room of the tabs and the toolbar, which show over the page when the pointer reaches the top edge, when you go to the address bar, open the find bar or a menu of the toolbar, and for a moment when a tab shows another site; see [tabs and toolbar that hide](layouts.md#tabs-and-toolbar-that-hide). It needs the tabs at the top. Your organization can set or recommend this and the address bar.
- **Title bar:** from 0.1.0-beta.6, With the tabs makes the top row of the window, the tabs or the toolbar, its title bar: drag its free space to move the window. Some space after its last button stays free for that, also when the tabs fill the row. The buttons to minimize, maximize and close the window sit in its corner; on Windows and Linux, they take the color of the row, and on Linux they sit where your desktop puts them, at the left end, the right end or both. In full screen, the row leaves no room for them. Web pages cannot make parts of the window move it. Of the system brings back the title bar of your operating system above it. The change applies after a restart.
- **Show bookmarks bar:** shows the [bookmarks bar](bookmarks.md#bookmarks-bar) below the toolbar.
- **Split view:** from 0.1.0-beta.7, lets a window show two tabs side by side, from the menu of a tab or with a keyboard shortcut; see [split view](tabs.md#split-view). Turning it off ends the split views that show; the menus no longer offer it, and its shortcut reaches web pages. Your organization can turn it on or off.
- **Workspaces:** from 0.1.0-beta.7, a button at the start of the tabs switches between [workspaces](workspaces.md), each with tabs, a name, an icon and a color of its own. Off shows the tabs of every workspace together, in the default workspace; the button, the shortcuts and **Move to workspace** in the menu of a tab are gone. Your organization can turn it on or off.

## On startup

- **Open:** Last session reopens the windows and tabs you had open when the browser closed; New tab page starts with a single new tab; Specific pages, from 0.1.0-beta.5, opens the pages of the list below it in one window. Restored tabs load when you first open them, so a start with many tabs stays fast. From 0.1.0-beta.7, every tab comes back with its back and forward history, also across the browser's own pages, and a page comes back at its scroll position, with what you typed into its fields; windows come back in full screen where they were, and the window you used last comes to the front.
- **After a crash:** from 0.1.0-beta.7, when Astela did not quit normally, because it crashed or was ended, the last session comes back at the next start, also when Open is New tab page or Specific pages; no question asks first. From 0.1.0-beta.8, signing out of Windows or shutting it down while Astela runs counts as a normal quit: Astela saves your tabs, the cookies of sites and the settings first. A shutdown that Windows forces without asking still counts as a crash. When your organization sets Open so that you cannot change it, the start follows that setting; a value that it only suggests does not stop the session from coming back.
- **Pages to open:** the pages that Specific pages opens, in their order. Type an address in the field below the list and press Enter to add one, or choose **Remove**. As with a restored session, only the first page loads at once; the others load when you show them.
- **Show home button:** from 0.1.0-beta.5, a home button next to Reload, which opens the home page in the current tab. `Alt+Home` (`Command+Shift+H` on macOS) does the same, also without the button.
- **Home page:** the page of the home button. An empty field opens the new tab page.

On macOS, Astela reopens its windows itself, as **Open** says, so macOS does not ask whether to reopen them, also not after Astela quit unexpectedly.

## New tab page

- **Show the search field** and **Show a clock:** from 0.1.0-beta.5, what the [new tab page](new-tab-page.md) shows. The search field is on and the clock off by default; the clock shows the time of your computer and changes once a minute while the page shows.
- **Most visited sites:** from 0.1.0-beta.5, off by default. The new tab page also shows up to 8 sites that you open most often, from the history of regular windows; private windows show none.
- **Background:** from 0.1.0-beta.5, the background of the new tab page: none, one color, a gradient of two colors, or an image of yours (PNG, JPEG, WebP, GIF or AVIF, at most 10 MB). The browser copies the image into the profile, so moving or deleting the original changes nothing.
- **Shortcuts:** up to 12 pages, each with a title, that the new tab page shows below the search field. A click opens the page in the tab.

## Downloads

- **Save downloads in:** from 0.1.0-beta.5, the folder where downloads are saved; by default the downloads folder of the system. **Change…** picks another one in the dialog of the system. When your organization sets or recommends the folder, the row shows that folder with the note of the organization.
- **Ask where to save each file:** asks before each download where to save it and suggests that folder. The download starts meanwhile under the name of the file with `.part` added; a cancelled question cancels it. When your organization sets the folder, every download goes there and the question stays off.

## Page tools

- **Offer the reader view:** from 0.1.0-beta.7, on by default. On pages with an article, a button next to the address bar shows the article alone, as the [reader view](page-tools.md#reader-view) describes; Astela looks for the article in the page itself, and nothing leaves your computer. Turned off, open reader views end, and the button, the items of the menus and the key `F9` (`Option+Command+R` on macOS) are gone; the key then reaches the page. Your organization can turn it off or recommend a value with the policy `ReaderViewEnabled`.
- **Font of the reader view:** the font of the browser, which **Font of the browser** under **Appearance** sets, or the serif font of web pages, which **Fonts of web pages** sets. An open reader view takes it at once; its text has the text size of web pages.
- **Offer picture in picture:** from 0.1.0-beta.7, on by default. While a video plays, a button next to the address bar shows it in a small window above other windows, as [picture in picture](page-tools.md#picture-in-picture) describes; the browser menu, the View menu of macOS and the context menu of a video have it too. Turned off, the button and the items are gone, and a key that you gave the command under **Keyboard shortcuts** reaches the page; a video that shows in picture in picture stays there, and pages that offer picture in picture themselves keep it, and their tabs stay awake while a video shows in it. Your organization can turn it off or recommend a value with the policy `PictureInPictureEnabled`.

## Performance

- **Put inactive tabs to sleep:** from 0.1.0-beta.7, on by default. A tab that you have not used for a while gives its memory back and loads again with its history when you open it; see [Sleeping tabs](tabs.md#sleeping-tabs). Tabs that play sound or a video, show a video in picture in picture, use the camera, the microphone or the screen, download a file or are pinned stay awake, and so do pages that you typed into since they loaded. Turning it off wakes no tab, and you can still put a tab to sleep from its menu.
- **Put tabs to sleep after:** how long a tab stays unused in the background before it sleeps: from 5 minutes to 12 hours, 1 hour by default. It cannot be changed while tabs do not go to sleep by themselves. A policy of your organization or an imported settings file can also set 30 seconds; the list shows it only then.

## Languages

- **Language of the browser:** from 0.1.0-beta.5, the language of the menus, the dialogs and the pages of Astela, such as the settings and the new tab page. Same as the system follows the language of your operating system; English and Deutsch set one. Websites keep their own language.

The language changes when the browser starts again. Until then, the settings page says that some changes take effect after a restart and offers **Restart now**, which quits Astela and starts it again with the windows and tabs that were open, also when it otherwise starts with a new tab page.

## Search

- **Search engine:** DuckDuckGo, Google, Bing, Startpage, Ecosia, Brave Search or Qwant. The address bar and the [new tab page](new-tab-page.md) search with it.
- **Custom:** any search address that starts with `https://` and contains `%s` where the search terms go, for example `https://search.example/?q=%s`.
- **Search engines and keywords:** from 0.1.0-beta.5, a keyword and a space before a search in the address bar search with that engine, such as `@google astela`. The built-in engines have the keywords `@duckduckgo`, `@google`, `@bing`, `@startpage`, `@ecosia`, `@brave` and `@qwant`. Add an engine with a name, a keyword that starts with neither `!` nor `@`, and its search address with `%s`; it can then also be the search engine above.
- **Search sites with !shortcuts:** from 0.1.0-beta.5, a `!bang` at the start or the end of a search searches a site instead, such as `!w astela` on Wikipedia or `astela !gh` on GitHub. **All shortcuts** lists them; an unknown one searches with the search engine. It is on by default.

## Privacy

- **Block ads and trackers:** turns the [content blocker](content-blocker.md) on or off. It is on by default.
- **Hide cookie notices** and **Hide annoyances:** add the lists of EasyList and uBlock Origin against cookie notices, or against newsletter boxes, chat and social widgets, notifications and other annoyances. Both are off by default.
- **Sites without blocking:** the sites on which the content blocker is off, each with the button **Remove**. Type a site's name or address in the field below the list and choose **Add** to add one.
- **Block third-party cookies:** from 0.1.0-beta.5, on by default. Other sites than the one you visit can neither read nor store cookies on its pages: their requests go without cookies, the cookies they send back are not stored, and their scripts and workers find none. This stops the most common kind of tracking across sites; a sign-in that runs in a frame of another site may need the setting off. While the setting is on, such a frame cannot get its cookies by asking for them either (the Storage Access API), so the site learns at once that it has none; with the setting off, it learns that it has them. A change takes full effect after a restart, which **Restart now** does at once. Private windows always block third-party cookies.
- **Always use secure connections:** from 0.1.0-beta.5, on by default. The browser opens sites over HTTPS, also when a link or a bookmark names their insecure `http://` address. When a site has no secure connection, a [warning](page-problems.md#sites-without-a-secure-connection) appears first. Local addresses, such as `localhost`, IP addresses and names without a dot, keep their address.
- **Use secure DNS:** from 0.1.0-beta.5. The browser looks up the addresses of sites over an encrypted connection, so others in the network do not see which sites you open. By default it does so with the provider of your system or network where that provider offers DNS over HTTPS, and looks up addresses as before where it does not. Choosing a provider, such as Cloudflare, Google, Quad9 or Mullvad, or another service by the https address of its DNS over HTTPS service, looks up every address only there. Off looks up addresses as the system does.
- **Clear browsing data:** from 0.1.0-beta.5, **Clear…** asks for a time range and what to clear: the history of the pages you opened in that time, cookies and other site data, and cached images and files. From 0.1.0-beta.7, clearing the history for all time also clears the back and forward lists of the open tabs and of the saved session with its backup copy, so each tab keeps only the page it shows; a shorter time range keeps them. Cookies, site data and the cache are always cleared completely, because the engine keeps no time for them; clearing cookies signs you out of most sites, also of those that asked for a user name and password in a dialog. Private windows keep nothing to clear. From 0.1.0-beta.7, [site information](address-bar.md#cookies-and-site-data) deletes the cookies and site data of one site instead.
- **Site permissions:** what each site may use after you answered its question, such as the camera or notifications, and from 0.1.0-beta.7 the sites that may open **Pop-ups** without a click. Change an answer between **Allowed** and **Blocked**, or choose **Remove**, and the site asks again; for **Pop-ups**, which no site asks for, its pop-ups are blocked again. From 0.1.0-beta.7, site information changes them for the site of the page as well, and its **Site permissions in the settings** opens this row. See [Site permissions](site-permissions.md).

## Keyboard shortcuts

- **Command palette and tab search:** from 0.1.0-beta.7, the [command palette](command-palette.md), which `Ctrl+K` (`Command+K` on macOS) opens, and tab search, which `Ctrl+Shift+A` (`Command+Shift+A`) opens. It is on by default. When it is off, these shortcuts reach web pages, the menus have no items for the palette, and the rows of its two commands under the shortcuts show none. Your organization can manage it.
- **Shortcuts of the commands:** from 0.1.0-beta.5, every command with its shortcuts, which you can change or reset; see [keyboard shortcuts](keyboard-shortcuts.md#changing-shortcuts).
- **Open the menu with Alt:** from 0.1.0-beta.7, on Windows and Linux. Pressing and releasing Alt alone opens the browser menu, as F10 does. Turn it off if a site needs the Alt key. It is on by default; on macOS, whose menu bar opens the menus, the setting does not show.

## Default browser

- **Make default:** makes Astela the browser that opens links from other apps. See [Default browser](default-browser.md).

## Import from another browser

- **Import:** bookmarks and history from Chrome, Edge, Brave, Vivaldi, Opera, Firefox and other browsers on this computer, and open tabs from Firefox and the browsers based on it. See [Import from other browsers](import.md).

## Setup

- **Setup guide:** opens the [setup guide](setup-guide.md) again in a new tab.

Settings that your organization manages are shown as such and cannot be changed.

## About and updates

**About Astela** in the browser menu, and on macOS in the application menu, shows the version of Astela and of what it is built on. From 0.1.0-beta.7, it also tells the state of the updates: up to date with the time of the last check, checking, downloading, ready to install when you quit Astela, the last check failed and why, or why Astela does not update itself, such as when your organization turned updates off or when your system or your IT department installs them. From 0.1.0-beta.8, that is also the case on a Mac where you may not change the app, as when your IT department installed it for everyone, since macOS would ask you for the password of an administrator at every quit. When you start Astela on a Mac from its disk image, or from the folder that you downloaded it to, macOS runs it from a place that nobody can change. If you may change the Applications folder, as the administrators of the Mac may, About asks you instead to move Astela there and to open it from there to get updates; if you may not, About says that your system or your IT department installs them, as Astela would not update itself for you in the Applications folder either. While no check runs, **Check for updates** checks at once: About says that it checks and shows again with the answer as soon as there is one; this is how updates come when your organization allows them only on request.
