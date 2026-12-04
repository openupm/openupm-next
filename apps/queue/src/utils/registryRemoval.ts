import configRaw from 'config';
import superagent from 'superagent';
import { compare as compareVersions } from 'semver';
import { getVersionFromTag } from '@openupm/common/build/semver.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const config = configRaw as any;

export interface PackumentLike {
  name?: string;
  _rev?: string;
  versions?: Record<string, PackumentVersion>;
  'dist-tags'?: Record<string, string>;
  time?: Record<string, string>;
  _attachments?: Record<string, { version?: string } & Record<string, unknown>>;
}

export interface PackumentVersion {
  name?: string;
  version?: string;
  dist?: { tarball?: string } & Record<string, unknown>;
}

export interface VersionRemovalPlan {
  packageName: string;
  remove: string[];
  keep: string[];
  distTagsToRemove: Record<string, string>;
}

export interface RegistryTransport {
  get(packageName: string): Promise<PackumentLike>;
  put(packageName: string, revision: string, doc: PackumentLike): Promise<void>;
  deleteTarball(
    packageName: string,
    filename: string,
    revision: string,
  ): Promise<number>;
  deletePackage(packageName: string, revision: string): Promise<void>;
}

export interface VersionRemovalResult {
  packageName: string;
  dryRun: boolean;
  requested: string[];
  removed: string[];
  kept: string[];
  batches: number;
  tarballsDeleted: number;
  tarballsAlreadyGone: number;
}

const UPM_TAG_PATTERN = /(^upm\/|(_|-)upm$)/i;

export function chunk<T>(items: T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error('batch size must be a positive integer');
  }
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

export function planVersionRemoval(
  packument: PackumentLike,
  packageName: string,
  versions: string[],
  options: { allowMissing?: boolean } = {},
): VersionRemovalPlan {
  if (packument.name !== packageName) {
    throw new Error(
      `registry returned packument ${String(
        packument.name,
      )} while ${packageName} was requested`,
    );
  }
  const available = Object.keys(packument.versions ?? {});
  if (available.length === 0) {
    throw new Error(`${packageName} has no versions in the registry`);
  }
  const requested = [...new Set(versions)]
    .filter((version) => options.allowMissing !== true || available.includes(version))
    .sort();
  const missing = [...new Set(versions)].filter(
    (version) => !available.includes(version),
  );
  if (missing.length > 0 && options.allowMissing !== true) {
    throw new Error(
      `not published: ${missing.map((v) => `${packageName}@${v}`).join(', ')}`,
    );
  }
  if (requested.length === 0) {
    throw new Error(
      `none of the requested versions are published for ${packageName}`,
    );
  }
  const remove = new Set(requested);
  const keep = available.filter((version) => !remove.has(version)).sort();
  if (keep.length === 0) {
    throw new Error(
      'refusing to remove every version; use package-remove for a whole package',
    );
  }
  const distTagsToRemove: Record<string, string> = {};
  for (const [tag, version] of Object.entries(packument['dist-tags'] ?? {})) {
    if (remove.has(version)) distTagsToRemove[tag] = version;
  }
  return { packageName, remove: requested, keep, distTagsToRemove };
}

export function applyVersionRemoval(
  packument: PackumentLike,
  remove: string[],
): PackumentLike {
  const removed = new Set(remove);
  const versions: Record<string, PackumentVersion> = {};
  for (const [version, manifest] of Object.entries(packument.versions ?? {})) {
    if (!removed.has(version)) versions[version] = manifest;
  }
  const time: Record<string, string> = {};
  for (const [version, publishedAt] of Object.entries(packument.time ?? {})) {
    if (!removed.has(version)) time[version] = publishedAt;
  }
  const distTags: Record<string, string> = {};
  const previousTags = packument['dist-tags'] ?? {};
  for (const [tag, version] of Object.entries(previousTags)) {
    if (!removed.has(version)) distTags[tag] = version;
  }
  if (previousTags.latest && removed.has(previousTags.latest)) {
    const remaining = Object.keys(versions);
    const stable = remaining.filter((version) => !version.includes('-'));
    const pool = stable.length > 0 ? stable : remaining;
    const highest = [...pool].sort((left, right) => {
      try {
        return compareVersions(left, right);
      } catch {
        return left.localeCompare(right);
      }
    });
    const next = highest.pop();
    if (next) distTags.latest = next;
  }
  const attachments: PackumentLike['_attachments'] = {};
  for (const [filename, attachment] of Object.entries(
    packument._attachments ?? {},
  )) {
    if (!attachment.version || !removed.has(attachment.version)) {
      attachments[filename] = attachment;
    }
  }
  return {
    ...packument,
    versions,
    time,
    'dist-tags': distTags,
    _attachments: attachments,
  };
}

