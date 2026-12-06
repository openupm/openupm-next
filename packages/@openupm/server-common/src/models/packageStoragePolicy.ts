/**
 * Storage retirement policy.
 *
 * A package may keep its published tarballs under a quota, 5 GB by default.
 * When it is over, versions retire oldest first: pre-releases first, then final
 * releases, but never below the retention floor of the 10 newest final releases
 * and the 5 newest versions overall.
 *
 * The planner is pure so the collector, the API and the docs page can all use
 * the same answer.
 */

/** Quota used when a package does not set one, in decimal bytes (5 GB). */
export const DEFAULT_STORAGE_QUOTA_BYTES = 5_000_000_000;

/** One sponsor unit adds 5 GB and costs $5 per month. */
export const STORAGE_SPONSOR_UNIT_BYTES = 5_000_000_000;

export interface StorageSponsorDeclaration {
  login: string;
  units: number;
  approvedUnits?: number;
}

export interface StorageQuotaMetadata {
  storageBaseQuotaGb?: number | null;
  storageSponsors?: StorageSponsorDeclaration[] | null;
}

/**
 * Resolve a package quota from its base and the sponsor units OpenUPM approved.
 * Declared units do not count until the monthly sponsorship audit sets
 * `approvedUnits`, so an unapproved declaration cannot raise the quota.
 */
export function resolveStorageQuotaBytes(
  metadata?: StorageQuotaMetadata | null,
): number {
  const baseGb = metadata?.storageBaseQuotaGb;
  const baseBytes =
    typeof baseGb === 'number' && Number.isFinite(baseGb) && baseGb > 0
      ? Math.round(baseGb * 1_000_000_000)
      : DEFAULT_STORAGE_QUOTA_BYTES;
  const approvedUnits = (metadata?.storageSponsors ?? []).reduce(
    (total, sponsor) => {
      const declared =
        Number.isInteger(sponsor.units) && sponsor.units > 0
          ? sponsor.units
          : 0;
      const approved =
        typeof sponsor.approvedUnits === 'number' &&
        Number.isInteger(sponsor.approvedUnits) &&
        sponsor.approvedUnits > 0
          ? sponsor.approvedUnits
          : 0;
      return total + Math.min(approved, declared);
    },
    0,
  );
  return baseBytes + approvedUnits * STORAGE_SPONSOR_UNIT_BYTES;
}

/** The newest final releases that are never retired. */
export const KEEP_FINAL_RELEASES = 10;

/** The newest versions of any kind that are never retired. */
export const KEEP_NEWEST_VERSIONS = 5;

export interface StorageVersion {
  version: string;
  /** Tarball bytes for this version. */
  bytes: number;
  /** ISO 8601 publish time. Missing means the oldest. */
  publishedAt?: string | null;
}

export interface StorageRetirementPlan {
  /** Quota used for this package, in bytes. */
  quotaBytes: number;
  /** Total tarball bytes now. */
  totalBytes: number;
  /** Bytes above the quota, or 0 when the package is within it. */
  overBy: number;
  /** Versions to retire, in the order they are retired. */
  retire: StorageVersion[];
  /** Bytes left after retiring `retire`. */
  sizeAfterBytes: number;
  /**
   * True when the retention floor keeps the package above its quota even after
   * retiring everything eligible. That is an exception decision, not a version
   * choice.
   */
  exception: boolean;
}

/** A version is a pre-release when its core carries a `-` part. */
export function isPrerelease(version: string): boolean {
  return version.split('+')[0].includes('-');
}

