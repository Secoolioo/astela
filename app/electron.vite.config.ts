import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { minifySync, type Plugin } from 'vite';

const brand: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../brand.json'), 'utf8'),
);
// Public keys that verify the update feed: the current key and its successor. Test builds
// point UPDATE_KEYS_DIR at test keys; without keys, the build cannot update itself.
const keysDir = resolve(import.meta.dirname, process.env['UPDATE_KEYS_DIR'] ?? 'build/keys');
const updateKeys = existsSync(keysDir)
  ? readdirSync(keysDir)
      .filter((name) => /^update-.+\.pub\.pem$/.test(name))
      .toSorted()
      .map((name) => readFileSync(join(keysDir, name), 'utf8'))
  : [];
const define = { BUILD_BRAND: JSON.stringify(brand) };
// The bundles keep licence comments but drop doc comments: they only document the source,
// and in the main process every byte of the start-up path is read before the first window.
const comments = { legal: true, annotation: false, jsdoc: false };

/**
 * Minifies the chunks of the main process, whose start-up path is read before the first
 * window (ADR 0045). The names of Astela's functions and classes stay, so stack traces still
 * name them; a chunk that holds only dependencies, such as valibot's, which every start reads,
 * gets short names (ADR 0077). The licence notices of the dependencies stay, which their
 * licences, such as the MPL-2.0 of the content blocker's engine, require.
 */
const minifyMain: Plugin = {
  name: 'minify-main',
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      const ours = chunk.moduleIds.some((id) => !id.includes('/node_modules/'));
      const keepNames = { function: ours, class: ours };
      chunk.code = minifySync(chunk.fileName, chunk.code, {
        module: true,
        compress: { keepNames },
        mangle: { keepNames },
        codegen: { legalComments: 'inline' },
      }).code;
    }
  },
};

export default defineConfig({
  main: {
    define: {
      ...define,
      BUILD_UPDATE_KEYS: JSON.stringify(updateKeys),
      // Only the rollback test builds a version that fails to start on purpose.
      BUILD_TEST_BOOT_FAILURE: JSON.stringify(process.env['TEST_BOOT_FAILURE'] === '1'),
    },
    plugins: [minifyMain],
    build: {
      outDir: 'out/main',
      lib: {
        entry: { index: 'src/main/index.ts', 'data-service': 'src/main/data-service.ts' },
        formats: ['es'],
      },
      rollupOptions: { output: { comments } },
    },
  },
  preload: {
    define,
    build: {
      // Sandboxed preloads cannot load other files, so each one bundles what it imports.
      isolatedEntries: true,
      // The frame preload runs in every web frame and bundles the evaluator of procedural
      // filters; minified, it parses faster.
      minify: true,
      outDir: 'out/preload',
      rollupOptions: {
        input: {
          shell: 'src/preload/shell.ts',
          page: 'src/preload/page.ts',
          frame: 'src/preload/frame.ts',
          // The scripts that the browser runs in web pages, in its isolated world, and that of
          // picture in picture also in frames of other sites, in their own world (ADR 0057).
          'page-scripts/reader': 'src/page-scripts/reader.ts',
          'page-scripts/media': 'src/page-scripts/media.ts',
        },
        output: { format: 'cjs', entryFileNames: '[name].cjs', comments },
      },
    },
  },
  renderer: {
    define,
    root: 'src/ui',
    base: '/',
    build: {
      outDir: 'out/renderer',
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: {
          shell: resolve(import.meta.dirname, 'src/ui/shell/index.html'),
          overlay: resolve(import.meta.dirname, 'src/ui/overlay/index.html'),
          'sandbox-help': resolve(import.meta.dirname, 'src/ui/sandbox-help/index.html'),
          newtab: resolve(import.meta.dirname, 'src/ui/newtab/index.html'),
          settings: resolve(import.meta.dirname, 'src/ui/settings/index.html'),
          setup: resolve(import.meta.dirname, 'src/ui/setup/index.html'),
          history: resolve(import.meta.dirname, 'src/ui/history/index.html'),
          bookmarks: resolve(import.meta.dirname, 'src/ui/bookmarks/index.html'),
        },
        output: { comments },
      },
    },
  },
});
