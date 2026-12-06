import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getCycleMock,
  saveCycleMock,
  clearCycleMock,
  recordHistoryMock,
} = vi.hoisted(() => ({
  getCycleMock: vi.fn(),
  saveCycleMock: vi.fn(),
  clearCycleMock: vi.fn(),
  recordHistoryMock: vi.fn(),
}));

const { sizeMock, metadataMock, dataDirMock } = vi.hoisted(() => ({
  sizeMock: vi.fn(),
  metadataMock: vi.fn(),
  dataDirMock: vi.fn(() => '/data/openupm-data'),
}));

vi.mock(
  '@openupm/server-common/build/models/packageStorageRetirement.js',
  () => ({
    getStorageRetirementCycle: getCycleMock,
    saveStorageRetirementCycle: saveCycleMock,
    clearStorageRetirementCycle: clearCycleMock,
    recordStorageRetirement: recordHistoryMock,
  }),
);
vi.mock(
  '@openupm/server-common/build/models/packageStorage.js',
  () => ({ getPackageStorageSize: sizeMock }),
);
vi.mock('@openupm/local-data', () => ({
  getLocalDataDir: dataDirMock,
  loadPackageMetadataLocal: metadataMock,
}));

import type {
  StorageRetirementCycleInfo,
  StorageRetirementPackage,
} from '@openupm/types';
import {
  MAX_PACKAGES_PER_RUN,
  MAX_VERSIONS_PER_PACKAGE,
  checkRetirementSafety,
  retireDueAnnouncements,
  selectDueAnnouncements,
} from '../../src/jobs/retireDueAnnouncements';
import type {
  PackumentLike,
  RegistryTransport,
} from '../../src/utils/registryRemoval';

const GB = 1_000_000_000;
const REGISTRY_VERSIONS = Array.from(
  { length: 12 },
  (_, index) => `1.${index}.0`,
);

function announcement(
  name: string,
  retireAfter: string,
  versions: string[],
): StorageRetirementPackage {
  return {
    name,
    announcedAt: '2026-12-05T02:00:00.000Z',
    retireAfter,
    quotaBytes: 5 * GB,
    totalBytes: 6 * GB,
    overBy: 1 * GB,
    sizeAfterBytes: 5 * GB,
    exception: false,
    versions: versions.map((version) => ({
      version,
      bytes: 0.5 * GB,
      publishedAt: '2024-01-01T00:00:00.000Z',
    })),
  };
}

function cycle(
  packages: StorageRetirementPackage[],
): StorageRetirementCycleInfo {
  return {
    id: '2026-12',
    announcedAt: '2026-12-05T02:00:00.000Z',
    retireAfter: '2027-01-04T02:00:00.000Z',
    packages,
    reclaimableBytes: 0,
  };
}

function fakeTransport(
  packageName: string,
  versions: string[],
): RegistryTransport {
  let doc: PackumentLike = {
    name: packageName,
    _rev: '1',
    versions: Object.fromEntries(
      versions.map((version) => [
        version,
        {
          name: packageName,
          version,
          dist: {
            tarball: `https://registry/${packageName}/-/${packageName}-${version}.tgz`,
          },
        },
      ]),
    ),
    'dist-tags': { latest: versions[versions.length - 1] },
    time: {},
  };
  return {
    async get(): Promise<PackumentLike> {
      return JSON.parse(JSON.stringify(doc)) as PackumentLike;
    },
    async put(_name, revision, next): Promise<void> {
      doc = { ...next, _rev: String(Number(revision) + 1) };
    },
    async deleteTarball(): Promise<number> {
      return 200;
    },
    async deletePackage(): Promise<void> {},
  };
}

const logger = { info: vi.fn(), error: vi.fn() } as never;

