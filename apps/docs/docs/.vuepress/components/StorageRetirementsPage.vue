<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import axios from "axios";
import { getStorageRetirementsUrl } from "@openupm/common/build/urls.js";
import type {
  StorageRetirementCycleInfo,
  StorageRetirementHistoryEntry,
  StorageRetirementPackage,
} from "@openupm/types";
import {
  formatDate,
  formatQuotaUsage,
  formatStorage,
} from "./package-storage";

interface StorageRetirementsResponse {
  cycle: StorageRetirementCycleInfo | null;
  history: StorageRetirementHistoryEntry[];
}

const loading = ref(true);
const error = ref<string>("");
const cycle = ref<StorageRetirementCycleInfo | null>(null);
const history = ref<StorageRetirementHistoryEntry[]>([]);

const announcedPackages = computed<StorageRetirementPackage[]>(
  () => cycle.value?.packages ?? [],
);
const retiringPackages = computed(() =>
  announcedPackages.value.filter((entry) => entry.versions.length > 0),
);
const exceptionPackages = computed(() =>
  announcedPackages.value.filter((entry) => entry.exception),
);
const announcedRange = computed(() => {
  const dates = (retiringPackages.value.length
    ? retiringPackages.value
    : announcedPackages.value
  )
    .map((entry) => formatDate(entry.announcedAt))
    .filter(Boolean)
    .sort();
  if (dates.length === 0) return "";
  return dates[0] === dates[dates.length - 1]
    ? dates[0]
    : `${dates[0]} to ${dates[dates.length - 1]}`;
});
const reclaimable = computed(() =>
  formatStorage(cycle.value?.reclaimableBytes ?? 0),
);

const fetchRetirements = async (): Promise<void> => {
  try {
    const resp = await axios.get<StorageRetirementsResponse>(
      getStorageRetirementsUrl(),
      { headers: { Accept: "application/json" } }
    );
    cycle.value = resp.data.cycle;
    history.value = resp.data.history;
  } catch (e) {
    console.error(e);
    error.value = "Storage retirement announcements are temporarily unavailable.";
  } finally {
    loading.value = false;
  }
};

// Relative on purpose: an absolute same-site link gets the external-link icon.
const packageUrl = (name: string): string => `/packages/${name}/`;
const versionCount = (entry: StorageRetirementPackage): number =>
  entry.versions.length;

onMounted(fetchRetirements);
</script>

