<script setup lang="ts">
import { computed, onMounted } from "vue";
import { jukeboxClient } from "./shared/ws.ts";
import { initAppUpdater } from "./shared/useAppUpdater.ts";
import ToastStack from "./components/ToastStack.vue";
import UpdateBanner from "./components/UpdateBanner.vue";
import ChangelogModal from "./components/ChangelogModal.vue";

const toasts = computed(() => jukeboxClient.toasts.value);

onMounted(() => {
  initAppUpdater();
});
</script>

<template>
  <div class="app-root">
    <UpdateBanner />
    <router-view />
    <ChangelogModal />
    <ToastStack :toasts="toasts" />
  </div>
</template>

<style scoped>
.app-root {
  min-height: 100vh;
  min-height: 100dvh;
}
</style>
