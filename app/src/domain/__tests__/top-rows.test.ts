import { describe, expect, it } from 'vitest';
import {
  peekTime,
  pointerOverRows,
  rowsHiding,
  sameHiding,
  siteOfPage,
  type RowHolds,
  type RowsHiding,
  type TopRowsInput,
} from '../windows/top-rows.ts';

/** Nothing holds the rows open. */
const none: RowHolds = {
  pointer: false,
  focus: false,
  find: false,
  popover: false,
  menu: false,
  peek: false,
};

/** A window on Linux with the browser's title bar, whose rows hide, with a page that covers. */
const input = (change: Partial<TopRowsInput> = {}): TopRowsInput => ({
  platform: 'linux',
  density: 'normal',
  tabStrip: 'top',
  placement: 'tab-row',
  autoHide: true,
  popup: false,
  integrated: true,
  windowFullScreen: false,
  pageFullScreen: false,
  pageCovers: true,
  holds: none,
  ...change,
});

/** The heights of what stays of the rows at the three densities, with the toolbar in a row. */
const heights = (placement: 'own-row' | 'tab-row'): (number | undefined)[] =>
  (['compact', 'normal', 'comfortable'] as const).map(
    (density) => rowsHiding(input({ density, placement }))?.height,
  );

/** The heights of the edge that stays of the rows at the three densities, or none. */
const edges = (change: Partial<TopRowsInput>): (number | undefined)[] =>
  (['compact', 'normal', 'comfortable'] as const).map((density) => {
    const hiding = rowsHiding(input({ density, ...change }));
    return hiding?.rest === 'edge' ? hiding.height : undefined;
  });

describe('rowsHiding', () => {
  it('lets the rows hide only with the setting, the tabs at the top and outside popups', () => {
    expect(rowsHiding(input())).toEqual({ shown: false, rest: 'title', height: 44 });
    expect(rowsHiding(input({ autoHide: false }))).toBe(null);
    for (const tabStrip of ['bottom', 'left', 'right'] as const) {
      expect(rowsHiding(input({ tabStrip }))).toBe(null);
    }
    // A popup shows its address all the time, as its page expects.
    expect(rowsHiding(input({ popup: true }))).toBe(null);
  });

  it('keeps a title row where Chromium draws the window controls, as high as the top row', () => {
    for (const platform of ['linux', 'win32']) {
      expect(rowsHiding(input({ platform }))?.rest).toBe('title');
    }
    // One row of the toolbar's height, or the row of the tabs.
    expect(heights('tab-row')).toEqual([36, 44, 52]);
    expect(heights('own-row')).toEqual([36, 40, 50]);
  });

  it('keeps an edge on macOS, with the title bar of the system and in full screen', () => {
    expect(edges({ platform: 'darwin' })).toEqual([4, 4, 6]);
    expect(edges({ integrated: false })).toEqual([4, 4, 6]);
    expect(edges({ windowFullScreen: true })).toEqual([4, 4, 6]);
    expect(edges({ platform: 'darwin', placement: 'own-row' })).toEqual([4, 4, 6]);
  });

  it('shows the rows for every hold, and while no page covers the content area', () => {
    const holds = Object.keys(none) as (keyof RowHolds)[];
    expect(
      holds.filter(
        (hold) => rowsHiding(input({ holds: { ...none, [hold]: true } }))?.shown !== true,
      ),
    ).toEqual([]);
    // A problem of the tab, or a tab without a view, shows its rows.
    expect(rowsHiding(input({ pageCovers: false }))?.shown).toBe(true);
  });

  it('never shows the rows over a page in full screen', () => {
    const holds = { ...none, pointer: true, focus: true, peek: true };
    expect(rowsHiding(input({ pageFullScreen: true, holds }))?.shown).toBe(false);
    expect(rowsHiding(input({ pageFullScreen: true, pageCovers: false }))?.shown).toBe(false);
  });

  it('tells two states of the rows apart', () => {
    const shown = { shown: true, rest: 'edge', height: 4 } as const;
    expect(sameHiding(null, null)).toBe(true);
    expect(sameHiding(shown, { ...shown })).toBe(true);
    expect(sameHiding(shown, null)).toBe(false);
    expect(sameHiding(null, shown)).toBe(false);
    expect(sameHiding(shown, { ...shown, shown: false })).toBe(false);
    expect(sameHiding(shown, { ...shown, rest: 'title' })).toBe(false);
    expect(sameHiding(shown, { ...shown, height: 2 })).toBe(false);
  });

  it('shows the rows for a moment of one and a half seconds', () => {
    expect(peekTime).toBe(1500);
  });
});

