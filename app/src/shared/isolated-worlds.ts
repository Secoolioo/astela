/**
 * The isolated worlds that the browser runs its own scripts in, inside web pages. Each world has
 * its own globals and its own wrappers of the DOM, which the page's scripts cannot reach;
 * Electron's preloads run in world 999.
 */

/**
 * The scriptlets of the content blocker that must not run in the page's own world, and the
 * evaluator of its procedural filters, which the frame preload runs there in the frames whose
 * rules hold such filters (ADR 0076).
 */
export const scriptletWorld = 1001;

/** The tools of the browser for pages, such as the reader view (ADR 0057). */
export const pageToolsWorld = 1002;
