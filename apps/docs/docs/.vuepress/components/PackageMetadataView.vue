<script setup lang="ts">
import { capitalize } from "lodash-es";
import escape from "escape-html";
import { PropType, computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";

import { timeAgoFormat } from "@/utils";
import { getPackageAliasNavLinks } from "./package-metadata";
import {
  getAvatarImageUrl,
  getContributorProfilePagePath,
  getGitHubPackageMetadataUrl,
  getPackageDetailPageUrl,
} from "@openupm/common/build/urls.js";
import {
  formatDate,
  formatQuotaUsage,
  formatStorage,
  storageLevel as storageLevelForPercent,
  storagePercent as storageUsedPercent,
  storageQuotaBytes,
  storageQuotaParts,
} from "./package-storage";
import {
  DownloadsRange,
  PackageInfo,
  PackageMetadata,
  Packument,
} from "@openupm/types";

const { t } = useI18n();

const props = defineProps({
  hasNotSucceededBuild: {
    type: Boolean,
    default: false,
  },
  packageInfoFetched: {
    type: Boolean,
    default: false,
  },
  packumentFetched: {
    type: Boolean,
    default: false,
  },
  monthlyDownloadsFetched: {
    type: Boolean,
    default: false,
  },
  metadata: {
    type: Object as PropType<PackageMetadata>,
    default: () => {},
  },
  packageInfo: {
    type: Object as PropType<PackageInfo>,
    default: () => {},
  },
  packument: {
    type: Object as PropType<Packument>,
    default: () => {},
  },
  monthlyDownloads: {
    type: Object as PropType<DownloadsRange>,
    default: () => {},
  },
});

const badgeVersionImageUrl = computed(() => {
  return `https://img.shields.io/npm/v/${props.metadata.name}?label=openupm&registry_uri=https://package.openupm.com`;
});

const badgeVersionHtml = computed(() => {
  const packageDetailPageUrl = getPackageDetailPageUrl(props.metadata.name);
  return `<a href="${escape(packageDetailPageUrl)}"><img src="${escape(
    badgeVersionImageUrl.value,
  )}" /></a>`;
});

const badgeVersionMarkdown = computed(() => {
  const packageDetailPageUrl = getPackageDetailPageUrl(props.metadata.name);
  return `[![openupm](${badgeVersionImageUrl.value})](${packageDetailPageUrl})`;
});

const badgeDownloadsImageUrl = computed(() => {
  return `https://img.shields.io/badge/dynamic/json?color=brightgreen&label=downloads&query=%24.downloads&suffix=%2Fmonth&url=https%3A%2F%2Fpackage.openupm.com%2Fdownloads%2Fpoint%2Flast-month%2F${props.metadata.name}`;
});

const badgeDownloadsHtml = computed(() => {
  const packageDetailPageUrl = getPackageDetailPageUrl(props.metadata.name);
  return `<a href="${escape(packageDetailPageUrl)}"><img src="${escape(
    badgeDownloadsImageUrl.value,
  )}" /></a>`;
});

const badgeDownloadsMarkdown = computed(() => {
  const packageDetailPageUrl = getPackageDetailPageUrl(props.metadata.name);
  return `[![openupm](${badgeDownloadsImageUrl.value})](${packageDetailPageUrl})`;
});

const hunterAvatarUrl = computed(() => {
  return props.metadata.hunter
    ? getAvatarImageUrl(props.metadata.hunter, 48)
    : null;
});

const isGithubProfileUrl = function (url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname === "github.com" || hostname === "www.github.com";
  } catch {
    return false;
  }
};

const getContributorNavLink = function (
  githubUser: string | null | undefined,
  profileUrl: string | null | undefined,
): {
  external: boolean;
  link: string;
  text: string;
} | null {
  if (!githubUser) return null;
  const isGithubProfile = isGithubProfileUrl(profileUrl);
  return {
    external: Boolean(profileUrl && !isGithubProfile),
    link:
      isGithubProfile || !profileUrl
        ? getContributorProfilePagePath(githubUser)
        : profileUrl,
    text: githubUser,
  };
};

