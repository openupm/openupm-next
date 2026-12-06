import {
  DEFAULT_STORAGE_QUOTA_BYTES,
  buildStorageRetirementPlan,
  compareVersions,
  isPrerelease,
  resolveStorageQuotaBytes,
  type StorageVersion,
} from '../../src/models/packageStoragePolicy.js';

const GB = 1_000_000_000;

function version(
  name: string,
  gb: number,
  publishedAt: string | null = '2024-01-01T00:00:00Z',
): StorageVersion {
  return { version: name, bytes: Math.round(gb * GB), publishedAt };
}

describe('resolveStorageQuotaBytes', () => {
  it('uses the 5 GB default without a base or sponsors', () => {
    expect(resolveStorageQuotaBytes({})).toBe(DEFAULT_STORAGE_QUOTA_BYTES);
    expect(resolveStorageQuotaBytes(null)).toBe(DEFAULT_STORAGE_QUOTA_BYTES);
  });

  it('uses the base override without sponsors', () => {
    expect(resolveStorageQuotaBytes({ storageBaseQuotaGb: 10 })).toBe(10 * GB);
  });

  it('adds only approved sponsor units', () => {
    expect(
      resolveStorageQuotaBytes({
        storageSponsors: [
          { login: 'alice', units: 2, approvedUnits: 2 },
          { login: 'bob', units: 1 },
        ],
      }),
    ).toBe(DEFAULT_STORAGE_QUOTA_BYTES + 2 * 5 * GB);
  });

  it('never counts more approved units than declared', () => {
    expect(
      resolveStorageQuotaBytes({
        storageSponsors: [{ login: 'alice', units: 1, approvedUnits: 3 }],
      }),
    ).toBe(DEFAULT_STORAGE_QUOTA_BYTES + 5 * GB);
  });

  it('combines a base override with approved units', () => {
    expect(
      resolveStorageQuotaBytes({
        storageBaseQuotaGb: 7.5,
        storageSponsors: [{ login: 'alice', units: 1, approvedUnits: 1 }],
      }),
    ).toBe(7.5 * GB + 5 * GB);
  });
});

describe('isPrerelease', () => {
  it('treats a pre-release part as a pre-release', () => {
    expect(isPrerelease('1.2.3-preview.1')).toBe(true);
    expect(isPrerelease('2.0.0-exp')).toBe(true);
  });

  it('does not treat build metadata as a pre-release', () => {
    expect(isPrerelease('1.0.0+build-1')).toBe(false);
    expect(isPrerelease('3.1.0')).toBe(false);
  });
});

describe('compareVersions', () => {
  it('compares numeric cores numerically', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '2.0.1')).toBeLessThan(0);
  });

  it('ranks a final release above its pre-release', () => {
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
  });

  it('compares numeric pre-release identifiers as numbers', () => {
    expect(compareVersions('1.0.0-preview.10', '1.0.0-preview.2')).toBeGreaterThan(
      0,
    );
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.1.1')).toBeLessThan(0);
  });

  it('ranks numeric identifiers below alphanumeric ones', () => {
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
  });

  it('keeps unparseable versions in a total order below parseable ones', () => {
    expect(compareVersions('0.10.7b', '0.2.0')).toBeLessThan(0);
    expect(compareVersions('0.2.0', '0.10.7b')).toBeGreaterThan(0);
    expect(compareVersions('0.10.7b', '0.10.7b')).toBe(0);
  });
});

