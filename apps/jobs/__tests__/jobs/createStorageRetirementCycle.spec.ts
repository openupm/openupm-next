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
  createStorageRetirementCycleJob,
  cycleIdFor,
  retireAfterFor,
  shouldCreateCycle,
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

describe('shouldCreateCycle', () => {
  const now = new Date('2027-01-03T00:00:00.000Z');

  it('creates the first cycle', () => {
    expect(shouldCreateCycle(null, now)).toBe(true);
  });

  it('keeps a cycle inside its grace period', () => {
    expect(
      shouldCreateCycle(cycle('2027-01-04T02:00:00.000Z'), now),
    ).toBe(false);
  });

  it('replaces a cycle once retirement can run', () => {
    expect(
      shouldCreateCycle(cycle('2027-01-04T02:00:00.000Z'), new Date('2027-01-04T02:00:00.000Z')),
    ).toBe(true);
  });

  it('treats a cycle with an unreadable date as replaceable', () => {
    expect(shouldCreateCycle(cycle('not-a-date'), now)).toBe(true);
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

  it('keeps a live cycle untouched', async () => {
    const live = cycle('2027-01-04T02:00:00.000Z');
    getCycleMock.mockResolvedValue(live);
    const result = await createStorageRetirementCycleJob(logger, {
      now: new Date('2026-12-20T00:00:00.000Z'),
    });
    expect(result).toBe(live);
    expect(getAllSizesMock).not.toHaveBeenCalled();
    expect(clearCycleMock).not.toHaveBeenCalled();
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
