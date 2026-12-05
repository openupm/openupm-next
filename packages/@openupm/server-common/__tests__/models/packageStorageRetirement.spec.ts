import redis from '../../src/redis.js';
import {
  buildStorageRetirementCycle,
  clearStorageRetirementCycle,
  getStorageRetirementCycle,
  getStorageRetirementHistory,
  recordStorageRetirement,
  saveStorageRetirementCycle,
  type StorageRetirementCycle,
} from '../../src/models/packageStorageRetirement.js';
import type { PackageStorageSize } from '../../src/models/packageStorage.js';

const GB = 1_000_000_000;

function size(
  versionBytes: Record<string, number>,
  updatedAt = 0,
): PackageStorageSize {
  const bytes = Object.values(versionBytes).reduce((sum, value) => sum + value, 0);
  return {
    bytes,
    versions: Object.keys(versionBytes).length,
    prereleaseBytes: 0,
    versionBytes,
    updatedAt,
  };
}

describe('buildStorageRetirementCycle', () => {
  const announcedAt = '2026-12-05T02:00:00.000Z';
  const retireAfter = '2027-01-04T02:00:00.000Z';

  it('includes only packages that need retirement', () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt,
      retireAfter,
      sizes: {
        'small.package': size({ '1.0.0': 1 * GB }),
        'big.package': size({
          ...Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, 2 * GB]),
          ),
        }),
      },
    });
    expect(cycle.packages.map((entry) => entry.name)).toEqual(['big.package']);
    expect(cycle.packages[0].totalBytes).toBe(24 * GB);
    expect(cycle.packages[0].versions.length).toBeGreaterThan(0);
    expect(cycle.reclaimableBytes).toBeGreaterThan(0);
  });

  it('uses the per-package quota', () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt,
      retireAfter,
      sizes: {
        'big.package': size({ '1.0.0': 2 * GB, '1.1.0': 2 * GB }),
      },
      quotas: { 'big.package': 10 * GB },
    });
    expect(cycle.packages).toEqual([]);
  });

  it('sorts packages by how far over quota they are', () => {
    const versions = (count: number, gb: number) =>
      size(
        Object.fromEntries(
          Array.from({ length: count }, (_, index) => [`1.${index}.0`, gb * GB]),
        ),
      );
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt,
      retireAfter,
      sizes: {
        'small.over': versions(12, 1),
        'big.over': versions(20, 1),
      },
    });
    expect(cycle.packages.map((entry) => entry.name)).toEqual([
      'big.over',
      'small.over',
    ]);
  });

  it('treats a missing publish time as the oldest version', () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt,
      retireAfter,
      sizes: {
        'pkg.name': size({
          ...Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, 1 * GB]),
          ),
          '2.0.0-preview.1': 1 * GB,
        }),
      },
      times: { 'pkg.name': { '2.0.0-preview.1': '2024-01-01T00:00:00Z' } },
    });
    const retired = cycle.packages[0].versions.map((entry) => entry.version);
    // The dated preview is the newest version, so the floor protects it while
    // the undated finals are retired as the oldest.
    expect(retired).not.toContain('2.0.0-preview.1');
    expect(retired).toContain('1.0.0');
  });

  it('keeps an over-quota package whose floor allows no retirement', () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt,
      retireAfter,
      sizes: {
        'floor.package': size(
          Object.fromEntries(
            Array.from({ length: 8 }, (_, index) => [`1.${index}.0`, 1 * GB]),
          ),
        ),
      },
    });
    expect(cycle.packages).toHaveLength(1);
    expect(cycle.packages[0].exception).toBe(true);
    expect(cycle.packages[0].versions).toEqual([]);
    expect(cycle.reclaimableBytes).toBe(0);
  });

  it('rejects scanned bytes without per-version sizes', () => {
    expect(() =>
      buildStorageRetirementCycle({
        id: '2026-12',
        announcedAt,
        retireAfter,
        sizes: {
          'stale.package': {
            bytes: 6 * GB,
            versions: 3,
            prereleaseBytes: 0,
            updatedAt: 0,
          },
        },
      }),
    ).toThrow(/missing per-version sizes/);
  });

  it('rejects a retirement date that is not after the announcement', () => {
    expect(() =>
      buildStorageRetirementCycle({
        id: '2026-12',
        announcedAt,
        retireAfter: announcedAt,
        sizes: {},
      }),
    ).toThrow(RangeError);
  });

  it('rejects an unparseable date', () => {
    expect(() =>
      buildStorageRetirementCycle({
        id: '2026-12',
        announcedAt,
        retireAfter: 'not-a-date',
        sizes: {},
      }),
    ).toThrow(RangeError);
  });
});

describe('storage retirement storage', () => {
  afterEach(async () => {
    await redis.client!.del('sizes:retirement:current');
    await redis.client!.del('sizes:retirement:history');
  });

  afterAll(async () => {
    await redis.close();
  });

  it('round-trips the current cycle', async () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt: '2026-12-05T02:00:00.000Z',
      retireAfter: '2027-01-04T02:00:00.000Z',
      sizes: {
        'pkg.name': size(
          Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, 1 * GB]),
          ),
        ),
      },
    });
    await saveStorageRetirementCycle(cycle);
    const loaded = (await getStorageRetirementCycle()) as StorageRetirementCycle;
    expect(loaded.id).toBe('2026-12');
    expect(loaded.packages[0].name).toBe('pkg.name');
  });

  it('clears the current cycle', async () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt: '2026-12-05T02:00:00.000Z',
      retireAfter: '2027-01-04T02:00:00.000Z',
      sizes: {
        'pkg.name': size(
          Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, 1 * GB]),
          ),
        ),
      },
    });
    await saveStorageRetirementCycle(cycle);
    await clearStorageRetirementCycle();
    expect(await getStorageRetirementCycle()).toBeNull();
  });

  it('appends history newest first', async () => {
    await recordStorageRetirement({
      cycleId: '2026-11',
      name: 'old.package',
      versions: ['1.0.0'],
      bytes: 100,
      retiredAt: '2026-12-01T00:00:00.000Z',
    });
    await recordStorageRetirement({
      cycleId: '2026-12',
      name: 'new.package',
      versions: ['2.0.0'],
      bytes: 200,
      retiredAt: '2027-01-04T00:00:00.000Z',
    });
    const history = await getStorageRetirementHistory();
    expect(history.map((entry) => entry.name)).toEqual([
      'new.package',
      'old.package',
    ]);
  });
});
