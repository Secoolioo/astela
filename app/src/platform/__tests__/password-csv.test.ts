import { describe, expect, it } from 'vitest';
import { CsvError, formatCsv, parseCsv } from '../passwords/csv.ts';
import {
  mergeLogins,
  originOf,
  readLoginsCsv,
  writeLoginsCsv,
  type Login,
  type PasswordEntry,
} from '../passwords/logins.ts';

describe('parseCsv', () => {
  it('reads plain records with LF, CRLF and CR line ends, and no empty record at the end', () => {
    expect(parseCsv('a,b\n1,2\r\n3,4\r5,6\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('reads quoted fields with commas, quotes and line breaks', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n"line 1\nline 2",z\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['line 1\nline 2', 'z'],
    ]);
  });

  it('ignores a byte order mark and lines without text, and keeps empty fields', () => {
    expect(parseCsv('﻿a,b,c\n\n,,\nx,,\n')).toEqual([
      ['a', 'b', 'c'],
      ['', '', ''],
      ['x', '', ''],
    ]);
    expect(parseCsv('a,\n')).toEqual([['a', '']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('refuses a quote that never closes, and quotes in odd places', () => {
    expect(() => parseCsv('a,"b\nc')).toThrow(CsvError);
    expect(() => parseCsv('a,b"c"\n')).toThrow(CsvError);
    expect(() => parseCsv('a,"b"c\n')).toThrow(CsvError);
  });

  it('round-trips what formatCsv writes', () => {
    const records = [
      ['name', 'password'],
      ['a, b', 'p"q'],
      ['line\nbreak', ' spaced '],
      ['', 'x'],
    ];
    expect(parseCsv(formatCsv(records))).toEqual(records);
  });
});

describe('originOf', () => {
  it('keeps the origin of web addresses only', () => {
    expect(originOf('https://Example.com/login?next=1')).toBe('https://example.com');
    expect(originOf('http://example.com:8080/a')).toBe('http://example.com:8080');
    expect(originOf('https://example.com:443/')).toBe('https://example.com');
    expect(originOf('android://abc@com.example.app/')).toBeUndefined();
    expect(originOf('ftp://example.com/')).toBeUndefined();
    expect(originOf('chrome://settings')).toBeUndefined();
    expect(originOf('example.com')).toBeUndefined();
    expect(originOf('')).toBeUndefined();
  });
});

const chrome = [
  'name,url,username,password,note',
  'example.com,https://example.com/login,ana,s3cret,"my, note"',
  'shop.example,http://shop.example:8080/,bo,"p""w",',
  'app,android://hash@com.example.app/,cy,pw,',
  'nopass,https://nopass.example/,dee,,',
  'broken,not an address,eli,pw,',
].join('\n');

/** A file of Chrome's columns with a number of lines of passwords. */
function fileOfLines(count: number): string {
  return [
    'url,username,password',
    ...Array.from({ length: count }, (_, i) => `https://a.example,u${i},p`),
  ].join('\n');
}

describe('readLoginsCsv', () => {
  it('reads the file of Chrome, Edge, Brave, Vivaldi and Opera', () => {
    const read = readLoginsCsv(chrome);
    expect(read).toEqual({
      ok: true,
      logins: [
        { origin: 'https://example.com', username: 'ana', password: 's3cret', note: 'my, note' },
        { origin: 'http://shop.example:8080', username: 'bo', password: 'p"w', note: '' },
      ],
      notWeb: 1,
      invalid: 2,
    });
  });

  it('reads the file of Firefox with its times of creation and use in milliseconds', () => {
    const read = readLoginsCsv(
      [
        '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"',
        '"https://example.com","ana","pw1","","https://example.com","{guid-1}","1700000000000","1700000100000","1700000050000"',
        '"https://intranet.example","bo","pw2","Intranet","","{guid-2}","1600000000000","","not a number"',
      ].join('\r\n'),
    );
    expect(read).toEqual({
      ok: true,
      logins: [
        {
          origin: 'https://example.com',
          username: 'ana',
          password: 'pw1',
          note: '',
          created: 1_700_000_000_000,
          lastUsed: 1_700_000_100_000,
        },
        {
          origin: 'https://intranet.example',
          username: 'bo',
          password: 'pw2',
          note: '',
          created: 1_600_000_000_000,
        },
      ],
      notWeb: 0,
      invalid: 0,
    });
  });

  it('reads the file of Safari, whose notes column is named Notes', () => {
    const read = readLoginsCsv(
      [
        'Title,URL,Username,Password,Notes,OTPAuth',
        'Example (ana),https://www.example.com/signin,ana,pw,"two\nlines",',
        'Other,https://other.example,bo,pw2,,otpauth://totp/x?secret=ABC',
      ].join('\n'),
    );
    expect(read).toEqual({
      ok: true,
      logins: [
        { origin: 'https://www.example.com', username: 'ana', password: 'pw', note: 'two\nlines' },
        { origin: 'https://other.example', username: 'bo', password: 'pw2', note: '' },
      ],
      notWeb: 0,
      invalid: 0,
    });
  });

  it('finds columns by name, in any order, with a byte order mark and older files without notes', () => {
    const read = readLoginsCsv('﻿username,password,URL\nana,pw,https://example.com/\n');
    expect(read).toMatchObject({
      ok: true,
      logins: [{ origin: 'https://example.com', username: 'ana', password: 'pw', note: '' }],
    });
  });

  it('counts a line with too much text as invalid', () => {
    const read = readLoginsCsv(
      `url,username,password\nhttps://a.example,ana,${'x'.repeat(1025)}\n`,
    );
    expect(read).toMatchObject({ ok: true, logins: [], invalid: 1 });
  });

  it('says why a file is not a file of passwords', () => {
    expect(readLoginsCsv('a,b\n1,2')).toEqual({ ok: false, error: 'columns' });
    expect(readLoginsCsv('')).toEqual({ ok: false, error: 'columns' });
    expect(readLoginsCsv('url,username,password\n"open')).toEqual({ ok: false, error: 'csv' });
  });

  it('reads at most 20,000 lines of passwords', () => {
    expect(readLoginsCsv(fileOfLines(20_000))).toMatchObject({ ok: true });
    expect(readLoginsCsv(fileOfLines(20_001))).toEqual({ ok: false, error: 'tooMany' });
  });
});

const saved = (over: Partial<PasswordEntry>): PasswordEntry => ({
  id: 'id-1',
  origin: 'https://example.com',
  username: 'ana',
  password: 'old',
  note: 'kept',
  created: 1000,
  changed: 2000,
  lastUsed: 3000,
  ...over,
});

const login = (over: Partial<Login>): Login => ({
  origin: 'https://example.com',
  username: 'ana',
  password: 'new',
  note: '',
  ...over,
});

/** Makes ids for new entries, one after the other. */
const ids = (): (() => string) => {
  let next = 0;
  return () => `new-${(next += 1)}`;
};

describe('mergeLogins', () => {
  it('adds passwords of sites and user names that are new, with the creation and use of the file, changed now', () => {
    const merged = mergeLogins(
      [saved({})],
      [
        login({ username: 'bo', created: 500, lastUsed: 700 }),
        login({ origin: 'https://other.example' }),
      ],
      9000,
      ids(),
    );
    expect(merged).toEqual({
      put: [
        {
          id: 'new-1',
          origin: 'https://example.com',
          username: 'bo',
          password: 'new',
          note: '',
          created: 500,
          changed: 9000,
          lastUsed: 700,
        },
        {
          id: 'new-2',
          origin: 'https://other.example',
          username: 'ana',
          password: 'new',
          note: '',
          created: 9000,
          changed: 9000,
          lastUsed: 0,
        },
      ],
      added: 2,
      updated: 0,
      unchanged: 0,
      repeated: 0,
    });
  });

  it('updates the entry of the same site and user name instead of making a second one', () => {
    const merged = mergeLogins([saved({})], [login({ created: 100 })], 9000, ids());
    expect(merged.added).toBe(0);
    expect(merged.updated).toBe(1);
    expect(merged.put).toEqual([
      saved({ password: 'new', changed: 9000, created: 100, note: 'kept', lastUsed: 3000 }),
    ]);
  });

  it('marks an entry whose note alone the file changes as changed now', () => {
    const merged = mergeLogins(
      [saved({ password: 'new' })],
      [login({ note: 'from file' })],
      9000,
      ids(),
    );
    expect(merged.put).toEqual([saved({ password: 'new', note: 'from file', changed: 9000 })]);
  });

  it('takes the note of the file when it has one, and keeps the saved one when it has none', () => {
    expect(mergeLogins([saved({})], [login({ note: 'from file' })], 9000, ids()).put[0]?.note).toBe(
      'from file',
    );
    expect(mergeLogins([saved({})], [login({})], 9000, ids()).put[0]?.note).toBe('kept');
  });

  it('leaves a password that is saved as the file has it, and counts it', () => {
    const merged = mergeLogins(
      [saved({ password: 'new' })],
      [login({}), login({ note: 'kept' })],
      9000,
      ids(),
    );
    expect(merged).toEqual({ put: [], added: 0, updated: 0, unchanged: 1, repeated: 1 });
  });

  it('takes the last line of the file for a site and user name, and counts the others', () => {
    const file = [login({ password: 'first' }), login({ password: 'second' })];
    const merged = mergeLogins([], file, 9000, ids());
    expect(merged.added).toBe(1);
    expect(merged.updated).toBe(0);
    expect(merged.repeated).toBe(1);
    expect(merged.put.map((entry) => entry.password)).toEqual(['second']);
    // The same file once more changes nothing.
    expect(mergeLogins(merged.put, file, 9500, ids())).toEqual({
      put: [],
      added: 0,
      updated: 0,
      unchanged: 1,
      repeated: 1,
    });
  });

  it('treats user names that differ in case, or sites with another port, as different entries', () => {
    const merged = mergeLogins(
      [saved({})],
      [login({ username: 'Ana' }), login({ origin: 'https://example.com:8443' })],
      9000,
      ids(),
    );
    expect(merged.added).toBe(2);
  });
});

describe('writeLoginsCsv', () => {
  it('writes the columns of Chrome, sorted by site, and reads back what it wrote', () => {
    const entries = [
      saved({
        id: 'b',
        origin: 'https://shop.example',
        username: 'bo',
        password: 'p"w',
        note: 'x,y',
      }),
      saved({ id: 'a' }),
    ];
    const csv = writeLoginsCsv(entries);
    expect(csv.split('\r\n')[0]).toBe('name,url,username,password,note');
    expect(csv.split('\r\n')[1]).toBe('example.com,https://example.com,ana,old,kept');
    const read = readLoginsCsv(csv);
    expect(read).toMatchObject({ ok: true, notWeb: 0, invalid: 0 });
    expect(
      read.ok && read.logins.map((one) => [one.origin, one.username, one.password, one.note]),
    ).toEqual([
      ['https://example.com', 'ana', 'old', 'kept'],
      ['https://shop.example', 'bo', 'p"w', 'x,y'],
    ]);
  });
});
