import { ReleaseErrorCode, ReleaseState } from './constant.js';

// A declared sponsorship: one unit is $5/month and adds 5 GB.
export interface PackageStorageSponsor {
  login: string;
  units: number;
  approvedUnits?: number;
}

// The package metadata YAML file format.
export interface PackageMetadataLocalBase {
  name: string;
  aliases: string[];
  repoUrl: string;
  displayName: string;
  description: string;
  licenseSpdxId: string | null;
  licenseName: string;
  topics: string[];
  hunter: string;
  createdAt: number;
  image?: string | null;
  imageFit?: string;
  parentRepoUrl?: string | null;
  readme?: string;
  // Pipeline fields
  gitTagPrefix?: string;
  gitTagIgnore?: string;
  minVersion?: string;
  trackingMode: 'git' | 'githubRelease';
  githubReleaseAssetName?: string;
  // Overrides the default 5 GB base storage quota for this package.
  storageBaseQuotaGb?: number;
  // Sponsorships declared for this package. OpenUPM sets `approvedUnits` after
  // the monthly sponsorship audit.
  storageSponsors?: PackageStorageSponsor[];
  // Misc
  excludedFromList?: boolean;
}

// Extended PackageMetadataLocalBase with parsed fields.
export interface PackageMetadataLocal extends PackageMetadataLocalBase {
  // Parsed repository name
  repo: string;
  // Parsed repository owner
  owner: string;
  // Github repository owner URL
  ownerUrl: string;
  // Parsed parent repository name
  parentRepo: string | null;
  // Parsed parent repository owner
  parentOwner: string | null;
  // Github parent repository owner URL
  parentOwnerUrl: string | null;
  // Readme branch name, e.g. "master" or "main"
  readmeBranch: string;
  // Github hunter URL
  hunterUrl: string | null;
}

// PackageMetadataRemote represents the package metadata loaded from the server.
export interface PackageMetadataRemote {
  // Last published version
  ver: string | null;
  // Last published time in milliseconds
  time: number;
  // GitHub repo stars
  stars: number;
  // GitHub parent repo stars
  pstars: number;
  // Supported Unity version
  unity: string;
  // package cover image filename
  imageFilename: string | null;
  // download count in the last 30 days
  dl30d: number;
  // Repo unavailable
  repoUnavailable: boolean;
  // Repo archived
  repoArchived: boolean;
}

// PackageMetadata merges PackageMetadataLocal and PackageMetadataRemote.
export interface PackageMetadata
  extends PackageMetadataLocal,
    PackageMetadataRemote {}

export interface PackageRelease {
  buildId: string;
  commit: string;
  reason: ReleaseErrorCode;
  state: ReleaseState;
  tag: string;
  updatedAt: number;
  version: string;
  source?: 'git' | 'githubRelease';
  signed?: boolean;
  publishedVersion?: string;
  githubReleaseAssetMissingFirstSeenAt?: number;
  githubReleaseAssetMissingLastProbeAt?: number;
  githubReleaseAssetMissingProbeCount?: number;
}

export const releaseFields: (keyof PackageRelease)[] = [
  'buildId',
  'commit',
  'reason',
  'state',
  'tag',
  'updatedAt',
  'version',
  'source',
  'signed',
  'publishedVersion',
  'githubReleaseAssetMissingFirstSeenAt',
  'githubReleaseAssetMissingLastProbeAt',
  'githubReleaseAssetMissingProbeCount',
];

export interface PackageStorageInfo {
  bytes: number;
  versions: number;
  prereleaseBytes: number;
  updatedAt: number;
  versionBytes?: Record<string, number>;
  versionUnpackedBytes?: Record<string, number>;
}

export interface StorageRetirementVersion {
  version: string;
  bytes: number;
  /** ISO 8601 publish time, or null when unknown. */
  publishedAt: string | null;
}

export interface StorageRetirementPackage {
  name: string;
  /** ISO 8601 time this package's versions were announced. */
  announcedAt: string;
  /** ISO 8601 time this package's listed versions may be retired. */
  retireAfter: string;
  quotaBytes: number;
  totalBytes: number;
  overBy: number;
  sizeAfterBytes: number;
  /** True when the retention floor keeps the package over its quota. */
  exception: boolean;
  /** Versions to retire, in retirement order. */
  versions: StorageRetirementVersion[];
}

/**
 * A retirement announcement cycle. It is frozen once the notice goes out and is
 * not recomputed while its 30-day grace runs, so the page and the notice always
 * describe the same list.
 */