function packument(
  packageName: string,
  versions: string[],
  latest = versions[0],
): PackumentLike {
  return {
    name: packageName,
    versions: Object.fromEntries(
      versions.map((version) => [version, { name: packageName, version }]),
    ),
    'dist-tags': { latest },
    time: Object.fromEntries(
      versions.map((version, index) => [
        version,
        `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      ]),
    ),
  };
}

describe('checkRetirementSafety', () => {
  const now = new Date('2027-01-05T00:00:00.000Z');

  it('allows a version outside the floor and the tags', () => {
    const versions = Array.from({ length: 14 }, (_, index) => `1.${index}.0`);
    const result = checkRetirementSafety({
      announcement: announcement('pkg.name', '2027-01-04T02:00:00.000Z', [
        '1.0.0',
      ]),
      packument: packument('pkg.name', versions, '1.13.0'),
      now,
    });
    expect(result.ok).toBe(true);
  });

  it('refuses a version inside the 5-newest floor', () => {
    const versions = Array.from({ length: 14 }, (_, index) => `1.${index}.0`);
    const result = checkRetirementSafety({
      announcement: announcement('pkg.name', '2027-01-04T02:00:00.000Z', [
        '1.12.0',
      ]),
      packument: packument('pkg.name', versions, '1.6.0'),
      now,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/retention floor/);
  });

  it('allows a non-latest tag pointing at a retiring version', () => {
    const versions = Array.from({ length: 14 }, (_, index) => `1.${index}.0`);
    const meta = packument('pkg.name', versions, '1.13.0');
    meta['dist-tags'] = { latest: '1.13.0', 'patch@1.0.0': '1.0.0' };
    const result = checkRetirementSafety({
      announcement: announcement('pkg.name', '2027-01-04T02:00:00.000Z', [
        '1.0.0',
      ]),
      packument: meta,
      now,
    });
    expect(result.ok).toBe(true);
  });

  it('refuses a version the latest tag points at', () => {
    const versions = Array.from({ length: 14 }, (_, index) => `1.${index}.0`);
    const result = checkRetirementSafety({
      announcement: announcement('pkg.name', '2027-01-04T02:00:00.000Z', [
        '1.0.0',
      ]),
      packument: packument('pkg.name', versions, '1.0.0'),
      now,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/dist-tag/);
  });

  it('refuses a grace period shorter than 30 days', () => {
    const entry = announcement('pkg.name', '2027-01-04T02:00:00.000Z', [
      '1.0.0',
    ]);
    entry.announcedAt = '2026-12-20T02:00:00.000Z';
    const result = checkRetirementSafety({
      announcement: entry,
      packument: packument('pkg.name', ['1.0.0', '1.1.0'], '1.1.0'),
      now,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/30 days/);
  });

  it('refuses a plan above the per-package limit', () => {
    const versions = Array.from({ length: 400 }, (_, index) => `0.${index}.0`);
    const requested = versions.slice(0, MAX_VERSIONS_PER_PACKAGE + 1);
    const result = checkRetirementSafety({
      announcement: announcement('pkg.name', '2027-01-04T02:00:00.000Z', requested),
      packument: packument('pkg.name', versions, '0.399.0'),
      now,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(String(MAX_VERSIONS_PER_PACKAGE));
  });
});

describe('selectDueAnnouncements', () => {
  const now = new Date('2027-01-05T00:00:00.000Z');

  it('returns announcements whose date has passed', () => {
    const due = selectDueAnnouncements(
      cycle([
        announcement('past.package', '2027-01-04T02:00:00.000Z', ['1.0.0']),
        announcement('future.package', '2027-02-04T02:00:00.000Z', ['1.0.0']),
      ]),
      now,
    );
    expect(due.map((entry) => entry.name)).toEqual(['past.package']);
  });

  it('returns nothing without a cycle', () => {
    expect(selectDueAnnouncements(null, now)).toEqual([]);
  });
});

describe('retireDueAnnouncements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCycleMock.mockResolvedValue(null);
    metadataMock.mockResolvedValue(null);
    sizeMock.mockResolvedValue({ bytes: 6 * GB, versions: 12 });
  });

  it('only plans removals in a dry run', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('due.package', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    const result = await retireDueAnnouncements({
      apply: false,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: () =>
        fakeTransport('due.package', REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.dryRun).toBe(true);
    expect(result.due).toEqual(['due.package']);
    expect(result.removed).toEqual([]);
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(saveCycleMock).not.toHaveBeenCalled();
    expect(clearCycleMock).not.toHaveBeenCalled();
  });

  it('retires a due package, records history and drops it', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('due.package', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: () =>
        fakeTransport('due.package', REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.removed).toEqual([
      { name: 'due.package', versions: ['1.0.0'], bytes: 0.5 * GB },
    ]);
    expect(recordHistoryMock).toHaveBeenCalledWith({
      cycleId: '2026-12',
      name: 'due.package',
      versions: ['1.0.0'],
      bytes: 0.5 * GB,
      retiredAt: '2027-01-05T00:00:00.000Z',
    });
    expect(clearCycleMock).toHaveBeenCalledTimes(1);
  });

  it('keeps other announcements when one package is done', async () => {
    getCycleMock.mockResolvedValue(
      cycle([
        announcement('due.package', '2027-01-04T02:00:00.000Z', ['1.0.0']),
        announcement('later.package', '2027-02-04T02:00:00.000Z', ['2.0.0']),
      ]),
    );
    await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) =>
        fakeTransport(
          name,
          name === 'later.package' ? ['2.0.0', '2.1.0'] : REGISTRY_VERSIONS,
        ),
      jobLogger: logger,
    });
    expect(saveCycleMock).toHaveBeenCalled();
    const saved = saveCycleMock.mock.calls[saveCycleMock.mock.calls.length - 1][0];
    expect(saved.packages.map((entry: StorageRetirementPackage) => entry.name)).toEqual([
      'later.package',
    ]);
    expect(clearCycleMock).not.toHaveBeenCalled();
  });

  it('completes an exception announcement without touching the registry', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('floor.package', '2027-01-04T02:00:00.000Z', [])]),
    );
    const transportFactory = vi.fn(() =>
      fakeTransport('floor.package', ['1.0.0']),
    );
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory,
      jobLogger: logger,
    });
    expect(result.due).toEqual(['floor.package']);
    expect(result.removed).toEqual([]);
    expect(transportFactory).not.toHaveBeenCalled();
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(clearCycleMock).toHaveBeenCalledTimes(1);
  });

  it('completes a package whose versions are already gone', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('gone.package', '2027-01-04T02:00:00.000Z', ['9.9.9'])]),
    );
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) => fakeTransport(name, REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.removed).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(clearCycleMock).toHaveBeenCalledTimes(1);
  });

  it('reports a voided announcement in a dry run without saving', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('quota.package', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    metadataMock.mockResolvedValue({ storageBaseQuotaGb: 10 });
    const result = await retireDueAnnouncements({
      apply: false,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) => fakeTransport(name, REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.voided.map((entry) => entry.name)).toEqual(['quota.package']);
    expect(result.due).toEqual([]);
    expect(saveCycleMock).not.toHaveBeenCalled();
    expect(clearCycleMock).not.toHaveBeenCalled();
    expect(recordHistoryMock).not.toHaveBeenCalled();
  });

  it('keeps an announcement when the storage size is missing', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('unknown.package', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    sizeMock.mockResolvedValue(null);
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) => fakeTransport(name, REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.voided).toEqual([]);
    expect(result.due).toEqual(['unknown.package']);
    expect(result.failed).toHaveLength(1);
    expect(recordHistoryMock).not.toHaveBeenCalled();
  });

  it('blocks retirement when the metadata cannot be read', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('broken.yaml', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    metadataMock.mockRejectedValue(new Error('invalid package metadata'));
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) => fakeTransport(name, REGISTRY_VERSIONS),
      jobLogger: logger,
    });
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].error).toMatch(/blocked by reconciliation/);
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(clearCycleMock).not.toHaveBeenCalled();
  });

  it('cancels an announcement when the quota was raised', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('quota.package', '2027-01-04T02:00:00.000Z', ['1.0.0'])]),
    );
    metadataMock.mockResolvedValue({ storageBaseQuotaGb: 10 });
    const factory = vi.fn((name: string) => fakeTransport(name, REGISTRY_VERSIONS));
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: factory,
      jobLogger: logger,
    });
    expect(factory).not.toHaveBeenCalled();
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(clearCycleMock).toHaveBeenCalledTimes(1);
    expect(result.failed).toEqual([]);
  });

  it('refuses the whole run when too many packages are due', async () => {
    const packages = Array.from({ length: MAX_PACKAGES_PER_RUN + 1 }, (_, index) =>
      announcement(`pkg.${index}`, '2027-01-04T02:00:00.000Z', ['1.0.0']),
    );
    getCycleMock.mockResolvedValue(cycle(packages));
    const factory = vi.fn((name: string) => fakeTransport(name, ['1.0.0']));
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: factory,
      jobLogger: logger,
    });
    expect(result.failed).toHaveLength(MAX_PACKAGES_PER_RUN + 1);
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('blocks a plan that names a protected version', async () => {
    getCycleMock.mockResolvedValue(
      cycle([
        announcement('pkg.name', '2027-01-04T02:00:00.000Z', ['1.12.0']),
      ]),
    );
    const versions = Array.from({ length: 14 }, (_, index) => `1.${index}.0`);
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: () => fakeTransport('pkg.name', versions),
      jobLogger: logger,
    });
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].error).toBeDefined();
    expect(result.failed[0].error).toMatch(/retention floor|dist-tag/);
    expect(recordHistoryMock).not.toHaveBeenCalled();
    expect(saveCycleMock).not.toHaveBeenCalled();
  });

  it('cleans orphan tarballs when the versions are already gone', async () => {
    getCycleMock.mockResolvedValue(
      cycle([announcement('gone.package', '2027-01-04T02:00:00.000Z', ['9.9.9'])]),
    );
    const deleted: string[] = [];
    await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: () => ({
        async get(): Promise<PackumentLike> {
          return { name: 'gone.package', _rev: '7', versions: {}, 'dist-tags': {} };
        },
        async put(): Promise<void> {},
        async deleteTarball(_name, filename): Promise<number> {
          deleted.push(filename);
          return 200;
        },
        async deletePackage(): Promise<void> {},
      }),
      jobLogger: logger,
    });
    expect(deleted).toEqual(['gone.package-9.9.9.tgz']);
  });

  it('continues with other packages when one fails', async () => {
    getCycleMock.mockResolvedValue(
      cycle([
        announcement('broken.package', '2027-01-04T02:00:00.000Z', ['1.0.0']),
        announcement('good.package', '2027-01-04T02:00:00.000Z', ['1.0.0']),
      ]),
    );
    const result = await retireDueAnnouncements({
      apply: true,
      now: new Date('2027-01-05T00:00:00.000Z'),
      transportFactory: (name) => {
        if (name === 'broken.package') {
          return {
            async get(): Promise<PackumentLike> {
              throw new Error('registry unavailable');
            },
            async put(): Promise<void> {},
            async deleteTarball(): Promise<number> {
              return 200;
            },
            async deletePackage(): Promise<void> {},
          };
        }
        return fakeTransport(name, REGISTRY_VERSIONS);
      },
      jobLogger: logger,
    });
    expect(result.failed).toEqual([
      {
        name: 'broken.package',
        error: 'blocked by reconciliation: registry unavailable',
      },
    ]);
    expect(result.removed.map((entry) => entry.name)).toEqual(['good.package']);
    const saved = saveCycleMock.mock.calls[0][0];
    expect(saved.packages.map((entry: StorageRetirementPackage) => entry.name)).toEqual([
      'broken.package',
    ]);
  });
});
