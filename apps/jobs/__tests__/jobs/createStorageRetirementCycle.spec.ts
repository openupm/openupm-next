import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getAllSizesMock,
  getCycleMock,
  saveCycleMock,
  clearCycleMock,
  loadMetadataMock,
} = vi.hoisted(() => ({
  getAllSizesMock: vi.fn(),
  getCycleMock: vi.fn(),
  saveCycleMock: vi.fn(),
  clearCycleMock: vi.fn(),
  loadMetadataMock: vi.fn(),
}));

vi.mock(
  '@openupm/server-common/build/models/packageStorage.js',
  () => ({ getAllPackageStorageSizes: getAllSizesMock }),
);
vi.mock(
  '@openupm/server-common/build/models/packageStorageRetirement.js',
  async () => {
    const actual = await vi.importActual<
      typeof import('@openupm/server-common/build/models/packageStorageRetirement.js')
    >('@openupm/server-common/build/models/packageStorageRetirement.js');
    return {
      ...actual,
      getStorageRetirementCycle: getCycleMock,
      saveStorageRetirementCycle: saveCycleMock,
      clearStorageRetirementCycle: clearCycleMock,
    };
  },
);
const getLocalDataDirMock = vi.hoisted(() => vi.fn(() => '/data/openupm-data'));
vi.mock('@openupm/local-data', () => ({
  loadPackageMetadataLocal: loadMetadataMock,
  getLocalDataDir: getLocalDataDirMock,
}));
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('node-fetch', () => ({ default: fetchMock }));

import {
  RETIREMENT_GRACE_DAYS,
  carryOverAnnouncements,
  createStorageRetirementCycleJob,
  cycleIdFor,
  retireAfterFor,
} from '../../src/jobs/createStorageRetirementCycle';
import type { StorageRetirementCycle } from '@openupm/server-common/build/models/packageStorageRetirement.js';

function cycle(retireAfter: string): StorageRetirementCycle {
  return {
    id: '2026-12',
    announcedAt: '2026-12-05T02:00:00.000Z',
    retireAfter,
    packages: [],
    reclaimableBytes: 0,
  };
}

describe('cycleIdFor', () => {
  it('uses the announcement month', () => {
    expect(cycleIdFor(new Date('2026-12-05T02:00:00.000Z'))).toBe('2026-12');
  });
});

describe('retireAfterFor', () => {
  it('is exactly the grace period after the announcement', () => {
    expect(RETIREMENT_GRACE_DAYS).toBe(30);
    expect(retireAfterFor(new Date('2026-12-05T02:00:00.000Z'))).toBe(
      '2027-01-04T02:00:00.000Z',
    );
  });

  it('accounts for a short month', () => {
    expect(retireAfterFor(new Date('2027-02-05T02:00:00.000Z'))).toBe(
      '2027-03-07T02:00:00.000Z',
    );
  });
});

describe('carryOverAnnouncements', () => {
  const now = new Date('2027-01-03T00:00:00.000Z');

  it('carries announcements still inside their grace period', () => {
    const current = cycle('2027-01-04T02:00:00.000Z');
    current.packages = [
      {
        name: 'pkg.one',
        announcedAt: '2026-12-05T02:00:00.000Z',
        retireAfter: '2027-01-04T02:00:00.000Z',
        quotaBytes: 5_000_000_000,
        totalBytes: 6_000_000_000,
        overBy: 1_000_000_000,
        sizeAfterBytes: 5_000_000_000,
        exception: false,
        versions: [],
      },
    ];
    expect(carryOverAnnouncements(current, now)).toHaveLength(1);
  });

  it('drops an announcement once its retirement date has passed', () => {
    const current = cycle('2027-01-04T02:00:00.000Z');
    current.packages = [
      {
        name: 'pkg.one',
        announcedAt: '2026-12-05T02:00:00.000Z',
        retireAfter: '2027-01-04T02:00:00.000Z',
        quotaBytes: 5_000_000_000,
        totalBytes: 6_000_000_000,
        overBy: 1_000_000_000,
        sizeAfterBytes: 5_000_000_000,
        exception: false,
        versions: [],
      },
    ];
    expect(
      carryOverAnnouncements(current, new Date('2027-01-04T02:00:00.000Z')),
    ).toHaveLength(0);
  });

  it('has nothing to carry without a current cycle', () => {
    expect(carryOverAnnouncements(null, now)).toEqual([]);
  });
});

