/**
 * The sign-in forms of a frame, for the passwords of the browser (ADR 0073). The frame preload
 * runs this in its isolated world, so the page sees none of it and can call nothing of it, and it
 * counts only what a person did: events that the page's own scripts make are not trusted. Each
 * listener first looks at the kind of its event, so a page without a sign-in form pays no more.
 *
 * A click into the user name or the password field of a sign-in form, or the Down arrow key in
 * one, asks the browser for the saved accounts of the frame's site, which it lists below the
 * field; the list closes when the field loses the focus, on Escape, or when the page scrolls.
 * A field that is hidden, has an opacity of 0 or is smaller than a few pixels, as a page could
 * put over a button or give the focus with a script, gets no list. A page can still make a field
 * hard to see in other ways, such as with filters or colors: the choice of the person in the
 * browser's own list is what guards the passwords. The browser sends the account that the person
 * chose to this frame alone, which fills it into the form of that field while the field still
 * passes these checks and has the focus.
 *
 * The password that a person typed goes to the browser, which may ask to save it, once the
 * person sent the form, pressed Enter in it or clicked a button, and then the page left, or the
 * field left the page within ten seconds: the signs of a sign-in that Chrome looks for as well. A
 * button that shows the password as text, or hides it again, sends nothing, unless its click sent
 * the form, as pages hide the password again when their form is sent. What the person types after
 * a send is what the next send takes.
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

/** The smallest field, in CSS pixels each way, that the saved accounts are listed for. */
const minSize = 8;

/** The kinds of fields that hold a user name. */
const textTypes = new Set(['text', 'email', 'tel']);

/**
 * The fields that the person typed a password into. They stay password fields when a button of
 * the page shows the password as text, so that the form sends what the person typed last.
 */
const secrets = new WeakSet<HTMLInputElement>();

/** What hides an element for the checks of visibility: CSS, and an opacity of 0. */
const hidden = { opacityProperty: true, visibilityProperty: true };

/**
 * Whether a field holds a password: a password field, or one that the person typed one into.
 * @param input - The field.
 */
function secret(input: HTMLInputElement): boolean {
  return input.type === 'password' || secrets.has(input);
}

/**
 * The fields that a sign-in form of a field consists of: those of its form, or of its document
 * or shadow root outside forms.
 * @param field - The field.
 */
function scopeOf(field: HTMLInputElement): Element | Document | ShadowRoot | undefined {
  const scope = field.form ?? field.getRootNode();
  return scope instanceof Element || scope instanceof Document || scope instanceof ShadowRoot
    ? scope
    : undefined;
}

/**
 * The sign-in form of a field, when the field is its password field or its user name field.
 * @param field - The field.
 */