export function getTarballFilename(
  packageName: string,
  version: string,
  packument: PackumentLike,
): string {
  const tarball = packument.versions?.[version]?.dist?.tarball;
  if (typeof tarball === 'string' && tarball.length > 0) {
    const filename = tarball.split('/').pop();
    if (filename) return filename;
  }
  // Verdaccio stores a scoped package's tarballs without the scope prefix.
  const basename = packageName.split('/').pop() ?? packageName;
  return `${basename}-${version}.tgz`;
}

/**
 * Mirrors the package build filter: would this git tag be picked up again on
 * the next scan? Both `gitTagIgnore` and `minVersion` are applied the same way
 * `filterRemoteTags` applies them, including the `upm` tag exemption from
 * `minVersion`.
 */
export function wouldTagBeRescanned(params: {
  tag: string;
  version: string;
  gitTagPrefix?: string;
  gitTagIgnore?: string;
  minVersion?: string;
}): boolean {
  const { tag, version, gitTagPrefix, gitTagIgnore, minVersion } = params;
  if (!version) return false;
  if (gitTagPrefix && !tag.startsWith(gitTagPrefix)) return false;
  if (gitTagIgnore) {
    try {
      if (new RegExp(gitTagIgnore, 'i').test(tag)) return false;
    } catch {
      // An invalid pattern does not filter anything, matching the build path.
    }
  }
  if (minVersion && minVersion.trim() && !UPM_TAG_PATTERN.test(tag)) {
    const boundary = getVersionFromTag(minVersion.trim());
    if (!boundary) return false;
    try {
      if (compareVersions(version, boundary) < 0) return false;
    } catch {
      // filterRemoteTags drops the tag when the comparison cannot run.
      return false;
    }
  }
  return true;
}

export function createRegistryTransport(
  baseUrl: string,
  token: string,
  timeoutMs: number,
): RegistryTransport {
  const base = baseUrl.replace(/\/+$/, '');
  const url = (packageName: string): string =>
    `${base}/${encodeURIComponent(packageName)}`;
  const assertWritable = (): void => {
    if (!token) {
      throw new Error(
        'OPENUPM_REGISTRY_TOKEN is required to change the registry',
      );
    }
  };
  const authorize = (
    request: superagent.SuperAgentRequest,
  ): superagent.SuperAgentRequest =>
    token ? request.set('Authorization', `Bearer ${token}`) : request;

  return {
    async get(packageName: string): Promise<PackumentLike> {
      const response = await authorize(superagent.get(url(packageName)))
        .accept('json')
        .timeout(timeoutMs);
      const body = response.body as PackumentLike;
      if (typeof body !== 'object' || body === null) {
        throw new Error(`registry returned an invalid packument for ${packageName}`);
      }
      return body;
    },
    async put(
      packageName: string,
      revision: string,
      doc: PackumentLike,
    ): Promise<void> {
      assertWritable();
      await authorize(superagent.put(`${url(packageName)}/-rev/${revision}`))
        .send(doc)
        .type('json')
        .timeout(timeoutMs);
    },
    async deleteTarball(
      packageName: string,
      filename: string,
      revision: string,
    ): Promise<number> {
      try {
        assertWritable();
        await authorize(
          superagent.delete(
            `${url(packageName)}/-/${filename}/-rev/${revision}`,
          ),
        ).timeout(timeoutMs);
        return 200;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number((error as { status?: number }).status)
            : undefined;
        if (status === 404) return 404;
        throw error;
      }
    },
    async deletePackage(
      packageName: string,
      revision: string,
    ): Promise<void> {
      assertWritable();
      await authorize(
        superagent.delete(`${url(packageName)}/-rev/${revision}`),
      ).timeout(timeoutMs);
    },
  };
}

