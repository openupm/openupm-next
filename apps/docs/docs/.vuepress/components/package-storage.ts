/** Per-package storage budget published in the docs, in bytes (decimal GB). */
export const STORAGE_LIMIT_BYTES = 5 * 1000 * 1000 * 1000;

/** One sponsor unit adds 5 GB and costs $5 per month. */
export const STORAGE_SPONSOR_UNIT_BYTES = 5 * 1000 * 1000 * 1000;

const BYTES_PER_GB = 1000 * 1000 * 1000;

export interface StorageQuotaMetadata {
  storageBaseQuotaGb?: number | null;
  storageSponsors?:
    | { units?: number; approvedUnits?: number }[]
    | null;
}

export interface StorageQuotaParts {
  baseGb: number;
  sponsoredGb: number;
  totalBytes: number;
}

/** Split the quota into its base and OpenUPM-approved sponsored parts. */
export function storageQuotaParts(
  metadata?: StorageQuotaMetadata | null,
): StorageQuotaParts {
  const configuredBase = metadata?.storageBaseQuotaGb;
  const baseGb =
    typeof configuredBase === "number" &&
    Number.isFinite(configuredBase) &&
    configuredBase > 0
      ? configuredBase
      : STORAGE_LIMIT_BYTES / BYTES_PER_GB;
  const approvedUnits = (metadata?.storageSponsors ?? []).reduce(
    (total, sponsor) => {
      const declared =
        typeof sponsor.units === "number" && sponsor.units > 0
          ? Math.floor(sponsor.units)
          : 0;
      const approved =
        typeof sponsor.approvedUnits === "number" && sponsor.approvedUnits > 0
          ? Math.floor(sponsor.approvedUnits)
          : 0;
      return total + Math.min(approved, declared);
    },
    0,
  );
  return {
    baseGb,
    sponsoredGb: approvedUnits * (STORAGE_SPONSOR_UNIT_BYTES / BYTES_PER_GB),
    totalBytes:
      Math.round(baseGb * BYTES_PER_GB) +
      approvedUnits * STORAGE_SPONSOR_UNIT_BYTES,
  };
}

/** The effective quota for a package, in bytes. */
export function storageQuotaBytes(
  metadata?: StorageQuotaMetadata | null,
): number {
  return storageQuotaParts(metadata).totalBytes;
}

/** An ISO timestamp as `YYYY-MM-DD`, the form used in announcements. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function formatStorage(bytes: number): string {
  if (bytes >= BYTES_PER_GB) {
    return `${(Math.round((bytes / BYTES_PER_GB) * 10) / 10).toFixed(1)} GB`;
  }
  if (bytes >= 1000 * 1000) {
    const megabytes = Math.round(bytes / (1000 * 1000));
    if (megabytes >= 1000) return `${(megabytes / 1000).toFixed(1)} GB`;
    return `${megabytes} MB`;
  }
  const kilobytes = Math.round(bytes / 1000);
  if (kilobytes >= 1000) return `${(kilobytes / 1000).toFixed(1)} MB`;
  return `${kilobytes} KB`;
}

export function storagePercent(
  bytes: number,
  limit: number = STORAGE_LIMIT_BYTES,
): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  if (bytes >= limit) return 100;
  // Never round up to 100 while the package is still under the limit.
  return Math.min(99, Math.round((bytes / limit) * 100));
}

export function storageLevel(percent: number): "ok" | "warn" | "over" {
  if (percent >= 100) return "over";
  if (percent >= 80) return "warn";
  return "ok";
}

/**
 * Usage against a quota, formatted so a package just under its quota never
 * reads as exactly at it (5 GB does not display as "5.0 GB" while under).
 */
export function formatQuotaUsage(bytes: number, quotaBytes: number): string {
  if (quotaBytes > 0 && bytes < quotaBytes && bytes >= BYTES_PER_GB) {
    const usedGb = Math.round((bytes / BYTES_PER_GB) * 10) / 10;
    const quotaGb = Math.round((quotaBytes / BYTES_PER_GB) * 10) / 10;
    if (usedGb >= quotaGb) return `${(quotaGb - 0.1).toFixed(1)} GB`;
  }
  return formatStorage(bytes);
}