describe('createStorageRetirementCycleJob', () => {
  const logger = { info: vi.fn() } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    loadMetadataMock.mockResolvedValue(null);
  });

  it('clears an expired cycle when nothing is over quota', async () => {
    getCycleMock.mockResolvedValue(cycle('2026-12-06T00:00:00.000Z'));
    getAllSizesMock.mockResolvedValue({
      'small.package': {
        bytes: 1_000_000_000,
        versions: 1,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: { '1.0.0': 1_000_000_000 },
      },
    });
    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2027-01-05T00:00:00.000Z'),
    });
    expect(result).toBeNull();
    expect(clearCycleMock).toHaveBeenCalledTimes(1);
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('keeps a live announcement when nothing new is over quota', async () => {
    const live = cycle('2027-01-04T02:00:00.000Z');
    live.packages = [
      {
        name: 'pkg.one',
        announcedAt: '2026-12-05T02:00:00.000Z',
        retireAfter: '2027-01-04T02:00:00.000Z',
        quotaBytes: 5_000_000_000,
        totalBytes: 6_000_000_000,
        overBy: 1_000_000_000,
        sizeAfterBytes: 5_000_000_000,
        exception: false,
        versions: [],
      },
    ];
    getCycleMock.mockResolvedValue(live);
    getAllSizesMock.mockResolvedValue({
      'small.package': {
        bytes: 1_000_000_000,
        versions: 1,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: { '1.0.0': 1_000_000_000 },
      },
    });
    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2026-12-20T00:00:00.000Z'),
    });
    expect(result).toBe(live);
    expect(clearCycleMock).not.toHaveBeenCalled();
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('publishes a cycle for packages over quota', async () => {
    getCycleMock.mockResolvedValue(null);
    const versionBytes = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, 500_000_000]),
    );
    getAllSizesMock.mockResolvedValue({
      'big.package': {
        bytes: 6_000_000_000,
        versions: 12,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes,
      },
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        time: { created: 'x', modified: 'y', ...Object.fromEntries(
          Object.keys(versionBytes).map((version, index) => [
            version,
            `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
          ]),
        ) },
      }),
    });

    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2026-12-05T02:00:00.000Z'),
    });

    expect(result?.id).toBe('2026-12');
    expect(result?.packages.map((entry) => entry.name)).toEqual(['big.package']);
    expect(result?.retireAfter).toBe('2027-01-04T02:00:00.000Z');
    expect(saveCycleMock).toHaveBeenCalledTimes(1);
    expect(clearCycleMock).not.toHaveBeenCalled();
  });

  it('takes a larger quota from package metadata', async () => {
    getCycleMock.mockResolvedValue(null);
    getAllSizesMock.mockResolvedValue({
      'big.package': {
        bytes: 6_000_000_000,
        versions: 1,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: { '1.0.0': 6_000_000_000 },
      },
    });
    loadMetadataMock.mockResolvedValue({ storageQuotaGb: 10 });
    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2026-12-05T02:00:00.000Z'),
    });
    expect(result).toBeNull();
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('prunes expired announcements while live ones stay', async () => {
    const current = cycle('2027-01-04T02:00:00.000Z');
    current.packages = [
      {
        name: 'expired.package',
        announcedAt: '2026-10-05T02:00:00.000Z',
        retireAfter: '2026-11-04T02:00:00.000Z',
        quotaBytes: 5_000_000_000,
        totalBytes: 6_000_000_000,
        overBy: 1_000_000_000,
        sizeAfterBytes: 5_000_000_000,
        exception: false,
        versions: [{ version: '1.0.0', bytes: 1_000_000_000, publishedAt: null }],
      },
      {
        name: 'live.package',
        announcedAt: '2026-12-05T02:00:00.000Z',
        retireAfter: '2027-01-04T02:00:00.000Z',
        quotaBytes: 5_000_000_000,
        totalBytes: 6_500_000_000,
        overBy: 1_500_000_000,
        sizeAfterBytes: 5_000_000_000,
        exception: false,
        versions: [{ version: '2.0.0', bytes: 1_500_000_000, publishedAt: null }],
      },
    ];
    getCycleMock.mockResolvedValue(current);
    getAllSizesMock.mockResolvedValue({
      'small.package': {
        bytes: 1_000_000_000,
        versions: 1,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: { '1.0.0': 1_000_000_000 },
      },
    });
    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2027-01-03T00:00:00.000Z'),
    });
    expect(result?.packages.map((entry) => entry.name)).toEqual([
      'live.package',
    ]);
    expect(result?.reclaimableBytes).toBe(1_500_000_000);
    expect(saveCycleMock).toHaveBeenCalledTimes(1);
  });

  it('fails when package metadata is not mounted', async () => {
    getCycleMock.mockResolvedValue(null);
    getAllSizesMock.mockResolvedValue({
      'big.package': {
        bytes: 6_000_000_000,
        versions: 1,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: { '1.0.0': 6_000_000_000 },
      },
    });
    getLocalDataDirMock.mockImplementationOnce(() => {
      throw new Error('Local data directory does not exist');
    });
    await expect(
      createStorageRetirementCycleJob(logger, {
        now: new Date('2026-12-05T02:00:00.000Z'),
      }),
    ).rejects.toThrow(/Local data directory/);
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('fails when the storage scan has not run', async () => {
    getCycleMock.mockResolvedValue(null);
    getAllSizesMock.mockResolvedValue({});
    await expect(
      createStorageRetirementCycleJob(logger, {
        now: new Date('2027-01-05T00:00:00.000Z'),
      }),
    ).rejects.toThrow(/storage sizes are missing/);
  });
});