<template>
  <main class="storage-retirements">
    <header class="storage-retirements__header">
      <h1>Package retirements</h1>
      <p>
        Every package may keep up to 5 GB of published versions, or the quota
        its metadata sets. When a package is over, the oldest pre-releases
        retire first, then the oldest final releases, always keeping the 10
        newest final releases and the 5 newest versions. Announced versions
        retire 30 days after the announcement.
      </p>
    </header>

    <div v-if="loading" class="storage-retirements__notice">Loading...</div>
    <div v-else-if="error" class="storage-retirements__notice is-error">
      {{ error }}
    </div>

    <template v-else>
      <section class="storage-retirements__section">
        <h2>Announced</h2>
        <template v-if="cycle && retiringPackages.length">
          <p class="storage-retirements__meta">
            Announced {{ announcedRange }}, together freeing {{ reclaimable }}
            when every listed version retires.
          </p>
          <table class="table">
            <thead>
              <tr>
                <th>Package</th>
                <th class="is-numeric">Now</th>
                <th class="is-numeric">After</th>
                <th class="is-numeric">Versions</th>
                <th>Retires</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(entry, index) in retiringPackages" :key="entry.name">
                <td>
                  <AutoLink
                    :item="{ link: packageUrl(entry.name), text: entry.name }"
                  />
                </td>
                <td class="is-numeric">
                  {{ formatQuotaUsage(entry.totalBytes, entry.quotaBytes) }}
                </td>
                <td class="is-numeric">
                  {{ formatQuotaUsage(entry.sizeAfterBytes, entry.quotaBytes) }}
                </td>
                <td class="is-numeric">
                  <a :href="'#retire-versions-' + index">{{ versionCount(entry) }}</a>
                  <span v-if="entry.exception" class="storage-retirements__flag">
                    still over quota
                  </span>
                </td>
                <td>{{ formatDate(entry.retireAfter) }}</td>
              </tr>
            </tbody>
          </table>
        </template>
        <p v-else class="storage-retirements__notice">
          No package is scheduled for retirement right now.
        </p>

        <template v-if="exceptionPackages.length">
          <h3>Needs a decision</h3>
          <p class="storage-retirements__meta">
            The retention floor keeps these packages above their quota even
            after every eligible version retires. They are reviewed case by
            case.
          </p>
          <ul>
            <li v-for="entry in exceptionPackages" :key="entry.name">
              <AutoLink :item="{ link: packageUrl(entry.name), text: entry.name }" />
              — {{ formatQuotaUsage(entry.sizeAfterBytes, entry.quotaBytes) }}
              after retirement, against a
              {{ formatStorage(entry.quotaBytes) }} quota
            </li>
          </ul>
        </template>
      </section>

      <section class="storage-retirements__section">
        <h2>Retired</h2>
        <table v-if="history.length" class="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Package</th>
              <th class="is-numeric">Versions</th>
              <th class="is-numeric">Reclaimed</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(entry, index) in history" :key="entry.cycleId + entry.name + index">
              <td>{{ formatDate(entry.retiredAt) }}</td>
              <td>
                <AutoLink
                  :item="{ link: packageUrl(entry.name), text: entry.name }"
                />
              </td>
              <td class="is-numeric">
                <a :href="'#retired-versions-' + index">{{ entry.versions.length }}</a>
              </td>
              <td class="is-numeric">{{ formatStorage(entry.bytes) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="storage-retirements__notice">
          No retirement has run yet.
        </p>
      </section>

      <Modal
        v-for="(entry, index) in retiringPackages"
        :id="'retire-versions-' + index"
        :key="'modal-retire-' + entry.name"
      >
        <template #title>
          {{ entry.name }} — {{ $t("retiring-versions-title") }}
        </template>
        <template #body>
          <p class="storage-retirements__meta">
            {{ $t("retire-on-date", { date: formatDate(entry.retireAfter) }) }}
          </p>
          <table class="table">
            <thead>
              <tr>
                <th>{{ $capitalize($t("version")) }}</th>
                <th class="is-numeric">{{ $capitalize($t("size")) }}</th>
                <th>{{ $capitalize($t("published-time")) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="version in entry.versions" :key="version.version">
                <td class="storage-retirements__version">{{ version.version }}</td>
                <td class="is-numeric">{{ formatStorage(version.bytes) }}</td>
                <td>{{ formatDate(version.publishedAt) || "—" }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </Modal>

      <Modal
        v-for="(entry, index) in history"
        :id="'retired-versions-' + index"
        :key="'modal-retired-' + entry.cycleId + entry.name + index"
      >
        <template #title>
          {{ entry.name }} — {{ $t("retired-versions") }}
        </template>
        <template #body>
          <p class="storage-retirements__meta">
            {{ $t("retired-on-date", { date: formatDate(entry.retiredAt) }) }}
          </p>
          <table class="table">
            <thead>
              <tr>
                <th>{{ $capitalize($t("version")) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="version in entry.versions" :key="version">
                <td class="storage-retirements__version">{{ version }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </Modal>
    </template>
  </main>
</template>

<style lang="scss" scoped>
.storage-retirements {
  max-width: var(--content-width);
  margin: 0 auto;
  padding: 2rem 2.5rem;

  &__header {
    margin-bottom: 1.5rem;

    h1 {
      margin-bottom: 0.5rem;
    }

    p {
      color: var(--c-text-light);
    }
  }

  &__section {
    margin-bottom: 2rem;
  }

  &__meta {
    color: var(--c-text-light);
  }

  &__notice {
    padding: 1rem;
    color: var(--c-text-light);
    border: 1px solid var(--c-border);
    border-radius: 4px;

    &.is-error {
      color: var(--c-text);
    }
  }

  .is-numeric {
    text-align: right;
  }

  &__version {
    font-family: var(--font-family-mono, monospace);
  }

  &__version-meta {
    margin-left: 0.35rem;
    color: var(--c-text-light);
  }

  &__flag {
    display: block;
    font-size: 0.75rem;
    color: var(--c-text-light);
  }
}
</style>
