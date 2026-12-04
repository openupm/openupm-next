import { describe, expect, it } from 'vitest';

import {
  applyVersionRemoval,
  getTarballFilename,
  planVersionRemoval,
  removePackage,
  removeVersions,
  wouldTagBeRescanned,
  type PackumentLike,
  type RegistryTransport,
} from '../../src/utils/registryRemoval.js';

function packument(): PackumentLike {
  return {
    name: 'com.foo.bar',
    _rev: '1-abc',
    versions: {
      '1.0.0': {
        name: 'com.foo.bar',
        version: '1.0.0',
        dist: { tarball: 'https://example.test/com.foo.bar/-/com.foo.bar-1.0.0.tgz' },
      },
      '1.1.0': {
        name: 'com.foo.bar',
        version: '1.1.0',
        dist: { tarball: 'https://example.test/com.foo.bar/-/com.foo.bar-1.1.0.tgz' },
      },
      '1.2.0': {
        name: 'com.foo.bar',
        version: '1.2.0',
        dist: { tarball: 'https://example.test/com.foo.bar/-/com.foo.bar-1.2.0.tgz' },
      },
    },
    'dist-tags': { latest: '1.2.0', legacy: '1.0.0' },
    time: { '1.0.0': 'a', '1.1.0': 'b', '1.2.0': 'c', modified: 'd' },
    _attachments: {
      'com.foo.bar-1.0.0.tgz': { version: '1.0.0' },
      'com.foo.bar-1.2.0.tgz': { version: '1.2.0' },
    },
  };
}

function createFakeTransport(initial: PackumentLike) {
  let doc: PackumentLike = JSON.parse(JSON.stringify(initial));
  const puts: PackumentLike[] = [];
  const deletedTarballs: string[] = [];
  let packageDeleted = false;
  const transport: RegistryTransport & {
    puts: PackumentLike[];
    deletedTarballs: string[];
  } = {
    puts,
    deletedTarballs,
    async get() {
      if (packageDeleted) {
        const error = new Error('not found') as Error & { status: number };
        error.status = 404;
        throw error;
      }
      return JSON.parse(JSON.stringify(doc));
    },
    async put(_name, _revision, next) {
      puts.push(JSON.parse(JSON.stringify(next)));
      doc = { ...next, _rev: `rev-${puts.length}` };
    },
    async deleteTarball(_name, filename) {
      deletedTarballs.push(filename);
      return 200;
    },
    async deletePackage() {
      packageDeleted = true;
    },
  };
  return transport;
}

describe('planVersionRemoval', () => {
  it('splits the requested versions from the ones that stay', () => {
    const plan = planVersionRemoval(packument(), 'com.foo.bar', [
      '1.0.0',
      '1.1.0',
    ]);
    expect(plan.remove).toEqual(['1.0.0', '1.1.0']);
    expect(plan.keep).toEqual(['1.2.0']);
    expect(plan.distTagsToRemove).toEqual({ legacy: '1.0.0' });
  });

  it('rejects a version that is not published', () => {
    expect(() =>
      planVersionRemoval(packument(), 'com.foo.bar', ['9.9.9']),
    ).toThrow(/not published/);
  });

  it('rejects removing every version', () => {
    expect(() =>
      planVersionRemoval(packument(), 'com.foo.bar', [
        '1.0.0',
        '1.1.0',
        '1.2.0',
      ]),
    ).toThrow(/refusing to remove every version/);
  });

  it('rejects a packument for another package', () => {
    expect(() =>
      planVersionRemoval(packument(), 'com.other.pkg', ['1.0.0']),
    ).toThrow(/com.other.pkg/);
  });
});

describe('applyVersionRemoval', () => {
  it('removes versions, dist-tags and attachments without mutating the input', () => {
    const original = packument();
    const next = applyVersionRemoval(original, ['1.0.0']);
    expect(Object.keys(next.versions ?? {})).toEqual(['1.1.0', '1.2.0']);
    expect(next['dist-tags']).toEqual({ latest: '1.2.0' });
    expect(next.time).not.toHaveProperty('1.0.0');
    expect(next.time).toHaveProperty('modified');
    expect(next._attachments).not.toHaveProperty('com.foo.bar-1.0.0.tgz');
    expect(original.versions).toHaveProperty('1.0.0');
  });

  it('moves the latest tag to the highest remaining version', () => {
    const next = applyVersionRemoval(packument(), ['1.2.0']);
    expect(next['dist-tags']?.latest).toBe('1.1.0');
  });

  it('prefers a stable version when the highest remaining is a prerelease', () => {
    const doc = packument();
    doc.versions = {
      ...doc.versions,
      '2.0.0-rc.1': { name: 'com.foo.bar', version: '2.0.0-rc.1' },
    };
    doc['dist-tags'] = { latest: '1.2.0' };
    const next = applyVersionRemoval(doc, ['1.2.0']);
    expect(next['dist-tags']?.latest).toBe('1.1.0');
  });
});

