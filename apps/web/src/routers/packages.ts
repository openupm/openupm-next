import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { pick } from 'lodash-es';
import semver from 'semver';

import {
  PackageInfo,
  PackageRelease,
  releaseFields,
  ReleaseModel,
} from '@openupm/types';
import { fetchAll } from '@openupm/server-common/build/models/release.js';
import { getPackageStorageSize } from '@openupm/server-common/build/models/packageStorage.js';
import {
  getStorageRetirementCycle,
  getStorageRetirementHistory,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';

import {
  getAggregatedExtraData,
  getRecentPackages,
  getInvalidTags,
  getReadmeHtml,
  getReadmeUpdatedAt,
  getScopes,
} from '@openupm/server-common/build/models/packageExtra.js';

/**
 * Get package info for given package name.
 */
export default function router(server: FastifyInstance): void {
  /**
   * Get aggregated package extra data.
   */
  server.get(
    '/packages/extra',
    async (_req: FastifyRequest, res: FastifyReply) => {
      const data = await getAggregatedExtraData();
      res.send(data);
    },
  );

  /**
   * Get recent packages.
   */
  server.get(
    '/packages/recent',
    async (_req: FastifyRequest, res: FastifyReply) => {
      const data = await getRecentPackages();
      res.send(data);
    },
  );

  server.get(
    '/packages/:name',
    async (
      req: FastifyRequest<{ Params: { name: string } }>,
      res: FastifyReply,
    ) => {
      const pkgName = req.params.name;
      // Get releases sorted by semver
      const releasesModels: ReleaseModel[] = await fetchAll(pkgName);
      const releases: PackageRelease[] = releasesModels.map(
        (x) => pick(x, releaseFields) as PackageRelease,
      );
      releases.sort((a, b) => semver.rcompare(a['version'], b['version']));
      // Get invalid tags
      const invalidTags: string[] = (await getInvalidTags(pkgName)).map(
        (x) => x.tag,
      );
      // Get readme
      const readmeHtml = await getReadmeHtml(pkgName);
      const readmeUpdatedAt = await getReadmeUpdatedAt(pkgName);
      // Get package scopes
      const scopes = await getScopes(pkgName);
      // Get measured storage usage
      const storage = await getPackageStorageSize(pkgName);
      // Attach the frozen retirement announcement, when this package is in one
      const cycle = await getStorageRetirementCycle();
      const retirementPackage = cycle?.packages.find(
        (entry) => entry.name === pkgName,
      );
      const retirementHistory = (
        await getStorageRetirementHistory()
      ).filter((entry) => entry.name === pkgName);
      // Return as JSON
      const data: PackageInfo = {
        invalidTags,
        releases,
        readmeHtml,
        readmeUpdatedAt,
        scopes,
        storage,
        retirement:
          cycle && retirementPackage
            ? {
                cycleId: cycle.id,
                announcedAt: retirementPackage.announcedAt,
                retireAfter: retirementPackage.retireAfter,
                package: retirementPackage,
              }
            : null,
        retirementHistory,
      };
      res.send(data);
    },
  );
}
