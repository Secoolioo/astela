import * as v from 'valibot';

// The messages between the frame preload of web pages and the browser process about sign-in
// forms (ADR 0073). Frames of web pages are no views of the browser, so the IPC router does not
// take them: `main/web-frames.ts` listens to the channels and drops every message that does not
// fit its schema here. The site of a message always comes from the frame that sent it, never
// from the message.

/** The longest user name and password that a message carries, as the vault keeps them. */
const Text = v.pipe(v.string(), v.maxLength(1024));
const Password = v.pipe(v.string(), v.minLength(1), v.maxLength(1024));
// A number is never NaN in valibot, and the limits keep out the infinities.
const Position = v.pipe(v.number(), v.minValue(-100_000), v.maxValue(100_000));
const Size = v.pipe(v.number(), v.minValue(0), v.maxValue(100_000));

/**
 * A field of a sign-in form that the person clicked, or pressed the Down arrow key in, which
 * asks for the saved accounts of the frame's site: where it lies, in the CSS pixels of the top
 * frame of its page, and whether the keyboard asked, which gives the list the focus. `null`
 * tells that the field lost the focus, which closes the list unless the list took it.
 */
export const PasswordField = {
  channel: 'passwords.field',
  payload: v.nullable(
    v.strictObject({ x: Position, y: Position, width: Size, height: Size, keyboard: v.boolean() }),
  ),
} as const;

/**
 * What a sign-in form sent after the person typed its password, as the form was sent or left
 * the page: the user name, empty for a form without one, and the password.
 */
export const PasswordSubmit = {
  channel: 'passwords.submit',
  payload: v.strictObject({ username: Text, password: Password }),
} as const;

/**
 * The account that the person chose in the list, which the browser sends only to the frame
 * whose field asked for it, once the person chose it: the frame fills it into the sign-in form
 * of that field.
 */
export const PasswordFill = {
  channel: 'passwords.fill',
  payload: v.strictObject({ username: Text, password: Password }),
} as const;
