/**
 * The decisions about the sign-in forms of web pages, which the saved passwords fill and which
 * offer to save the password that people signed in with (ADR 0073): which frames get which saved
 * accounts, whether to ask to save or to update a password, and where the list of accounts lies.
 */

/** A saved password, as these decisions read it. */
export interface SavedLogin {
  readonly id: string;
  /** The origin of its site, such as `https://example.com`. */
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  /** When it was last filled in or copied, in milliseconds since 1970; 0 when never. */
  readonly lastUsed: number;
}

/** What a sign-in form of a site sent, after the person typed its password. */
export interface SentLogin {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

/** A rectangle, in pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The most accounts that the list offers; it scrolls past {@link listRows}. */
export const maxAccounts = 100;

/** The most rows that the list shows at once. */
export const listRows = 8;

/**
 * The origin whose saved passwords a frame may get, and for which it may offer to save one:
 * its own, when it is an `http` or `https` origin and every frame around it, up to the top
 * frame of its page, has the same one. A frame of another site in a page, and a page in a frame
 * of another site, get none, also when the person would choose an account there: no site sees
 * the passwords of another, nor gets a page of its own to show a form of another site. The
 * origins must match exactly, so a page over `http` never gets what was saved for `https`.
 * @param origins - The origins of the frame and of the frames around it, from the frame up to
 *   the top frame, as Chromium writes them, such as `https://example.com`.
 * @returns The origin, or `undefined` when the frame gets no saved passwords.
 */
export function signInOrigin(origins: readonly string[]): string | undefined {
  const [origin] = origins;
  if (origin === undefined || !/^https?:\/\/[^/?#\s]+$/.test(origin)) return undefined;
  return origins.every((other) => other === origin) ? origin : undefined;
}

/**
 * The saved accounts that a field of a sign-in form offers: those of the frame's origin, the one
 * used last first, then by user name, and no more than {@link maxAccounts}.
 * @param saved - Saved passwords.
 * @param origin - The origin that the frame may get, from {@link signInOrigin}.
 */
export function accountsFor(saved: readonly SavedLogin[], origin: string): SavedLogin[] {
  return saved
    .filter((entry) => entry.origin === origin)
    .toSorted((a, b) => b.lastUsed - a.lastUsed || a.username.localeCompare(b.username))
    .slice(0, maxAccounts);
}

/** What to do with a password that a sign-in form sent. */
export type SaveDecision =
  | { readonly kind: 'none' }
  /** The vault holds the password for the user name already: it only counts as used. */
  | { readonly kind: 'used'; readonly id: string }
  /** The question offers to save a new password. */
  | { readonly kind: 'save' }
  /** The vault holds another password for the user name: the question offers to update it. */
  | { readonly kind: 'update'; readonly id: string };

/**
 * Whether the browser asks to save a password that a sign-in form sent, as Chrome does after a
 * sign-in. A private window never asks and never writes, and neither does a form without a
 * password. A password that the vault holds already for the site and user name only counts as
 * used, and so does a password that a form without a user name sent, such as the second page of
 * a sign-in, when the vault holds it for the site: for the account used last of those that have
 * it. Otherwise the browser asks only while people want the question and new passwords may be
 * saved: to update the saved password of the user name, or to save a new one.
 * @param saved - The saved passwords of the site.
 * @param sent - What the form sent.
 * @param state - Whether the window is private, whether the setting offers to save passwords,
 *   and whether new passwords may be saved, which an organization can forbid.
 */
export function saveDecision(
  saved: readonly SavedLogin[],
  sent: SentLogin,
  state: { readonly privateWindow: boolean; readonly offer: boolean; readonly allowed: boolean },
): SaveDecision {
  if (state.privateWindow || sent.password === '') return { kind: 'none' };
  const site = saved.filter((entry) => entry.origin === sent.origin);
  const same = site.find((entry) => entry.username === sent.username);
  const used =
    sent.username === ''
      ? site
          .filter((entry) => entry.password === sent.password)
          .toSorted((a, b) => b.lastUsed - a.lastUsed)[0]
      : same?.password === sent.password
        ? same
        : undefined;
  if (used !== undefined) return { kind: 'used', id: used.id };
  if (!state.offer || !state.allowed) return { kind: 'none' };
  return same === undefined ? { kind: 'save' } : { kind: 'update', id: same.id };
}

/**
 * Room beside and below the list for its shadow, in pixels, as for the suggestions of the
 * address bar: the view of the overlay cannot paint outside its bounds.
 */
const side = 24;
const below = 32;

/** The narrowest and the widest list, without the room for its shadow. */
const minWidth = 240;
const maxWidth = 480;

/**
 * Where something of a size starts along one axis so that it lies inside a room: at its place if
 * it fits there, moved back into the room otherwise, and at the room's start if it is larger.
 */
function inside(place: number, start: number, room: number, size: number): number {
  return Math.max(start, Math.min(place, start + room - size));
}

/**
 * Where the list of saved accounts lies in the window: below the field that asked for it, as
 * wide as the field within limits, as high as its rows, at most {@link listRows}, with room for
 * its shadow, and inside the page, however the frame reports its field, so that no page can put
 * the list over the toolbar of the browser or over another page.
 * @param field - The field, in the CSS pixels of the top frame of its page.
 * @param page - Where the page lies in the window.
 * @param zoom - The zoom factor of the page.
 * @param rows - How many accounts the list offers.
 * @param rowHeight - The height of a row of the list, in pixels of the window.
 */
export function accountListBounds(
  field: Box,
  page: Box,
  zoom: number,
  rows: number,
  rowHeight: number,
): Box {
  const width = Math.min(Math.max(field.width * zoom, minWidth), maxWidth) + 2 * side;
  // The list has a border of 1 px above and below its rows.
  const height = Math.min(rows, listRows) * rowHeight + 2 + below;
  return {
    x: Math.round(inside(page.x + field.x * zoom - side, page.x, page.width, width)),
    y: Math.round(inside(page.y + (field.y + field.height) * zoom, page.y, page.height, height)),
    width: Math.round(Math.min(width, page.width)),
    height: Math.round(Math.min(height, page.height)),
  };
}
