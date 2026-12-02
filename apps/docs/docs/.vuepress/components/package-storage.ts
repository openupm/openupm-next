/** Per-package storage budget published in the docs, in bytes (decimal GB). */
export const STORAGE_LIMIT_BYTES = 5 * 1000 * 1000 * 1000;

export function formatStorage(bytes: number): string {
  if (bytes >= 1000 * 1000 * 1000) {
    const gigabytes = Math.round((bytes / (1000 * 1000 * 1000)) * 10) / 10;
    // Never read as the full limit while the package is still under it.
    if (gigabytes >= 5 && bytes < 5 * 1000 * 1000 * 1000) {
      return "4.9 GB";
    }
    return `${gigabytes.toFixed(1)} GB`;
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