const hunterNavLink = computed(() => {
  return getContributorNavLink(props.metadata.hunter, props.metadata.hunterUrl);
});

const aliasNavLinks = computed(() => {
  return getPackageAliasNavLinks(props.metadata);
});

const isLoadingPackageSetup = computed(() => {
  return !props.packumentFetched || !props.packageInfoFetched;
});

const monthlyDownloadsCount = computed(() => {
  if (!props.monthlyDownloadsFetched) return "-";
  return props.monthlyDownloads.downloads
    .reduce((acc, curr) => acc + curr.downloads, 0)
    .toLocaleString();
});

const monthlyDownloadsList = computed(() => {
  if (
    props.monthlyDownloadsFetched &&
    props.monthlyDownloads.downloads &&
    props.monthlyDownloads.downloads.length
  )
    return props.monthlyDownloads.downloads.map((item) => item.downloads);
  return Array(30).fill(0);
});

const storageRuleUrl = "/docs/adding-upm-package.html#package-storage-limits";
const activeTab = ref<"overview" | "publishing">("overview");
// The layout mounts this component twice (desktop and mobile sub-page), so
// the tab and panel ids must be unique per instance.
const metaViewId = useId();
const tabIdOverview = `meta-tab-overview-${metaViewId}`;
const tabIdPublishing = `meta-tab-publishing-${metaViewId}`;
const panelIdOverview = `meta-panel-overview-${metaViewId}`;
const panelIdPublishing = `meta-panel-publishing-${metaViewId}`;
watch(
  () => props.metadata.name,
  () => {
    activeTab.value = "overview";
  },
);

const storage = computed(() => props.packageInfo?.storage ?? null);
const storageQuota = computed(() => storageQuotaParts(props.metadata));
const storageLimitBytes = computed(() =>
  storageQuotaBytes(props.metadata),
);
const storageUsed = computed(() =>
  formatQuotaUsage(storage.value?.bytes ?? 0, storageLimitBytes.value),
);
const storageLimit = computed(() => formatStorage(storageLimitBytes.value));
const storagePercent = computed(() =>
  storageUsedPercent(storage.value?.bytes ?? 0, storageLimitBytes.value),
);
const retirement = computed(() => props.packageInfo?.retirement ?? null);
const retirementDate = computed(() =>
  retirement.value ? formatDate(retirement.value.retireAfter) : "",
);
const versionsLink = computed(
  () => `/packages/${props.metadata.name}/?subPage=versions`,
);
const retirementVersionCount = computed(
  () => retirement.value?.package.versions.length ?? 0,
);
const retirementText = computed(() => {
  if (!retirement.value) return "";
  if (retirementVersionCount.value === 0) {
    return t("retirement-exception");
  }
  return retirementVersionCount.value === 1
    ? t("retirement-announced-one", { date: retirementDate.value })
    : t("retirement-announced", {
        count: retirementVersionCount.value,
        date: retirementDate.value,
      });
});
const storageLevel = computed(() =>
  storageLevelForPercent(storagePercent.value),
);
const shownVersionUnpacked = computed(() => {
  const current = version.value;
  const bytes = current
    ? storage.value?.versionUnpackedBytes?.[current]
    : undefined;
  return typeof bytes === "number" ? formatStorage(bytes) : "";
});

const shownVersionSize = computed(() => {
  const current = version.value;
  const bytes = current ? storage.value?.versionBytes?.[current] : undefined;
  if (typeof bytes !== "number") return "";
  const packed = formatStorage(bytes);
  return shownVersionUnpacked.value
    ? `${packed} / ${shownVersionUnpacked.value}`
    : packed;
});

const sizeLabel = computed(() =>
  shownVersionUnpacked.value ? t("size-unpacked") : t("size"),
);

const storageVersions = computed(() => {
  if (!storage.value) return "";
  const label =
    storage.value.versions === 1 ? t("version") : t("storage-versions");
  return `${storage.value.versions} ${label}`;
});

const ownerAvatarUrl = computed(() => {
  return getAvatarImageUrl(props.metadata.owner, 48);
});

const ownerNavLink = computed(() => {
  return getContributorNavLink(props.metadata.owner, props.metadata.ownerUrl);
});

