import redis from '../redis.js';
import type {
  StorageRetirementCycleInfo as StorageRetirementCycle,
  StorageRetirementHistoryEntry,
  StorageRetirementPackage,
} from '@openupm/types';
import {
  DEFAULT_STORAGE_QUOTA_BYTES,
  buildStorageRetirementPlan,
} from './packageStoragePolicy.js';
import type { PackageStorageSize } from './packageStorage.js';

export type {
  StorageRetirementCycleInfo as StorageRetirementCycle,
  StorageRetirementHistoryEntry,
  StorageRetirementPackage,
} from '@openupm/types';

const REDIS_KEY_RETIREMENT = 'sizes:retirement:current';
const REDIS_KEY_RETIREMENT_HISTORY = 'sizes:retirement:history';

/**
 * Build the frozen cycle for one announcement date.
 *
 * Only packages above their quota enter the cycle. A package without a quota
 * uses the default 5 GB. Publish times are keyed per package and version; a
 * version without one is treated as the oldest by the policy.
 */
export function buildStorageRetirementCycle(input: {
  id: string;
  announcedAt: string;
  retireAfter: string;
  sizes: Record<string, PackageStorageSize>;
  quotas?: Record<string, number | undefined>;
  times?: Record<string, Record<string, string | undefined>>;
}): StorageRetirementCycle {
  const { id, announcedAt, retireAfter, sizes } = input;
  const announcedTime = Date.parse(announcedAt);
  const retireTime = Date.parse(retireAfter);
  if (
    !Number.isFinite(announcedTime) ||
    !Number.isFinite(retireTime) ||
    retireTime <= announcedTime
  ) {
    throw new RangeError('retireAfter must be later than announcedAt');
  }
  const packages: StorageRetirementPackage[] = [];
  for (const [name, size] of Object.entries(sizes)) {
    const versionBytes = size.versionBytes ?? {};
    if (Object.keys(versionBytes).length === 0) {
      if (size.bytes > 0) {
        throw new Error(`missing per-version sizes for ${name}`);
      }
      continue;
    }
    const versions = Object.entries(versionBytes).map(([version, bytes]) => ({
      version,
      bytes,
      publishedAt: input.times?.[name]?.[version] ?? null,
    }));
    const plan = buildStorageRetirementPlan(
      versions,
      input.quotas?.[name] ?? DEFAULT_STORAGE_QUOTA_BYTES,
    );
    // Keep an over-quota package even when nothing can be retired: the floor
    // case is an exception the notice has to name, not a package to drop.
    if (plan.overBy === 0) continue;
    packages.push({
      name,
      announcedAt,
      retireAfter,
      quotaBytes: plan.quotaBytes,
      totalBytes: plan.totalBytes,
      overBy: plan.overBy,
      sizeAfterBytes: plan.sizeAfterBytes,
      exception: plan.exception,
      versions: plan.retire.map((entry) => ({
        version: entry.version,
        bytes: entry.bytes,
        publishedAt: entry.publishedAt ?? null,
      })),
    });
  }
  packages.sort((left, right) => right.overBy - left.overBy);
  return {
    id,
    announcedAt,
    retireAfter,
    packages,
    reclaimableBytes: packages.reduce(
      (sum, entry) =>
        sum + entry.versions.reduce((bytes, version) => bytes + version.bytes, 0),
      0,
    ),
  };
}

/** Store the cycle as the current announcement. */
export async function saveStorageRetirementCycle(
  cycle: StorageRetirementCycle,
): Promise<void> {
  const client = redis.client;
  if (!client) throw new Error('redis client is not available');
  await client.set(REDIS_KEY_RETIREMENT, JSON.stringify(cycle));
}

/** Remove the current announcement, e.g. when nothing is over quota any more. */
export async function clearStorageRetirementCycle(): Promise<void> {
  const client = redis.client;
  if (!client) throw new Error('redis client is not available');
  await client.del(REDIS_KEY_RETIREMENT);
}

export async function getStorageRetirementCycle(): Promise<StorageRetirementCycle | null> {
  const client = redis.client;
  if (!client) return null;
  const raw = await client.get(REDIS_KEY_RETIREMENT);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StorageRetirementCycle;
  } catch {
    return null;
  }
}

/** Append a completed retirement to the history shown on the public page. */
export async function recordStorageRetirement(
  entry: StorageRetirementHistoryEntry,
): Promise<void> {
  const client = redis.client;
  if (!client) throw new Error('redis client is not available');
  await client.rpush(REDIS_KEY_RETIREMENT_HISTORY, JSON.stringify(entry));
}

/** History, newest first. */
export async function getStorageRetirementHistory(): Promise<
  StorageRetirementHistoryEntry[]
> {
  const client = redis.client;
  if (!client) return [];
  const raw = await client.lrange(REDIS_KEY_RETIREMENT_HISTORY, 0, -1);
  const entries: StorageRetirementHistoryEntry[] = [];
  for (const line of raw) {
    try {
      entries.push(JSON.parse(line) as StorageRetirementHistoryEntry);
    } catch {
      // Skip a corrupt line instead of failing the whole page.
    }
  }
  return entries.reverse();
}