export function createDefaultTransport(): RegistryTransport {
  const token = process.env.OPENUPM_REGISTRY_TOKEN ?? '';
  return createRegistryTransport(
    String(config.registry.url),
    token,
    Number(config.registry.requestTimeoutMs) || 10000,
  );
}

export async function removeVersions(params: {
  transport: RegistryTransport;
  packageName: string;
  versions: string[];
  batchSize?: number;
  dryRun?: boolean;
  allowMissing?: boolean;
  onBatchRemoved?: (versions: string[]) => Promise<void>;
  onProgress?: (message: string) => void;
}): Promise<VersionRemovalResult> {
  const {
    transport,
    packageName,
    versions,
    batchSize = 100,
    dryRun = true,
    allowMissing = false,
    onBatchRemoved,
    onProgress,
  } = params;
  const initial = await transport.get(packageName);
  const plan = planVersionRemoval(initial, packageName, versions, {
    allowMissing,
  });
  const tarballNames = plan.remove.map((version) =>
    getTarballFilename(packageName, version, initial),
  );

  const result: VersionRemovalResult = {
    packageName,
    dryRun,
    requested: plan.remove,
    removed: [],
    kept: plan.keep,
    batches: 0,
    tarballsDeleted: 0,
    tarballsAlreadyGone: 0,
  };
  if (dryRun) return result;

  for (const batch of chunk(plan.remove, batchSize)) {
    const current = await transport.get(packageName);
    if (!current._rev) {
      throw new Error(`registry returned no revision for ${packageName}`);
    }
    const next = applyVersionRemoval(current, batch);
    await transport.put(packageName, current._rev, next);
    const after = await transport.get(packageName);
    const stillThere = batch.filter(
      (version) => after.versions?.[version] !== undefined,
    );
    if (stillThere.length > 0) {
      throw new Error(
        `registry did not remove ${stillThere.join(', ')} in batch ${
          result.batches + 1
        }`,
      );
    }
    result.removed.push(...batch);
    result.batches += 1;
    if (onBatchRemoved) await onBatchRemoved(batch);
    onProgress?.(`removed ${result.removed.length}/${plan.remove.length}`);
  }

  const revision = (await transport.get(packageName))._rev;
  if (!revision) {
    throw new Error(`registry returned no revision for ${packageName}`);
  }
  for (const [index, filename] of tarballNames.entries()) {
    const status = await transport.deleteTarball(
      packageName,
      filename,
      revision,
    );
    if (status === 404) result.tarballsAlreadyGone += 1;
    else result.tarballsDeleted += 1;
    onProgress?.(`tarballs ${index + 1}/${tarballNames.length}`);
  }

  return result;
}

export interface PackageRemovalResult {
  packageName: string;
  dryRun: boolean;
  versions: number;
  published: boolean;
}

export async function removePackage(params: {
  transport: RegistryTransport;
  packageName: string;
  dryRun?: boolean;
}): Promise<PackageRemovalResult> {
  const { transport, packageName, dryRun = true } = params;
  const packument = await transport.get(packageName);
  const versions = Object.keys(packument.versions ?? {}).length;
  const result: PackageRemovalResult = {
    packageName,
    dryRun,
    versions,
    published: true,
  };
  if (dryRun) return result;
  if (!packument._rev) {
    throw new Error(`registry returned no revision for ${packageName}`);
  }
  await transport.deletePackage(packageName, packument._rev);
  try {
    await transport.get(packageName);
  } catch (error) {
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? Number((error as { status?: number }).status)
        : undefined;
    if (status === 404) {
      result.published = false;
      return result;
    }
    throw error;
  }
  throw new Error(
    `${packageName} is still published after the removal request`,
  );
}