const parentOwnerAvatarUrl = computed(() => {
  return props.metadata.parentOwner
    ? getAvatarImageUrl(props.metadata.parentOwner, 48)
    : null;
});

const parentOwnerNavLink = computed(() => {
  if (props.metadata.parentRepoUrl && props.metadata.parentOwner) {
    return getContributorNavLink(
      props.metadata.parentOwner,
      props.metadata.parentOwnerUrl,
    );
  }
  return null;
});

const parentRepoNavLink = computed(() => {
  if (props.metadata.parentRepoUrl)
    return {
      link: props.metadata.parentRepoUrl,
      text: props.metadata.parentRepo,
    };
  return null;
});

const publishedAt = computed(() => {
  const time = props.packument.time || {};
  if (version.value) {
    const dateTimeStr = time[version.value];
    if (!dateTimeStr) return null;
    return timeAgoFormat(dateTimeStr);
  }
  return null;
});

const scopes = computed(() => {
  return props.packageInfo.scopes;
});

const repoNavLink = computed(() => {
  return {
    link: props.metadata.repoUrl,
    text: props.metadata.repo,
  };
});

const reportLink = computed(() => {
  return {
    link: "https://github.com/openupm/openupm/issues/new?title=Report%20package%20abuse&template=abuse.md",
    text: capitalize(t("report-malware-or-abuse")),
  };
});

const unityVersion = computed(() => {
  const versions = props.packument.versions || {};
  if (version.value) {
    const entry = versions[version.value];
    if (!entry || !entry.unity) return null;
    return entry.unity;
  }
  return null;
});

const version = computed(() => {
  const distTags = props.packument["dist-tags"];
  if (distTags && distTags.latest) return distTags.latest;
  else return null;
});

const editLink = computed(() => {
  return {
    link: getGitHubPackageMetadataUrl(props.metadata.name),
    text: t("edit-metadata"),
  };
});

const trackingMode = computed(() => {
  return props.metadata.trackingMode || "git";
});

const trackingModeText = computed(() => {
  if (trackingMode.value === "githubRelease")
    return t("tracking-mode-github-release-assets");
  return t("tracking-mode-git");
});

const trackingModeTooltip = computed(() => {
  if (trackingMode.value === "githubRelease") {
    return [
      trackingModeText.value,
      "The author builds the package",
      "and provides a prebuilt package",
      "tarball through GitHub Release",
      "assets.",
    ].join("\n");
  }
  return [
    trackingModeText.value,
    "OpenUPM tracks Git tag releases",
    "and builds the package from source.",
  ].join("\n");
});
</script>

