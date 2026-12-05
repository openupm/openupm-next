import redis from '../redis.js';

export interface PackageStorageSize {
  /** Total size of the published tarballs, in bytes. */
  bytes: number;
  /** Number of published versions. */
  versions: number;
  /** Bytes held by pre-release versions. */
  prereleaseBytes: number;
  /** Tarball bytes per published version. */
  versionBytes?: Record<string, number>;
  /** Decompressed bytes per published version. */
  versionUnpackedBytes?: Record<string, number>;
  /** Epoch milliseconds of the last scan. */
  updatedAt: number;
}

const REDIS_KEY_PACKAGE_STORAGE = 'sizes:pkg';
const REDIS_KEY_PACKAGE_STORAGE_META = 'sizes:meta';

export interface PackageStorageMeta {
  updatedAt: number;
  durationMs: number;
  packageCount: number;
  totalBytes: number;
}

/**
 * Replace the stored size for every package in `sizes`. The caller passes the
 * complete scan result, so entries for packages that disappeared are removed.
 */
export async function savePackageStorageSizes(
  sizes: Record<string, PackageStorageSize>,
  meta: Omit<PackageStorageMeta, 'packageCount' | 'totalBytes'>,
): Promise<PackageStorageMeta> {
  const client = redis.client;
  if (!client) throw new Error('redis client is not available');

  const names = Object.keys(sizes);
  const totalBytes = names.reduce((sum, name) => sum + sizes[name].bytes, 0);
  const summary: PackageStorageMeta = {
    ...meta,
    packageCount: names.length,
    totalBytes,
  };

  // Replace the hash atomically so a reader never sees a half-filled scan.
  const transaction = client.multi();
  transaction.del(REDIS_KEY_PACKAGE_STORAGE);
  for (const name of names) {
    transaction.hset(
      REDIS_KEY_PACKAGE_STORAGE,
      name,
      JSON.stringify(sizes[name]),
    );
  }
  transaction.set(REDIS_KEY_PACKAGE_STORAGE_META, JSON.stringify(summary));
  const results = await transaction.exec();
  if (!results) throw new Error('redis transaction was aborted');
  for (const [error] of results) {
    if (error) throw error;
  }
  return summary;
}

export async function getAllPackageStorageSizes(): Promise<
  Record<string, PackageStorageSize>
> {
  const client = redis.client;
  if (!client) return {};
  const raw = await client.hgetall(REDIS_KEY_PACKAGE_STORAGE);
  const sizes: Record<string, PackageStorageSize> = {};
  for (const [name, value] of Object.entries(raw)) {
    try {
      sizes[name] = JSON.parse(value) as PackageStorageSize;
    } catch {
      // Skip a corrupt entry instead of failing the whole scan.
    }
  }
  return sizes;
}

export async function getPackageStorageSize(
  packageName: string,
): Promise<PackageStorageSize | null> {
  const client = redis.client;
  if (!client) return null;
  const raw = await client.hget(REDIS_KEY_PACKAGE_STORAGE, packageName);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PackageStorageSize;
  } catch {
    return null;
  }
}

export async function getPackageStorageMeta(): Promise<PackageStorageMeta | null> {
  const client = redis.client;
  if (!client) return null;
  const raw = await client.get(REDIS_KEY_PACKAGE_STORAGE_META);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PackageStorageMeta;
  } catch {
    return null;
  }
}
