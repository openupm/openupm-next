import { createLogger } from '@openupm/server-common/build/log.js';
import {
  clearStorageRetirementCycle,
  getStorageRetirementCycle,
  recordStorageRetirement,
  saveStorageRetirementCycle,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';
import type {
  StorageRetirementCycleInfo as StorageRetirementCycle,
  StorageRetirementPackage,
} from '@openupm/types';
import {
  DEFAULT_STORAGE_QUOTA_BYTES,
  isPrerelease,
  compareVersions,
} from '@openupm/server-common/build/models/packageStoragePolicy.js';
import { getPackageStorageSize } from '@openupm/server-common/build/models/packageStorage.js';
import {
  getLocalDataDir,
  loadPackageMetadataLocal,
} from '@openupm/local-data';
import {
  createDefaultTransport,
  getTarballFilename,
  removeVersions,
  type PackumentLike,
  type RegistryTransport,
  type VersionRemovalResult,
} from '../utils/registryRemoval.js';

const logger = createLogger('@openupm/queue/retireDueAnnouncements');
/** Hard limits: a runaway plan must never grow into a mass deletion. */
export const MAX_VERSIONS_PER_PACKAGE = 200;
export const MAX_PACKAGES_PER_RUN = 50;
export const MIN_GRACE_DAYS = 30;

/** A safety check that runs against the live packument, not the stored plan. */
export interface RetirementSafetyCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Check one announcement against the registry itself before deleting anything.
 *
 * The stored announcement is treated as untrusted input: these checks fail
 * closed, so a corrupt plan, a moved dist-tag or a compromised Redis value can
 * never delete a version that the policy protects.
 */
export function checkRetirementSafety(params: {
  announcement: StorageRetirementPackage;
  packument: PackumentLike;
  now: Date;
}): RetirementSafetyCheck {
  const { announcement, packument, now } = params;
  const announcedAt = Date.parse(announcement.announcedAt);
  const retireAfter = Date.parse(announcement.retireAfter);
  if (!Number.isFinite(announcedAt) || !Number.isFinite(retireAfter)) {
    return { ok: false, reason: 'announcement dates are invalid' };
  }
  if (retireAfter > now.getTime()) {
    return { ok: false, reason: 'announcement is not due yet' };
  }
  if (retireAfter - announcedAt < MIN_GRACE_DAYS * 24 * 60 * 60 * 1000) {
    return { ok: false, reason: 'grace period is shorter than 30 days' };
  }
  if (announcement.versions.length === 0) {
    return { ok: true };
  }
  if (announcement.versions.length > MAX_VERSIONS_PER_PACKAGE) {
    return {
      ok: false,
      reason: `more than ${MAX_VERSIONS_PER_PACKAGE} versions in one package`,
    };
  }
  const live = packument.versions ?? {};
  if (Object.keys(live).length === 0) {
    return { ok: false, reason: 'registry returned no versions' };
  }

  const timeOf = (version: string): number => {
    const parsed = Date.parse(packument.time?.[version] ?? '');
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
  };
  const liveVersions = Object.keys(live);
  const ordered = [...liveVersions].sort((left, right) => {
    const leftTime = timeOf(left);
    const rightTime = timeOf(right);
    if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1;
    return compareVersions(right, left);
  });
  const protectedVersions = new Set(ordered.slice(0, 5));
  for (const version of ordered.filter((x) => !isPrerelease(x)).slice(0, 10)) {
    protectedVersions.add(version);
  }
  // Only `latest` is a hard stop: it is what a bare install resolves to. Other
  // tags are removed together with their version by the removal itself.
  const latest = packument['dist-tags']?.latest;

  for (const entry of announcement.versions) {
    if (protectedVersions.has(entry.version)) {
      return {
        ok: false,
        reason: `${entry.version} is inside the retention floor`,
      };
    }
    if (latest === entry.version) {
      return {
        ok: false,
        reason: `${entry.version} is the latest dist-tag target`,
      };
    }
  }
  return { ok: true };
}


/** Announcements whose retirement date has passed. */
export function selectDueAnnouncements(
  cycle: StorageRetirementCycle | null,
  now: Date,
): StorageRetirementPackage[] {
  if (!cycle) return [];
  return cycle.packages.filter((entry) => {
    const retireAfter = Date.parse(entry.retireAfter);
    return Number.isFinite(retireAfter) && retireAfter <= now.getTime();
  });
}

export interface ReconcileAnnouncementsResult {
  kept: StorageRetirementPackage[];
  /** No longer over quota: the announcement is dropped without deleting. */
  voided: { name: string; reason: string }[];
  /** Listed versions are already gone: the announcement is dropped. */
  completed: { name: string; reason: string }[];
  /** The check itself failed: keep the announcement, never retire it blindly. */
  blocked: { name: string; reason: string }[];
}

/**
 * Re-check every announcement against today's storage and registry.
 *
 * This is the repair step that runs before any retirement: a package that is
 * back within its quota (a raised `storageQuotaGb`, versions removed by hand,
 * an upstream shrink) has its announcement voided, and one whose versions are
 * already gone is completed. The stored announcement is never trusted on its
 * own, and an uncertain check keeps the announcement rather than dropping it.
 */
export async function reconcileAnnouncements(options: {
  cycle: StorageRetirementCycle;
  now: Date;
  transportFactory: (packageName: string) => RegistryTransport;
  jobLogger: Pick<typeof logger, 'info' | 'error'>;
  apply: boolean;
}): Promise<ReconcileAnnouncementsResult> {
  const result: ReconcileAnnouncementsResult = {
    kept: [],
    voided: [],
    completed: [],
    blocked: [],
  };
  for (const entry of options.cycle.packages) {
    try {
      const metadata = await loadPackageMetadataLocal(entry.name);
      const quotaGb = metadata?.storageQuotaGb;
      const quotaBytes =
        typeof quotaGb === 'number' && quotaGb > 0
          ? Math.round(quotaGb * 1_000_000_000)
          : DEFAULT_STORAGE_QUOTA_BYTES;
      const size = await getPackageStorageSize(entry.name);
      if (!size) {
        options.jobLogger.error(
          { package: entry.name },
          'storage size is missing; keeping the announcement',
        );
        result.kept.push(entry);
        continue;
      }
      if (size.bytes <= quotaBytes) {
        result.voided.push({
          name: entry.name,
          reason: `within its ${quotaBytes} byte quota`,
        });
        continue;
      }
      if (entry.versions.length === 0) {
        // A retention-floor announcement with no retirable versions stays
        // until its owner decides; it has no registry work either way.
        result.kept.push(entry);
        continue;
      }
      const transport = options.transportFactory(entry.name);
      const packument = await transport.get(entry.name);
      const present = entry.versions.filter(
        (version) => packument.versions?.[version.version] !== undefined,
      );
      if (present.length === 0) {
        if (options.apply && packument._rev) {
          for (const version of entry.versions) {
            try {
              await transport.deleteTarball(
                entry.name,
                getTarballFilename(entry.name, version.version, packument),
                packument._rev,
              );
            } catch (error) {
              options.jobLogger.error(
                { package: entry.name, version: version.version, err: error },
                'orphan tarball cleanup failed',
              );
            }
          }
        }
        result.completed.push({
          name: entry.name,
          reason: 'listed versions are already gone',
        });
        continue;
      }
      result.kept.push(entry);
    } catch (error) {
      // An uncertain check never drops a promise, and the retirement loop must
      // not act on this package either.
      options.jobLogger.error(
        { package: entry.name, err: error },
        'announcement reconciliation failed; keeping it but blocking retirement',
      );
      result.kept.push(entry);
      result.blocked.push({
        name: entry.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

export interface RetireDueAnnouncementsResult {
  dryRun: boolean;
  due: string[];
  voided: { name: string; reason: string }[];
  completed: { name: string; reason: string }[];
  removed: { name: string; versions: string[]; bytes: number }[];
  failed: { name: string; error: string }[];
}

/**
 * Retire the versions of every announcement whose date has passed.
 *
 * Dry run by default: it plans one package at a time and reports what it would
 * remove. With apply, each package is retired independently, its removed
 * versions are written to the public history, and only then is it dropped from
 * the announcement.
 */
export async function retireDueAnnouncements(
  options: {
    apply: boolean;
    now?: Date;
    transportFactory?: (packageName: string) => RegistryTransport;
    jobLogger?: Pick<typeof logger, 'info' | 'error'>;
  },
): Promise<RetireDueAnnouncementsResult> {
  const now = options.now ?? new Date();
  const jobLogger = options.jobLogger ?? logger;
  const transportFactory =
    options.transportFactory ??
    ((packageName: string): RegistryTransport => {
      void packageName;
      return createDefaultTransport();
    });
  // Fail fast when package metadata or sizes are unavailable: falling back to
  // the default quota could retire a package that was granted more.
  getLocalDataDir();
  const stored = await getStorageRetirementCycle();
  const result: RetireDueAnnouncementsResult = {
    dryRun: !options.apply,
    due: [],
    voided: [],
    completed: [],
    removed: [],
    failed: [],
  };
  if (!stored) {
    jobLogger.info({ due: 0 }, 'no announcement is due for retirement');
    return result;
  }

  // Repair first: drop announcements that no longer apply, persist that before
  // any deletion, then compute what is actually due.
  const reconciled = await reconcileAnnouncements({
    cycle: stored,
    now,
    transportFactory,
    jobLogger,
    apply: options.apply,
  });
  result.voided = reconciled.voided;
  result.completed = reconciled.completed;
  if (options.apply && (reconciled.voided.length || reconciled.completed.length)) {
    if (reconciled.kept.length === 0) {
      await clearStorageRetirementCycle();
    } else {
      await saveStorageRetirementCycle({
        ...stored,
        packages: reconciled.kept,
        reclaimableBytes: reconciled.kept.reduce(
          (sum, entry) =>
            sum +
            entry.versions.reduce((bytes, version) => bytes + version.bytes, 0),
          0,
        ),
      });
    }
    jobLogger.info(
      {
        voided: reconciled.voided.length,
        completed: reconciled.completed.length,
        kept: reconciled.kept.length,
      },
      'announcements reconciled before retirement',
    );
  }
  const blocked = new Map(
    reconciled.blocked.map((entry) => [entry.name, entry.reason]),
  );
  const cycle: StorageRetirementCycle = { ...stored, packages: reconciled.kept };
  const due = selectDueAnnouncements(cycle, now);
  result.due = due.map((entry) => entry.name);
  if (due.length === 0) {
    jobLogger.info({ due: 0 }, 'no announcement is due for retirement');
    return result;
  }
  if (due.length > MAX_PACKAGES_PER_RUN) {
    // Fail closed: a plan this large is a sign of a bad announcement, not work.
    jobLogger.error(
      { due: due.length, limit: MAX_PACKAGES_PER_RUN },
      'too many due packages; refusing the whole run',
    );
    result.failed = due.map((entry) => ({
      name: entry.name,
      error: `run has ${due.length} due packages, above the ${MAX_PACKAGES_PER_RUN} limit`,
    }));
    return result;
  }

  const completed: string[] = [];
  for (const entry of due) {
    if (blocked.has(entry.name)) {
      result.failed.push({
        name: entry.name,
        error: `blocked by reconciliation: ${blocked.get(entry.name)}`,
      });
      continue;
    }
    const versions = entry.versions.map((version) => version.version);
    if (versions.length === 0) {
      // A retention-floor announcement has nothing to retire; it only needed
      // the decision, so there is no work and nothing to record.
      jobLogger.info(
        { package: entry.name },
        'due announcement has no retirable versions',
      );
      if (options.apply) completed.push(entry.name);
      continue;
    }
    try {
      const size = await getPackageStorageSize(entry.name);
      if (!size) {
        throw new Error(`storage size is missing for ${entry.name}`);
      }
      const transport = transportFactory(entry.name);
      const packument = await transport.get(entry.name);
      const present = versions.filter(
        (version) => packument.versions?.[version] !== undefined,
      );
      if (present.length === 0) {
        // Already removed before the date, by hand or by an earlier run. Clean
        // up any tarball a half-finished run left behind, then complete.
        if (options.apply && packument._rev) {
          for (const version of versions) {
            try {
              await transport.deleteTarball(
                entry.name,
                getTarballFilename(entry.name, version, packument),
                packument._rev,
              );
            } catch (error) {
              jobLogger.error(
                { package: entry.name, version, err: error },
                'orphan tarball cleanup failed',
              );
            }
          }
        }
        jobLogger.info(
          { package: entry.name },
          'due announcement has no published versions left',
        );
        if (options.apply) completed.push(entry.name);
        continue;
      }
      const safety = checkRetirementSafety({
        announcement: entry,
        packument,
        now,
      });
      if (!safety.ok) {
        throw new Error(`refused by safety check: ${safety.reason}`);
      }
      const stale = versions.filter((version) => !present.includes(version));
      if (options.apply && stale.length > 0 && packument._rev) {
        for (const version of stale) {
          try {
            await transport.deleteTarball(
              entry.name,
              getTarballFilename(entry.name, version, packument),
              packument._rev,
            );
          } catch (error) {
            jobLogger.error(
              { package: entry.name, version, err: error },
              'stale tarball cleanup failed',
            );
          }
        }
      }
      const bytesByVersion = new Map(
        entry.versions.map((version) => [version.version, version.bytes]),
      );
      const removedForPackage: string[] = [];
      const removal: VersionRemovalResult = await removeVersions({
        transport,
        packageName: entry.name,
        versions: present,
        dryRun: !options.apply,
        allowMissing: true,
        // Record each committed batch immediately, so a failure halfway leaves
        // an accurate history of what was really removed.
        onBatchRemoved: async (batch) => {
          removedForPackage.push(...batch);
          const bytes = batch.reduce(
            (sum, version) => sum + (bytesByVersion.get(version) ?? 0),
            0,
          );
          await recordStorageRetirement({
            cycleId: cycle.id,
            name: entry.name,
            versions: batch,
            bytes,
            retiredAt: now.toISOString(),
          });
        },
      });
      jobLogger.info(
        {
          package: entry.name,
          dryRun: removal.dryRun,
          requested: removal.requested.length,
          removed: removal.removed.length,
          kept: removal.kept.length,
        },
        'retirement announcement processed',
      );
      if (!options.apply) continue;

      if (removedForPackage.length > 0) {
        result.removed.push({
          name: entry.name,
          versions: removedForPackage,
          bytes: removedForPackage.reduce(
            (sum, version) => sum + (bytesByVersion.get(version) ?? 0),
            0,
          ),
        });
      }
      completed.push(entry.name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.failed.push({ name: entry.name, error: message });
      jobLogger.error({ package: entry.name, err: error }, 'retirement failed');
    }
  }

  if (options.apply && completed.length > 0) {
    const completedNames = new Set(completed);
    const remaining = cycle.packages.filter(
      (entry) => !completedNames.has(entry.name),
    );
    if (remaining.length === 0) {
      await clearStorageRetirementCycle();
    } else {
      await saveStorageRetirementCycle({
        ...cycle,
        packages: remaining,
        reclaimableBytes: remaining.reduce(
          (sum, entry) =>
            sum +
            entry.versions.reduce((bytes, version) => bytes + version.bytes, 0),
          0,
        ),
      });
    }
  }

  jobLogger.info(
    {
      dryRun: result.dryRun,
      due: result.due.length,
      removed: result.removed.length,
      failed: result.failed.length,
    },
    'due retirement run finished',
  );
  return result;
}
