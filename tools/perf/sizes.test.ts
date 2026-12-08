import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { installRoot, packageSizes, resourcesOf } from './sizes.ts';

/** Writes a file of the given size, with the folders it needs. */
function write(path: string, bytes: number): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, Buffer.alloc(bytes));
}

describe('packageSizes', () => {
  it('counts the blocker data of a Linux or Windows package apart from the rest', () => {
    const root = mkdtempSync(join(tmpdir(), 'sizes-'));
    try {
      write(join(root, 'astela'), 1000);
      write(join(root, 'resources/app.asar'), 300);
      write(join(root, 'resources/blocker/engine.bin'), 5000);
      write(join(root, 'resources/blocker/filters.json'), 20);
      assert.deepEqual(packageSizes(root, 'linux'), { withoutBlocker: 1300, blocker: 5020 });
      assert.deepEqual(packageSizes(root, 'win32'), { withoutBlocker: 1300, blocker: 5020 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('finds the blocker data of a macOS package in its resources', () => {
    const root = mkdtempSync(join(tmpdir(), 'sizes-'));
    try {
      write(join(root, 'Contents/MacOS/astela'), 1000);
      write(join(root, 'Contents/Resources/app.asar'), 300);
      write(join(root, 'Contents/Resources/blocker/engine.bin'), 5000);
      assert.deepEqual(packageSizes(root, 'darwin'), { withoutBlocker: 1300, blocker: 5000 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('counts no blocker data for a package without it', () => {
    const root = mkdtempSync(join(tmpdir(), 'sizes-'));
    try {
      write(join(root, 'resources/app.asar'), 300);
      assert.deepEqual(packageSizes(root, 'linux'), { withoutBlocker: 300, blocker: 0 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('installRoot and resourcesOf', () => {
  it('name the bundle and its resources on macOS and the folder elsewhere', () => {
    assert.equal(installRoot('/a/astela.app/Contents/MacOS/astela', 'darwin'), '/a/astela.app');
    assert.equal(installRoot('/a/linux-unpacked/astela', 'linux'), '/a/linux-unpacked');
    assert.equal(resourcesOf('/a/astela.app', 'darwin'), '/a/astela.app/Contents/Resources');
    assert.equal(resourcesOf('/a/linux-unpacked', 'linux'), '/a/linux-unpacked/resources');
  });
});
