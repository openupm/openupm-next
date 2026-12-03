import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  config: { jobs: { collectPackageStorageSizesJob: { storageDir: '' } } },
  save: vi.fn(),
}));

vi.mock('config', () => ({ default: state.config }));
vi.mock('@openupm/server-common/build/models/packageStorage.js', () => ({
  savePackageStorageSizes: state.save,
}));

import {
  aggregateStorageSizes,
  collectPackageStorageSizesJob,
  getVersionFromFilename,
  parseStoragePath,
  readUnpackedSize,
} from '../../src/jobs/collectPackageStorageSizes.js';

const tempDirs: string[] = [];

function makeStorageDir(layout: Record<string, number>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'openupm-sizes-'));
  tempDirs.push(dir);
  for (const [relativePath, size] of Object.entries(layout)) {
    const absolute = path.join(dir, relativePath);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, Buffer.alloc(size));
  }
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('parseStoragePath', () => {
  it('parses a normal package path', () => {
    expect(parseStoragePath('com.foo.bar/com.foo.bar-1.2.3.tgz', 100)).toEqual({
      packageName: 'com.foo.bar',
      filename: 'com.foo.bar-1.2.3.tgz',
      size: 100,
    });
  });

  it('keeps the two segments of a scoped package', () => {
    expect(parseStoragePath('@scope/pkg/pkg-1.0.0.tgz', 5)).toEqual({
      packageName: '@scope/pkg',
      filename: 'pkg-1.0.0.tgz',
      size: 5,
    });
  });

  it('ignores files that are not tarballs', () => {
    expect(parseStoragePath('com.foo.bar/notes.txt', 1)).toBeNull();
  });
});

describe('getVersionFromFilename', () => {
  it('strips the package basename and the extension', () => {
    expect(getVersionFromFilename('com.foo.bar-1.2.3.tgz', 'com.foo.bar')).toBe(
      '1.2.3',
    );
  });

  it('handles a pre-release with hyphens in both parts', () => {
    expect(
      getVersionFromFilename('com.foo.bar-1.2.3-canary.4.tgz', 'com.foo.bar'),
    ).toBe('1.2.3-canary.4');
  });

  it('handles a hyphenated package name', () => {
    expect(
      getVersionFromFilename('io.foo.my-pkg-0.5.1.tgz', 'io.foo.my-pkg'),
    ).toBe('0.5.1');
  });

  it('returns null for a file that does not belong to the package', () => {
    expect(getVersionFromFilename('other-1.0.0.tgz', 'com.foo.bar')).toBeNull();
  });
});

describe('readUnpackedSize', () => {
  it('reads the decompressed size from the gzip footer', async () => {
    const dir = makeStorageDir({});
    const file = path.join(dir, 'sample.tgz');
    const payload = Buffer.alloc(12000, 7);
    writeFileSync(file, gzipSync(payload));
    await expect(readUnpackedSize(file)).resolves.toBeGreaterThanOrEqual(
      payload.length,
    );
  });

  it('returns null for a file that is not a valid gzip archive', async () => {
    const dir = makeStorageDir({ 'broken.tgz': 20 });
    await expect(readUnpackedSize(path.join(dir, 'broken.tgz'))).resolves.toBeNull();
  });
});

describe('aggregateStorageSizes', () => {
  it('sums bytes and separates pre-releases', () => {
    const sizes = aggregateStorageSizes([
      {
        packageName: 'com.foo.bar',
        filename: 'com.foo.bar-1.0.0.tgz',
        size: 100,
        unpackedSize: 300,
      },
      {
        packageName: 'com.foo.bar',
        filename: 'com.foo.bar-1.1.0.tgz',
        size: 200,
        unpackedSize: 600,
      },
      {
        packageName: 'com.foo.bar',
        filename: 'com.foo.bar-1.2.0-canary.1.tgz',
        size: 300,
        unpackedSize: 900,
      },
      {
        packageName: 'com.foo.baz',
        filename: 'com.foo.baz-0.1.0.tgz',
        size: 50,
        unpackedSize: 150,
      },
    ]);
    expect(sizes['com.foo.bar']).toEqual({
      bytes: 600,
      versions: 3,
      prereleaseBytes: 300,
      updatedAt: 0,
      versionBytes: {
        '1.0.0': 100,
        '1.1.0': 200,
        '1.2.0-canary.1': 300,
      },
      versionUnpackedBytes: {
        '1.0.0': 300,
        '1.1.0': 600,
        '1.2.0-canary.1': 900,
      },
    });
    expect(sizes['com.foo.baz']).toEqual({
      bytes: 50,
      versions: 1,
      prereleaseBytes: 0,
      updatedAt: 0,
      versionBytes: { '0.1.0': 50 },
      versionUnpackedBytes: { '0.1.0': 150 },
    });
  });

  it('skips files whose name does not match the package', () => {
    const sizes = aggregateStorageSizes([
      { packageName: 'com.foo.bar', filename: 'unrelated-1.0.0.tgz', size: 10 },
    ]);
    expect(sizes).toEqual({});
  });
});

describe('collectPackageStorageSizesJob', () => {
  beforeEach(() => {
    state.save.mockReset();
    state.config.jobs.collectPackageStorageSizesJob.storageDir = '';
  });

  it('fails when no storage directory is configured', async () => {
    await expect(
      collectPackageStorageSizesJob({ info: vi.fn() } as never),
    ).rejects.toThrow(/storageDir is not configured/);
    expect(state.save).not.toHaveBeenCalled();
  });

  it('refuses to replace a good scan with an empty one', async () => {
    state.config.jobs.collectPackageStorageSizesJob.storageDir =
      makeStorageDir({ 'com.foo.bar/notes.txt': 1 });
    await expect(
      collectPackageStorageSizesJob({ info: vi.fn() } as never),
    ).rejects.toThrow(/no tarballs found/);
    expect(state.save).not.toHaveBeenCalled();
  });

  it('walks the directory and saves the aggregated sizes', async () => {
    const dir = makeStorageDir({
      'com.foo.bar/com.foo.bar-1.0.0.tgz': 10,
      'com.foo.bar/com.foo.bar-1.1.0-canary.1.tgz': 30,
      'com.foo.baz/com.foo.baz-2.0.0.tgz': 20,
    });
    state.config.jobs.collectPackageStorageSizesJob.storageDir = dir;
    state.save.mockResolvedValue({
      updatedAt: 1,
      durationMs: 1,
      packageCount: 2,
      totalBytes: 60,
    });

    await collectPackageStorageSizesJob({ info: vi.fn() } as never);

    expect(state.save).toHaveBeenCalledTimes(1);
    const [sizes, meta] = state.save.mock.calls[0];
    expect(sizes['com.foo.bar']).toMatchObject({
      bytes: 40,
      versions: 2,
      prereleaseBytes: 30,
    });
    expect(sizes['com.foo.baz']).toMatchObject({
      bytes: 20,
      versions: 1,
      prereleaseBytes: 0,
    });
    expect(meta).toHaveProperty('updatedAt');
    expect(meta).toHaveProperty('durationMs');
  });
});
