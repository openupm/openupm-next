import fetch from 'node-fetch';
import { createLogger } from '@openupm/server-common/build/log.js';
import {
  getLocalDataDir,
  loadPackageMetadataLocal,
} from '@openupm/local-data';
import { getAllPackageStorageSizes } from '@openupm/server-common/build/models/packageStorage.js';
import {
  buildStorageRetirementCycle,
  clearStorageRetirementCycle,
  getStorageRetirementCycle,
  saveStorageRetirementCycle,
  type StorageRetirementCycle,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';
import { DEFAULT_STORAGE_QUOTA_BYTES } from '@openupm/server-common/build/models/packageStoragePolicy.js';
import { getPackumentUrl } from '@openupm/common/build/urls.js';

const logger = createLogger('@openupm/jobs/createStorageRetirementCycle');

/** Days between the announcement and the earliest retirement. */
export const RETIREMENT_GRACE_DAYS = 30;

/** Cycle identifier in `YYYY-MM`, from the announcement date. */
export function cycleIdFor(date: Date): string {
  return date.toISOString().slice(0, 7);
}

/** The earliest retirement time: exactly 30 days after the announcement. */
export function retireAfterFor(announcedAt: Date): string {
  return new Date(
    announcedAt.getTime() + RETIREMENT_GRACE_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

/**
 * Whether the current cycle may be replaced by a new one. A live cycle is a
 * commitment: it is not re-announced or overwritten while its grace runs.
 */
export function shouldCreateCycle(
  current: StorageRetirementCycle | null,
  now: Date,
): boolean {
  if (!current) return true;
  const retireAfter = Date.parse(current.retireAfter);
  if (!Number.isFinite(retireAfter)) return true;
  return retireAfter <= now.getTime();
}

/**
 * Publish times per version from the public packument. A missing version in
 * the response is not fatal; the policy treats it as the oldest.
 */
async function fetchVersionTimes(
  packageName: string,
): Promise<Record<string, string>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(getPackumentUrl(packageName), {
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(
        `packument request failed for ${packageName}: ${response.status}`,
      );
    }
    return await readPackumentTimes(response);
  } finally {
    clearTimeout(timeout);
  }
}

async function readPackumentTimes(
  response: Awaited<ReturnType<typeof fetch>>,
): Promise<Record<string, string>> {
  const packument = (await response.json()) as {
    time?: Record<string, string>;
  };
  const times: Record<string, string> = {};
  for (const [key, value] of Object.entries(packument.time ?? {})) {
    if (key === 'created' || key === 'modified') continue;
    times[key] = value;
  }
  return times;
}

/**
 * Create the retirement cycle for this month.
 *
 * Reads the scanned sizes, the per-package quotas from metadata and the publish
 * times from the registry, then stores one frozen cycle. Skips when the
 * previous cycle is still inside its grace period.
 */
export async function createStorageRetirementCycleJob(
  jobLogger = logger,
  options: { now?: Date; force?: boolean } = {},
): Promise<StorageRetirementCycle | null> {
  const now = options.now ?? new Date();
  const current = await getStorageRetirementCycle();
  if (!options.force && !shouldCreateCycle(current, now)) {
    jobLogger.info(
      { cycle: current?.id, retireAfter: current?.retireAfter },
      'previous retirement cycle is still in its grace period; skipped',
    );
    return current;
  }

  const sizes = await getAllPackageStorageSizes();
  if (Object.keys(sizes).length === 0) {
    throw new Error('package storage sizes are missing; run the storage scan');
  }
  // Fail fast when package metadata is not mounted: silently falling back to
  // the default quota would retire a package that has a larger quota.
  getLocalDataDir();

  const quotas: Record<string, number> = {};
  const overQuota: typeof sizes = {};
  for (const [name, size] of Object.entries(sizes)) {
    if (size.bytes <= 0) continue;
    const metadata = await loadPackageMetadataLocal(name);
    const quotaGb = metadata?.storageQuotaGb;
    const quota = typeof quotaGb === 'number' && quotaGb > 0
      ? Math.round(quotaGb * 1_000_000_000)
      : DEFAULT_STORAGE_QUOTA_BYTES;
    if (quota !== DEFAULT_STORAGE_QUOTA_BYTES) quotas[name] = quota;
    if (size.bytes > quota) overQuota[name] = size;
  }

  if (Object.keys(overQuota).length === 0) {
    if (current) {
      // The previous announcement may have expired: never leave a stale
      // retirement notice on the site once its cycle can be replaced.
      await clearStorageRetirementCycle();
    }
    jobLogger.info('no package is over its storage quota; nothing to announce');
    return null;
  }

  const times: Record<string, Record<string, string>> = {};
  for (const name of Object.keys(overQuota)) {
    times[name] = await fetchVersionTimes(name);
  }

  // Truncate to the minute: the next run compares its own start against
  // retireAfter, and a sub-second drift must not skip a whole month.
  const announced = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const announcedAt = announced.toISOString();
  const cycle = buildStorageRetirementCycle({
    id: cycleIdFor(announced),
    announcedAt,
    retireAfter: retireAfterFor(announced),
    sizes: overQuota,
    quotas,
    times,
  });
  await saveStorageRetirementCycle(cycle);
  jobLogger.info(
    {
      cycle: cycle.id,
      packages: cycle.packages.length,
      versions: cycle.packages.reduce(
        (sum, entry) => sum + entry.versions.length,
        0,
      ),
      reclaimableBytes: cycle.reclaimableBytes,
      retireAfter: cycle.retireAfter,
    },
    'published storage retirement cycle',
  );
  return cycle;
}