function signInOf(field: HTMLInputElement): SignIn | undefined {
  const password = secret(field);
  const scope = scopeOf(field);
  if ((!password && !textTypes.has(field.type)) || scope === undefined) return undefined;
  const inputs = [...scope.querySelectorAll('input')];
  const first = inputs.findIndex(secret);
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
 * same site around it, while it has the focus, is at least `minSize` pixels each way, and
 * neither it nor a frame around it is hidden or has an opacity of 0. A key, which the person did
 * not aim at the field, also needs a click on the middle of the field to reach it in each frame,
 * so not one out of view or under an element that takes the click. The browser lists nothing for
 * a frame inside one of another site.
 * @param field - The field.
 * @param key - Whether a key asked, rather than a click.
 * @returns Where the field lies, or `undefined` while it does not pass these checks.
 */
function placeOf(
  field: HTMLInputElement,
  key: boolean,
): { x: number; y: number; width: number; height: number } | undefined {
  const box = field.getBoundingClientRect();
  const root = field.getRootNode();
  let { x, y } = box;
  let middleX = x + box.width / 2;
  let middleY = y + box.height / 2;
  if (box.width < minSize || box.height < minSize) return undefined;
  if (!(root instanceof Document || root instanceof ShadowRoot) || root.activeElement !== field) {
    return undefined;
  }
  let at: DocumentOrShadowRoot = root;
  for (let element: Element | null = field; element !== null;) {
    if (!element.checkVisibility(hidden)) return undefined;
    if (key && at.elementFromPoint(middleX, middleY) !== element) return undefined;
    const frame: Element | null = element.ownerDocument.defaultView?.frameElement ?? null;
    if (frame !== null) {
      const outer = frame.getBoundingClientRect();
      const left = outer.x + frame.clientLeft;
      const top = outer.y + frame.clientTop;
      x += left;
      y += top;
      middleX += left;
      middleY += top;
      at = frame.ownerDocument;
    }
    element = frame;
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
  /** Whether a key asked for them, rather than a click. */
  let askedByKey = false;
  /** Whether the browser lists the accounts below it. */
  let listed = false;
  /** The password field that the person typed into last. */
  let typed: HTMLInputElement | undefined;
  /** Whether the form of that field was sent since the last click on a button. */
  let submitted = false;
  /** What the form sent, once the sign-in shows that it went through. */
  let login: { username: string; password: string } | undefined;
  let checks: ReturnType<typeof setInterval> | undefined;

  const hide = (): void => {
    if (!listed) return;
    listed = false;
    messages.send('passwords.field', null);
  };
  const offer = (field: HTMLInputElement, keyboard: boolean): void => {
    const place = placeOf(field, keyboard);
    if (place === undefined) return;
    asked = field;
    askedByKey = keyboard;
    listed = true;
    messages.send('passwords.field', { ...place, keyboard });
    target.addEventListener('scroll', hide, { capture: true, passive: true, once: true });
  };
  const report = (): void => {
    const sending = login;
    withdraw();
    if (sending !== undefined) messages.send('passwords.submit', sending);
    typed = undefined;
  };
  // What a send took goes to the browser no more.
  const withdraw = (): void => {
    clearInterval(checks);
    target.removeEventListener('beforeunload', report);
    login = undefined;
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
      const field = typed;
      if (element instanceof HTMLInputElement && signInOf(element) !== undefined) {
        offer(element, false);
      } else if (
        field !== undefined &&
        element instanceof Element &&
        element.closest('button,[type=submit],[type=image],[role=button]') !== null
      ) {
        sent();
        submitted = false;
        // A button that showed the password as text, or hid it again, sent nothing: the field
        // that shows the password now, in place of the other one or as itself with another
        // type, holds what the person types on. A click that sent the form, whose event comes
        // before the timer, did sign in, also when the page hid the password again for it.
        const scope = scopeOf(field);
        const type = field.type;
        setTimeout(() => {
          if (submitted) return;
          const visible = field.getClientRects().length > 0;
          if (typed !== field || field.value === '' || (field.type === type && visible)) return;
          const shown = visible
            ? field
            : [...(scope?.querySelectorAll('input') ?? [])].find(
                (input) => input.value === field.value && input.getClientRects().length > 0,
              );
          if (shown === undefined) return;
          withdraw();
          secrets.add(shown);
          typed = shown;
        });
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
      // A key that is held down repeats; it counts once.
      if (!(field instanceof HTMLInputElement) || event.repeat || signInOf(field) === undefined) {
        return;
      }
      if (key === 'Escape') hide();
      else if (key === 'Enter') sent();
      else if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        offer(field, true);
      }
    },
    true,
  );
  target.addEventListener(
    'input',
    (event) => {
      const field = elementOf(event);
      // What the person types after a send shows that it did not sign in: the next send takes
      // what the field holds then.
      if (field instanceof HTMLInputElement && secret(field) && event.isTrusted) {
        withdraw();
        secrets.add(field);
        typed = field;
      }
    },
    true,
  );
  target.addEventListener(
    'submit',
    (event) => {
      if (!event.isTrusted || typed === undefined || typed.form !== event.target) return;
      submitted = true;
      sent();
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
  // The chosen account fills only the field that asked, while it still passes the checks that
  // the list needed.
  messages.on('passwords.fill', (_event, fill) => {
    const field = asked;
    const fields =
      field !== undefined && placeOf(field, askedByKey) !== undefined ? signInOf(field) : undefined;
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