describe('buildStorageRetirementPlan', () => {
  it('keeps everything when the package is within its quota', () => {
    const plan = buildStorageRetirementPlan([
      version('1.0.0', 1),
      version('1.1.0', 2),
    ]);
    expect(plan.retire).toEqual([]);
    expect(plan.overBy).toBe(0);
    expect(plan.sizeAfterBytes).toBe(plan.totalBytes);
    expect(plan.exception).toBe(false);
  });

  it('uses the decimal 5 GB quota by default', () => {
    expect(DEFAULT_STORAGE_QUOTA_BYTES).toBe(5 * GB);
    const plan = buildStorageRetirementPlan([
      version('1.0.0', 5.1),
      version('1.1.0', 0.01),
    ]);
    expect(plan.overBy).toBeGreaterThan(0);
    expect(plan.quotaBytes).toBe(5 * GB);
  });

  it('retires the oldest pre-releases first', () => {
    const plan = buildStorageRetirementPlan([
      version('0.1.0-preview.1', 2, '2023-01-01T00:00:00Z'),
      version('0.2.0-preview.1', 2, '2023-02-01T00:00:00Z'),
      version('0.3.0-preview.1', 2, '2023-03-01T00:00:00Z'),
      version('1.0.0', 0.3, '2024-01-01T00:00:00Z'),
      version('1.1.0', 0.3, '2024-02-01T00:00:00Z'),
      version('1.2.0', 0.3, '2024-03-01T00:00:00Z'),
      version('1.3.0', 0.3, '2024-04-01T00:00:00Z'),
      version('1.4.0', 0.3, '2024-05-01T00:00:00Z'),
      version('1.5.0', 0.3, '2024-06-01T00:00:00Z'),
    ]);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '0.1.0-preview.1',
      '0.2.0-preview.1',
    ]);
    expect(plan.sizeAfterBytes).toBeLessThanOrEqual(plan.quotaBytes);
  });

  it('falls back to final releases but keeps the retention floor', () => {
    const versions: StorageVersion[] = [];
    for (let index = 0; index < 14; index += 1) {
      versions.push(
        version(
          `1.${index}.0`,
          0.5,
          `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    const plan = buildStorageRetirementPlan(versions, 5 * GB);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '1.0.0',
      '1.1.0',
      '1.2.0',
      '1.3.0',
    ]);
    expect(plan.sizeAfterBytes).toBe(5 * GB);
    expect(plan.exception).toBe(false);
  });

  it('reports an exception when the floor keeps the package over quota', () => {
    const versions: StorageVersion[] = [];
    for (let index = 0; index < 12; index += 1) {
      versions.push(
        version(
          `1.${index}.0`,
          1,
          `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
        ),
      );
    }
    const plan = buildStorageRetirementPlan(versions, 5 * GB);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '1.0.0',
      '1.1.0',
    ]);
    expect(plan.sizeAfterBytes).toBe(10 * GB);
    expect(plan.exception).toBe(true);
  });

  it('never retires the five newest versions, even among pre-releases', () => {
    const versions = [
      version('1.0.0', 0.5, '2023-12-01T00:00:00Z'),
      version('0.1.0-preview.1', 1, '2024-01-01T00:00:00Z'),
      version('0.2.0-preview.1', 1, '2024-01-02T00:00:00Z'),
      version('0.3.0-preview.1', 1, '2024-01-03T00:00:00Z'),
      version('0.4.0-preview.1', 1, '2024-01-04T00:00:00Z'),
      version('0.5.0-preview.1', 1, '2024-01-05T00:00:00Z'),
      version('0.6.0-preview.1', 1, '2024-01-06T00:00:00Z'),
    ];
    const plan = buildStorageRetirementPlan(versions, 1 * GB);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '0.1.0-preview.1',
    ]);
    expect(plan.exception).toBe(true);
  });

  it('orders publish-date ties by version precedence', () => {
    const versions = Array.from({ length: 13 }, (_, index) =>
      version(`1.${index}.0`, 1),
    );
    const plan = buildStorageRetirementPlan(versions, 10 * GB);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '1.0.0',
      '1.1.0',
      '1.2.0',
    ]);
    expect(plan.sizeAfterBytes).toBe(10 * GB);
  });

  it('accepts a quota override', () => {
    const versions = [
      version('1.0.0', 4),
      version('1.1.0', 4),
      version('1.2.0', 4),
    ];
    expect(buildStorageRetirementPlan(versions).retire).toHaveLength(0);
    const stretched = buildStorageRetirementPlan(versions, 12 * GB);
    expect(stretched.exception).toBe(false);
    expect(stretched.retire).toEqual([]);
    const forced = buildStorageRetirementPlan(versions, 10 * GB);
    expect(forced.retire).toEqual([]);
    expect(forced.exception).toBe(true);
  });

  it('treats versions without a publish date as the oldest', () => {
    const plan = buildStorageRetirementPlan(
      [
        version('1.0.0', 1, null),
        version('1.1.0', 1, null),
        version('1.2.0-preview.1', 1, null),
        version('1.2.0-preview.2', 1, null),
        version('1.3.0', 1, null),
        version('1.4.0', 1, null),
        version('1.5.0', 1, null),
        version('1.6.0-preview.10', 1, null),
        version('1.6.0-preview.2', 1, null),
      ],
      4 * GB,
    );
    // Newest five by version precedence are protected: 1.6.0-preview.10,
    // 1.6.0-preview.2, 1.5.0, 1.4.0 and 1.3.0.
    // Only two pre-releases are eligible; every final release is inside the
    // 10-newest floor, so the package stays above the quota.
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '1.2.0-preview.1',
      '1.2.0-preview.2',
    ]);
    expect(plan.sizeAfterBytes).toBe(7 * GB);
    expect(plan.exception).toBe(true);
  });

  it('sorts an undated version below dated ones', () => {
    const versions = Array.from({ length: 11 }, (_, index) =>
      version(
        `1.${index}.0`,
        1,
        `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      ),
    );
    versions.push(version('1.11.0', 1, null));
    const plan = buildStorageRetirementPlan(versions, 9 * GB);
    expect(plan.retire.map((entry) => entry.version)).toEqual([
      '1.11.0',
      '1.0.0',
    ]);
  });

  it('rejects an invalid version size', () => {
    expect(() =>
      buildStorageRetirementPlan([{ version: '1.0.0', bytes: Number.NaN }]),
    ).toThrow(RangeError);
    expect(() =>
      buildStorageRetirementPlan([{ version: '1.0.0', bytes: -1 }]),
    ).toThrow(RangeError);
  });

  it('rejects an invalid quota', () => {
    expect(() => buildStorageRetirementPlan([], 0)).toThrow(RangeError);
    expect(() => buildStorageRetirementPlan([], Number.NaN)).toThrow(RangeError);
  });
});
