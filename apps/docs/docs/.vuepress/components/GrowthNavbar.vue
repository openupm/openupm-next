<script setup lang="ts">
import { useDefaultStore } from '@/store';

const store = useDefaultStore();
</script>

<template>
  <div class="navbar-items vp-navbar-items hide-md">
    <div class="nav-item vp-navbar-item growth">
      <div class="btn-group">
        <a href="https://github.com/openupm/openupm" rel="noopener noreferrer" class="btn btn-default btn-sm">
          <i class="fab fa-github"></i> Stars <span class="stars">{{ store.formattedStars }}</span>
        </a>
        <a href="https://github.com/sponsors/openupm" rel="noopener noreferrer" class="btn btn-default btn-sm">
          <i class="fab fa-github"></i> {{ $capitalize($t("sponsor-action")) }}
        </a>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
@use '@/styles/palette' as *;

:is(.navbar-items, .vp-navbar-items) {
  :is(.nav-item, .vp-navbar-item) {
    .btn-group {
      flex-wrap: nowrap;
    }

    &.growth {
      margin-left: 1rem;
      display: inline-block;

      .btn {
        font-size: 12px;
        font-weight: bold;
        padding-top: 0;
        padding-bottom: 0;
        height: 1.45rem;

        .stars {
          display: inline-block;
          min-width: 1rem;
        }
      }
    }
  }
}
</style>
