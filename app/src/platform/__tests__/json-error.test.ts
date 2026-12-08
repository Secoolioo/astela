import { describe, expect, it } from 'vitest';
import { jsonErrorPlace } from '../policy/json-error.ts';

describe('jsonErrorPlace', () => {
  it('finds nothing in valid JSON', () => {
    expect(
      jsonErrorPlace('{"a": [1, -2.5e3, "x\\n\\u00e9", true, false, null, {}], "b": {}}'),
    ).toBe(undefined);
    expect(jsonErrorPlace(' \n[] ')).toBe(undefined);
  });

  it.each([
    ['{ "a": true,\n  "b": }', 2, 8],
    ['{"a": secret}', 1, 7],
    ['{"a": 1,}', 1, 9],
    ['[1 2]', 1, 4],
    ['{"a": 1', 1, 8],
    ['{"a": "x\ny"}', 1, 9],
    ['{"a": "\\q"}', 1, 9],
    ['{"a": 01}', 1, 8],
    ['{"a": 1} x', 1, 10],
    ['', 1, 1],
  ])('names the line and column of the first mistake in %j', (text, line, column) => {
    expect(jsonErrorPlace(text)).toEqual({ line, column });
  });

  it('agrees with JSON.parse on whether a text is valid', () => {
    for (const text of ['{"a":1}', '{"a":}', '[', 'nul', '"x', '1e', '-', '[1,]', '{"a" 1}']) {
      let valid = true;
      try {
        JSON.parse(text);
      } catch {
        valid = false;
      }
      expect([text, jsonErrorPlace(text) === undefined]).toEqual([text, valid]);
    }
  });
});