<template>
  <div class="meta-section container">
    <div class="columns">
      <PackageSetup
        :has-not-succeeded-build="hasNotSucceededBuild"
        :is-loading="isLoadingPackageSetup"
        :metadata="metadata"
        :version="version || ''"
        :packument="packument"
        :scopes="scopes"
      />
      <div class="meta-tabs" role="tablist">
        <button
          type="button"
          :id="tabIdOverview"
          role="tab"
          :aria-controls="panelIdOverview"
          :aria-selected="activeTab === 'overview'"
          :class="{ active: activeTab === 'overview' }"
          @click="activeTab = 'overview'"
        >
          {{ $capitalize($t("overview")) }}
        </button>
        <button
          type="button"
          :id="tabIdPublishing"
          role="tab"
          :aria-controls="panelIdPublishing"
          :aria-selected="activeTab === 'publishing'"
          :class="{ active: activeTab === 'publishing' }"
          @click="activeTab = 'publishing'"
        >
          <i class="fas fa-cog" aria-hidden="true"></i>
          {{ $capitalize($t("publishing")) }}
        </button>
      </div>
      <div
        v-show="activeTab === 'overview'"
        :id="panelIdOverview"
        class="meta-panel"
        role="tabpanel"
        :aria-labelledby="tabIdOverview"
      >
      <section class="col-12">
        <div class="metadata-title">{{ $capitalize($t("repository")) }}</div>
        <span class="repo-link">
          <AutoLink :item="repoNavLink" />
        </span>
        <div v-if="parentRepoNavLink" class="fork">
          {{ $capitalize($t("upstream")) }}
          <AutoLink :item="parentRepoNavLink" />
        </div>
      </section>
      <section class="col-6 col-downloads">
        <div class="metadata-title">
          {{ $capitalize($t("monthly-downloads")) }}
        </div>
        <span class="monthly-downloads-count">{{ monthlyDownloadsCount }}</span>
      </section>
      <section class="col-6 col-downloads">
        <div class="metadata-title"></div>
        <Sparkline
          :data-points="monthlyDownloadsList"
          class="monthly-downloads-chart"
        ></Sparkline>
      </section>
      <section class="col-6">
        <div class="metadata-title"><i class="fab fa-github"></i> Stars</div>
        <span>
          <i class="fa fa-star"></i>
          {{ metadata.stars }}
        </span>
      </section>
      <section class="col-6">
        <div class="metadata-title">{{ $capitalize($t("unity-version")) }}</div>
        <span>{{ unityVersion || "-" }}</span>
      </section>
      <section class="col-6">
        <div class="metadata-title">{{ $capitalize($t("version")) }}</div>
        <span>{{ version || "-" }}</span>
      </section>
      <section class="col-6">
        <div class="metadata-title">{{ $capitalize($t("last-publish")) }}</div>
        <span>{{ publishedAt || "-" }}</span>
      </section>
      <section :class="shownVersionSize ? 'col-6' : 'col-12'">
        <div class="metadata-title">{{ $capitalize($t("license")) }}</div>
        <span>{{ metadata.licenseSpdxId || metadata.licenseName || "-" }}</span>
      </section>
      <section v-if="shownVersionSize" class="col-6">
        <div class="metadata-title">{{ $capitalize(sizeLabel) }}</div>
        <span>{{ shownVersionSize }}</span>
      </section>
      <section class="col-6">
        <div class="metadata-title">{{ $capitalize($t("authors")) }}</div>
        <a
          v-if="parentOwnerNavLink && parentOwnerNavLink.external && parentOwnerNavLink.link"
          :href="parentOwnerNavLink.link"
          class="nav-link external"
        >
          <span class="chip">
            <LazyImage
              v-if="parentOwnerAvatarUrl"
              :src="parentOwnerAvatarUrl"
              :alt="metadata.parentOwner"
              class="avatar avatar-sm"
            />
            {{ parentOwnerNavLink.text }}
          </span>
        </a>
        <RouterLink
          v-else-if="parentOwnerNavLink && parentOwnerNavLink.link"
          :to="parentOwnerNavLink.link"
          class="nav-link"
        >
          <span class="chip">
            <LazyImage
              v-if="parentOwnerAvatarUrl"
              :src="parentOwnerAvatarUrl"
              :alt="metadata.parentOwner"
              class="avatar avatar-sm"
            />
            {{ parentOwnerNavLink.text }}
          </span>
        </RouterLink>
        <a
          v-if="ownerNavLink && ownerNavLink.external && ownerNavLink.link"
          :href="ownerNavLink.link"
          class="nav-link external"
        >
          <span class="chip">
            <LazyImage
              :src="ownerAvatarUrl"
              :alt="metadata.owner"
              class="avatar avatar-sm"
            />
            {{ ownerNavLink.text }}
          </span>
        </a>
        <RouterLink
          v-else-if="ownerNavLink && ownerNavLink.link"
          :to="ownerNavLink.link"
          class="nav-link"
        >
          <span class="chip">
            <LazyImage
              :src="ownerAvatarUrl"
              :alt="metadata.owner"
              class="avatar avatar-sm"
            />
            {{ ownerNavLink.text }}
          </span>
        </RouterLink>
      </section>
      <section class="col-6">
        <div class="metadata-title">{{ $capitalize($t("discovered-by")) }}</div>
        <a
          v-if="hunterNavLink && hunterNavLink.external && hunterNavLink.link"
          :href="hunterNavLink.link"
          class="nav-link external"
        >
          <span class="chip">
            <LazyImage
              :src="hunterAvatarUrl"
              :alt="hunterNavLink.text"
              class="avatar avatar-sm"
            />
            {{ hunterNavLink.text }}
          </span>
        </a>
        <RouterLink
          v-else-if="hunterNavLink && hunterNavLink.link"
          :to="hunterNavLink.link"
          class="nav-link"
        >
          <span class="chip">
            <LazyImage
              :src="hunterAvatarUrl"
              :alt="hunterNavLink.text"
              class="avatar avatar-sm"
            />
            {{ hunterNavLink.text }}
          </span>
        </RouterLink>
        <span v-else>{{ metadata.hunter }}</span>
      </section>
      <section v-if="aliasNavLinks.length" class="col-12">
        <div class="metadata-title">Aliases</div>
        <ul class="section-list alias-list">
          <li v-for="aliasNavLink in aliasNavLinks" :key="aliasNavLink.text">
            <AutoLink :item="aliasNavLink" />
          </li>
        </ul>
      </section>
      <section class="col-12">
        <AutoLink :item="reportLink" />
      </section>
      </div>
      <div
        v-show="activeTab === 'publishing'"
        :id="panelIdPublishing"
        class="meta-panel"
        role="tabpanel"
        :aria-labelledby="tabIdPublishing"
      >
      <section v-if="storage" class="col-12 col-storage">
        <div class="metadata-title">
          {{ $capitalize($t("storage-used")) }}
          <span
            class="storage-rule"
            tabindex="0"
            :aria-label="$t('storage-rule')"
          >
            <i class="fas fa-info-circle" aria-hidden="true"></i>
            <span class="storage-tooltip">
              {{ $t("storage-rule") }}
              <a
                class="no-external-link-icon"
                :href="storageRuleUrl"
                target="_blank"
                rel="noopener"
              >
                {{ $capitalize($t("storage-rule-link")) }}
              </a>
            </span>
          </span>
        </div>
        <span>{{ storageUsed }} / {{ storageLimit }}</span>
        <div class="storage-bar">
          <span
            class="storage-bar-fill"
            :class="storageLevel"
            :style="{ width: storagePercent + '%' }"
          ></span>
        </div>
        <div class="storage-versions">{{ storageVersions }}</div>
        <div v-if="storageQuota.sponsoredGb > 0" class="storage-sponsored">
          {{
            $t("storage-quota-split", {
              base: storageQuota.baseGb,
              sponsored: storageQuota.sponsoredGb,
            })
          }}
        </div>
        <div v-if="retirement" class="storage-retirement">
          <i class="fas fa-hourglass-half" aria-hidden="true"></i>
          <AutoLink :item="{ link: versionsLink, text: retirementText }" />
        </div>
      </section>
      <section class="col-12">
        <div class="metadata-title">{{ $capitalize($t("tracking-mode")) }}</div>
        <span
          class="tracking-mode tooltip tooltip-left"
          :data-tooltip="trackingModeTooltip"
        >
          {{ trackingModeText }}
          <i class="fas fa-info-circle" aria-hidden="true"></i>
        </span>
      </section>
      <section class="col-12">
        <div class="metadata-title">
          {{ $capitalize($t("badge")) }}
        </div>
        <div class="container">
          <div class="columns">
            <div class="col-6 col-badge">
              <LazyImage :src="badgeVersionImageUrl" />
            </div>
            <div class="col-6 col-badge">
              <CopyWrapper :copy-text="badgeVersionHtml">
                <a>
                  <small> html </small>
                </a>
              </CopyWrapper>
              <span><small>|</small></span>
              <CopyWrapper :copy-text="badgeVersionMarkdown">
                <a>
                  <small> markdown </small>
                </a>
              </CopyWrapper>
            </div>
            <div class="col-6 col-badge">
              <LazyImage :src="badgeDownloadsImageUrl" />
            </div>
            <div class="col-6 col-badge">
              <CopyWrapper :copy-text="badgeDownloadsHtml">
                <a>
                  <small> html </small>
                </a>
              </CopyWrapper>
              <span><small>|</small></span>
              <CopyWrapper :copy-text="badgeDownloadsMarkdown">
                <a>
                  <small> markdown </small>
                </a>
              </CopyWrapper>
            </div>
          </div>
        </div>
      </section>
      <section class="col-12">
        <AutoLink :item="editLink" />
      </section>
      </div>
    </div>
    <AdsenseDisplayForPackageDetail />
  </div>
