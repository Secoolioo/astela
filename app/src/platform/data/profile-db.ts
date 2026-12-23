import { chmodSync, closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { DownloadEntry, DownloadState } from '../../domain/downloads/downloads.ts';
import { bookmarkRoots } from '../../shared/bookmarks.ts';

/** A page in the history, with its most recent visit. */
export interface HistoryEntry {
  readonly id: number;
  readonly url: string;
  readonly title: string;
  readonly visitCount: number;
  /** Milliseconds since 1970 of the most recent visit. */
  readonly lastVisit: number;
}

/** A bookmark or a folder of bookmarks. */
export interface BookmarkNode {
  readonly id: number;
  readonly title: string;
  /** The address of a bookmark; `undefined` for a folder. */
  readonly url?: string;
  readonly children?: readonly BookmarkNode[];
}

/** A bookmark or folder as the bookmarks page lists it. */
export interface BookmarkRow {
  readonly id: number;
  /** The folder it is in; `null` for the two root folders. */
  readonly parentId: number | null;
  readonly title: string;
  /** The address of a bookmark; `null` for a folder. */
  readonly url: string | null;
}

/** A bookmark or folder to import, as another browser stores it. */
export interface ImportedBookmark {
  readonly title: string;
  readonly url?: string;
  readonly children?: readonly ImportedBookmark[];
}

/** A page of another browser's history to import. */
export interface ImportedVisit {
  readonly url: string;
  readonly title: string;
  readonly visitCount: number;
  readonly lastVisit: number;
}

export { bookmarkRoots };

/** Schema changes in order; the index plus one is the schema version after the step. */
const migrations: readonly string[] = [
  `CREATE TABLE places (
     id INTEGER PRIMARY KEY,
     url TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL DEFAULT '',
     visit_count INTEGER NOT NULL DEFAULT 0,
     last_visit INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX places_last_visit ON places(last_visit);
   CREATE VIRTUAL TABLE places_fts USING fts5(title, url, content='places', content_rowid='id');
   CREATE TRIGGER places_ai AFTER INSERT ON places BEGIN
     INSERT INTO places_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
   END;
   CREATE TRIGGER places_ad AFTER DELETE ON places BEGIN
     INSERT INTO places_fts(places_fts, rowid, title, url) VALUES ('delete', old.id, old.title, old.url);
   END;
   CREATE TRIGGER places_au AFTER UPDATE OF title, url ON places BEGIN
     INSERT INTO places_fts(places_fts, rowid, title, url) VALUES ('delete', old.id, old.title, old.url);
     INSERT INTO places_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
   END;
   CREATE TABLE bookmarks (
     id INTEGER PRIMARY KEY,
     parent_id INTEGER REFERENCES bookmarks(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     url TEXT,
     position INTEGER NOT NULL DEFAULT 0,
     added_at INTEGER NOT NULL
   );
   CREATE INDEX bookmarks_parent ON bookmarks(parent_id, position);
   INSERT INTO bookmarks(id, parent_id, title, url, position, added_at) VALUES
     (1, NULL, 'Bookmarks bar', NULL, 0, 0),
     (2, NULL, 'Other bookmarks', NULL, 1, 0);`,
  // The folder of an import names the browser profile it came from, so a later import of
  // that profile replaces it whatever its title.
  `ALTER TABLE bookmarks ADD COLUMN source TEXT;`,
  // The list of downloads keeps where each file went and how far it got.
  `CREATE TABLE downloads (
     id INTEGER PRIMARY KEY,
     url TEXT NOT NULL,
     path TEXT NOT NULL,
     total INTEGER NOT NULL DEFAULT 0,
     received INTEGER NOT NULL DEFAULT 0,
     state TEXT NOT NULL,
     started INTEGER NOT NULL
   );`,
];

/** Most downloads that the list keeps; older ones leave it. */
const maxDownloads = 1000;

const downloadStates: readonly DownloadState[] = [
  'progressing',
  'completed',
  'cancelled',
  'interrupted',
];

/** The schema version that this build writes. */
export const profileSchemaVersion = migrations.length;

/**
 * The profile database `profile.db`: history with full-text search, bookmarks and the list
 * of downloads. It runs
 * in the data service process, never in the browser process, because SQLite calls block.
 * Schema changes run as numbered migrations; before one runs on an existing database, a
 * copy is written next to it with `VACUUM INTO`. A database from a newer version is opened
 * read-only, so an older version never changes data it does not understand. Only the user may
 * read the database, its write-ahead log and its copies, which hold the history.
 */
export class ProfileDatabase {
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  /** Whether the database belongs to a newer version and must not be written. */
  readonly readOnly: boolean;

  /**
   * @param path - Path of `profile.db`, or `:memory:` in tests.
   * @param clock - Current time in milliseconds since 1970.
   */
  constructor(path: string, clock: () => number = Date.now) {
    this.clock = clock;
    if (path !== ':memory:') keepDatabasePrivate(path);
    const probe = new DatabaseSync(path);
    const version = Number(probe.prepare('PRAGMA user_version').get()?.['user_version'] ?? 0);
    this.readOnly = version > profileSchemaVersion;
    if (this.readOnly) {
      probe.close();
      this.db = new DatabaseSync(path, { readOnly: true });
      return;
    }
    this.db = probe;
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    if (version > 0 && version < profileSchemaVersion && path !== ':memory:') {
      const copy = `${path}.v${version}.bak`;
      this.db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
      keepPrivate(copy);
    }
    for (let step = version; step < profileSchemaVersion; step += 1) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(migrations[step] ?? '');
        this.db.exec(`PRAGMA user_version = ${step + 1}`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  /**
   * Records a visit of a page.
   * @param url - The page's address.
   * @param title - Its title, if known yet.
   */
  addVisit(url: string, title = ''): void {
    if (this.readOnly) return;
    this.db
      .prepare(
        `INSERT INTO places(url, title, visit_count, last_visit) VALUES (?, ?, 1, ?)
         ON CONFLICT(url) DO UPDATE SET visit_count = visit_count + 1, last_visit = excluded.last_visit,
           title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`,
      )
      .run(url, title, this.clock());
  }

  /**
   * Updates the title of a page in the history.
   * @param url - The page's address.
   * @param title - Its new title.
   */
  setTitle(url: string, title: string): void {
    if (this.readOnly) return;
    this.db.prepare('UPDATE places SET title = ? WHERE url = ?').run(title, url);
  }

  /**
   * Pages of the history, newest first, optionally matching search terms.
   * @param query - Words that the title or address must contain; empty for all pages.
   * @param limit - The most pages to return.
   * @param before - Only pages visited before this time.
   */
  history(query: string, limit = 100, before = Number.MAX_SAFE_INTEGER): HistoryEntry[] {
    const terms = ftsQuery(query);
    const rows =
      terms === ''
        ? this.db
            .prepare(
              `SELECT id, url, title, visit_count, last_visit FROM places
               WHERE last_visit < ? ORDER BY last_visit DESC LIMIT ?`,
            )
            .all(before, limit)
        : this.db
            .prepare(
              `SELECT p.id, p.url, p.title, p.visit_count, p.last_visit FROM places_fts f
               JOIN places p ON p.id = f.rowid
               WHERE places_fts MATCH ? AND p.last_visit < ? ORDER BY p.last_visit DESC LIMIT ?`,
            )
            .all(terms, before, limit);
    return rows.map((row) => ({
      id: Number(row['id']),
      url: String(row['url']),
      title: String(row['title']),
      visitCount: Number(row['visit_count']),
      lastVisit: Number(row['last_visit']),
    }));
  }

  /**
   * The pages opened most often, the most recent first among pages opened as often.
   * @param limit - How many pages at most.
   */
  topSites(limit: number): HistoryEntry[] {
    return this.db
      .prepare(
        `SELECT id, url, title, visit_count, last_visit FROM places
         ORDER BY visit_count DESC, last_visit DESC LIMIT ?`,
      )
      .all(limit)
      .map((row) => ({
        id: Number(row['id']),
        url: String(row['url']),
        title: String(row['title']),
        visitCount: Number(row['visit_count']),
        lastVisit: Number(row['last_visit']),
      }));
  }

  /**
   * Removes pages from the history.
   * @param ids - The pages.
   */
  deleteHistory(ids: readonly number[]): void {
    this.writable();
    const statement = this.db.prepare('DELETE FROM places WHERE id = ?');
    this.transaction(() => ids.forEach((id) => statement.run(id)));
  }

  /**
   * Removes the pages that were visited since a time, with their earlier visits.
   * @param since - The time in milliseconds since 1970; 0 removes the whole history.
   */
  clearHistorySince(since: number): void {
    if (since <= 0) {
      this.clearHistory();
      return;
    }
    this.writable();
    this.db.prepare('DELETE FROM places WHERE last_visit >= ?').run(since);
  }

  /** Removes the whole history. */
  clearHistory(): void {
    this.writable();
    this.db.exec("DELETE FROM places; INSERT INTO places_fts(places_fts) VALUES('rebuild');");
  }

  /**
   * Adds pages of another browser's history; pages that exist keep the newer visit and
   * the higher count of visits, so importing the same history again changes nothing.
   * @param visits - The pages.
   * @returns How many pages were new.
   */
  importHistory(visits: readonly ImportedVisit[]): number {
    this.writable();
    const before = this.count('places');
    const statement = this.db.prepare(
      `INSERT INTO places(url, title, visit_count, last_visit) VALUES (?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET visit_count = max(visit_count, excluded.visit_count),
         last_visit = max(last_visit, excluded.last_visit),
         title = CASE WHEN title = '' THEN excluded.title ELSE title END`,
    );
    this.transaction(() => {
      for (const visit of visits) {
        statement.run(visit.url, visit.title, visit.visitCount, visit.lastVisit);
      }
    });
    return this.count('places') - before;
  }

  /** The bookmarks: the bookmarks bar and the other bookmarks, with their folders. */
  bookmarks(): BookmarkNode[] {
    const rows = this.db
      .prepare('SELECT id, parent_id, title, url FROM bookmarks ORDER BY parent_id, position, id')
      .all();
    const children = new Map<number, BookmarkNode[]>();
    const nodes = new Map<
      number,
      { id: number; title: string; url?: string; parent: number | null }
    >();
    for (const row of rows) {
      const url = row['url'];
      nodes.set(Number(row['id']), {
        id: Number(row['id']),
        title: String(row['title']),
        ...(typeof url === 'string' ? { url } : {}),
        parent: row['parent_id'] === null ? null : Number(row['parent_id']),
      });
    }
    const build = (id: number): BookmarkNode => {
      const node = nodes.get(id);
      const kids = (children.get(id) ?? []).map((child) => build(child.id));
      return node?.url === undefined
        ? { id, title: node?.title ?? '', children: kids }
        : { id, title: node.title, url: node.url };
    };
    for (const node of nodes.values()) {
      if (node.parent !== null) {
        const list = children.get(node.parent) ?? [];
        list.push({ id: node.id, title: node.title });
        children.set(node.parent, list);
      }
    }
    return [build(bookmarkRoots.bar), build(bookmarkRoots.other)];
  }

  /**
   * Adds a bookmark or a folder at the end of a folder.
   * @param parent - The folder.
   * @param title - Its title.
   * @param url - The address of a bookmark; omitted for a folder.
   * @returns The new id.
   */
  addBookmark(parent: number, title: string, url?: string): number {
    this.writable();
    const result = this.db
      .prepare(
        'INSERT INTO bookmarks(parent_id, title, url, position, added_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(parent, title, url ?? null, this.nextPosition(parent), this.clock());
    return Number(result.lastInsertRowid);
  }

  /**
   * Every bookmark and folder in display order: the two root folders first, then the
   * contents of each folder in their order. Roots have no parent, folders no address.
   */
  bookmarkList(): BookmarkRow[] {
    return this.db
      .prepare('SELECT id, parent_id, title, url FROM bookmarks ORDER BY parent_id, position, id')
      .all()
      .map((row) => ({
        id: Number(row['id']),
        parentId: row['parent_id'] === null ? null : Number(row['parent_id']),
        title: String(row['title']),
        url: typeof row['url'] === 'string' ? row['url'] : null,
      }));
  }

  /** The distinct addresses of all bookmarks. */
  bookmarkUrls(): string[] {
    return this.db
      .prepare('SELECT DISTINCT url FROM bookmarks WHERE url IS NOT NULL')
      .all()
      .map((row) => String(row['url']));
  }

  /**
   * Renames a bookmark or a folder, changes the address of a bookmark, and moves either to
   * the end of another folder. The root folders stay as they are, and a folder never moves
   * into itself or one of its own folders.
   * @param id - The bookmark or folder.
   * @param title - Its new title.
   * @param url - The new address of a bookmark; ignored for a folder.
   * @param parent - The folder to move it to; omitted to keep it where it is.
   */
  updateBookmark(id: number, title: string, url?: string, parent?: number): void {
    this.writable();
    if (id === bookmarkRoots.bar || id === bookmarkRoots.other) return;
    const row = this.db.prepare('SELECT parent_id, url FROM bookmarks WHERE id = ?').get(id);
    if (row === undefined) return;
    const isBookmark = typeof row['url'] === 'string';
    this.transaction(() => {
      this.db
        .prepare('UPDATE bookmarks SET title = ?, url = ? WHERE id = ?')
        .run(title, isBookmark ? (url ?? String(row['url'])) : null, id);
      if (parent !== undefined && parent !== Number(row['parent_id'])) {
        if (!this.isFolder(parent) || this.isInside(parent, id)) {
          throw new Error(`Cannot move ${id} into ${parent}`);
        }
        this.db
          .prepare('UPDATE bookmarks SET parent_id = ?, position = ? WHERE id = ?')
          .run(parent, this.nextPosition(parent), id);
      }
    });
  }

  /**
   * Removes a bookmark or a folder with everything in it. The root folders stay.
   * @param id - The bookmark or folder.
   */
  removeBookmark(id: number): void {
    this.writable();
    if (id === bookmarkRoots.bar || id === bookmarkRoots.other) return;
    this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id);
  }

  /**
   * Removes every bookmark of an address, for the star in the address bar.
   * @param url - The address.
   */
  removeBookmarkUrl(url: string): void {
    this.writable();
    this.db.prepare('DELETE FROM bookmarks WHERE url = ?').run(url);
  }

  /**
   * Imports another browser's bookmarks into a new folder of the other bookmarks. The folder
   * of an earlier import from the same source is replaced, so importing again adds nothing.
   * @param folderTitle - Title of the new folder, such as "Imported from Chrome".
   * @param tree - The bookmarks and folders.
   * @param source - Identifies where the bookmarks come from, such as a browser profile.
   * @returns How many bookmarks were imported.
   */
  importBookmarks(folderTitle: string, tree: readonly ImportedBookmark[], source: string): number {
    this.writable();
    let count = 0;
    const add = (parent: number, items: readonly ImportedBookmark[]): void => {
      for (const item of items) {
        if (item.url !== undefined) {
          this.addBookmark(parent, item.title, item.url);
          count += 1;
        } else if (item.children !== undefined && item.children.length > 0) {
          add(this.addBookmark(parent, item.title), item.children);
        }
      }
    };
    this.transaction(() => {
      this.db
        .prepare('DELETE FROM bookmarks WHERE parent_id = ? AND url IS NULL AND source = ?')
        .run(bookmarkRoots.other, source);
      const folder = this.addBookmark(bookmarkRoots.other, folderTitle);
      this.db.prepare('UPDATE bookmarks SET source = ? WHERE id = ?').run(source, folder);
      add(folder, tree);
    });
    return count;
  }

  /** Refuses a change that the user asked for when the database belongs to a newer version. */
  private writable(): void {
    if (this.readOnly) {
      throw new Error(
        'The profile database belongs to a newer version of the browser and is read-only',
      );
    }
  }

  /**
   * Adds a download to the list, which keeps the most recent ones.
   * @param url - The address it comes from.
   * @param path - The file it is saved to.
   * @param total - Its size in bytes, or 0 while unknown.
   * @returns Its id.
   */
  addDownload(url: string, path: string, total: number): number {
    this.writable();
    let id = 0;
    this.transaction(() => {
      const result = this.db
        .prepare(
          "INSERT INTO downloads(url, path, total, state, started) VALUES (?, ?, ?, 'progressing', ?)",
        )
        .run(url, path, total, this.clock());
      id = Number(result.lastInsertRowid);
      this.db
        .prepare(
          'DELETE FROM downloads WHERE id NOT IN (SELECT id FROM downloads ORDER BY id DESC LIMIT ?)',
        )
        .run(maxDownloads);
    });
    return id;
  }

  /**
   * Records how far a download got and where it stands.
   * @param id - The download.
   * @param received - The bytes received.
   * @param total - Its size in bytes, or 0 while unknown.
   * @param state - Where it stands.
   */
  updateDownload(id: number, received: number, total: number, state: DownloadState): void {
    this.writable();
    this.db
      .prepare('UPDATE downloads SET received = ?, total = ?, state = ? WHERE id = ?')
      .run(received, total, state, id);
  }

  /**
   * The most recent downloads, newest first. Downloads that were still running when the
   * browser stopped are interrupted.
   * @param limit - Most downloads to return.
   */
  downloads(limit = 100): DownloadEntry[] {
    return this.db
      .prepare('SELECT * FROM downloads ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map((row) => {
        const state = downloadStates.find((known) => known === row['state']) ?? 'interrupted';
        return {
          id: Number(row['id']),
          url: String(row['url']),
          path: String(row['path']),
          total: Number(row['total']),
          received: Number(row['received']),
          state,
          started: Number(row['started']),
        };
      });
  }

  /** Marks the downloads that were still running when the browser stopped as interrupted. */
  interruptDownloads(): void {
    this.writable();
    this.db.prepare("UPDATE downloads SET state = 'interrupted' WHERE state = 'progressing'").run();
  }

  /**
   * Removes downloads from the list; their files stay.
   * @param ids - The downloads.
   */
  removeDownloads(ids: readonly number[]): void {
    this.writable();
    const remove = this.db.prepare('DELETE FROM downloads WHERE id = ?');
    this.transaction(() => {
      for (const id of ids) remove.run(id);
    });
  }

  /** Closes the database. */
  close(): void {
    this.db.close();
  }

  private nextPosition(parent: number): number {
    const row = this.db
      .prepare('SELECT coalesce(max(position) + 1, 0) AS n FROM bookmarks WHERE parent_id = ?')
      .get(parent);
    return Number(row?.['n'] ?? 0);
  }

  private isFolder(id: number): boolean {
    return (
      this.db.prepare('SELECT 1 FROM bookmarks WHERE id = ? AND url IS NULL').get(id) !== undefined
    );
  }

  /** Whether a bookmark or folder is the folder itself or lies somewhere inside it. */
  private isInside(id: number, folder: number): boolean {
    const row = this.db
      .prepare(
        `WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT b.parent_id FROM bookmarks b JOIN up ON b.id = up.id WHERE b.parent_id IS NOT NULL)
         SELECT 1 FROM up WHERE id = ?`,
      )
      .get(id, folder);
    return row !== undefined;
  }

  private count(table: 'places' | 'bookmarks'): number {
    return Number(this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'] ?? 0);
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

/** Turns search words into an FTS5 query that matches every word as a prefix. */
function ftsQuery(query: string): string {
  return query
    .split(/\s+/)
    .map((word) => word.replaceAll('"', '').trim())
    .filter((word) => word !== '')
    .map((word) => `"${word}"*`)
    .join(' ');
}

/**
 * The mode of the database files: only the user may read them, as the browser's other files
 * in the profile (`privateFileMode` of the atomic writes, which the data service does not load).
 */
const privateFile = 0o600;

/**
 * Makes the database readable by the user alone, before SQLite opens it: SQLite gives its
 * write-ahead log and shared memory file the mode of the database. A database of an older
 * version gets the mode too, with the files that SQLite kept of it and the copies that its
 * migrations made.
 * @param path - The database file, which is made, empty, if it is missing.
 * @param schemaVersion - The schema version that the build writes, which names the last copy.
 */
export function keepDatabasePrivate(path: string, schemaVersion = profileSchemaVersion): void {
  try {
    closeSync(openSync(path, 'a', privateFile));
  } catch {
    // SQLite reports a database that it cannot open.
  }
  const copies = Array.from({ length: schemaVersion }, (_, step) => `${path}.v${step + 1}.bak`);
  for (const file of [path, `${path}-wal`, `${path}-shm`, ...copies]) keepPrivate(file);
}

/**
 * Makes a file readable by the user alone.
 * @param file - The file; a file that is missing gets the mode when it is made.
 */
function keepPrivate(file: string): void {
  try {
    chmodSync(file, privateFile);
  } catch {
    // Missing: SQLite gives the files of a database the mode of the database.
  }
}
