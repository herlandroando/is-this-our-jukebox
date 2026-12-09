<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useJukeChanMood } from "../../shared/useJukeChanMood.ts";
import {
  useJukeChanAnimator,
  type Live2DFrameState,
} from "../../shared/jukechan/useJukeChanAnimator.ts";
import { JukeChanMeshRenderer } from "../../shared/jukechan/meshRig.ts";
import {
  DEFAULT_RIG_ANCHORS,
  type LayerAnchor,
  type RigAnchorKey,
} from "../../shared/jukechan/rigAnchors.ts";
import type { HitZone } from "../../shared/jukechan/params.ts";
import JukeChanFx from "./JukeChanFx.vue";

const props = withDefaults(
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

const { currentMood, awareness, activeFx, fxTriggerId, onZoneTap } =
  useJukeChanMood();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const assetsLoaded = ref(false);
const debugMode = ref(false);
const selectedAnchorKey = ref<RigAnchorKey>("head_neck_blank");
const debugOverrides = reactive<Partial<Record<RigAnchorKey, Partial<LayerAnchor>>>>({});
const copiedDebug = ref(false);

let renderer: JukeChanMeshRenderer | null = null;
let latestFrame: Live2DFrameState | null = null;

useJukeChanAnimator(
  {},
  {
    interactive: props.interactive,
    onFrame(frame) {
      latestFrame = frame;
      if (renderer && renderer.isReady) {
        renderer.render(frame);
      }
    },
  }
);

onMounted(() => {
  if (typeof window !== "undefined") {
    debugMode.value = window.location.search.includes("jukechan-debug=1");
  }
  if (!canvasRef.value) return;
  renderer = new JukeChanMeshRenderer(canvasRef.value);
  renderer.loadAssets(() => {
    assetsLoaded.value = true;
    if (renderer && latestFrame) {
      renderer.render(latestFrame);
    }
  });
});

onBeforeUnmount(() => {
  renderer?.dispose();
  renderer = null;
});

function handleHitZone(zone: HitZone, ev: MouseEvent) {
  if (!props.interactive) return;
  ev.stopPropagation();
  onZoneTap(zone);
  emit("zoneTap", zone);
}

function getActiveAnchor(): LayerAnchor {
  const base = DEFAULT_RIG_ANCHORS[selectedAnchorKey.value];
  const ov = debugOverrides[selectedAnchorKey.value] ?? {};
  return { ...base, ...ov };
}

function updateDebugField(field: "cx" | "cy" | "w", value: number) {
  const key = selectedAnchorKey.value;
  debugOverrides[key] = {
    ...(debugOverrides[key] ?? {}),
    [field]: value,
  };
  renderer?.setAnchorOverrides(debugOverrides);
}

async function copyDebugJson() {
  try {
    const merged = renderer?.getAnchors() ?? DEFAULT_RIG_ANCHORS;
    await navigator.clipboard.writeText(JSON.stringify(merged, null, 2));
    copiedDebug.value = true;
    setTimeout(() => {
      copiedDebug.value = false;
    }, 1500);
  } catch {
    // Ignore clipboard rejection
  }
}
</script>

<template>
  <div class="jukechan-live2d-wrap relative w-full h-full flex items-center justify-center overflow-hidden select-none">
    <!-- 3:4 Portrait Stage Container -->
    <div class="relative h-full max-w-full aspect-[3/4] flex items-center justify-center overflow-visible">
      <!-- WebGL2 / Canvas2D Live2D Mesh Canvas with clean bottom fade -->
      <canvas
        ref="canvasRef"
        class="jukechan-canvas w-full h-full block pointer-events-none transition-opacity duration-300"
        :class="assetsLoaded ? 'opacity-100' : 'opacity-0'"
      ></canvas>

      <!-- Subtle loading placeholder before WebP layers finish decoding -->
      <div
        v-if="!assetsLoaded"
        class="absolute inset-4 rounded-full bg-white/5 animate-pulse pointer-events-none"
      ></div>

      <!-- Aligned 600x800 SVG Overlay for Interactive Hit-Zones + Anime FX Particles -->
      <svg
        viewBox="0 0 600 800"
        class="absolute inset-0 w-full h-full overflow-visible select-none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <g v-if="interactive">
          <!-- Body / Torso Hit-Zone -->
          <path
            d="M 130 480 L 470 480 L 480 800 L 120 800 Z"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('body', e)"
          >
            <title>Tap Juke-chan to chat!</title>
          </path>

          <!-- Ahoge Hit-Zone -->
          <circle
            cx="315"
            cy="110"
            r="46"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('ahoge', e)"
          >
            <title>Flick Juke-chan's ahoge!</title>
          </circle>

          <!-- Headpat Crown Hit-Zone -->
          <ellipse
            cx="300"
            cy="205"
            rx="112"
            ry="58"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('head', e)"
          >
            <title>Pat Juke-chan's head ♪</title>
          </ellipse>

          <!-- Left & Right DJ Headphone Earcup Hit-Zones -->
          <rect
            x="144"
            y="250"
            width="58"
            height="98"
            rx="22"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('headphone', e)"
          >
            <title>Tap Juke-chan's headphones 🎧</title>
          </rect>
          <rect
            x="398"
            y="250"
            width="58"
            height="98"
            rx="22"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('headphone', e)"
          >
            <title>Tap Juke-chan's headphones 🎧</title>
          </rect>

          <!-- Cheek Pinch Hit-Zone -->
          <ellipse
            cx="300"
            cy="340"
            rx="94"
            ry="58"
            fill="transparent"
            class="cursor-pointer"
            @click="(e) => handleHitZone('cheek', e)"
          >
            <title>Pinch Juke-chan's cheek ~</title>
          </ellipse>
        </g>

        <!-- Anime FX Particles framed tight around Juke-chan's head & shoulders -->
        <g transform="translate(100, 62) scale(1)">
          <JukeChanFx
            :fx="activeFx"
            :trigger-id="fxTriggerId"
            :awareness="awareness"
            :primary-color="currentMood.primary"
            :secondary-color="currentMood.secondary"
          />
        </g>
      </svg>
    </div>

    <!-- Optional Dev Calibration Overlay (?jukechan-debug=1) -->
    <div
      v-if="debugMode"
      class="absolute bottom-2 left-2 right-2 z-40 bg-[#090b10]/95 border border-[#00f0ff]/60 rounded-lg p-2 text-[10px] font-mono text-white space-y-1.5 shadow-xl"
      @click.stop
    >
      <div class="flex items-center justify-between gap-2">
        <select
          v-model="selectedAnchorKey"
          class="bg-[#161a25] border border-white/20 rounded px-1.5 py-0.5 text-[10px] flex-1"
        >
          <option
            v-for="k in Object.keys(DEFAULT_RIG_ANCHORS)"
            :key="k"
            :value="k"
          >
            {{ k }}
          </option>
        </select>
        <button
          type="button"
          class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-bold"
          @click="copyDebugJson"
        >
          {{ copiedDebug ? "COPIED" : "COPY JSON" }}
        </button>
      </div>
      <div class="grid grid-cols-3 gap-2">
        <label class="flex flex-col">
          <span>cx: {{ getActiveAnchor().cx }}</span>
          <input
            type="range"
            min="80"
            max="520"
            :value="getActiveAnchor().cx"
            @input="(e) => updateDebugField('cx', Number((e.target as HTMLInputElement).value))"
          />
        </label>
        <label class="flex flex-col">
          <span>cy: {{ getActiveAnchor().cy }}</span>
          <input
            type="range"
            min="40"
            max="760"
            :value="getActiveAnchor().cy"
            @input="(e) => updateDebugField('cy', Number((e.target as HTMLInputElement).value))"
          />
        </label>
        <label class="flex flex-col">
          <span>w: {{ getActiveAnchor().w }}</span>
          <input
            type="range"
            min="20"
            max="460"
            :value="getActiveAnchor().w"
            @input="(e) => updateDebugField('w', Number((e.target as HTMLInputElement).value))"
          />
        </label>
      </div>
    </div>
  </div>
</template>

<style scoped>
.jukechan-canvas {
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 88%, transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0%, #000 88%, transparent 100%);
}
</style>
