import fs from 'node:fs/promises';
import path from 'node:path';
import configRaw from 'config';
import { createLogger } from '@openupm/server-common/build/log.js';
import {
  savePackageStorageSizes,
  type PackageStorageSize,
} from '@openupm/server-common/build/models/packageStorage.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const config = configRaw as any;
const logger = createLogger('@openupm/jobs/collectPackageStorageSizes');

export interface StorageFile {
  /** Package name, which may contain one slash for a scoped package. */
  packageName: string;
  filename: string;
  size: number;
  /** Decompressed archive size from the gzip footer, when readable. */
  unpackedSize?: number | null;
}

/**
 * Read the decompressed size from the gzip footer. A tarball is a single gzip
 * member, so the last four bytes hold the uncompressed length mod 2^32; this
 * avoids decompressing every archive during a scan.
 */
export async function readUnpackedSize(
  filePath: string,
): Promise<number | null> {
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(filePath, 'r');
    const { size } = await handle.stat();
    if (size < 18) return null;
    const magic = Buffer.alloc(2);
    const magicRead = await handle.read(magic, 0, 2, 0);
    if (magicRead.bytesRead !== 2) return null;
    if (magic[0] !== 0x1f || magic[1] !== 0x8b) return null;
    const buffer = Buffer.alloc(4);
    const footerRead = await handle.read(buffer, 0, 4, size - 4);
    if (footerRead.bytesRead !== 4) return null;
    const value = buffer.readUInt32LE(0);
    return value > 0 ? value : null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/**
 * Parse the package name and version out of a tarball path.
 *
 * Layout: `<storage>/<packageName>/<file>.tgz`, where a scoped package name
 * keeps its two path segments. The file name is `<basename>-<version>.tgz`, so
 * the version is what remains after removing the package basename prefix; both
 * package names and versions can contain hyphens.
 */
export function parseStoragePath(
  relativePath: string,
  size: number,
): StorageFile | null {
  const segments = relativePath.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const filename = segments[segments.length - 1];
  if (!filename.endsWith('.tgz')) return null;
  const packageName = segments.slice(0, -1).join('/');
  return { packageName, filename, size };
}

export function getVersionFromFilename(
  filename: string,
  packageName: string,
): string | null {
  const basename = packageName.split('/').pop() ?? packageName;
  if (!filename.endsWith('.tgz')) return null;
  const withoutExtension = filename.slice(0, -'.tgz'.length);
  if (!withoutExtension.startsWith(`${basename}-`)) return null;
  return withoutExtension.slice(basename.length + 1) || null;
}

/**
 * Aggregate tarball sizes per package. Pre-release bytes are reported
 * separately so the storage policy can reason about them without re-scanning.
 */
export function aggregateStorageSizes(
  files: StorageFile[],
): Record<string, PackageStorageSize> {
  const sizes: Record<string, PackageStorageSize> = {};
  for (const file of files) {
    const version = getVersionFromFilename(file.filename, file.packageName);
    if (!version) continue;
    const entry =
      sizes[file.packageName] ??
      (sizes[file.packageName] = {
        bytes: 0,
        versions: 0,
        prereleaseBytes: 0,
        updatedAt: 0,
        versionBytes: {},
        versionUnpackedBytes: {},
      });
    entry.bytes += file.size;
    entry.versions += 1;
    entry.versionBytes![version] = file.size;
    if (file.unpackedSize) {
      entry.versionUnpackedBytes![version] = file.unpackedSize;
    }
    // A hyphen only starts a pre-release after the version core; build
    // metadata such as 1.0.0+build-1 must not be counted as one.
    if (/^\d+\.\d+\.\d+-/.test(version)) entry.prereleaseBytes += file.size;
  }
  return sizes;
}

async function walk(root: string): Promise<StorageFile[]> {
  const files: StorageFile[] = [];
  const visit = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.tgz')) continue;
      const stat = await fs.stat(absolute);
      const parsed = parseStoragePath(
        path.relative(root, absolute).split(path.sep).join('/'),
        stat.size,
      );
      if (parsed) {
        parsed.unpackedSize = await readUnpackedSize(absolute);
        files.push(parsed);
      }
    }
  };
  await visit(root);
  return files;
}

export async function collectPackageStorageSizesJob(
  jobLogger = logger,
): Promise<void> {
  const storageDir: string =
    config.jobs?.collectPackageStorageSizesJob?.storageDir;
  if (!storageDir) {
    throw new Error(
      'jobs.collectPackageStorageSizesJob.storageDir is not configured',
    );
  }
  const startedAt = Date.now();
  const files = await walk(storageDir);
  if (files.length === 0) {
    // Never replace a good scan with an empty one just because the mount is
    // missing or not mounted yet.
    throw new Error(`no tarballs found under ${storageDir}`);
  }
  const sizes = aggregateStorageSizes(files);
  for (const entry of Object.values(sizes)) {
    entry.updatedAt = startedAt;
  }
  const meta = await savePackageStorageSizes(sizes, {
    updatedAt: startedAt,
    durationMs: Date.now() - startedAt,
  });
  jobLogger.info(
    {
      packages: meta.packageCount,
      tarballs: files.length,
      totalBytes: meta.totalBytes,
      durationMs: meta.durationMs,
    },
    'collected package storage sizes',
  );
}