export interface StorageRetirementCycleInfo {
  id: string;
  announcedAt: string;
  retireAfter: string;
  packages: StorageRetirementPackage[];
  reclaimableBytes: number;
}

export interface StorageRetirementHistoryEntry {
  cycleId: string;
  name: string;
  versions: string[];
  bytes: number;
  retiredAt: string;
}

export interface PackageInfo {
  invalidTags: string[];
  releases: PackageRelease[];
  readmeHtml: string | null;
  readmeUpdatedAt: number | null;
  scopes: string[];
  storage?: PackageStorageInfo | null;
  /** Frozen retirement announcement this package is part of, if any. */
  retirement?: {
    cycleId: string;
    announcedAt: string;
    retireAfter: string;
    package: StorageRetirementPackage;
  } | null;
  /** Retirements already run for this package, newest first. */
  retirementHistory?: StorageRetirementHistoryEntry[];
}

export interface PackumentVersion {
  name: string;
  displayName: string;
  version: string;
  unity: string;
  description: string;
  dependencies: { [key: string]: string };
  readmeFilename: string;
}

export interface Packument {
  name: string;
  versions: { [key: string]: PackumentVersion };
  time: { [key: string]: string };
  'dist-tags': { [key: string]: string };
  readme: string;
}

export interface PackageVersionViewEntry {
  version: string;
  unity: string;
  latest: boolean;
  timeSince: string;
  source?: 'git' | 'githubRelease';
  signed?: boolean;
  /** True when a frozen retirement announcement lists this version. */
  retiring?: boolean;
}

export interface PackageDependency {
  name: string;
  version: string;
}

export interface SiteInfo {
  // GitHub repo stars
  stars: number;
  // Packages with a published version, used by lightweight public site widgets
  readyPackageCount?: number;
}

export interface GithubUserWithScore {
  githubUser: string;
  score: number;
}

export interface DailyDownload {
  // date string in format "YYYY-MM-DD"
  day: string;
  // download count
  downloads: number;
}

export interface DownloadsRange {
  package: string;
  start: string;
  end: string;
  downloads: Array<DailyDownload>;
}

export type TrendsCoverageState =
  | 'exact'
  | 'estimated'
  | 'partial'
  | 'collectedFrom';

export interface TrendsCoverage {
  state: TrendsCoverageState;
  source: string;
  description: string;
  start?: string;
  end?: string;
}

export interface TrendsPoint {
  date: string;
  value: number;
}

export interface TrendsSeries {
  key: string;
  label: string;
  points: TrendsPoint[];
}

export interface PublicTrends {
  generatedAt: string;
  coverage: Record<string, TrendsCoverage>;
  catalogGrowth: {
    totalPackageSubmissionsByDay: TrendsPoint[];
    totalActivePackagesByDay: TrendsPoint[];
    newPackageSubmissionsByMonth: TrendsPoint[];
    packageSubmissionsByTopicByDay: TrendsSeries[];
    packageSubmissionsByTopicByMonth: TrendsSeries[];
  };
  trustAndDistribution: {
    signedPackagesByDay: TrendsPoint[];
    releaseSourceAndSigningByDay: TrendsSeries[];
  };
  releaseActivity: {
    activePackagesLast12Months: number;
    totalReleasesByTime: TrendsPoint[];
    releasesPerMonth: TrendsPoint[];
  };
  downloads: {
    totalDownloadsByTime: TrendsPoint[];
    downloadsPerMonth: TrendsPoint[];
    downloadsPerMonthByTopic: TrendsSeries[];
  };
}

export interface TopicBase {
  name: string;
  slug: string;
  keywords: string[];
}

export interface Topic extends TopicBase {
  urlPath: string;
}

export interface License {
  id: string;
  name: string;
}

export interface FormFieldOption {
  key: string;
  text: string;
  selected?: boolean;
}

// AdPlacementData represents the data for an ad placement on web pages.
export interface AdPlacementData {
  title: string;
  image: string;
  originalPrice: string;
  price: string;
  url: string;
  ratingCount: number | null;
  ratingAverage: number;
  publisher: string;
}

// AdAssetStore represents the data for an asset store advertisement.
export interface AdAssetStore {
  id: string;
  slug: string;
  title: string;
  category: string;
  image: string;
  icon: string;
  originalPrice: string;
  price: string;
  ratingCount: number | null;
  ratingAverage: number;
  publisher: string;
}

export type PageType = 'home' | 'pkgdetail' | 'pkglist' | 'doc' | 'blog';
