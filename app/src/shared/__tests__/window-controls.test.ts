import { describe, expect, it } from 'vitest';
import { controlsRoom, windowTookPointer } from '../window-controls.ts';

describe('controlsRoom', () => {
  it('keeps the side and the room of the browser process until the window tells where', () => {
    expect(controlsRoom({ side: 'start', size: 76 })).toEqual({ side: 'start', start: 76, end: 0 });
    expect(controlsRoom({ side: 'end', size: 138 })).toEqual({ side: 'end', start: 0, end: 138 });
    // In full screen on Linux, the window reports no free area.
    expect(
      controlsRoom({ side: 'end', size: 138 }, { x: 0, width: 0, height: 0, viewport: 1280 }),
    ).toEqual({ side: 'end', start: 0, end: 138 });
  });

  it('leaves room where the window has its controls', () => {
    const area = { side: 'end', size: 138 } as const;
    // Windows, and Linux desktops with the buttons at the end.
    expect(controlsRoom(area, { x: 0, width: 1142, height: 36, viewport: 1280 })).toEqual({
      side: 'end',
      start: 0,
      end: 138,
    });
    // A Linux desktop with the buttons at the start, or at both ends.
    expect(controlsRoom(area, { x: 104, width: 1176, height: 36, viewport: 1280 })).toEqual({
      side: 'start',
      start: 104,
      end: 0,
    });
    expect(controlsRoom(area, { x: 38, width: 1172, height: 36, viewport: 1280 })).toEqual({
      side: 'both',
      start: 38,
      end: 70,
    });
    // A desktop without window buttons leaves the whole row free.
    expect(controlsRoom(area, { x: 0, width: 1280, height: 36, viewport: 1280 })).toEqual({
      side: 'end',
      start: 0,
      end: 0,
    });
  });
});

describe('windowTookPointer', () => {
  /** A title row of 44 px whose window controls take 138 px at its end, in a shell of 1280 px. */
  const free = { x: 0, y: 0, width: 1142, height: 44 };
  /** The same title row on a Linux desktop that puts window controls at both of its ends. */
  const both = { x: 38, y: 0, width: 1172, height: 44 };

  it('sees the window take the pointer at the top of the title row, between the window controls', () => {
    // The strip at the top of a window that is not maximized, where its frame resizes it: 5 px
    // high on Linux, about 8 px on Windows.
    for (const y of [0, 2, 4, 7, 11]) expect(windowTookPointer({ x: 300, y }, free)).toBe(true);
    expect(windowTookPointer({ x: 38, y: 2 }, both)).toBe(true);
    expect(windowTookPointer({ x: 1209, y: 2 }, both)).toBe(true);
  });

  it('lets the pointer go that leaves the window, or goes to the window controls, the page or another window', () => {
    expect(windowTookPointer({ x: 300, y: -1 }, free)).toBe(false);
    expect(windowTookPointer({ x: 1142, y: 2 }, free)).toBe(false);
    expect(windowTookPointer({ x: 1200, y: 20 }, free)).toBe(false);
    expect(windowTookPointer({ x: 300, y: 44 }, free)).toBe(false);
    expect(windowTookPointer({ x: 37, y: 2 }, both)).toBe(false);
    // Below the strip, the pointer went to another window that lies over the title row.
    for (const y of [12, 20, 43]) expect(windowTookPointer({ x: 300, y }, free)).toBe(false);
  });
});
