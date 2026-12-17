<script setup lang="ts">
const props = defineProps({
  items: {
    type: Array<string>,
    default: () => [],
  },
});
</script>

<template>
  <ul class="mini-backer-list">
    <li
      v-for="(name, index) in props.items"
      :key="index"
      class="mini-backer-item"
    >
      {{ name }}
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
  color: var(--c-text);
  font-weight: 500;
}
</style>
