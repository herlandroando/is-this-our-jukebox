<script setup lang="ts">
import { onMounted, onBeforeUnmount } from "vue";
import UiIcon, { type IconName } from "../UiIcon.vue";

const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    icon?: IconName;
    badge?: string | number;
    color?: "red" | "cyan" | "purple" | "lime";
    closeLabel?: string;
    hideClose?: boolean;
    closeOnEsc?: boolean;
  }>(),
  {
    subtitle: "",
    icon: undefined,
    badge: undefined,
    color: "lime",
    closeLabel: "TV FOCUS",
    hideClose: true,
    closeOnEsc: false,
  }
);

const emit = defineEmits<{
  (e: "close"): void;
}>();

function handleKeydown(e: KeyboardEvent) {
  if (props.closeOnEsc && e.key === "Escape") {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <div class="zz-overlay-panel relative w-full h-full flex flex-col min-h-0 select-none bg-[#11141d] border-2 border-white/18 rounded-xl shadow-[5px_5px_0px_#000000] overflow-hidden">
    <!-- Tactical Console Header -->
    <div class="relative z-20 flex items-center justify-between gap-3 px-4 py-2.5 bg-[#0d1018] border-b border-white/12 shrink-0">
      <div class="flex items-center gap-3 min-w-0">
        <div
          class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border"
          :class="
            color === 'cyan'
              ? 'bg-[#00f0ff]/15 text-[#00f0ff] border-[#00f0ff]/40'
              : color === 'red' || color === 'purple'
              ? 'bg-[#ff3366]/15 text-[#ff3366] border-[#ff3366]/40'
              : 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/40'
          "
        >
          <UiIcon v-if="icon" :name="icon" :size="17" />
          <UiIcon v-else name="radio" :size="17" />
        </div>

        <div class="flex flex-col min-w-0 leading-tight">
          <div class="flex items-center gap-2 min-w-0">
            <span class="font-display text-sm sm:text-base font-bold tracking-wide text-white uppercase truncate">
              {{ title }}
            </span>
            <span
              v-if="badge !== undefined"
              class="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-[#161a25] text-[#d4ff00] border border-[#d4ff00]/35 tabular-nums shrink-0"
            >
              {{ badge }}
            </span>
          </div>
          <span v-if="subtitle" class="text-[10px] font-mono tracking-wider uppercase text-[#9ba3b8] truncate">
            {{ subtitle }}
          </span>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <slot name="actions" />
        <button
          v-if="!hideClose"
          type="button"
          class="shrink-0 h-8 px-2.5 bg-[#161a25] hover:bg-[#d4ff00] text-[#f4f6fb] hover:text-[#090b10] border border-white/25 hover:border-white rounded-md font-display font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
          title="Switch to Stage Focus Mode"
          aria-label="Switch to Stage Focus Mode"
          @click="emit('close')"
        >
          <UiIcon name="tv" :size="13" />
          <span class="hidden sm:inline">{{ closeLabel }}</span>
        </button>
      </div>
    </div>

    <!-- Main Content Stage -->
    <div class="relative z-10 flex-1 min-h-0 p-3 sm:p-4 flex flex-col overflow-hidden">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.zz-overlay-panel {
  animation: zzPanelSlideIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes zzPanelSlideIn {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
