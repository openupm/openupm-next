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
 * Announcements still inside their grace period. They keep their own dates and
 * stay on the page until their retirement has run.
 */
export function carryOverAnnouncements(
  current: StorageRetirementCycle | null,
  now: Date,
): StorageRetirementCycle['packages'] {
  if (!current) return [];
  return current.packages.filter((entry) => {
    const retireAfter = Date.parse(entry.retireAfter);
    return Number.isFinite(retireAfter) && retireAfter > now.getTime();
  });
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
 * times from the registry, then stores one frozen cycle. Announcements still
 * inside their grace period are carried over with their own dates instead of
 * being re-cut.
 */
export async function createStorageRetirementCycleJob(
  jobLogger = logger,
  options: { now?: Date; force?: boolean } = {},
): Promise<StorageRetirementCycle | null> {
  const now = options.now ?? new Date();
  const current = await getStorageRetirementCycle();
  const carried = options.force
    ? []
    : carryOverAnnouncements(current, now);
  const carriedNames = new Set(carried.map((entry) => entry.name));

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
    // Already announced with its own retirement date.
    if (carriedNames.has(name)) continue;
    const metadata = await loadPackageMetadataLocal(name);
    const quotaGb = metadata?.storageQuotaGb;
    const quota = typeof quotaGb === 'number' && quotaGb > 0
      ? Math.round(quotaGb * 1_000_000_000)
      : DEFAULT_STORAGE_QUOTA_BYTES;
    if (quota !== DEFAULT_STORAGE_QUOTA_BYTES) quotas[name] = quota;
    if (size.bytes > quota) overQuota[name] = size;
  }

  if (Object.keys(overQuota).length === 0) {
    if (!current) {
      jobLogger.info('no package is over its storage quota; nothing to announce');
      return null;
    }
    if (carried.length === 0) {
      // Nothing is announced and nothing needs to be: never leave an expired
      // notice on the site.
      await clearStorageRetirementCycle();
      jobLogger.info('no package is over its storage quota; cleared the notice');
      return null;
    }
    if (carried.length < current.packages.length) {
      // Drop the announcements whose retirement date has passed.
      const pruned: StorageRetirementCycle = {
        ...current,
        packages: carried,
        reclaimableBytes: carried.reduce(
          (sum, entry) =>
            sum +
            entry.versions.reduce((bytes, version) => bytes + version.bytes, 0),
          0,
        ),
      };
      await saveStorageRetirementCycle(pruned);
      jobLogger.info(
        { carried: carried.length },
        'pruned expired announcements; nothing new to announce',
      );
      return pruned;
    }
    jobLogger.info(
      { carried: carried.length },
      'no new package is over its storage quota; nothing to announce',
    );
    return current;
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
  if (carried.length > 0) {
    // Keep earlier announcements with their own dates instead of re-cutting
    // them, so a fixed monthly run never shifts a promise.
    cycle.packages = [...carried, ...cycle.packages].sort(
      (left, right) => right.overBy - left.overBy,
    );
    cycle.reclaimableBytes = cycle.packages.reduce(
      (sum, entry) =>
        sum + entry.versions.reduce((bytes, version) => bytes + version.bytes, 0),
      0,
    );
  }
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