</template>

<style lang="scss" scoped>
@use "@/styles/palette" as *;

.package-detail .meta-section {
  font-size: $font-size-md;
  padding-left: 0.5rem;

  .meta-tabs {
    display: flex;
    width: 100%;
    gap: 0.25rem;
    margin-bottom: 0.75rem;
    border-bottom: 1px solid var(--c-border);

    button {
      padding: 0.35rem 0.6rem;
      font-size: 0.8rem;
      font-weight: bold;
      color: var(--c-text-lightest);
      background: transparent;
      border: 0;
      border-bottom: 2px solid transparent;
      cursor: pointer;

      &.active {
        color: var(--c-text);
        border-bottom-color: $primary-color;
      }
    }
  }

  .meta-panel {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
  }

  .metadata-title {
    margin-bottom: 0.5rem;
    font-weight: bold;
    color: var(--c-text-lightest);
  }

  section {
    border-bottom: 1px solid var(--c-border);
    padding-bottom: 0.5rem;
    margin-bottom: 0.7rem;

    > span {
      font-size: 0.85rem;
      font-weight: bold;
    }

    span.repo-link {
      font-size: $font-size-md;

      a {
        font-weight: bold;
      }
    }
  }

  section.col-storage {
    position: relative;

    .storage-sponsored {
      margin-top: 0.25rem;
      font-size: 0.8rem;
      color: var(--c-text-lightest);
    }

    .storage-rule {
      margin-left: 0.25rem;
      font-size: 0.8rem;
      color: var(--c-text-lightest);
      cursor: help;

      .storage-tooltip {
        display: none;
        position: absolute;
        z-index: 10;
        left: 0;
        right: 0;
        top: 1.4rem;
        padding: 0.5rem 0.6rem;
        font-size: 0.75rem;
        font-weight: normal;
        line-height: 1.4;
        text-align: left;
        white-space: normal;
        color: var(--c-text);
        background: var(--c-bg);
        border: 1px solid var(--c-border);
        border-radius: 4px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);

        // Transparent bridge so the pointer can travel from the icon into
        // the card without leaving the hover area.
        &::before {
          content: "";
          position: absolute;
          left: 0;
          right: 0;
          top: -1.4rem;
          height: 1.4rem;
        }

        a {
          display: block;
          margin-top: 0.35rem;
          font-weight: bold;
        }
      }

      &:hover .storage-tooltip,
      &:focus .storage-tooltip,
      &:focus-within .storage-tooltip {
        display: block;
      }
    }

    .storage-bar {
      margin-top: 0.35rem;
      height: 6px;
      border-radius: 3px;
      background: var(--c-border);
      overflow: hidden;
    }

    .storage-bar-fill {
      display: block;
      height: 100%;
      border-radius: 3px;
      background: #2e7d32;

      &.warn {
        background: #f9a825;
      }

      &.over {
        background: #c62828;
      }
    }

    .storage-versions {
      margin-top: 0.25rem;
      font-size: 0.75rem;
      color: var(--c-text-lightest);
    }

    .storage-retirement {
      margin-top: 0.35rem;
      font-size: 0.75rem;
      color: var(--c-brand);
    }
  }

  section.col-downloads {
    padding-bottom: 0;

    span.monthly-downloads-count {
      display: block;
      height: 44px;
      padding-top: 10px;
    }

    span.monthly-downloads-count,
    .monthly-downloads-chart {
      margin-bottom: -4px;
    }
  }

  .col-badge {
    margin-bottom: 0.2rem;
  }

  .tracking-mode {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;

    i {
      color: var(--c-text-lightest);
      font-size: 0.75rem;
    }
  }

  ul.section-list {
    margin: 0;
    list-style: none;
  }

  img {
    vertical-align: middle;
  }

  .fork {
    font-size: 0.7rem;

    a {
      font-size: 0.7rem;
    }
  }
}
</style>
