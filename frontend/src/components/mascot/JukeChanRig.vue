<script setup lang="ts">
import { jukeChanRenderMode } from "../../shared/jukechan/renderMode.ts";
import type { HitZone } from "../../shared/jukechan/params.ts";
import JukeChanLive2D from "./JukeChanLive2D.vue";
import JukeChanSvgRig from "./JukeChanSvgRig.vue";

withDefaults(
  defineProps<{
    interactive?: boolean;
  }>(),
  {
    interactive: true,
  }
);

const emit = defineEmits<{
  (e: "zoneTap", zone: HitZone): void;
}>();
</script>

<template>
  <JukeChanLive2D
    v-if="jukeChanRenderMode === 'live2d'"
    :interactive="interactive"
    @zone-tap="(z) => emit('zoneTap', z)"
  />
  <JukeChanSvgRig
    v-else
    :interactive="interactive"
    @zone-tap="(z) => emit('zoneTap', z)"
  />
</template>