/**
 * Compare two version strings per SemVer 2.0: numeric cores compare as numbers,
 * a final release ranks above its pre-release, and pre-release identifiers
 * compare numerically when both are digits. Unparseable versions fall back to a
 * plain string comparison so the ordering stays total.
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  // Keep the order total: a parseable version always outranks an unparseable
  // one, and unparseable versions order by their raw string.
  if (!left && !right) return a < b ? -1 : a > b ? 1 : 0;
  if (!left) return -1;
  if (!right) return 1;

  const length = Math.max(left.core.length, right.core.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  if (left.pre === null && right.pre === null) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  const preLength = Math.max(left.pre.length, right.pre.length);
  for (let index = 0; index < preLength; index += 1) {
    const leftPart = left.pre[index];
    const rightPart = right.pre[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) {
      const diff = Number(leftPart) - Number(rightPart);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (leftNumeric) {
      return -1;
    } else if (rightNumeric) {
      return 1;
    } else if (leftPart !== rightPart) {
      return leftPart < rightPart ? -1 : 1;
    }
  }
  return 0;
}

interface ParsedVersion {
  core: number[];
  pre: string[] | null;
}

function parseVersion(value: string): ParsedVersion | null {
  const [withoutBuild] = value.split('+');
  const dash = withoutBuild.indexOf('-');
  const coreText = dash === -1 ? withoutBuild : withoutBuild.slice(0, dash);
  const preText = dash === -1 ? null : withoutBuild.slice(dash + 1);
  const parts = coreText.split('.');
  if (parts.length === 0 || !parts.every((part) => /^\d+$/.test(part))) {
    return null;
  }
  return {
    core: parts.map((part) => Number(part)),
    pre: preText === null ? null : preText.split('.'),
  };
}

function publishedTime(version: StorageVersion): number {
  if (!version.publishedAt) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(version.publishedAt);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

/** Newest first; publish-date ties fall back to version precedence. */
function newestFirst(a: StorageVersion, b: StorageVersion): number {
  const timeA = publishedTime(a);
  const timeB = publishedTime(b);
  if (timeA !== timeB) return timeA < timeB ? 1 : -1;
  return compareVersions(b.version, a.version);
}

/** Oldest first, the mirror of `newestFirst`. */
function oldestFirst(a: StorageVersion, b: StorageVersion): number {
  return -newestFirst(a, b);
}

/**
 * Build the retirement plan for one package.
 *
 * The plan retires the oldest pre-releases first and only then the oldest final
 * releases, stopping as soon as the package is back within its quota. It never
 * selects a version inside the retention floor.
 */
export function buildStorageRetirementPlan(
  versions: StorageVersion[],
  quotaBytes: number = DEFAULT_STORAGE_QUOTA_BYTES,
): StorageRetirementPlan {
  if (!Number.isFinite(quotaBytes) || quotaBytes <= 0) {
    throw new RangeError(`invalid storage quota: ${quotaBytes}`);
  }
  for (const entry of versions) {
    if (!Number.isFinite(entry.bytes) || entry.bytes < 0) {
      throw new RangeError(
        `invalid size for version ${entry.version}: ${entry.bytes}`,
      );
    }
  }
  const totalBytes = versions.reduce((sum, entry) => sum + entry.bytes, 0);
  const newest = [...versions].sort(newestFirst);
  const protectedVersions = new Set(
    newest
      .filter((entry) => !isPrerelease(entry.version))
      .slice(0, KEEP_FINAL_RELEASES)
      .map((entry) => entry.version),
  );
  for (const entry of newest.slice(0, KEEP_NEWEST_VERSIONS)) {
    protectedVersions.add(entry.version);
  }

  const oldest = [...versions].sort(oldestFirst);
  const candidates = [
    ...oldest.filter(
      (entry) =>
        isPrerelease(entry.version) &&
        !protectedVersions.has(entry.version),
    ),
    ...oldest.filter(
      (entry) =>
        !isPrerelease(entry.version) &&
        !protectedVersions.has(entry.version),
    ),
  ];

  const retire: StorageVersion[] = [];
  let sizeAfterBytes = totalBytes;
  for (const entry of candidates) {
    if (sizeAfterBytes <= quotaBytes) break;
    retire.push(entry);
    sizeAfterBytes -= entry.bytes;
  }

  return {
    quotaBytes,
    totalBytes,
    overBy: Math.max(0, totalBytes - quotaBytes),
    retire,
    sizeAfterBytes,
    exception: sizeAfterBytes > quotaBytes,
  };
}
