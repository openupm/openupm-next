<script setup lang="ts">
interface MiniBacker {
  text: string;
  githubUser: string;
}

const props = defineProps({
  items: {
    type: Array<MiniBacker>,
    default: () => [],
  },
});
</script>

<template>
  <ul class="mini-backer-list">
    <li
      v-for="(backer, index) in props.items"
      :key="index"
      class="mini-backer-item"
    >
      <a
        class="no-external-link-icon"
        :href="`https://github.com/${backer.githubUser}`"
        rel="noopener noreferrer"
        >{{ backer.text }}</a
      >
    </li>
  </ul>
</template>

<style lang="scss" scoped>
.mini-backer-list {
  margin: 0 0 1.2rem 0;
  padding: 0;
  list-style: none;
}

.mini-backer-item {
  display: inline-block;
  margin: 0 1rem 0.4rem 0;
  font-weight: 500;
}
</style>
