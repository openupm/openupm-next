<script setup lang="ts">
import { computed } from "vue";
import { PackageVersionViewEntry } from "@openupm/types";
import { formatDate } from "./package-storage";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const props = defineProps({
  versions: {
    type: Array<PackageVersionViewEntry>,
    default: () => []
  },
  retireAfter: {
    type: String,
    default: null
  },
  retiredVersions: {
    type: Array,
    default: () => []
  },
  isLoading: {
    type: Boolean,
    default: true
  }
});

const retiring = computed(() => props.versions.filter((x) => x.retiring));
const retireDate = computed(() => formatDate(props.retireAfter));
const retiredGroups = computed(
  () =>
    props.retiredVersions as {
      cycleId: string;
      versions: string[];
      retiredAt: string;
    }[]
);
</script>

<template>
  <div v-if="isLoading">
    <PlaceholderLoader />
  </div>
  <div v-else class="subpage-versions">
    <h2>
      {{ $capitalize($t("versions")) }}
      <sup>{{ versions.length }}</sup>
    </h2>

    <div v-if="retiring.length" class="version-retirement">
      <div class="version-retirement__title">
        {{
          retiring.length === 1
            ? $t("retirement-announced-one", { date: retireDate })
            : $t("retirement-announced", {
                count: retiring.length,
                date: retireDate,
              })
        }}
      </div>
      <div class="version-retirement__versions">
        {{ retiring.map((entry) => entry.version).join(", ") }}
      </div>
    </div>

    <table v-if="versions.length" class="table">
      <thead>
        <tr>
          <th>{{ $capitalize($t("version")) }}</th>
          <th>{{ $capitalize($t("supported-unity-version")) }}</th>
          <th>{{ $capitalize($t("published-time")) }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in versions" :key="entry.version">
          <td>
            {{ entry.version }}
            <span v-if="entry.source === 'githubRelease'" class="release-badge tooltip"
              :data-tooltip="$t('github-release-asset-package')">
              <i class="fas fa-paperclip" aria-hidden="true"></i>
              <span class="sr-only">{{ $t("github-release-asset-package") }}</span>
            </span>
            <span v-if="entry.signed" class="release-badge tooltip" :data-tooltip="$t('signed-package')">
              <i class="fas fa-file-signature" aria-hidden="true"></i>
              <span class="sr-only">{{ $t("signed-package") }}</span>
            </span>
            <span v-if="entry.latest" class="ml-1">latest</span>
            <span v-if="entry.retiring" class="label label-warning ml-1">
              {{ $t("retires") }}
            </span>
          </td>
          <td>{{ entry.unity }}+</td>
          <td>{{ entry.timeSince }}</td>
        </tr>
      </tbody>
    </table>

    <div v-if="retiredGroups.length" class="version-retired">
      <h3>{{ $t("retired-versions") }}</h3>
      <table class="table">
        <thead>
          <tr>
            <th>{{ $capitalize($t("date")) }}</th>
            <th>{{ $capitalize($t("versions")) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(group, index) in retiredGroups"
            :key="group.cycleId + group.retiredAt + index"
          >
            <td>{{ formatDate(group.retiredAt) }}</td>
            <td>{{ group.versions.join(", ") }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style lang="scss" scoped>
// @use '@/styles/palette' as *;
.release-badge {
  display: inline-block;
  margin-left: 0.25rem;
  color: var(--c-text-lightest);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.version-retirement {
  margin: 0.75rem 0 1.5rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--c-border);
  border-left: 3px solid var(--c-warning);
  border-radius: 4px;

  &__title {
    font-weight: bold;
  }

  &__versions {
    margin-top: 0.5rem;
    font-family: var(--font-family-mono, monospace);
    font-size: 0.85rem;
    color: var(--c-text-light);
  }
}

.version-retired {
  margin-top: 2rem;

}
</style>
