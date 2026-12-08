/**
 * The sign-in forms of a frame, for the passwords of the browser (ADR 0073). The frame preload
 * runs this in its isolated world, so the page sees none of it and can call nothing of it, and it
 * counts only what a person did: events that the page's own scripts make are not trusted. Each
 * listener first looks at the kind of its event, so a page without a sign-in form pays no more.
 *
 * A click into the user name or the password field of a sign-in form, or the Down arrow key in
 * one, asks the browser for the saved accounts of the frame's site, which it lists below the
 * field; the list closes when the field loses the focus, on Escape, or when the page scrolls.
 * The browser sends the account that the person chose to this frame alone, which fills it into
 * the form of that field. The password that a person typed goes to the browser, which may ask to
 * save it, once the person sent the form, pressed Enter in it or clicked a button, and then the
 * page left, or the field left the page within ten seconds: the signs of a sign-in that Chrome
 * looks for as well.
 */

/** The fields of a sign-in form: its first password field, and the user name field before it. */
interface SignIn {
  readonly username: HTMLInputElement | undefined;
  readonly password: HTMLInputElement;
}

/** What the watch needs of the preload's IPC. */
export interface SignInMessages {
  /**
   * Sends a report to the browser process.
   * @param channel - The channel of the report.
   * @param payload - What the report says.
   */
  send(channel: string, payload: unknown): void;
  /**
   * Listens to a message of the browser process.
   * @param channel - The channel of the message.
   * @param listener - Gets the event and the payload of each message.
   */
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
}

/** The longest user name and password that the browser takes, as the vault keeps them. */
const textLimit = 1024;

/** The kinds of fields that hold a user name. */
const textTypes = new Set(['text', 'email', 'tel']);

/**
 * The sign-in form of a field, when the field is its password field or its user name field: the
 * fields of its form, or of its document or shadow root outside forms.
 * @param field - The field.
 */
function signInOf(field: HTMLInputElement): SignIn | undefined {
  const password = field.type === 'password';
  if (!password && !textTypes.has(field.type)) return undefined;
  const scope = field.form ?? field.getRootNode();
  if (!(scope instanceof Element || scope instanceof Document || scope instanceof ShadowRoot)) {
    return undefined;
  }
  const inputs = [...scope.querySelectorAll('input')];
  const first = inputs.findIndex((input) => input.type === 'password');
  const found = inputs[first];
  if (found === undefined) return undefined;
  const username = inputs.slice(0, first).findLast((input) => textTypes.has(input.type));
  return password || field === username ? { username, password: found } : undefined;
}

/** The element that an event happened at, also inside an open shadow root. */
function elementOf(event: Event): EventTarget | undefined {
  return event.composedPath()[0];
}

/**
 * Where a field lies, in the CSS pixels of the top frame of its page, through the frames of the
 * same site around it; the browser lists nothing for a frame inside one of another site.
 * @param field - The field.
 */
function placeOf(field: Element): { x: number; y: number; width: number; height: number } {
  const box = field.getBoundingClientRect();
  let { x, y } = box;
  for (let frame = window.frameElement; frame !== null;) {
    const outer = frame.getBoundingClientRect();
    x += outer.x + frame.clientLeft;
    y += outer.y + frame.clientTop;
    frame = frame.ownerDocument.defaultView?.frameElement ?? null;
  }
  return { x, y, width: box.width, height: box.height };
}

/**
 * Sets a field as typing would, so that the scripts of the page see the change.
 * @param field - The field, if the form has one.
 * @param value - Its new value.
 */
function put(field: HTMLInputElement | undefined, value: string): void {
  if (field === undefined) return;
  field.value = value;
  for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
}

/**
 * Watches the sign-in forms of the frame.
 * @param target - The window of the frame, which sees its events first.
 * @param messages - The IPC of the preload.
 */
export function watchSignIns(target: Window, messages: SignInMessages): void {
  /** The field that asked for the saved accounts last, which the chosen one fills. */
  let asked: HTMLInputElement | undefined;
  /** Whether the browser lists the accounts below it. */
  let listed = false;
  /** The password field that the person typed into last. */
  let typed: HTMLInputElement | undefined;
  /** What the form sent, once the sign-in shows that it went through. */
  let login: { username: string; password: string } | undefined;
  let checks: ReturnType<typeof setInterval> | undefined;

  const hide = (): void => {
    if (!listed) return;
    listed = false;
    messages.send('passwords.field', null);
  };
  const offer = (field: HTMLInputElement, keyboard: boolean): void => {
    asked = field;
    listed = true;
    messages.send('passwords.field', { ...placeOf(field), keyboard });
    target.addEventListener('scroll', hide, { capture: true, passive: true, once: true });
  };
  const report = (): void => {
    clearInterval(checks);
    target.removeEventListener('beforeunload', report);
    if (login !== undefined) messages.send('passwords.submit', login);
    login = undefined;
    typed = undefined;
  };
  // The person sent the form: its password goes to the browser once the page leaves, or once the
  // field leaves the page, as after the sign-in of a page that stays.
  const sent = (): void => {
    const field = typed;
    const fields = field?.isConnected === true ? signInOf(field) : undefined;
    const username = fields?.username?.value ?? '';
    if (field === undefined || fields === undefined || field.value === '') return;
    if (field.value.length > textLimit || username.length > textLimit) return;
    login = { username, password: field.value };
    target.addEventListener('beforeunload', report);
    clearInterval(checks);
    let left = 20;
    checks = setInterval(() => {
      if (!field.isConnected || field.getClientRects().length === 0) report();
      else if ((left -= 1) === 0) clearInterval(checks);
    }, 500);
  };

  target.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted) return;
      const element = elementOf(event);
      if (element instanceof HTMLInputElement && signInOf(element) !== undefined) {
        offer(element, false);
      } else if (
        typed !== undefined &&
        element instanceof Element &&
        element.closest('button,[type=submit],[type=image],[role=button]') !== null
      ) {
        sent();
      }
    },
    true,
  );
  target.addEventListener(
    'keydown',
    (event) => {
      const key = event.key;
      if ((key !== 'ArrowDown' && key !== 'Escape' && key !== 'Enter') || !event.isTrusted) return;
      const field = elementOf(event);
      if (!(field instanceof HTMLInputElement) || signInOf(field) === undefined) return;
      if (key === 'Escape') hide();
      else if (key === 'Enter') sent();
      else if (!event.altKey && !event.ctrlKey && !event.metaKey) offer(field, true);
    },
    true,
  );
  target.addEventListener(
    'input',
    (event) => {
      const field = elementOf(event);
      if (field instanceof HTMLInputElement && field.type === 'password' && event.isTrusted) {
        typed = field;
      }
    },
    true,
  );
  target.addEventListener(
    'submit',
    (event) => {
      if (event.isTrusted && typed !== undefined && typed.form === event.target) sent();
    },
    true,
  );
  target.addEventListener(
    'focusout',
    (event) => {
      if (asked !== undefined && elementOf(event) === asked) hide();
    },
    true,
  );
  messages.on('passwords.fill', (_event, fill) => {
    const fields = asked?.isConnected === true ? signInOf(asked) : undefined;
    asked = undefined;
    if (typeof fill !== 'object' || fill === null || !('username' in fill) || !('password' in fill))
      return;
    const { username, password } = fill;
    if (fields === undefined || typeof username !== 'string' || typeof password !== 'string')
      return;
    put(fields.username, username);
    put(fields.password, password);
  });
}
