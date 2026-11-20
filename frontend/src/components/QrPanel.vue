<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import QRCode from "qrcode";
import UiIcon from "./UiIcon.vue";

const props = withDefaults(
  defineProps<{
    url: string;
    lanUrl?: string;
    publicUrl?: string | null;
    tunnelMode?: string;
  }>(),
  {
    lanUrl: "",
    publicUrl: null,
    tunnelMode: "off",
  }
);

const emit = defineEmits<{
  (e: "selectMode", mode: "lan" | "public"): void;
}>();

const selectedMode = ref<"lan" | "public">(props.publicUrl ? "public" : "lan");

watch(
  () => props.publicUrl,
  (newVal) => {
    if (newVal) {
      selectedMode.value = "public";
    }
  }
);

const activeUrl = computed(() => {
  if (selectedMode.value === "public" && props.publicUrl) {
    return props.publicUrl;
  }
  return props.lanUrl || props.url;
});

const isPublic = computed(() => selectedMode.value === "public" && !!props.publicUrl);

const badgeText = computed(() => {
  if (isPublic.value) {
    if (props.tunnelMode === "quick" || props.publicUrl?.includes("trycloudflare.com")) {
      return "QUICK TUNNEL";
    }
    return "CUSTOM DOMAIN";
  }
  return "LAN MOBILE";
});

const canvasRef = ref<HTMLCanvasElement | null>(null);
const copied = ref(false);

async function renderQr() {
  if (!canvasRef.value || !activeUrl.value) return;
  try {
    await QRCode.toCanvas(canvasRef.value, activeUrl.value, {
      width: 96,
      margin: 1,
      color: {
        dark: "#ffffff",
        light: "#00000000",
      },
    });
  } catch (err) {
    console.warn("[qr] generation error:", err);
  }
}

watch(activeUrl, renderQr);
onMounted(renderQr);

function setMode(mode: "lan" | "public") {
  selectedMode.value = mode;
  emit("selectMode", mode);
}

function copyUrl() {
  if (!activeUrl.value) return;
  navigator.clipboard.writeText(activeUrl.value).then(() => {
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2200);
  });
}
</script>

<template>
  <div class="zz-qr-card relative bg-[#11141d] border-2 border-white/18 rounded-xl p-3.5 sm:p-4 flex items-center gap-3.5 shadow-[4px_4px_0px_#000000] select-none overflow-hidden">
    <!-- High-Contrast QR Frame -->
    <div class="relative shrink-0 bg-[#090b10] border-2 border-[#d4ff00] rounded-lg p-1.5 flex items-center justify-center shadow-[2px_2px_0px_#000]">
      <canvas ref="canvasRef"></canvas>
    </div>

    <!-- Info & Controls -->
    <div class="flex-1 min-w-0 flex flex-col gap-1.5">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-[#d4ff00]"></span>
          <h4 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
            JOIN VIA QR CODE
          </h4>
        </div>

        <span
          class="px-2 py-0.5 rounded border text-[9px] font-mono font-bold uppercase tracking-wider"
          :class="
            isPublic
              ? 'bg-[#10b981] text-[#090b10] border-white'
              : 'bg-[#00f0ff] text-[#090b10] border-[#090b10]'
          "
        >
          {{ badgeText }}
        </span>
      </div>

      <!-- Mode Switcher -->
      <div v-if="publicUrl && lanUrl" class="flex items-center gap-1.5 my-0.5">
        <button
          type="button"
          class="flex-1 py-1 px-2 rounded-md border font-display text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer active:scale-95"
          :class="
            selectedMode === 'lan'
              ? 'bg-[#d4ff00] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
          "
          @click="setMode('lan')"
        >
          LAN WI-FI
        </button>
        <button
          type="button"
          class="flex-1 py-1 px-2 rounded-md border font-display text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer active:scale-95"
          :class="
            selectedMode === 'public'
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
          "
          @click="setMode('public')"
        >
          PUBLIC TUNNEL
        </button>
      </div>

      <p v-else class="text-[11px] font-medium text-[#9ba3b8] leading-tight">
        Scan the QR code to request songs, vote, and join minigames from your phone or laptop.
      </p>

      <!-- URL Copy Bar -->
      <div
        class="mt-0.5 bg-[#090b10] border border-white/20 hover:border-[#d4ff00] rounded-lg px-2.5 py-1 flex items-center justify-between gap-2 cursor-pointer transition-colors group"
        @click="copyUrl"
      >
        <span class="text-[11px] font-mono font-semibold text-[#00f0ff] truncate select-all">
          {{ activeUrl }}
        </span>
        <button
          type="button"
          class="px-2 py-0.5 rounded border text-[10px] font-display font-bold uppercase tracking-wider flex items-center gap-1 shrink-0 transition-all cursor-pointer"
          :class="
            copied
              ? 'bg-[#10b981] text-[#090b10] border-white'
              : 'bg-[#d4ff00] group-hover:bg-white text-[#090b10] border-white'
          "
        >
          <UiIcon v-if="copied" name="check" :size="11" :strokeWidth="2.5" />
          <UiIcon v-else name="copy" :size="11" />
          <span>{{ copied ? "COPIED" : "COPY" }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