describe('getTarballFilename', () => {
  it('uses the tarball url basename', () => {
    expect(getTarballFilename('com.foo.bar', '1.0.0', packument())).toBe(
      'com.foo.bar-1.0.0.tgz',
    );
  });

  it('falls back to the conventional filename', () => {
    expect(getTarballFilename('com.foo.bar', '2.0.0', packument())).toBe(
      'com.foo.bar-2.0.0.tgz',
    );
  });

  it('drops the scope from a scoped package fallback', () => {
    expect(getTarballFilename('@scope/pkg', '2.0.0', packument())).toBe(
      'pkg-2.0.0.tgz',
    );
  });
});

describe('wouldTagBeRescanned', () => {
  it('is true when nothing filters the tag', () => {
    expect(
      wouldTagBeRescanned({ tag: 'v1.2.3', version: '1.2.3' }),
    ).toBe(true);
  });

  it('is false when gitTagIgnore matches', () => {
    expect(
      wouldTagBeRescanned({
        tag: 'v1.2.3-canary.4',
        version: '1.2.3-canary.4',
        gitTagIgnore: '-(canary|exp)\\.',
      }),
    ).toBe(false);
  });

  it('is false below minVersion', () => {
    expect(
      wouldTagBeRescanned({
        tag: 'v0.1.0',
        version: '0.1.0',
        minVersion: '0.4.0',
      }),
    ).toBe(false);
  });

  it('keeps upm-suffixed tags even below minVersion', () => {
    expect(
      wouldTagBeRescanned({
        tag: 'upm/v0.1.0',
        version: '0.1.0',
        minVersion: '0.4.0',
      }),
    ).toBe(true);
  });

  it('is false when the prefix does not match', () => {
    expect(
      wouldTagBeRescanned({
        tag: 'other/v1.2.3',
        version: '1.2.3',
        gitTagPrefix: 'pkg/',
      }),
    ).toBe(false);
  });
});

describe('removeVersions', () => {
  it('writes nothing in a dry run', async () => {
    const transport = createFakeTransport(packument());
    const result = await removeVersions({
      transport,
      packageName: 'com.foo.bar',
      versions: ['1.0.0'],
    });
    expect(result.dryRun).toBe(true);
    expect(result.removed).toEqual([]);
    expect(transport.puts).toHaveLength(0);
    expect(transport.deletedTarballs).toHaveLength(0);
  });

  it('submits metadata in batches and then deletes each tarball', async () => {
    const transport = createFakeTransport(packument());
    const result = await removeVersions({
      transport,
      packageName: 'com.foo.bar',
      versions: ['1.0.0', '1.1.0'],
      batchSize: 1,
      dryRun: false,
    });
    expect(transport.puts).toHaveLength(2);
    expect(transport.puts[0].versions).not.toHaveProperty('1.0.0');
    expect(Object.keys(transport.puts[0].versions ?? {})).toHaveLength(2);
    expect(transport.deletedTarballs).toEqual([
      'com.foo.bar-1.0.0.tgz',
      'com.foo.bar-1.1.0.tgz',
    ]);
    expect(result.removed).toEqual(['1.0.0', '1.1.0']);
    expect(result.kept).toEqual(['1.2.0']);
    expect(result.tarballsDeleted).toBe(2);
  });

  it('fails when a batch leaves a version behind', async () => {
    const transport = createFakeTransport(packument());
    transport.put = async () => {
      // Pretend the registry ignored the batch.
    };
    await expect(
      removeVersions({
        transport,
        packageName: 'com.foo.bar',
        versions: ['1.0.0'],
        dryRun: false,
      }),
    ).rejects.toThrow(/did not remove/);
  });
});

describe('removePackage', () => {
  it('deletes the package and reports it is gone', async () => {
    const transport = createFakeTransport(packument());
    const result = await removePackage({
      transport,
      packageName: 'com.foo.bar',
      dryRun: false,
    });
    expect(result.versions).toBe(3);
    expect(result.published).toBe(false);
  });

  it('writes nothing in a dry run', async () => {
    const transport = createFakeTransport(packument());
    const result = await removePackage({
      transport,
      packageName: 'com.foo.bar',
    });
    expect(result.dryRun).toBe(true);
    expect(result.published).toBe(true);
  });
});
