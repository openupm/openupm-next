import { z } from 'zod';

export const PackageMetadataLocalBaseSchema = z.object({
  name: z.string(),
  aliases: z.array(z.string()),
  repoUrl: z.string().url(),
  displayName: z.string(),
  description: z.string(),
  licenseSpdxId: z.string().nullable(),
  licenseName: z.string(),
  topics: z.array(z.string()),
  hunter: z.string(),
  createdAt: z.number(),
  image: z.string().nullable().optional(),
  imageFit: z.string().optional(),
  parentRepoUrl: z.string().nullable().optional(),
  readme: z.string().optional(),
  gitTagPrefix: z.string().optional(),
  gitTagIgnore: z.string().optional(),
  minVersion: z.string().optional(),
  trackingMode: z.enum(['git', 'githubRelease']),
  /** Overrides the default 5 GB base storage quota for this package. */
  storageBaseQuotaGb: z.number().positive().finite().optional(),
  /** Sponsorships declared for this package; `approvedUnits` is set by OpenUPM. */
  storageSponsors: z
    .array(
      z.object({
        login: z.string().min(1),
        units: z.number().int().positive(),
        approvedUnits: z.number().int().min(0).optional(),
      }),
    )
    .optional(),
  githubReleaseAssetName: z.string().optional(),
  excludedFromList: z.boolean().optional(),
});
