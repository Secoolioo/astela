/** Thrown with the offset of the first character that no valid JSON text can have there. */
class Misplaced {
  readonly offset: number;

  constructor(offset: number) {
    this.offset = offset;
  }
}

/**
 * Finds where a text stops being valid JSON, as the runtime's own message may not say: it
 * quotes a part of the text instead, which can hold a secret.
 * @param text - The text that `JSON.parse` refused.
 * @returns The 1-based line and column of the first character that does not belong, or of the
 *   end of the text when it stops too soon; `undefined` when the text is valid.
 */
export function jsonErrorPlace(text: string): { line: number; column: number } | undefined {
  let at = 0;
  const skip = (): void => {
    while (/[\t\n\r ]/.test(text[at] ?? '')) at += 1;
  };
  const fail = (): never => {
    throw new Misplaced(at);
  };
  const literal = (word: string): void => {
    for (const letter of word) {
      if (text[at] !== letter) fail();
      at += 1;
    }
  };
  const string = (): void => {
    at += 1;
    for (;;) {
      const char = text[at];
      if (char === undefined || char < ' ') fail();
      at += 1;
      if (char === '"') return;
      if (char === '\\') {
        const escape = text[at];
        if (escape === 'u') {
          for (let i = 1; i <= 4; i += 1) {
            if (!/[\da-f]/i.test(text[at + i] ?? '')) {
              at += i;
              fail();
            }
          }
          at += 5;
        } else if (escape !== undefined && '"\\/bfnrt'.includes(escape)) at += 1;
        else fail();
      }
    }
  };
  const number = (): void => {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(at));
    if (match === null) {
      at += text[at] === '-' ? 1 : 0;
      fail();
    } else at += match[0].length;
  };
  const value = (): void => {
    skip();
    const char = text[at];
    if (char === '{') {
      at += 1;
      skip();
      if (text[at] === '}') at += 1;
      else
        for (;;) {
          skip();
          if (text[at] !== '"') fail();
          string();
          skip();
          if (text[at] !== ':') fail();
          at += 1;
          value();
          skip();
          if (text[at] === ',') at += 1;
          else if (text[at] === '}') {
            at += 1;
            break;
          } else fail();
        }
    } else if (char === '[') {
      at += 1;
      skip();
      if (text[at] === ']') at += 1;
      else
        for (;;) {
          value();
          skip();
          if (text[at] === ',') at += 1;
          else if (text[at] === ']') {
            at += 1;
            break;
          } else fail();
        }
    } else if (char === '"') string();
    else if (char === 't') literal('true');
    else if (char === 'f') literal('false');
    else if (char === 'n') literal('null');
    else number();
  };
  try {
    value();
    skip();
    if (at < text.length) fail();
    return undefined;
  } catch (error) {
    if (!(error instanceof Misplaced)) throw error;
    const before = text.slice(0, error.offset).split('\n');
    return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
  }
}
