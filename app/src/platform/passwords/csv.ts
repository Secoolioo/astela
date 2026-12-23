/** The error of text that is not valid CSV. */
export class CsvError extends Error {
  /** @param message - What is wrong with the text. */
  constructor(message: string) {
    super(message);
    this.name = 'CsvError';
  }
}

/**
 * Reads CSV as RFC 4180 describes it, and as the browsers write it: fields in double quotes
 * may hold commas, line breaks and doubled quotes; lines end with CRLF, LF or CR; a byte order
 * mark at the start is ignored; lines without any text are left out.
 * @param text - The file's content.
 * @returns The records, each a list of fields.
 * @throws CsvError If a quoted field never ends, or a quote stands in the middle of a field
 *   or after a closed quote.
 */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let started = false;
  let index = text.startsWith('﻿') ? 1 : 0;
  const endField = (): void => {
    record.push(field);
    field = '';
    started = false;
  };
  const endRecord = (): void => {
    endField();
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
  };
  for (; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (text.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
        const next = text.charAt(index + 1);
        if (next !== '' && next !== ',' && next !== '\n' && next !== '\r') {
          throw new CsvError('A closing quote is followed by more text');
        }
      }
    } else if (char === '"') {
      if (started) throw new CsvError('A quote stands in the middle of a field');
      quoted = true;
      started = true;
    } else if (char === ',') {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text.charAt(index + 1) === '\n') index += 1;
      endRecord();
    } else {
      field += char;
      started = true;
    }
  }
  if (quoted) throw new CsvError('A quoted field never ends');
  if (started || field !== '' || record.length > 0) endRecord();
  return records;
}

/** A field as CSV: in quotes when it holds a comma, a quote, a line break or edge spaces. */
function quoteField(field: string): string {
  return /[",\r\n]|^\s|\s$/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
}

/**
 * Writes records as CSV with CRLF line ends, as Chrome does.
 * @param records - The records, each a list of fields.
 */
export function formatCsv(records: readonly (readonly string[])[]): string {
  return records.map((record) => record.map(quoteField).join(',')).join('\r\n') + '\r\n';
}