describe('pointerOverRows', () => {
  /** The content of a window at 100, 50 on the screen, 800 px wide. */
  const content = { x: 100, y: 50, width: 800, height: 600 };
  /** Rows of 80 px that hide and keep a title row of 44 px, or show. */
  const hidden: RowsHiding = { shown: false, rest: 'title', height: 44 };
  const shown: RowsHiding = { ...hidden, shown: true };
  /** Window controls that take 138 px at the end of the title row. */
  const controls = { start: 0, end: 138 };
  /** Which of the points 50 px into the content, at the heights given, are over the rows. */
  const over = (hiding: RowsHiding, ys: readonly number[]): boolean[] =>
    ys.map((y) => pointerOverRows({ x: 150, y }, content, hiding, 80, controls));
  /** Which of the points across the content, 2 px below its top, are over the rows. */
  const across = (hiding: RowsHiding, xs: readonly number[], room = controls): boolean[] =>
    xs.map((x) => pointerOverRows({ x, y: 52 }, content, hiding, 80, room));

  it('takes the rows while they show, and what stays of them while they hide', () => {
    expect(over(shown, [49, 50, 93, 94, 129, 130])).toEqual([false, true, true, true, true, false]);
    // The strip at the top of a window that is not maximized lies within the title row.
    const ys = [49, 50, 52, 93, 94, 129];
    expect(over(hidden, ys)).toEqual([false, true, true, true, false, false]);
  });

  it('takes only the width of the content', () => {
    const noControls = { start: 0, end: 0 };
    expect(across(hidden, [99, 100, 899, 900], noControls)).toEqual([false, true, true, false]);
    expect(across(shown, [99, 100, 899, 900])).toEqual([false, true, true, false]);
  });

  it('leaves the window controls out while the rows hide', () => {
    // The controls take the room from 762 to 900 on the screen.
    expect(across(hidden, [761, 762, 899])).toEqual([true, false, false]);
    expect(across(shown, [761, 762, 899])).toEqual([true, true, true]);
    // Or 38 px at each end of the row, as a Linux desktop may put them.
    const both = { start: 38, end: 38 };
    expect(across(hidden, [137, 138, 861, 862], both)).toEqual([false, true, true, false]);
  });
});

describe('siteOfPage', () => {
  it('names the site of a page by its scheme, host and port', () => {
    expect(siteOfPage('https://Example.com/path?query#part')).toBe('https://example.com');
    expect(siteOfPage('http://127.0.0.1:8080/a')).toBe('http://127.0.0.1:8080');
    expect(siteOfPage('https://user@example.com/')).toBe('https://user@example.com');
    expect(siteOfPage('app://settings/#tabs.position')).toBe('app://settings');
    expect(siteOfPage('about:blank')).toBe('about:');
    expect(siteOfPage('')).toBe('');
  });

  it('tells pages of the same site apart from those of another', () => {
    expect(siteOfPage('https://a.example/one')).toBe(siteOfPage('https://a.example/two'));
    expect(siteOfPage('https://a.example/')).not.toBe(siteOfPage('https://b.example/'));
    expect(siteOfPage('https://a.example/')).not.toBe(siteOfPage('http://a.example/'));
  });
});
